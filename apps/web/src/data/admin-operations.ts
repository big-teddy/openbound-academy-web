import type { AcademicStage, CatalogFormat, Course, HomeCatalog, NormalizedCourseLevel, Subject } from "./catalog.ts";
import { getCourseTitlePresentation } from "./course-localization.ts";

export type EditableCourseMetadata = {
  koreanTitle: string;
  subject: Exclude<Subject, "전체">;
  academicStage: AcademicStage;
  normalizedLevel: NormalizedCourseLevel;
  catalogFormat: CatalogFormat;
  lectureSeriesContext: "academic-course" | "public-program" | "unknown";
};
export type MetadataDraftState = "draft" | "in_review" | "approved" | "changes_requested" | "published";
export type AdminMetadataAction = "save" | "submit" | "request_changes" | "approve" | "publish";
export type AdminOperationsActor = { id: string; role: "curator" | "lead_curator" };
export type MetadataDraft = {
  id: string; courseId: string; canonicalTitleAtReview: string; version: number; baseRevision: number;
  state: MetadataDraftState; before: EditableCourseMetadata; after: EditableCourseMetadata;
  reason: string; reviewNote: string; editorId: string; reviewerId: string | null;
  /** Only the exact approval event can supply this. Absent on legacy and preview drafts. */
  approvalSourceVersion?: string;
  createdAt: string; updatedAt: string; publishedAt: string | null;
};
export type PublishedCourseMetadata = {
  courseId: string; canonicalTitleAtReview: string; revision: number;
  metadata: EditableCourseMetadata; publishedAt: string;
};
export type MetadataAuditEvent = {
  id: string; draftId: string; courseId: string; action: AdminMetadataAction; version: number;
  actorId: string; occurredAt: string; note: string; selfReview: boolean;
  before?: EditableCourseMetadata; after?: EditableCourseMetadata;
};
export type AdminOperationsSnapshot = {
  schemaVersion: 1; drafts: MetadataDraft[]; publications: PublishedCourseMetadata[];
  audit: MetadataAuditEvent[]; actor: AdminOperationsActor;
};
export type AdminMetadataCommand = {
  action: AdminMetadataAction; requestId: string; draftId?: string; courseId: string;
  expectedVersion: number; expectedPublishedRevision: number; canonicalTitleAtReview: string;
  metadata?: EditableCourseMetadata; reason?: string; note?: string;
  checks?: { source: boolean; title: boolean; classification: boolean };
};
export type AdminOperationsErrorCode = "invalid_command" | "invalid_metadata" | "invalid_snapshot" | "not_found"
  | "version_conflict" | "source_changed" | "invalid_transition" | "forbidden" | "no_changes"
  | "request_conflict" | "storage_unavailable" | "storage_corrupt" | "capacity_limit";
export type AdminValidation<T> = { ok: true; value: T } | { ok: false; code: AdminOperationsErrorCode; message: string };

export const ADMIN_SUBJECTS = ["컴퓨터과학", "수학", "물리학", "심리학", "철학", "경영학", "경제학", "건축·디자인", "데이터과학"] as const;
export const ADMIN_ACADEMIC_STAGES = ["undergraduate", "graduate", "professional", "public", "unknown"] as const;
export const ADMIN_COURSE_LEVELS = ["introductory", "intermediate", "advanced", "mixed", "unknown"] as const;
export const ADMIN_CATALOG_FORMATS = ["course", "lecture_series", "seminar_series", "special_lecture", "workshop", "conference"] as const;
export const ADMIN_SERIES_CONTEXTS = ["academic-course", "public-program", "unknown"] as const;
export const ADMIN_DRAFT_STATES = ["draft", "in_review", "approved", "changes_requested", "published"] as const;
export const ADMIN_METADATA_ACTIONS = ["save", "submit", "request_changes", "approve", "publish"] as const;
export const ADMIN_DRAFT_STATE_LABELS: Record<MetadataDraftState, string> = {
  draft: "작성 중", in_review: "검토 대기", approved: "게시 승인", changes_requested: "수정 요청", published: "게시 완료",
};
export const ADMIN_ACTION_LABELS: Record<AdminMetadataAction, string> = {
  save: "초안 저장", submit: "검토 요청", request_changes: "수정 요청", approve: "게시 승인", publish: "게시",
};
export const ADMIN_METADATA_FIELD_LABELS: Record<keyof EditableCourseMetadata, string> = {
  koreanTitle: "한국어 표시명", subject: "전공", academicStage: "학업 단계", normalizedLevel: "수준", catalogFormat: "콘텐츠 형식", lectureSeriesContext: "강의 시리즈 용도",
};
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const METADATA_KEYS = Object.keys(ADMIN_METADATA_FIELD_LABELS) as (keyof EditableCourseMetadata)[];
function object(value: unknown): value is Record<string, unknown> { return Boolean(value && typeof value === "object" && !Array.isArray(value)); }
function bounded(value: unknown, max: number, allowEmpty = false): value is string {
  return typeof value === "string" && value === value.trim() && value.length <= max && (allowEmpty || value.length > 0) && !/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/u.test(value);
}
function integer(value: unknown, min = 0): value is number { return Number.isSafeInteger(value) && Number(value) >= min && Number(value) <= 2147483647; }
function member<T extends readonly string[]>(values: T, value: unknown): value is T[number] { return typeof value === "string" && values.includes(value); }
function date(value: unknown): value is string { return typeof value === "string" && Number.isFinite(Date.parse(value)); }
function fail<T>(code: AdminOperationsErrorCode, message: string): AdminValidation<T> { return { ok: false, code, message }; }

export function getInitialCourseMetadata(course: Course): EditableCourseMetadata {
  return {
    koreanTitle: getCourseTitlePresentation(course).title, subject: course.subject,
    academicStage: course.academicStage, normalizedLevel: course.normalizedLevel, catalogFormat: course.catalogFormat,
    lectureSeriesContext: course.lectureSeriesContext ?? (course.catalogFormat === "course" ? "academic-course" : "unknown"),
  };
}

export function validateMetadata(value: unknown): AdminValidation<EditableCourseMetadata> {
  if (!object(value) || Object.keys(value).length !== METADATA_KEYS.length || Object.keys(value).some((key) => !METADATA_KEYS.includes(key as keyof EditableCourseMetadata))) return fail("invalid_metadata", "지원하는 제목·분류 항목만 수정할 수 있습니다.");
  if (!bounded(value.koreanTitle, 160)) return fail("invalid_metadata", "한국어 표시명은 1~160자로 입력해주세요.");
  if (!member(ADMIN_SUBJECTS, value.subject) || !member(ADMIN_ACADEMIC_STAGES, value.academicStage) || !member(ADMIN_COURSE_LEVELS, value.normalizedLevel) || !member(ADMIN_CATALOG_FORMATS, value.catalogFormat) || !member(ADMIN_SERIES_CONTEXTS, value.lectureSeriesContext)) return fail("invalid_metadata", "분류 항목을 목록에서 선택해주세요.");
  return { ok: true, value: {
    koreanTitle: value.koreanTitle, subject: value.subject, academicStage: value.academicStage,
    normalizedLevel: value.normalizedLevel, catalogFormat: value.catalogFormat, lectureSeriesContext: value.lectureSeriesContext,
  } };
}

export function validateAdminMetadataCommand(value: unknown): AdminValidation<AdminMetadataCommand> {
  const keys = ["action", "requestId", "draftId", "courseId", "expectedVersion", "expectedPublishedRevision", "canonicalTitleAtReview", "metadata", "reason", "note", "checks"];
  if (!object(value) || Object.keys(value).some((key) => !keys.includes(key)) || !member(ADMIN_METADATA_ACTIONS, value.action)
    || typeof value.requestId !== "string" || !UUID.test(value.requestId) || !bounded(value.courseId, 160)
    || !integer(value.expectedVersion) || !integer(value.expectedPublishedRevision) || !bounded(value.canonicalTitleAtReview, 500)
    || (value.draftId !== undefined && (typeof value.draftId !== "string" || !UUID.test(value.draftId)))) return fail("invalid_command", "수정 요청 형식이 올바르지 않습니다. 화면을 다시 확인해주세요.");
  if (value.reason !== undefined && !bounded(value.reason, 2000, true)) return fail("invalid_command", "수정 사유는 2,000자 이내로 입력해주세요.");
  if (value.note !== undefined && !bounded(value.note, 2000, true)) return fail("invalid_command", "검수 메모는 2,000자 이내로 입력해주세요.");
  if (value.action === "save" && (!bounded(value.reason, 2000) || value.metadata === undefined)) return fail("invalid_command", "변경 내용과 수정 사유를 입력해주세요.");
  if (value.action !== "save" && !value.draftId) return fail("invalid_command", "먼저 수정 초안을 저장해주세요.");
  if ((value.action === "approve" || value.action === "request_changes") && !bounded(value.note, 2000)) return fail("invalid_command", "검수 결과와 사유를 입력해주세요.");
  if (value.checks !== undefined && (!object(value.checks) || Object.keys(value.checks).length !== 3 || Object.keys(value.checks).some((key) => !["source", "title", "classification"].includes(key)) || [value.checks.source, value.checks.title, value.checks.classification].some((checked) => typeof checked !== "boolean"))) return fail("invalid_command", "검수 확인 항목이 올바르지 않습니다.");
  if (value.action === "approve" && (!object(value.checks) || value.checks.source !== true || value.checks.title !== true || value.checks.classification !== true)) return fail("invalid_command", "공식 출처·제목·분류를 모두 확인한 뒤 승인해주세요.");
  const metadata = value.metadata === undefined ? null : validateMetadata(value.metadata);
  if (metadata && !metadata.ok) return metadata;
  return { ok: true, value: {
    action: value.action, requestId: value.requestId, courseId: value.courseId, expectedVersion: value.expectedVersion,
    expectedPublishedRevision: value.expectedPublishedRevision, canonicalTitleAtReview: value.canonicalTitleAtReview,
    ...(value.draftId ? { draftId: value.draftId as string } : {}), ...(metadata?.ok ? { metadata: metadata.value } : {}),
    ...(value.reason !== undefined ? { reason: value.reason as string } : {}), ...(value.note !== undefined ? { note: value.note as string } : {}),
    ...(value.checks !== undefined ? { checks: value.checks as AdminMetadataCommand["checks"] } : {}),
  } };
}

/** Validation only; a snapshot or its actor must never be used as server authorization. */
export function parseAdminOperationsSnapshot(value: unknown): AdminValidation<AdminOperationsSnapshot> {
  if (!object(value) || value.schemaVersion !== 1 || !Array.isArray(value.drafts) || value.drafts.length > 500 || !Array.isArray(value.publications) || value.publications.length > 500 || !Array.isArray(value.audit) || value.audit.length > 2000
    || !object(value.actor) || !bounded(value.actor.id, 160) || !member(["curator", "lead_curator"] as const, value.actor.role)) return fail("invalid_snapshot", "운영 작업 데이터를 읽을 수 없습니다.");
  const drafts: MetadataDraft[] = [];
  for (const row of value.drafts) {
    if (!object(row) || typeof row.id !== "string" || !UUID.test(row.id) || !bounded(row.courseId, 160) || !bounded(row.canonicalTitleAtReview, 500)
      || !integer(row.version, 1) || !integer(row.baseRevision) || !member(ADMIN_DRAFT_STATES, row.state) || !bounded(row.reason, 2000)
      || (row.approvalSourceVersion != null && (row.state !== "approved" || typeof row.approvalSourceVersion !== "string" || !/^[a-f0-9]{64}$/.test(row.approvalSourceVersion)))
      || !bounded(row.reviewNote, 2000, true) || !bounded(row.editorId, 160) || !(row.reviewerId === null || bounded(row.reviewerId, 160))
      || !date(row.createdAt) || !date(row.updatedAt) || !(row.publishedAt === null || date(row.publishedAt))) return fail("invalid_snapshot", "수정 초안 데이터가 올바르지 않습니다.");
    const before = validateMetadata(row.before); const after = validateMetadata(row.after);
    if (!before.ok || !after.ok) return fail("invalid_snapshot", "수정 초안의 제목·분류가 올바르지 않습니다.");
    drafts.push({
      ...(row.approvalSourceVersion ? { approvalSourceVersion: row.approvalSourceVersion } : {}),
      id: row.id, courseId: row.courseId, canonicalTitleAtReview: row.canonicalTitleAtReview, version: row.version, baseRevision: row.baseRevision, state: row.state, before: before.value, after: after.value, reason: row.reason, reviewNote: row.reviewNote, editorId: row.editorId, reviewerId: row.reviewerId, createdAt: row.createdAt, updatedAt: row.updatedAt, publishedAt: row.publishedAt });
  }
  const publications: PublishedCourseMetadata[] = [];
  for (const row of value.publications) {
    if (!object(row) || !bounded(row.courseId, 160) || !bounded(row.canonicalTitleAtReview, 500) || !integer(row.revision, 1) || !date(row.publishedAt)) return fail("invalid_snapshot", "게시 데이터가 올바르지 않습니다.");
    const metadata = validateMetadata(row.metadata); if (!metadata.ok) return fail("invalid_snapshot", "게시된 제목·분류가 올바르지 않습니다.");
    publications.push({ courseId: row.courseId, canonicalTitleAtReview: row.canonicalTitleAtReview, revision: row.revision, metadata: metadata.value, publishedAt: row.publishedAt });
  }
  const audit: MetadataAuditEvent[] = [];
  for (const row of value.audit) {
    if (!object(row) || typeof row.id !== "string" || !UUID.test(row.id) || typeof row.draftId !== "string" || !UUID.test(row.draftId)
      || !bounded(row.courseId, 160) || !member(ADMIN_METADATA_ACTIONS, row.action) || !integer(row.version, 1) || !bounded(row.actorId, 160)
      || !date(row.occurredAt) || !bounded(row.note, 2000, true) || typeof row.selfReview !== "boolean") return fail("invalid_snapshot", "변경 이력이 올바르지 않습니다.");
    const before = row.before === undefined ? null : validateMetadata(row.before);
    const after = row.after === undefined ? null : validateMetadata(row.after);
    if ((before && !before.ok) || (after && !after.ok) || Boolean(before) !== Boolean(after)) return fail("invalid_snapshot", "변경 이력의 전후 내용이 올바르지 않습니다.");
    audit.push({ id: row.id, draftId: row.draftId, courseId: row.courseId, action: row.action, version: row.version, actorId: row.actorId, occurredAt: row.occurredAt, note: row.note, selfReview: row.selfReview,
      ...(before?.ok && after?.ok ? { before: before.value, after: after.value } : {}),
    });
  }
  if (new Set(drafts.map((row) => row.id)).size !== drafts.length || new Set(publications.map((row) => row.courseId)).size !== publications.length || new Set(audit.map((row) => row.id)).size !== audit.length) return fail("invalid_snapshot", "운영 작업 데이터가 중복되어 있습니다.");
  return { ok: true, value: { schemaVersion: 1, drafts, publications, audit, actor: { id: value.actor.id, role: value.actor.role } } };
}

export const parseSnapshot = parseAdminOperationsSnapshot;
export function createAdminOperationsSnapshot(actor: AdminOperationsActor): AdminOperationsSnapshot { return { schemaVersion: 1, drafts: [], publications: [], audit: [], actor: { ...actor } }; }
export function metadataEquals(left: EditableCourseMetadata, right: EditableCourseMetadata) { return METADATA_KEYS.every((key) => left[key] === right[key]); }
export function getMetadataDiff(before: EditableCourseMetadata, after: EditableCourseMetadata) { return METADATA_KEYS.filter((key) => before[key] !== after[key]).map((field) => ({ field, label: ADMIN_METADATA_FIELD_LABELS[field], before: before[field], after: after[field] })); }
export function getCoursePublication(snapshot: AdminOperationsSnapshot, course: Course) { return snapshot.publications.find((row) => row.courseId === course.id) ?? null; }
export function getCurrentCourseMetadata(snapshot: AdminOperationsSnapshot, course: Course) { const publication = getCoursePublication(snapshot, course); return publication?.canonicalTitleAtReview === course.title ? publication.metadata : getInitialCourseMetadata(course); }
export function getActiveCourseDraft(snapshot: AdminOperationsSnapshot, courseId: string) { return snapshot.drafts.find((row) => row.courseId === courseId && row.state !== "published") ?? null; }

export class AdminOperationsError extends Error {
  readonly code: AdminOperationsErrorCode;
  constructor(code: AdminOperationsErrorCode, message: string) { super(message); this.name = "AdminOperationsError"; this.code = code; }
}
function reject(code: AdminOperationsErrorCode, message: string): never { throw new AdminOperationsError(code, message); }

/** Pure preview transition engine. Live authorization and persistence belong to the server. */
export function executeAdminMetadataCommand(catalog: HomeCatalog, snapshot: AdminOperationsSnapshot, input: unknown, now = new Date().toISOString()): AdminOperationsSnapshot {
  const validation = validateAdminMetadataCommand(input); if (!validation.ok) return reject(validation.code, validation.message);
  const command = validation.value;
  if (!date(now)) return reject("invalid_command", "작업 시각을 확인할 수 없습니다.");
  const course = catalog.courses.find((row) => row.id === command.courseId);
  if (!course) return reject("not_found", "현재 카탈로그에서 강의를 찾을 수 없습니다.");
  if (course.title !== command.canonicalTitleAtReview) return reject("source_changed", "공식 원제가 바뀌었습니다. 최신 원본을 확인하고 새 초안을 작성해주세요.");
  const publication = getCoursePublication(snapshot, course);
  const publishedRevision = publication?.revision ?? 0;
  if (command.expectedPublishedRevision !== publishedRevision) return reject("version_conflict", "다른 변경이 먼저 게시되었습니다. 입력을 보존했으니 최신 게시본과 비교해주세요.");
  const existing = command.draftId ? snapshot.drafts.find((row) => row.id === command.draftId && row.courseId === course.id) : null;
  if (command.draftId && !existing) return reject("not_found", "수정 초안을 찾을 수 없습니다.");
  if ((existing?.version ?? 0) !== command.expectedVersion) return reject("version_conflict", "다른 작업이 먼저 저장되었습니다. 입력을 보존했으니 최신 초안을 확인해주세요.");
  if (existing && existing.baseRevision !== publishedRevision) return reject("version_conflict", "초안의 기준 게시본이 바뀌었습니다. 최신 내용을 확인해주세요.");
  const sourceChanged = existing ? existing.canonicalTitleAtReview !== course.title : Boolean(publication && publication.canonicalTitleAtReview !== course.title);
  if (sourceChanged && command.action !== "save") return reject("source_changed", "공식 원제가 변경되었습니다. 최신 원본 기준으로 다시 작성한 뒤 검수를 요청해주세요.");
  const lead = snapshot.actor.role === "lead_curator";
  if (["approve", "request_changes", "publish"].includes(command.action) && !lead) return reject("forbidden", "검수·게시 권한이 있는 운영자가 처리해야 합니다.");
  let draft: MetadataDraft;
  if (command.action === "save") {
    if (existing && !["draft", "changes_requested"].includes(existing.state) && !sourceChanged) return reject("invalid_transition", "검토 중이거나 승인된 초안은 바로 수정할 수 없습니다.");
    if (existing?.state === "published") return reject("invalid_transition", "게시 이력은 수정하지 않습니다. 새 수정본을 작성해주세요.");
    if (!existing && getActiveCourseDraft(snapshot, course.id)) return reject("version_conflict", "진행 중인 수정 초안이 있습니다. 기존 초안을 열어주세요.");
    const metadata = command.metadata!;
    const before = sourceChanged ? getInitialCourseMetadata(course) : existing?.before ?? getCurrentCourseMetadata(snapshot, course);
    if (!sourceChanged && metadataEquals(before, metadata)) return reject("no_changes", "현재 게시본과 다른 변경 내용을 입력해주세요.");
    if (existing && !sourceChanged && metadataEquals(existing.after, metadata) && existing.reason === command.reason) return reject("no_changes", "이미 같은 변경 내용이 저장되어 있습니다.");
    draft = { id: existing?.id ?? command.requestId, courseId: course.id, canonicalTitleAtReview: course.title,
      version: (existing?.version ?? 0) + 1, baseRevision: publishedRevision, state: "draft", before: { ...before }, after: { ...metadata },
      reason: command.reason!, reviewNote: "", editorId: snapshot.actor.id, reviewerId: null,
      createdAt: existing?.createdAt ?? now, updatedAt: now, publishedAt: null };
  } else {
    if (!existing) return reject("not_found", "먼저 수정 초안을 저장해주세요.");
    if (command.action === "submit" && existing.state !== "draft") return reject("invalid_transition", "작성 중인 초안만 검토 요청할 수 있습니다.");
    if (command.action === "approve" && existing.state !== "in_review") return reject("invalid_transition", "검토 대기 중인 초안만 승인할 수 있습니다.");
    if (command.action === "request_changes" && !["in_review", "approved"].includes(existing.state)) return reject("invalid_transition", "검토 대기 또는 승인된 초안에 수정을 요청할 수 있습니다.");
    if (command.action === "publish" && existing.state !== "approved") return reject("invalid_transition", "승인된 수정본만 게시할 수 있습니다.");
    const state = command.action === "submit" ? "in_review" : command.action === "approve" ? "approved" : command.action === "request_changes" ? "changes_requested" : "published";
    draft = { ...existing, version: existing.version + 1, state, updatedAt: now,
      ...(command.action === "approve" || command.action === "request_changes" ? { reviewerId: snapshot.actor.id, reviewNote: command.note! } : {}),
      ...(command.action === "publish" ? { publishedAt: now } : {}) };
  }
  const selfReview = ["approve", "request_changes", "publish"].includes(command.action) && draft.editorId === snapshot.actor.id;
  const event: MetadataAuditEvent = { id: command.requestId, draftId: draft.id, courseId: course.id, action: command.action, version: draft.version, actorId: snapshot.actor.id, occurredAt: now, note: command.note ?? command.reason ?? "", selfReview,
    before: { ...(existing?.after ?? getCurrentCourseMetadata(snapshot, course)) },
    after: { ...draft.after },
  };
  const publications = command.action === "publish" ? [...snapshot.publications.filter((row) => row.courseId !== course.id), { courseId: course.id, canonicalTitleAtReview: course.title, revision: publishedRevision + 1, metadata: { ...draft.after }, publishedAt: now }] : snapshot.publications;
  return { ...snapshot, drafts: [...snapshot.drafts.filter((row) => row.id !== draft.id), draft], publications, audit: [...snapshot.audit, event] };
}
