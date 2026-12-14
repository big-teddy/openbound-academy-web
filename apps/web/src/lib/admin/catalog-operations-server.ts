import "server-only";
import { createHash } from "node:crypto";
import type { Course } from "@/data/catalog";
import { revalidateTag } from "next/cache";
import {
  getInitialCourseMetadata,
  parseAdminOperationsSnapshot,
  validateAdminMetadataCommand,
  type AdminMetadataCommand,
  type AdminOperationsSnapshot,
} from "@/data/admin-operations";
import { getConfirmedPublishedCatalog } from "@/data/catalog-server";
import { createAdminClient } from "@/lib/supabase/admin";
import type { Json } from "@/lib/supabase/database.types";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const ERROR_RESPONSES: Record<string, { status: number; message: string }> = {
  publication_unavailable: { status: 503, message: "게시 목록이 확인될 때까지 읽기 전용입니다. 입력한 내용은 그대로 유지합니다." },
  approval_guard_unavailable: { status: 503, message: "승인본 보호 기능을 확인할 수 없어 콘텐츠 작업을 중지했습니다." },
  forbidden: { status: 403, message: "현재 계정에 이 작업을 수행할 운영 권한이 없습니다." },
  invalid_command: { status: 400, message: "작업 요청을 확인해주세요." },
  invalid_metadata: { status: 400, message: "제목과 분류를 확인해주세요. 게시된 분류만 선택할 수 있습니다." },
  not_found: { status: 404, message: "현재 카탈로그에서 강의 또는 수정 초안을 찾을 수 없습니다." },
  source_changed: { status: 409, message: "공식 원제, 강의 판 또는 목차가 변경되었습니다. 최신 원본과 변경 내용을 다시 확인해주세요." },
  version_conflict: { status: 409, message: "다른 운영 작업이 먼저 반영되었습니다. 입력을 보존하고 최신 버전과 비교해주세요." },
  request_conflict: { status: 409, message: "같은 요청 번호에 다른 내용이 사용되었습니다. 새 요청으로 다시 확인해주세요." },
  invalid_transition: { status: 409, message: "현재 검수 단계에서는 이 작업을 수행할 수 없습니다." },
  no_changes: { status: 409, message: "저장할 새로운 변경 내용이 없습니다." },
  capacity_limit: { status: 409, message: "운영 저장소의 게시 목록 한도에 도달했습니다. 새 콘텐츠를 게시하기 전에 목록 확장이 필요합니다." },
  operations_setup_required: { status: 503, message: "운영 저장소 연결과 권한 설정이 필요합니다. 현재 실제 콘텐츠는 변경되지 않습니다." },
  storage_unavailable: { status: 503, message: "운영 저장소에 연결할 수 없습니다. 입력을 보존하고 잠시 후 다시 시도해주세요." },
};

export class AdminCatalogOperationError extends Error {
  readonly code: string;
  readonly status: number;
  constructor(code: string) {
    const safe = ERROR_RESPONSES[code] ?? ERROR_RESPONSES.storage_unavailable;
    super(safe.message);
    this.name = "AdminCatalogOperationError";
    this.code = Object.hasOwn(ERROR_RESPONSES, code) ? code : "storage_unavailable";
    this.status = safe.status;
  }
}

/** Deliberately not NEXT_PUBLIC: a preview must never enable live mutations. */
export function isAdminMetadataEnabled() {
  return process.env.OPENBOUND_ADMIN_METADATA_ENABLED === "true";
}

function operationClient(actorId: string) {
  if (!UUID.test(actorId)) throw new AdminCatalogOperationError("forbidden");
  if (!isAdminMetadataEnabled()) throw new AdminCatalogOperationError("operations_setup_required");
  const client = createAdminClient();
  if (!client) throw new AdminCatalogOperationError("operations_setup_required");
  return client;
}

function safeDatabaseError(error: { code?: string; message?: string }) {
  if (["PGRST202", "42883", "42P01"].includes(error.code ?? "")) {
    return new AdminCatalogOperationError("operations_setup_required");
  }
  if (error.code === "42501") return new AdminCatalogOperationError("forbidden");
  // Database text is not reflected. Only an exact, fixed error vocabulary is
  // mapped; provider details, table names, keys and SQL never reach the client.
  if (error.message && Object.hasOwn(ERROR_RESPONSES, error.message)) {
    return new AdminCatalogOperationError(error.message);
  }
  return new AdminCatalogOperationError("storage_unavailable");
}

function readSnapshot(value: unknown, actorId: string): AdminOperationsSnapshot {
  const parsed = parseAdminOperationsSnapshot(value);
  if (!parsed.ok || parsed.value.actor.id.toLowerCase() !== actorId.toLowerCase()) {
    throw new AdminCatalogOperationError("storage_unavailable");
  }
  // A legacy snapshot omits evidence even for a valid approval. Do not
  // tell operators to withdraw decisions on an unupgraded database.
  if (!value || typeof value !== "object" || !("approvalGuardVersion" in value) || value.approvalGuardVersion !== 1) {
    throw new AdminCatalogOperationError("approval_guard_unavailable");
  }
  return parsed.value;
}

/** Actor identity comes only from the route's fresh getAdminAccess result. */
export async function readAdminOperations(actorId: string): Promise<AdminOperationsSnapshot> {
  const client = operationClient(actorId);
  try {
    const { data, error } = await client.rpc("read_admin_catalog_metadata", { actor_id: actorId });
    if (error) throw safeDatabaseError(error);
    return readSnapshot(data, actorId);
  } catch (error) {
    if (error instanceof AdminCatalogOperationError) throw error;
    throw new AdminCatalogOperationError("storage_unavailable");
  }
}

function positiveId(value: number | undefined) {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0;
}

// Bind the locked DB source to the effective recordings selected by this build.
// Neither the digest nor a caller-supplied header authorizes a transition.
export function getAdminReviewSourceVersion(course: Course): string | null {
  const binding = course.catalogBinding;
  if (!binding || !binding.reviewBindingDigest || !/^[a-f0-9]{64}$/.test(binding.reviewBindingDigest) ||
      !positiveId(binding.learningObjectId) || !positiveId(binding.courseEditionId) ||
      !positiveId(binding.courseRevisionId) || !course.sourceUrl || !course.edition ||
      !course.syllabus?.length || course.syllabus.some((lesson) =>
        !positiveId(lesson.catalogBinding?.lectureId) || !lesson.catalogBinding?.sourceItemId || !lesson.playback?.sourceUrl)) return null;
  const source = [
    binding.reviewBindingDigest, course.id, course.title, course.sourceUrl, course.edition, course.lessons,
    binding.learningObjectId, binding.courseEditionId, binding.courseRevisionId,
    course.syllabus.map(({ id, title, sourceLabel, kind, catalogBinding, optional, availability, playback }) => [
      id, title, sourceLabel, kind, catalogBinding?.lectureId, catalogBinding?.sourceItemId, Boolean(optional), availability,
      playback.kind, playback.sourceUrl,
      playback.kind === "youtube" ? playback.videoId : playback.kind === "video" ? playback.mediaUrl : playback.reason,
    ]),
  ];
  return createHash("sha256").update(JSON.stringify(source)).digest("hex");
}

export async function runAdminMetadataCommand(
  actorId: string,
  input: AdminMetadataCommand,
  reviewedSource: string | null,
): Promise<AdminOperationsSnapshot> {
  const client = operationClient(actorId);
  const validation = validateAdminMetadataCommand(input);
  if (!validation.ok) throw new AdminCatalogOperationError(validation.code);
  const command = validation.value;
  try {
    // Never accept a browser-provided "before" snapshot or database object ID.
    // Reviewed legacy translations live in code, so the initial baseline must
    // be derived here. The RPC independently rechecks title, revision and role.
    const catalog = await getConfirmedPublishedCatalog("operations");
    if (catalog?.source !== "supabase" || !catalog.courses.length) throw new AdminCatalogOperationError("publication_unavailable");
    const course = catalog.courses.find((row) => row.id === command.courseId);
    if (!course) throw new AdminCatalogOperationError("not_found");
    const objectId = course.catalogBinding?.learningObjectId;
    if (!Number.isSafeInteger(objectId) || !objectId || objectId < 1) {
      throw new AdminCatalogOperationError("operations_setup_required");
    }
    const version = getAdminReviewSourceVersion(course);
    if (!version) throw new AdminCatalogOperationError("publication_unavailable");
    if (course.title !== command.canonicalTitleAtReview || version !== reviewedSource) {
      throw new AdminCatalogOperationError("source_changed");
    }
    const payload: Json = {
      ...command,
      actorId,
      learningObjectId: objectId,
      approvalGuardVersion: 1,
      baselineMetadata: getInitialCourseMetadata(course),
      ...(command.action === "approve" || command.action === "publish"
        ? { sourceDigest: course.catalogBinding?.reviewBindingDigest, sourceVersion: version }
        : {}),
    };
    const { data, error } = await client.rpc("command_admin_catalog_metadata", { request_payload: payload });
    if (error) {
      // An old RPC can reject the protocol key after a successful GET.
      // Check compatibility only on this error; never replay the command.
      if (error.message === "invalid_command") await readAdminOperations(actorId);
      throw safeDatabaseError(error);
    }
    const snapshot = readSnapshot(data, actorId);
    if (command.action === "publish") {
      // Route handlers cannot use updateTag. expire: 0 ensures the next public
      // read blocks for the published data instead of serving a stale version.
      revalidateTag("published-catalog", { expire: 0 });
    }
    return snapshot;
  } catch (error) {
    if (error instanceof AdminCatalogOperationError) throw error;
    throw new AdminCatalogOperationError("storage_unavailable");
  }
}
