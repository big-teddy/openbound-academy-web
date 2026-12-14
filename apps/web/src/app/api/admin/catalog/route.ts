import { getAdminAccess } from "@/lib/auth/admin-access";
import { getConfirmedPublishedCatalog } from "@/data/catalog-server";
import { isSameOriginAccountRequest, readIdempotencyKey } from "@/lib/account/account-action-security";
import { validateAdminMetadataCommand } from "@/data/admin-operations";
import {
  AdminCatalogOperationError,
  getAdminReviewSourceVersion,
  isAdminMetadataEnabled,
  readAdminOperations,
  runAdminMetadataCommand,
} from "@/lib/admin/catalog-operations-server";

export const dynamic = "force-dynamic";
const BODY_LIMIT_BYTES = 16 * 1024;

function json(body: unknown, status = 200) {
  return Response.json(body, {
    status,
    headers: {
      "Cache-Control": "private, no-store, max-age=0",
      "Vary": "Cookie",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
function failure(code: string, message: string, status: number) {
  return json({ code, message }, status);
}

async function authorize() {
  // Never authorize from cached JWT claims, a preview snapshot, email, or body.
  const access = await getAdminAccess();
  if (access.status === "signed-out") return failure("authentication_required", "운영 계정으로 로그인해주세요.", 401);
  if (access.status === "forbidden") return failure("forbidden", "운영 권한이 필요합니다.", 403);
  if (access.status !== "authorized") return failure("authentication_unavailable", "운영 계정의 권한을 확인할 수 없습니다.", 503);
  if (!isAdminMetadataEnabled()) {
    return failure("operations_setup_required", "운영 저장소 연결과 권한 설정이 필요합니다. 현재 실제 콘텐츠는 변경되지 않습니다.", 503);
  }
  return access.user.id;
}

function operationFailure(error: unknown) {
  if (error instanceof AdminCatalogOperationError) return failure(error.code, error.message, error.status);
  return failure("storage_unavailable", "운영 작업을 완료할 수 없습니다. 입력을 보존하고 다시 시도해주세요.", 503);
}

async function readLimitedJson(request: Request): Promise<{ ok: true; value: unknown } | { ok: false; response: Response }> {
  if (!/^application\/json(?:\s*;|$)/i.test(request.headers.get("content-type") ?? "")) {
    return { ok: false, response: failure("invalid_command", "JSON 형식으로 요청해주세요.", 415) };
  }
  const length = request.headers.get("content-length");
  if (length && (!/^\d+$/.test(length) || Number(length) > BODY_LIMIT_BYTES)) {
    return { ok: false, response: failure("request_too_large", "수정 요청은 16KB 이내여야 합니다.", 413) };
  }
  const reader = request.body?.getReader();
  if (!reader) return { ok: false, response: failure("invalid_command", "작업 내용을 입력해주세요.", 400) };
  let bytes = 0;
  const chunks: Uint8Array[] = [];
  try {
    while (true) {
      const chunk = await reader.read();
      if (chunk.done) break;
      bytes += chunk.value.byteLength;
      if (bytes > BODY_LIMIT_BYTES) {
        await reader.cancel();
        return { ok: false, response: failure("request_too_large", "수정 요청은 16KB 이내여야 합니다.", 413) };
      }
      chunks.push(chunk.value);
    }
    const body = new Uint8Array(bytes);
    let offset = 0;
    for (const chunk of chunks) { body.set(chunk, offset); offset += chunk.byteLength; }
    return { ok: true, value: JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(body)) };
  } catch {
    return { ok: false, response: failure("invalid_command", "작업 요청을 읽을 수 없습니다.", 400) };
  } finally {
    reader.releaseLock();
  }
}

export async function GET(request: Request) {
  try {
    const actorId = await authorize();
    if (actorId instanceof Response) return actorId;
    // A stale workspace must not read another operator's draft queue either.
    if (request.headers.get("X-Openbound-Operator") !== actorId) {
      return failure("operator_changed", "현재 계정으로 콘텐츠 운영을 다시 열어주세요.", 403);
    }
    const [snapshot, catalog] = await Promise.all([readAdminOperations(actorId), getConfirmedPublishedCatalog("operations")]);
    const publishedCourses = catalog?.source === "supabase" ? catalog.courses.map((course) => ({
      ...course,
      // Keep the raw DB proof on the server. Only the effective precondition
      // and the same identifiers the operator already sees cross this boundary.
      catalogBinding: course.catalogBinding && {
        learningObjectId: course.catalogBinding.learningObjectId,
        courseEditionId: course.catalogBinding.courseEditionId,
        courseRevisionId: course.catalogBinding.courseRevisionId,
      },
      reviewSourceVersion: getAdminReviewSourceVersion(course),
    })) : null;
    return json({ snapshot, publishedCourses });
  } catch (error) { return operationFailure(error); }
}

export async function POST(request: Request) {
  try {
    const actorId = await authorize();
    if (actorId instanceof Response) return actorId;
    if (!isSameOriginAccountRequest(request)) return failure("origin_mismatch", "동일한 사이트에서 작업을 다시 시도해주세요.", 403);
    // A stale tab can outlive a session switch. The header is only a precondition;
    // authorization and the actor passed to storage always come from the current session.
    if (request.headers.get("X-Openbound-Operator") !== actorId) {
      return failure("operator_changed", "현재 계정으로 콘텐츠 운영을 다시 열어주세요.", 403);
    }
    const requestId = readIdempotencyKey(request);
    if (!requestId) return failure("invalid_command", "유효한 요청 번호가 필요합니다.", 400);
    const body = await readLimitedJson(request);
    if (!body.ok) return body.response;
    const command = validateAdminMetadataCommand(body.value);
    if (!command.ok) return failure(command.code, command.message, 400);
    if (command.value.requestId.toLowerCase() !== requestId.toLowerCase()) {
      return failure("request_conflict", "요청 번호가 일치하지 않습니다.", 409);
    }
    const snapshot = await runAdminMetadataCommand(actorId, command.value, request.headers.get("X-Openbound-Source-Version"));
    return json({ snapshot });
  } catch (error) { return operationFailure(error); }
}
