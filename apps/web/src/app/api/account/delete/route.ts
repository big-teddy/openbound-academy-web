import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import {
  hasRecentAuthentication,
  isSameOriginAccountRequest,
  noStoreJson,
  readIdempotencyKey,
} from "@/lib/account/account-action-security";
import { OPENBOUND_POLICY_VERSION } from "@/lib/site";
import {
  requestEventFields,
  writeServerEvent,
} from "@/lib/observability/server-events";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const requestId = crypto.randomUUID();
  if (!isSameOriginAccountRequest(request)) {
    return noStoreJson({ ok: false, code: "invalid_origin" }, 403);
  }
  const idempotencyKey = readIdempotencyKey(request);
  if (!idempotencyKey) {
    return noStoreJson({ ok: false, code: "invalid_idempotency_key" }, 400);
  }

  let confirmation = "";
  let expectedUserId = "";
  try {
    const body: unknown = await request.json();
    if (body && typeof body === "object" && "confirmation" in body) {
      confirmation = String(body.confirmation);
    }
    if (body && typeof body === "object" && "expectedUserId" in body &&
      typeof body.expectedUserId === "string") {
      expectedUserId = body.expectedUserId;
    }
  } catch {
    return noStoreJson({ ok: false, code: "invalid_request" }, 400);
  }
  if (confirmation !== "계정 삭제") {
    return noStoreJson({ ok: false, code: "confirmation_required" }, 400);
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
  if (expectedUserId !== user.id) {
    return noStoreJson({ ok: false, code: "account_changed" }, 409);
  }
  if (!hasRecentAuthentication(user.last_sign_in_at)) {
    return noStoreJson({ ok: false, code: "recent_authentication_required" }, 428);
  }

  const admin = createAdminClient();
  if (!admin) {
    return noStoreJson({ ok: false, code: "account_worker_unavailable" }, 503);
  }

  const { data: deletionRequestId, error: pendingError } = await admin.rpc(
    "begin_account_deletion",
    {
      requested_user_id: user.id,
      requested_idempotency_key: idempotencyKey,
      requested_reauthenticated_at: user.last_sign_in_at!,
      requested_retention_policy_version: OPENBOUND_POLICY_VERSION,
    },
  );
  if (pendingError || !deletionRequestId) {
    writeServerEvent("error", "account_deletion_queue_failed", {
      ...requestEventFields({ method: request.method, path: request.url, requestId }),
      errorType: pendingError?.name ?? "MissingRequestId",
    });
    return noStoreJson({ ok: false, code: "deletion_lock_failed" }, 502);
  }

  writeServerEvent("info", "account_deletion_started", {
    ...requestEventFields({ method: request.method, path: request.url, requestId }),
  });

  const { error: signOutError } = await supabase.auth.signOut({ scope: "global" });
  if (signOutError) {
    await admin.rpc("finish_account_deletion", {
      requested_request_id: deletionRequestId,
      requested_succeeded: false,
      requested_safe_error_code: "session_revocation_failed",
    });
    return noStoreJson({ ok: false, code: "session_revocation_failed" }, 502);
  }

  const { error: stepError } = await admin.rpc("advance_account_deletion", {
    requested_request_id: deletionRequestId,
    requested_step: "sessions_revoked",
  });
  if (stepError) {
    await admin.rpc("finish_account_deletion", {
      requested_request_id: deletionRequestId,
      requested_succeeded: false,
      requested_safe_error_code: "deletion_tracking_failed",
    });
    return noStoreJson({ ok: false, code: "deletion_tracking_failed" }, 502);
  }

  const { error: deletionError } = await admin.auth.admin.deleteUser(user.id);
  if (deletionError) {
    await admin.rpc("finish_account_deletion", {
      requested_request_id: deletionRequestId,
      requested_succeeded: false,
      requested_safe_error_code: "account_deletion_failed",
    });
    return noStoreJson({ ok: false, code: "account_deletion_failed" }, 502);
  }

  const { error: receiptError } = await admin.rpc("finish_account_deletion", {
    requested_request_id: deletionRequestId,
    requested_succeeded: true,
    requested_safe_error_code: null,
  });
  writeServerEvent(
    receiptError ? "error" : "info",
    receiptError
      ? "account_deletion_receipt_failed"
      : "account_deletion_completed",
    {
      ...requestEventFields({ method: request.method, path: request.url, requestId }),
      receiptRecorded: !receiptError,
    },
  );

  // Auth deletion is authoritative. A receipt write failure must not tell the
  // learner that their already-deleted account is still intact.
  return noStoreJson({ ok: true, deletedAccountId: user.id });
}
