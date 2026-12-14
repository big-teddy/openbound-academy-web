import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import {
  hasRecentAuthentication,
  isSameOriginAccountRequest,
  noStoreJson,
  readIdempotencyKey,
} from "@/lib/account/account-action-security";
import {
  requestEventFields,
  writeServerEvent,
} from "@/lib/observability/server-events";

export const dynamic = "force-dynamic";

const EXPORT_PAGE_SIZE = 500;

async function readAllRows<T>(
  signal: AbortSignal,
  loadPage: (
    from: number,
    to: number,
  ) => PromiseLike<{ data: T[] | null; error: unknown }>,
) {
  const rows: T[] = [];
  for (let from = 0; ; from += EXPORT_PAGE_SIZE) {
    if (signal.aborted) return { data: rows, error: "cancelled" };
    const page = await loadPage(from, from + EXPORT_PAGE_SIZE - 1);
    if (page.error) return { data: rows, error: page.error };
    const pageRows = page.data ?? [];
    rows.push(...pageRows);
    if (pageRows.length < EXPORT_PAGE_SIZE) {
      return { data: rows, error: null };
    }
  }
}

export async function POST(request: Request) {
  const requestId = crypto.randomUUID();
  if (!isSameOriginAccountRequest(request)) {
    return noStoreJson({ ok: false, code: "invalid_origin" }, 403);
  }
  const idempotencyKey = readIdempotencyKey(request);
  if (!idempotencyKey) {
    return noStoreJson({ ok: false, code: "invalid_idempotency_key" }, 400);
  }

  const supabase = await createClient();
  if (!supabase) {
    return noStoreJson({ ok: false, code: "account_service_unavailable" }, 503);
  }

  const {
    data: { user },
    error: userError,
  } = await supabase.auth.getUser();
  if (userError || !user) {
    return noStoreJson({ ok: false, code: "authentication_required" }, 401);
  }
  if (request.headers.get("X-Openbound-Export-Owner") !== user.id) {
    return noStoreJson({ ok: false, code: "account_changed" }, 409);
  }
  const cancelled = () => noStoreJson({ ok: false, code: "export_cancelled" }, 409);
  if (request.signal.aborted) return cancelled();
  if (!hasRecentAuthentication(user.last_sign_in_at)) {
    return noStoreJson(
      { ok: false, code: "recent_authentication_required" },
      428,
    );
  }

  const admin = createAdminClient();
  if (!admin) {
    return noStoreJson({ ok: false, code: "account_worker_unavailable" }, 503);
  }
  const { data: exportRequestId, error: queueError } = await admin.rpc(
    "begin_account_export",
    {
      requested_user_id: user.id,
      requested_idempotency_key: idempotencyKey,
    },
  );
  if (queueError || !exportRequestId) {
    writeServerEvent("error", "account_export_queue_failed", {
      ...requestEventFields({ method: request.method, path: request.url, requestId }),
      errorType: queueError?.name ?? "MissingRequestId",
    });
    return noStoreJson({ ok: false, code: "export_tracking_failed" }, 502);
  }

  const [profile, saved, enrollments, progress, notes, bookmarks] =
    await Promise.all([
      supabase
        .from("profiles")
        .select(
          "display_name, locale, timezone, theme_preference, reduced_motion_override, reduced_transparency_override, increased_contrast_override, reading_surface_preference, account_status, created_at, updated_at",
        )
        .eq("user_id", user.id)
        .abortSignal(request.signal)
        .maybeSingle(),
      readAllRows(request.signal, (from, to) =>
        supabase
          .from("saved_learning_objects")
          .select("learning_object_id, course_edition_id, saved_at")
          .eq("user_id", user.id)
          .order("learning_object_id")
          .order("course_edition_id", { nullsFirst: true })
          .range(from, to).abortSignal(request.signal),
      ),
      readAllRows(request.signal, (from, to) =>
        supabase
          .from("course_enrollments")
          .select(
            "course_edition_id, course_revision_id, status, started_at, completed_at, last_lecture_id, last_activity_at",
          )
          .eq("user_id", user.id)
          .order("course_edition_id")
          .range(from, to).abortSignal(request.signal),
      ),
      readAllRows(request.signal, (from, to) =>
        supabase
          .from("lecture_progress")
          .select(
            "course_edition_id, course_revision_id, lecture_id, position_seconds, duration_seconds, completion_status, completion_reason, completed_at, last_played_at, updated_at",
          )
          .eq("user_id", user.id)
          .order("course_edition_id")
          .order("lecture_id")
          .range(from, to).abortSignal(request.signal),
      ),
      readAllRows(request.signal, (from, to) =>
        supabase
          .from("notes")
          .select(
            "learning_object_id, lecture_id, course_revision_id, timestamp_seconds, body, created_at, updated_at, deleted_at",
          )
          .eq("user_id", user.id)
          .order("id")
          .range(from, to).abortSignal(request.signal),
      ),
      readAllRows(request.signal, (from, to) =>
        supabase
          .from("bookmarks")
          .select(
            "learning_object_id, lecture_id, course_revision_id, timestamp_seconds, label, created_at",
          )
          .eq("user_id", user.id)
          .order("id")
          .range(from, to).abortSignal(request.signal),
      ),
    ]);

  const results = [profile, saved, enrollments, progress, notes, bookmarks];
  if (request.signal.aborted || results.some((result) => result.error)) {
    await admin.rpc("finish_account_export", {
      requested_request_id: exportRequestId,
      requested_succeeded: false,
      requested_safe_error_code: "export_read_failed",
    });
    return request.signal.aborted ? cancelled() : noStoreJson({ ok: false, code: "export_read_failed" }, 502);
  }

  const exportedAt = new Date().toISOString();
  const payload = {
    manifest: {
      product: "Openbound Academy",
      schemaVersion: 1,
      exportedAt,
      included: [
        "account",
        "profile-and-preferences",
        "saved-learning-objects",
        "course-enrollments",
        "lecture-progress",
        "notes",
        "bookmarks",
      ],
      excluded: [
        "authentication-secrets",
        "sessions",
        "official-video-files",
        "rights-protected-source-materials",
      ],
    },
    account: {
      id: user.id,
      email: user.email ?? null,
      createdAt: user.created_at,
      lastSignInAt: user.last_sign_in_at ?? null,
    },
    profileAndPreferences: profile.data,
    savedLearningObjects: saved.data ?? [],
    courseEnrollments: enrollments.data ?? [],
    lectureProgress: progress.data ?? [],
    notes: notes.data ?? [],
    bookmarks: bookmarks.data ?? [],
  };
  const filename = `openbound-account-${exportedAt.slice(0, 10)}.json`;

  const { error: completionError } = await admin.rpc("finish_account_export", {
    requested_request_id: exportRequestId,
    requested_succeeded: true,
    requested_safe_error_code: null,
  });
  if (completionError) {
    writeServerEvent("error", "account_export_receipt_failed", {
      ...requestEventFields({ method: request.method, path: request.url, requestId }),
      errorType: completionError.name,
    });
    return noStoreJson({ ok: false, code: "export_tracking_failed" }, 502);
  }

  if (request.signal.aborted) return cancelled();
  writeServerEvent("info", "account_export_completed", {
    ...requestEventFields({ method: request.method, path: request.url, requestId }),
    savedCount: saved.data?.length ?? 0,
    enrollmentCount: enrollments.data?.length ?? 0,
    progressCount: progress.data?.length ?? 0,
    noteCount: notes.data?.length ?? 0,
    bookmarkCount: bookmarks.data?.length ?? 0,
  });

  return new Response(JSON.stringify(payload, null, 2), {
    status: 200,
    headers: {
      "Cache-Control": "no-store, private",
      "Content-Disposition": `attachment; filename="${filename}"`,
      "Content-Type": "application/json; charset=utf-8",
      "X-Content-Type-Options": "nosniff",
      "X-Request-ID": requestId,
      "X-Openbound-Export-Owner": user.id,
    },
  });
}
