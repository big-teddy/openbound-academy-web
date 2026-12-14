"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import { adminWorkspaceHref, readAdminWorkspaceLocation, type AdminWorkspaceLocation } from "@/data/admin-workspace-navigation";
import type { Course, HomeCatalog } from "@/data/catalog";
import {
  ADMIN_ACTION_LABELS, ADMIN_DRAFT_STATE_LABELS, createAdminOperationsSnapshot, getActiveCourseDraft,
  getCoursePublication, getCurrentCourseMetadata, getInitialCourseMetadata, metadataEquals, parseAdminOperationsSnapshot,
  type AdminMetadataCommand, type AdminMetadataAction, type AdminOperationsSnapshot, type EditableCourseMetadata, type MetadataDraft,
} from "@/data/admin-operations";
import type { AdminViewer } from "@/lib/auth/admin-access";
import { ADMIN_PREVIEW_ACTOR, ADMIN_PREVIEW_OPERATIONS_KEY, readPreviewOperations, savePreviewOperationsCommand } from "@/lib/admin/preview-operations-store";
import { EarlierEdit, OperationsEditor, type OperationsEditorBuffer } from "./operations-editor";
import { EMPTY_OPERATIONS_REVIEW, OperationsReview, type OperationsReviewBuffer } from "./operations-review";
import { OperationsDiff, OperationsStatus, operationTime } from "./operations-common";
import { AdminFrame } from "./admin-frame";
import type { OutlineRehearsal } from "@/data/admin-outline-rehearsal";
import { describeAdminSourceChange, type AdminSourceChange } from "@/data/admin-course-impact";
import { OperationsCourseImpact } from "./operations-course-impact";

type OperationsView = "dashboard" | "catalog" | "review" | "history";
type LoadState = "loading" | "ready" | "unavailable";
const VIEWS: { id: OperationsView; label: string }[] = [
  { id: "dashboard", label: "대시보드" }, { id: "catalog", label: "강의 편집" },
  { id: "review", label: "검수·게시" }, { id: "history", label: "변경 이력" },
];
const COURSE_TEXT = new Intl.Collator("ko");
// A deadline is an unknown result, not a cancellation by the operator.
// Keep the lifecycle controller independent so timeouts reach recovery UI.
const requestSignal = (controller: AbortController) => AbortSignal.any([controller.signal, AbortSignal.timeout(15_000)]);
type ReviewInput = OperationsReviewBuffer & {
  courseId: string; draftTitle: string; version: number; field: "검수 메모" | "승인 철회 사유";
};
type ReviewInputs = Record<string, ReviewInput>;
const clearPublicationConfirmations = (buffers: ReviewInputs): ReviewInputs =>
  Object.fromEntries(Object.entries(buffers).map(([id, value]) => [id, { ...value, publishConfirmed: false }]));

function noteKey(draft: MetadataDraft) { return approvalKey(draft.id, draft.version); }

function updateReviewInput(inputs: ReviewInputs, draft: MetadataDraft, change: Partial<OperationsReviewBuffer>): ReviewInputs {
  const key = noteKey(draft);
  return { ...inputs, [key]: {
    ...(inputs[key] ?? EMPTY_OPERATIONS_REVIEW), ...change,
    courseId: draft.courseId, draftTitle: draft.after.koreanTitle, version: draft.version,
    field: draft.state === "approved" ? "승인 철회 사유" : "검수 메모",
  } };
}

function withoutReviewInput(inputs: ReviewInputs, key: string): ReviewInputs {
  if (!inputs[key]) return inputs;
  const next = { ...inputs };
  delete next[key];
  return next;
}

// Keep an edit with the draft AND the public revision it was based on.
type EditorInput = OperationsEditorBuffer & { courseId: string; courseTitle: string };
function editKey(input: Pick<EditorInput, "courseId" | "canonicalTitleAtReview" | "draftId" | "expectedVersion" | "expectedPublishedRevision">) {
  return JSON.stringify([input.courseId, input.canonicalTitleAtReview, input.draftId, input.expectedVersion, input.expectedPublishedRevision]);
}
function editorBuffer(snapshot: AdminOperationsSnapshot, course: Course): EditorInput {
  const draft = getActiveCourseDraft(snapshot, course.id);
  return {
    courseId: course.id, courseTitle: getCurrentCourseMetadata(snapshot, course).koreanTitle,
    metadata: { ...(draft?.after ?? getCurrentCourseMetadata(snapshot, course)) }, reason: draft?.reason ?? "",
    canonicalTitleAtReview: course.title,
    ...(draft ? { draftId: draft.id } : {}), expectedVersion: draft?.version ?? 0,
    expectedPublishedRevision: getCoursePublication(snapshot, course)?.revision ?? 0,
  };
}
function bufferIsDirty(buffer: OperationsEditorBuffer, snapshot: AdminOperationsSnapshot, course: Course) {
  const draft = getActiveCourseDraft(snapshot, course.id);
  return buffer.sourceRebased === true || !metadataEquals(buffer.metadata, draft?.after ?? getCurrentCourseMetadata(snapshot, course)) || buffer.reason !== (draft?.reason ?? "");
}
class OperationsAccessError extends Error {}
class ApprovalGuardError extends Error {
  constructor() { super("승인본 보호 기능을 확인할 수 없어 저장·검수·게시를 중지했습니다. 운영 담당자가 업데이트를 확인한 뒤 최신 작업을 다시 불러오세요."); }
}
const operatorChanged = "운영 계정이 바뀌었습니다. 이 화면을 닫고 현재 계정으로 콘텐츠 운영을 다시 열어주세요.";

function checkAccess(status: number, code: unknown) {
  if (code === "operator_changed") throw new OperationsAccessError(operatorChanged);
  if (status === 401) throw new OperationsAccessError("관리자 로그인이 만료되었습니다. 다시 로그인한 뒤 작업을 불러와주세요.");
  if (status === 403) throw new OperationsAccessError("운영 계정 또는 권한이 달라져 작업 내용을 닫았습니다. 현재 계정으로 콘텐츠 운영을 다시 열어주세요.");
  if (status === 503 && code === "approval_guard_unavailable") throw new ApprovalGuardError();
  if (code === "authentication_unavailable" || code === "operations_setup_required") {
    throw new OperationsAccessError("운영 권한을 확인할 수 없어 작업 내용을 닫았습니다. 잠시 후 다시 불러와주세요.");
  }
}

function checkResponseAccess(response: Response) {
  // A denied request or sign-in redirect must close the old workspace even
  // when its body is not JSON or never finishes arriving.
  if (response.redirected || response.type === "opaqueredirect") {
    throw new OperationsAccessError("로그인 상태를 확인할 수 없어 작업 내용을 닫았습니다. 계정을 확인한 뒤 다시 열어주세요.");
  }
  checkAccess(response.status, undefined);
}

function snapshotFromResponse(value: unknown, operatorId: string): AdminOperationsSnapshot {
  const record = value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
  const parsed = parseAdminOperationsSnapshot(record?.snapshot);
  if (!parsed.ok) throw new Error("Invalid operations snapshot");
  if (parsed.value.actor.id !== operatorId) throw new OperationsAccessError(operatorChanged);
  return parsed.value;
}

// A retry returns the current snapshot, not necessarily the originally written version.
// Never claim approval or publication from a stale 200 (or an unrelated transition).
function confirmedTransition(snapshot: AdminOperationsSnapshot, command: AdminMetadataCommand, sourceVersion: string | undefined) {
  const version = command.expectedVersion + 1;
  const state = { submit: "in_review", approve: "approved", request_changes: "changes_requested", publish: "published", save: "draft" }[command.action];
  const draft = snapshot.drafts.find((row) => row.courseId === command.courseId && row.version === version &&
    row.baseRevision === command.expectedPublishedRevision && row.state === state && row.canonicalTitleAtReview === command.canonicalTitleAtReview &&
    (!command.draftId || row.id === command.draftId));
  if (!draft || !snapshot.audit.some((event) => event.draftId === draft.id && event.courseId === draft.courseId &&
    event.actorId === snapshot.actor.id && event.version === version && event.action === command.action)) return null;
  if ((command.action === "approve" || command.action === "request_changes") &&
      (draft.reviewerId !== snapshot.actor.id || draft.reviewNote !== command.note)) return null;
  if (command.action === "save" && (!command.metadata || draft.editorId !== snapshot.actor.id ||
      !metadataEquals(command.metadata, draft.after) || draft.reason !== command.reason)) return null;
  if (command.action === "approve" && (!sourceVersion || draft.approvalSourceVersion !== sourceVersion)) return null;
  if (command.action === "publish" && !snapshot.publications.some((row) => row.courseId === draft.courseId &&
    row.revision === draft.baseRevision + 1 && metadataEquals(row.metadata, draft.after))) return null;
  return draft;
}

// A lost save response can leave an editor based on version 0 even though
// the server has already assigned a real draft ID. Advance only the matching
// local edit, without discarding anything typed while the response was lost.
function reconcileSavedInput(
  buffers: Record<string, EditorInput>, command: AdminMetadataCommand, saved: MetadataDraft,
) {
  const key = editKey(command);
  const input = buffers[key];
  if (!input || input.draftId !== command.draftId || input.expectedVersion !== command.expectedVersion ||
      input.expectedPublishedRevision !== saved.baseRevision || input.canonicalTitleAtReview !== saved.canonicalTitleAtReview) return buffers;
  const next = { ...buffers };
  const normalized = { ...input.metadata, koreanTitle: input.metadata.koreanTitle.trim() };
  delete next[key];
  if (!metadataEquals(normalized, saved.after) || input.reason.trim() !== saved.reason) {
    const updated = { ...input, draftId: saved.id, expectedVersion: saved.version, sourceRebased: false };
    next[editKey(updated)] = updated;
  }
  return next;
}

type AdminOperationsDashboardProps =
  | { catalog: HomeCatalog; user: AdminViewer; mode: "preview"; rehearsals?: OutlineRehearsal[] }
  | { user: AdminViewer; mode: "live" };
type ReviewedCourse = Course & { reviewSourceVersion: string };
type Publication = {
  state: "checking" | "available" | "unavailable" | "empty";
  courses: ReviewedCourse[];
  change?: AdminSourceChange;
  superseded?: ReadonlySet<string>;
};
const approvalKey = (id: string, version: number) => `${id}:${version}`;

function refreshPublication(previous: Publication, courses: ReviewedCourse[] | null,
  drafts: MetadataDraft[], pendingId?: string): Publication {
  if (!courses) return { ...previous, state: "unavailable" };
  const prior = new Map(previous.courses.map((course) => [course.id, course]));
  const current = new Map(courses.map((course) => [course.id, course]));
  // Scope the hold to an exact approved revision, not an entire course.
  // Only the existing explicit withdrawal/re-review workflow changes a draft.
  const superseded = new Set<string>();
  for (const draft of drafts) {
    if (draft.state !== "approved") continue;
    const key = approvalKey(draft.id, draft.version);
    // Another operator may already have withdrawn and re-approved this
    // draft against the new source. Never compare that approval to our old tab.
    const source = current.get(draft.courseId);
    if (previous.superseded?.has(key) ||
        (source && draft.approvalSourceVersion !== source.reviewSourceVersion)) {
      superseded.add(key);
    }
  }
  const before = pendingId ? prior.get(pendingId) : null;
  const after = pendingId ? current.get(pendingId) : null;
  const change = before && after && before.reviewSourceVersion !== after.reviewSourceVersion
    ? describeAdminSourceChange(before, after) : null;
  return { state: courses.length ? "available" : "empty", courses, change, superseded };
}

function hasReviewSources(value: unknown): value is ReviewedCourse[] {
  if (!Array.isArray(value)) return false;
  const ids = new Set<string>();
  for (const course of value) {
    if (!course || typeof course.id !== "string" || !course.id || ids.has(course.id) ||
        typeof course.title !== "string" || !Array.isArray(course.syllabus) || !course.syllabus.length ||
        !Number.isSafeInteger(course.catalogBinding?.learningObjectId) ||
        course.catalogBinding.learningObjectId < 1 || typeof course.reviewSourceVersion !== "string" ||
        !/^[a-f0-9]{64}$/.test(course.reviewSourceVersion)) return false;
    ids.add(course.id);
  }
  return true;
}

export function AdminOperationsDashboard(props: AdminOperationsDashboardProps) {
  return <AdminOperationsWorkspace key={`${props.mode}:${props.user.id}`} {...props} />;
}
function AdminOperationsWorkspace(props: AdminOperationsDashboardProps) {
  const { user, mode } = props;
  const [publication, setPublication] = useState<Publication>({ state: "checking", courses: [] });
  const courses = props.mode === "preview" ? props.catalog.courses : publication.courses;
  const searchParams = useSearchParams();
  const location = readAdminWorkspaceLocation(searchParams.toString(), courses.map((item) => item.id));
  const { view, courseId: selectedCourseId, draftId: selectedDraftId } = location;
  const [snapshot, setSnapshot] = useState(() => createAdminOperationsSnapshot(mode === "preview" ? ADMIN_PREVIEW_ACTOR : { id: user.id, role: "curator" }));
  const [loadState, setLoadState] = useState<LoadState>("loading");
  const [message, setMessage] = useState<{ kind: "error" | "success" | "info"; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const [query, setQuery] = useState("");
  const [reviewFilter, setReviewFilter] = useState("all");
  const [buffers, setBuffers] = useState<Record<string, EditorInput>>({});
  const [reviewBuffers, setReviewBuffers] = useState<ReviewInputs>({});
  const [resetCourseId, setResetCourseId] = useState<string | null>(null);
  const identity = `${mode}:${user.id}`;
  const mountedRef = useRef(false);
  const loadEpoch = useRef(0);
  const loadAbort = useRef<AbortController | null>(null);
  const commandAbort = useRef<AbortController | null>(null);
  const retryCommand = useRef<{ rejected?: boolean; fingerprint: string; sourceVersion: string | undefined; command: AdminMetadataCommand } | null>(null);
  const ready = loadState === "ready";
  const writable = ready && (mode === "preview" || publication.state === "available");
  const accessPending = mode === "live" && !ready && publication.state === "checking";
  const retryPublicationRef = useRef<HTMLButtonElement>(null);
  const activeTabRef = useRef<HTMLButtonElement>(null);
  const requestedEditorFocusRef = useRef<{ courseId: string; from: HTMLButtonElement } | null>(null);
  const lead = snapshot.actor.role === "lead_curator";
  const retryWorkRef = useRef<HTMLButtonElement>(null);
  const restoreErrorFocus = useRef(false);
  const recheckFocus = useRef<string | null>(null);
  const resultFocus = useRef<Pick<AdminMetadataCommand, "action" | "courseId" | "draftId"> | null>(null);
  const revokeAccess = useCallback((error: OperationsAccessError) => {
    retryCommand.current = null;
    requestedEditorFocusRef.current = null;
    resultFocus.current = null;
    setSnapshot(createAdminOperationsSnapshot({ id: user.id, role: "curator" }));
    setPublication({ state: "checking", courses: [] });
    setBuffers({}); setReviewBuffers({}); setResetCourseId(null);
    setQuery(""); setReviewFilter("all");
    setLoadState("unavailable");
    setMessage({ kind: "error", text: error.message });
  }, [user.id]);

  useEffect(() => {
    if (!restoreErrorFocus.current || busy || message?.kind !== "error") return;
    restoreErrorFocus.current = false;
    // A disabled/removed submit button yields focus to the document. Respect an operator who moved on.
    if (document.activeElement === document.body) retryWorkRef.current?.focus();
  }, [busy, message]);

  const load = useCallback(async (reviewedCourseId?: string) => {
    const expectedIdentity = `${mode}:${user.id}`;
    const epoch = ++loadEpoch.current;
    loadAbort.current?.abort();
    const controller = new AbortController(); loadAbort.current = controller;
    setLoadState("loading");
    try {
      let loaded: AdminOperationsSnapshot;
      let published: ReviewedCourse[] | null = null;
      if (mode === "preview") {
        const local = readPreviewOperations();
        if (local.status !== "ready") throw new Error(local.message ?? "미리보기 저장소를 확인할 수 없습니다.");
        loaded = local.snapshot;
      } else {
        const response = await fetch("/api/admin/catalog", {
          credentials: "same-origin", cache: "no-store", redirect: "manual", signal: requestSignal(controller),
          headers: { "X-Openbound-Operator": user.id },
        });
        checkResponseAccess(response);
        if (!response.ok) {
          const data = await response.json().catch(() => null);
          checkAccess(response.status, data?.code);
          throw new Error("Cannot read operations");
        }
        const payload = await response.json();
        loaded = snapshotFromResponse(payload, user.id);
        if (hasReviewSources(payload.publishedCourses)) published = payload.publishedCourses;
      }
      if (!mountedRef.current || identity !== expectedIdentity || epoch !== loadEpoch.current) return;
      if (mode === "live") {
        if (published?.length && retryPublicationRef.current && document.activeElement === retryPublicationRef.current) activeTabRef.current?.focus();
        if (retryWorkRef.current && document.activeElement === retryWorkRef.current) activeTabRef.current?.focus();
        // Retain the reviewer’s note, never the decisions made against a prior version.
        setReviewBuffers((previous) => Object.fromEntries(Object.entries(previous)
          .map(([key, value]) => [key, { ...value, ...EMPTY_OPERATIONS_REVIEW, note: value.note }])));
        setResetCourseId(null);
        const pendingId = retryCommand.current?.command.courseId ?? reviewedCourseId;
        setPublication((previous) => refreshPublication(previous, published, loaded.drafts, pendingId));
      }
      setSnapshot(loaded); setLoadState("ready");
      if (retryCommand.current?.rejected) retryCommand.current = null;
      const pending = retryCommand.current?.command;
      const confirmed = mode === "live" && pending ? confirmedTransition(loaded, pending, retryCommand.current?.sourceVersion) : null;
      if (pending && confirmed) {
        retryCommand.current = null;
        if (pending.action === "save") setBuffers((previous) => reconcileSavedInput(previous, pending, confirmed));
        else setReviewBuffers((previous) => withoutReviewInput(previous, approvalKey(confirmed.id, pending.expectedVersion)));
        setMessage({ kind: "success", text: `변경 이력에서 ‘${ADMIN_ACTION_LABELS[pending.action]}’ 처리를 확인했습니다. 요청을 다시 보내지 않았습니다.` });
      } else {
        setMessage((current) => current?.kind === "error" ? null : current);
      }
    } catch (error) {
      if (controller.signal.aborted || !mountedRef.current || identity !== expectedIdentity || epoch !== loadEpoch.current) return;
      if (error instanceof OperationsAccessError) { revokeAccess(error); return; }
      setReviewBuffers(clearPublicationConfirmations); setResetCourseId(null);
      setLoadState("unavailable");
      setMessage({ kind: "error", text: error instanceof ApprovalGuardError || (mode === "preview" && error instanceof Error) ? error.message
        : "최신 작업을 확인할 수 없습니다. 저장·검수·게시를 중지했습니다. 잠시 후 다시 불러와주세요." });
    }
  }, [identity, mode, revokeAccess, user.id]);

  useEffect(() => {
    mountedRef.current = true;
    // The next setup can reuse mountedRef before a discarded setup's microtask.
    let cancelled = false;
    queueMicrotask(() => { if (!cancelled) void load(); });
    return () => { cancelled = true; mountedRef.current = false; loadAbort.current?.abort(); commandAbort.current?.abort(); };
  }, [load]);

  useEffect(() => {
    if (mode !== "preview") return;
    const changed = (event: StorageEvent) => {
      if (event.key !== ADMIN_PREVIEW_OPERATIONS_KEY || busyRef.current) return;
      setMessage({ kind: "info", text: "다른 탭의 작업을 불러왔습니다. 저장하지 않은 입력은 유지합니다." });
      void load();
    };
    window.addEventListener("storage", changed); return () => window.removeEventListener("storage", changed);
  }, [load, mode]);

  const editedCourses: string[] = [];
  const heldEdits: { key: string; input: EditorInput; latest: EditorInput | null }[] = [];
  for (const [key, input] of Object.entries(buffers)) {
    const target = courses.find((item) => item.id === input.courseId);
    const latest = target ? editorBuffer(snapshot, target) : null;
    if (!latest || editKey(latest) !== key) {
      heldEdits.push({ key, input, latest });
    } else if (target && bufferIsDirty(input, snapshot, target)) {
      editedCourses.push(input.courseId);
    }
  }
  // The same draft ID moves through approval and withdrawal. Never put
  // a note from an earlier step in the next step's actionable textarea.
  const openReviews = new Set(snapshot.drafts.filter((d) => d.state === "in_review" || d.state === "approved").map(noteKey));
  const localNotes = Object.entries(reviewBuffers).filter(([, buffer]) => buffer.note.trim());
  const earlierNotes = localNotes.filter(([key]) => !openReviews.has(key));
  const currentDirtyCount = new Set([...editedCourses, ...localNotes.filter(([key]) => openReviews.has(key)).map(([, buffer]) => buffer.courseId)]).size;
  const dirtyCount = currentDirtyCount + earlierNotes.length + heldEdits.length;
  useEffect(() => {
    if (!dirtyCount) return;
    const preventLoss = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ""; };
    window.addEventListener("beforeunload", preventLoss); return () => window.removeEventListener("beforeunload", preventLoss);
  }, [dirtyCount]);

  useEffect(() => {
    const invalidateConfirmation = () => { setReviewBuffers(clearPublicationConfirmations); setResetCourseId(null); };
    window.addEventListener("popstate", invalidateConfirmation);
    return () => window.removeEventListener("popstate", invalidateConfirmation);
  }, []);

  function writeLocation(next: Partial<AdminWorkspaceLocation>) {
    if (message?.kind === "info") setMessage(null);
    setResetCourseId(null);
    setReviewBuffers(clearPublicationConfirmations);
    window.history.pushState(null, "", adminWorkspaceHref(mode, { ...location, ...next }));
  }
  function focusViewTab(next: OperationsView) {
    document.getElementById(`admin-ops-tab-${next}`)?.focus();
  }
  function navigate(next: OperationsView) {
    if (busyRef.current || next === view) return;
    focusViewTab(next);
    writeLocation({ view: next });
  }
  function openEditor(courseId: string) {
    if (busyRef.current) return;
    if (view !== "catalog") focusViewTab("catalog");
    writeLocation({ view: "catalog", courseId });
  }
  function openReview(draft: MetadataDraft) {
    if (busyRef.current) return;
    if (view !== "review") focusViewTab("review");
    setReviewFilter(view === "review" ? visibleReviewFilter : "all");
    writeLocation({ view: "review", courseId: draft.courseId, draftId: draft.id });
  }
  function updateEditor(course: Course, input: EditorInput) {
    const key = editKey(input);
    const dirty = bufferIsDirty(input, snapshot, course);
    setBuffers((previous) => {
      if (dirty) return { ...previous, [key]: input };
      // Returning to the saved values removes the local copy. A later
      // version must not turn it back into an unsaved conflict.
      const next = { ...previous };
      delete next[key];
      return next;
    });
  }
  function resetInput(course: Course) {
    if (!writable || busyRef.current) return;
    setBuffers((previous) => { const next = { ...previous }; delete next[editKey(editorBuffer(snapshot,course))]; return next; });
    setResetCourseId(null);
    setMessage({ kind: "info", text: "현재 과정의 입력을 마지막 저장 상태로 되돌렸습니다. 저장한 초안·검수·게시 이력은 변경하지 않았습니다." });
  }
  const sourceVersions = new Map(publication.courses.map((item) => [item.id, item.reviewSourceVersion]));
  function reviewedVersion(courseId: string) {
    return sourceVersions.get(courseId);
  }
  function commandFor(value: Omit<AdminMetadataCommand, "requestId">): AdminMetadataCommand {
    const sourceVersion = reviewedVersion(value.courseId);
    const fingerprint = JSON.stringify([value, sourceVersion]);
    if (retryCommand.current?.fingerprint === fingerprint) return retryCommand.current.command;
    if (!globalThis.crypto?.randomUUID) throw new Error("안전한 요청 번호를 생성할 수 없어 저장을 시작하지 않았습니다.");
    const command = { ...value, requestId: crypto.randomUUID() };
    retryCommand.current = { fingerprint, sourceVersion, command }; return command;
  }
  async function execute(command: AdminMetadataCommand) {
    if (busyRef.current || !writable) return;
    busyRef.current = true; setBusy(true); setMessage(null); loadEpoch.current++; loadAbort.current?.abort();
    const expectedIdentity = identity;
    const controller = new AbortController(); commandAbort.current = controller;
    try {
      let updated: AdminOperationsSnapshot;
      if (props.mode === "preview") updated = await savePreviewOperationsCommand(props.catalog, command);
      else {
        const version = reviewedVersion(command.courseId);
        if (!version) {
          setPublication((previous) => ({ ...previous, state: "unavailable" }));
          setReviewBuffers(clearPublicationConfirmations);
          return;
        }
        const response = await fetch("/api/admin/catalog", {
          method: "POST", credentials: "same-origin", cache: "no-store", redirect: "manual", signal: requestSignal(controller),
          headers: {
            "Content-Type": "application/json", "Idempotency-Key": command.requestId,
            "X-Openbound-Operator": user.id, "X-Openbound-Source-Version": version,
          },
          body: JSON.stringify(command),
        });
        checkResponseAccess(response);
        if (!response.ok) {
          const data = await response.json().catch(() => null);
          if (!mountedRef.current || controller.signal.aborted) return;
          checkAccess(response.status, data?.code);
          if (response.status === 503 && data?.code === "publication_unavailable") {
            setPublication((previous) => ({ ...previous, state: "unavailable" }));
            setReviewBuffers(clearPublicationConfirmations); setResetCourseId(null);
            return;
          }
          if (response.status === 409 || response.status === 404) {
            if (command.action === "publish" && command.draftId && (data?.code === "source_changed" || response.status === 404)) {
              const key = approvalKey(command.draftId, command.expectedVersion);
              setPublication((previous) => ({ ...previous, superseded: new Set(previous.superseded).add(key) }));
            }
            if (retryCommand.current) retryCommand.current.rejected = true;
            setLoadState("unavailable"); setReviewBuffers(clearPublicationConfirmations); setResetCourseId(null);
            restoreErrorFocus.current = true;
            setMessage({ kind: "error", text: data?.code === "source_changed"
              ? "공식 원제, 개설 시기, 목차 또는 영상이 바뀌었습니다. 입력은 유지했습니다. 최신 강의를 다시 확인해주세요."
              : "현재 수정본에 이 작업을 적용할 수 없습니다. 최신 작업을 불러와 변경 이력과 비교해주세요." });
            return;
          }
          if (command.action === "save" && response.status === 400) {
            setMessage({ kind: "error", text: "초안을 저장하지 못했습니다. 제목과 분류, 수정 사유를 확인해주세요." });
            return;
          }
          throw new Error("Unconfirmed operation");
        }
        updated = snapshotFromResponse(await response.json(), user.id);
        if (!confirmedTransition(updated, command, version)) throw new Error("Unconfirmed transition");
      }
      if (!mountedRef.current || identity !== expectedIdentity || controller.signal.aborted) return;
      resultFocus.current = { action: command.action, courseId: command.courseId, draftId: command.draftId };
      setSnapshot(updated); retryCommand.current = null;
      setBuffers((previous) => { const next = { ...previous }; delete next[editKey(command)]; return next; });
      if (command.draftId) setReviewBuffers((previous) => withoutReviewInput(previous, approvalKey(command.draftId!, command.expectedVersion)));
      const currentDraft = updated.drafts.find((draft) => draft.courseId === command.courseId && (draft.id === command.draftId || draft.id === command.requestId));
      setMessage({ kind: "success", text: command.action === "publish" ? mode === "preview" ? "미리보기 게시본에 반영했습니다. 실제 공개 사이트는 변경되지 않았습니다." : "공개 카탈로그에 변경을 게시했습니다." : `${ADMIN_ACTION_LABELS[command.action]}을 완료했습니다.${mode === "preview" ? " 이 브라우저의 미리보기 데이터에만 저장됩니다." : ""}` });
      if (command.action === "submit" && currentDraft) { setReviewFilter("all"); writeLocation({ view: "review", courseId: command.courseId, draftId: currentDraft.id }); }
    } catch (error) {
      if (!mountedRef.current || identity !== expectedIdentity || controller.signal.aborted) return;
      if (mode === "preview") {
        setMessage({ kind: "error", text: error instanceof Error ? error.message : "작업을 완료하지 못했습니다. 입력을 유지했습니다." });
        return;
      }
      restoreErrorFocus.current = true;
      if (error instanceof OperationsAccessError) { revokeAccess(error); return; }
      if (error instanceof ApprovalGuardError) {
        setLoadState("unavailable"); setReviewBuffers(clearPublicationConfirmations); setResetCourseId(null);
        setMessage({ kind: "error", text: error.message });
        return;
      }
      if (command.action === "save") {
        setMessage({ kind: "error", text: "초안 저장 결과를 확인하지 못했습니다. 입력을 유지했습니다. 최신 작업을 불러오거나 다시 저장해주세요." });
        return;
      }
      setLoadState("unavailable"); setReviewBuffers(clearPublicationConfirmations); setResetCourseId(null);
      setMessage({ kind: "error", text: `${ADMIN_ACTION_LABELS[command.action]} 결과를 확인하지 못했습니다. 저장·검수·게시를 중지했습니다. 최신 작업을 불러와 변경 이력을 확인해주세요.` });
    } finally {
      if (mountedRef.current && identity === expectedIdentity) { busyRef.current = false; setBusy(false); }
    }
  }
  function save(course: Course, value: OperationsEditorBuffer) {
    try { void execute(commandFor({ action: "save", courseId: course.id, canonicalTitleAtReview: value.canonicalTitleAtReview, expectedVersion: value.expectedVersion, expectedPublishedRevision: value.expectedPublishedRevision, ...(value.draftId ? { draftId: value.draftId } : {}), metadata: { ...value.metadata, koreanTitle: value.metadata.koreanTitle.trim() }, reason: value.reason.trim() })); }
    catch (error) { setMessage({ kind: "error", text: error instanceof Error ? error.message : "요청을 만들 수 없습니다." }); }
  }
  // Check persisted evidence on the first load, too. This tab may never have
  // seen the original course. A failed local decision still takes precedence.
  function queueState(draft: MetadataDraft) {
    if (draft.state !== "approved" || mode !== "live") return draft.state;
    if (!draft.approvalSourceVersion || publication.superseded?.has(approvalKey(draft.id, draft.version))) return "held";
    const latest = reviewedVersion(draft.courseId);
    if (publication.state !== "available" || !latest) return "unverified";
    return draft.approvalSourceVersion === latest ? "approved" : "held";
  }
  const needsNewReview = (draft: MetadataDraft) => queueState(draft) === "held";
  const statusFor = (draft: MetadataDraft | null) => draft
    ? <OperationsStatus state={draft.state} needsNewReview={needsNewReview(draft)} unverified={queueState(draft) === "unverified"} /> : null;
  function draftAction(draft: MetadataDraft, action: Exclude<AdminMetadataAction, "save">) {
    const review = reviewBuffers[noteKey(draft)] ?? EMPTY_OPERATIONS_REVIEW;
    if (action === "publish" && (review.note.trim() || !review.publishConfirmed || queueState(draft) !== "approved")) return;
    try { void execute(commandFor({ action, draftId: draft.id, courseId: draft.courseId, canonicalTitleAtReview: draft.canonicalTitleAtReview, expectedVersion: draft.version, expectedPublishedRevision: draft.baseRevision,
      ...(action === "approve" || action === "request_changes" ? { note: review.note.trim() } : {}),
      ...(action === "approve" ? { checks: { source: review.source, title: review.title, classification: review.classification } } : {}),
    })); } catch (error) { setMessage({ kind: "error", text: error instanceof Error ? error.message : "요청을 만들 수 없습니다." }); }
  }
  const courseFromAddress = searchParams.get("course");
  const missingEditorCourse = Boolean(courseFromAddress && !courses.some((item) => item.id === courseFromAddress));
  const course = missingEditorCourse ? null : courses.find((item) => item.id === selectedCourseId) ?? courses[0] ?? null;
  const editedCourseId = course?.id;
  useEffect(() => {
    const pending = requestedEditorFocusRef.current;
    if (!pending || view !== "catalog" || pending.courseId !== editedCourseId) return;
    requestedEditorFocusRef.current = null;
    if (document.activeElement === pending.from || document.activeElement === document.body) {
      document.getElementById("admin-ops-editor-title")?.focus();
    }
  }, [view, editedCourseId]);
  const activeDraft = course ? getActiveCourseDraft(snapshot, course.id) : null;
  const coursePublication = course ? getCoursePublication(snapshot, course) : null;
  const sourceChanged = Boolean(course && (activeDraft ? activeDraft.canonicalTitleAtReview !== course.title : coursePublication && coursePublication.canonicalTitleAtReview !== course.title));
  const currentMetadata = course ? getCurrentCourseMetadata(snapshot, course) : null;
  const latestInput = course ? editorBuffer(snapshot, course) : null;
  const buffer = latestInput ? buffers[editKey(latestInput)] ?? latestInput : null;
  const search = query.trim().toLocaleLowerCase("ko");
  const matchingCourses = courses.filter((item) => [item.title, getCurrentCourseMetadata(snapshot,item).koreanTitle, item.courseCode, item.university, item.subject].some((value) => value.toLocaleLowerCase("ko").includes(search))).toSorted((a,b) => COURSE_TEXT.compare(getCurrentCourseMetadata(snapshot,a).koreanTitle,getCurrentCourseMetadata(snapshot,b).koreanTitle));
  const selectedCourseOutsideResults = Boolean(course && search && !matchingCourses.some((match) => match.id === course.id));
  const eligibleQueue = snapshot.drafts.filter((draft) => ["in_review", "approved", "changes_requested"].includes(draft.state)).toSorted((a,b) => b.updatedAt.localeCompare(a.updatedAt));
  // Preserve the historic approval in the ledger; split the *work queue* by
  // what can actually be checked now. Don't count a held revision as ready.
  const heldCount = eligibleQueue.filter(needsNewReview).length;
  const pendingCount = eligibleQueue.filter((draft) => queueState(draft) === "unverified").length;
  const urlReviewDraft = eligibleQueue.find((draft) => draft.id === selectedDraftId);
  const visibleReviewFilter = reviewFilter !== "all" && urlReviewDraft && queueState(urlReviewDraft) !== reviewFilter ? "all" : reviewFilter;
  const queue = eligibleQueue.filter((draft) => visibleReviewFilter === "all" || queueState(draft) === visibleReviewFilter);
  const emptyFilter = ready && visibleReviewFilter !== "all" && !queue.length && !selectedDraftId;
  const missingReviewDraft = ready && Boolean(selectedDraftId) && !urlReviewDraft;
  const reviewDraft = selectedDraftId ? urlReviewDraft ?? null : queue[0] ?? null;
  const reviewCourse = reviewDraft ? courses.find((item) => item.id === reviewDraft.courseId) : null;
  const armedCourse = mode === "live" && view === "review" && writable && reviewDraft?.state === "approved" &&
    reviewBuffers[noteKey(reviewDraft)]?.publishConfirmed ? reviewDraft.courseId : null;
  useEffect(() => {
    // A different tab may have withdrawn the approval. On return, only
    // recheck an armed action, never submit it. The DB remains authoritative.
    if (!armedCourse) return;
    const recheck = () => {
      if (document.visibilityState !== "visible" || busyRef.current) return;
      recheckFocus.current = document.activeElement?.closest(".admin-ops-confirm") ? armedCourse : null;
      setReviewBuffers(clearPublicationConfirmations);
      setMessage({ kind: "info", text: "탭을 옮겨 게시 확인을 해제했습니다. 최신 검수 상태를 확인하세요." });
      void load(armedCourse);
    };
    document.addEventListener("visibilitychange", recheck);
    return () => document.removeEventListener("visibilitychange", recheck);
  }, [armedCourse, load]);
  useEffect(() => {
    const target = recheckFocus.current;
    if (!target || loadState === "loading") return;
    recheckFocus.current = null;
    if (view !== "review" || document.activeElement !== document.body) return;
    if (!writable) {
      (retryWorkRef.current ?? retryPublicationRef.current)?.focus();
      return;
    }
    const result = reviewCourse?.id === target
      ? document.getElementById("admin-ops-review-result") ?? document.getElementById("admin-ops-review-title")
      : null;
    (result ?? document.getElementById("admin-ops-review-filter"))?.focus();
  }, [loadState, writable, view, reviewCourse?.id]);


  useEffect(() => {
    const result = resultFocus.current;
    if (!result || busy || message?.kind !== "success") return;
    // Submitting switches panels through the URL; wait for the matching draft to mount.
    if (result.action === "submit" && view === "catalog" && editedCourseId === result.courseId) return;
    resultFocus.current = null;
    if (document.activeElement !== document.body) return;
    if (result.action === "save" && view === "catalog" && editedCourseId === result.courseId) {
      document.getElementById("admin-ops-saved-diff")?.focus();
    } else if (view === "review" && reviewDraft?.id === result.draftId && reviewCourse?.id === result.courseId) {
      document.getElementById(result.action === "submit" ? "admin-ops-review-title" : "admin-ops-review-result")?.focus();
    } else if (result.action === "publish" && view === "review") {
      document.getElementById("admin-ops-command-result")?.focus();
    }
  }, [busy, message, view, editedCourseId, reviewDraft?.id, reviewCourse?.id]);

  const activeTasks = snapshot.drafts.filter((draft) => draft.state !== "published").toSorted((a,b) => b.updatedAt.localeCompare(a.updatedAt));
  const recentEvents = [...snapshot.audit].sort((a,b) => b.occurredAt.localeCompare(a.occurredAt) || b.version-a.version || b.id.localeCompare(a.id));
  const viewLabel = VIEWS.find((item) => item.id === view)!.label;

  return <AdminFrame mode={mode} section="content" hasUnsavedChanges={dirtyCount > 0} navigationBusy={busy}><div className="admin-ops-shell" aria-busy={busy || loadState === "loading"}>
    <main id="admin-ops-main" className="admin-main admin-ops-main" tabIndex={-1}>
      <header className="admin-page-heading"><div><h1>{view === "dashboard" ? "콘텐츠 운영" : viewLabel}</h1><p>강의의 표시명·분류 변경을 검수하고, 승인된 수정본만 게시합니다.</p></div><p className="admin-identity">{mode === "preview" ? "로컬 운영 미리보기" : ready ? user.displayName ?? "운영 담당자" : null}<span>{mode === "preview" ? "가상 게시 책임자 · 실제 권한 아님" : ready ? lead ? "게시 책임자" : "콘텐츠 편집자" : loadState === "loading" ? "운영 권한 확인 중" : "작업 중지"}</span></p></header>
      <div className="admin-ops-nav" role="tablist" aria-label="운영 메뉴">{VIEWS.map((item,index) => <button type="button" role="tab" id={`admin-ops-tab-${item.id}`} ref={view === item.id ? activeTabRef : undefined} aria-controls={`admin-ops-panel-${item.id}`} aria-selected={view === item.id} tabIndex={view === item.id ? 0 : -1} key={item.id} disabled={busy} onClick={() => navigate(item.id)} onKeyDown={(event) => {
        const nextIndex = event.key === "ArrowRight" ? (index+1)%VIEWS.length : event.key === "ArrowLeft" ? (index+VIEWS.length-1)%VIEWS.length : event.key === "Home" ? 0 : event.key === "End" ? VIEWS.length-1 : null;
        if (nextIndex === null) return; event.preventDefault(); navigate(VIEWS[nextIndex].id);
      }}>{item.label}</button>)}</div>
      {mode === "preview" ? <p className="admin-ops-notice">로컬 운영 미리보기입니다. 변경·검수·게시 연습은 이 브라우저에만 보관되며 실제 공개 카탈로그와 관리자 권한은 바뀌지 않습니다.</p> : null}
      {mode === "live" && loadState !== "unavailable" && (publication.state === "unavailable" || publication.state === "empty") ? <div className="admin-ops-message" role="status">
        <strong>{publication.state === "empty" ? "읽기 전용 · 게시된 과정이 없습니다" : "읽기 전용 · 게시 목록을 확인할 수 없습니다"}</strong>
        <p>{publication.state === "empty" ? "편집할 과정이 없습니다. 이전 변경 이력은 계속 열람할 수 있습니다." : courses.length ? "마지막으로 확인한 목록과 작성 중인 입력은 유지합니다. 저장·검수·게시는 잠시 중지합니다." : "변경 이력은 계속 열람할 수 있습니다. 게시 목록이 확인되면 편집을 다시 시작할 수 있습니다."}</p>
        <button type="button" ref={retryPublicationRef} aria-disabled={busy || loadState === "loading"} onClick={() => { if (!busy && loadState !== "loading") void load(); }}>게시 목록 다시 확인</button>
      </div> : null}
      {message ? <div className={`admin-ops-message admin-ops-message-${message.kind}`} role={message.kind === "error" ? "alert" : "status"}><p id="admin-ops-command-result" tabIndex={-1}>{message.text}</p>{message.kind === "error" ? <button type="button" ref={retryWorkRef} aria-disabled={busy || loadState === "loading"} onClick={() => { if (!busy && loadState !== "loading") void load(); }}>최신 작업 다시 불러오기</button> : null}</div> : null}
      {loadState === "loading" ? <p className="admin-ops-muted" role="status">운영 작업을 확인하고 있습니다…</p> : null}
      {currentDirtyCount ? <p className="admin-ops-unsaved" role="status">{currentDirtyCount}개 과정에 저장하지 않은 입력이 있습니다. 콘텐츠 운영 탭 안에서만 유지됩니다.</p> : null}
      {heldEdits.length ? <section className="admin-ops-held-notes" aria-label="이전 수정본의 미저장 입력">
        <p role="status">이전 입력은 최신 작업과 분리했습니다. 필요한 내용은 이 탭을 닫기 전에 비교해 복사하세요.</p>
        {heldEdits.map(({ key, input, latest }) => <EarlierEdit key={key} title={input.courseTitle}
          input={input} latest={latest} onDiscard={() => {
            if (!window.confirm("이 탭의 이전 입력을 지울까요? 최신 작업과 현재 편집 내용은 그대로 유지됩니다.")) return;
            setBuffers((previous) => { const next = { ...previous }; delete next[key]; return next; });
            focusViewTab(view);
          }} />)}
      </section> : null}
      {earlierNotes.length > 0 ? <section className="admin-ops-held-notes" aria-label="이전 수정본의 미저장 메모">
        <p role="status">이전 수정본의 메모는 새 작업에 입력하지 않았습니다. 필요한 내용은 이 탭을 닫기 전에 복사하세요.</p>
        {earlierNotes.map(([key, input]) => <details key={key}>
          <summary>{input.draftTitle} · v{input.version} {input.field}</summary>
          <p>{input.note}</p>
          <button type="button" onClick={() => {
            if (!window.confirm("이 탭의 미저장 메모를 지울까요? 저장된 검수 이력은 바뀌지 않습니다.")) return;
            setReviewBuffers((previous) => withoutReviewInput(previous, key));
            focusViewTab(view);
          }}>미저장 메모 지우기</button>
        </details>)}
      </section> : null}
      <section id={`admin-ops-panel-${view}`} role="tabpanel" aria-labelledby={`admin-ops-tab-${view}`} className="admin-ops-panel" tabIndex={0}>
        {view === "dashboard" ? <div className="admin-ops-dashboard">
          {ready && courses.length > 0 && (mode === "preview" || publication.state === "available")
            ? <OperationsCourseImpact courses={courses} preview={mode === "preview"}
                rehearsals={props.mode === "preview" ? props.rehearsals : undefined}
                expanded={searchParams.get("check") === "coverage"} />
            : null}
          <dl className="admin-ops-metrics">
            {(["draft", "in_review", "approved", "changes_requested"] as const).map((state) => (
              <div key={state}>
                <dt>{ADMIN_DRAFT_STATE_LABELS[state]}</dt>
                <dd>{ready && (state !== "approved" || writable)
                  ? snapshot.drafts.filter((draft) => queueState(draft) === state).length : "—"}</dd>
                {ready && state === "approved" && heldCount > 0 ? <dd><span>재검수 필요 {heldCount}건 별도</span></dd> : null}
                {ready && state === "approved" && pendingCount > 0 ? <dd><span>원본 확인 대기 {pendingCount}건</span></dd> : null}
              </div>
            ))}
          </dl>
          <div className="admin-ops-section-heading"><h2>지금 처리할 작업</h2><button type="button" onClick={() => navigate("catalog")}>강의 편집 열기</button></div>
          {!ready ? <div className="admin-ops-empty"><h3>운영 저장소 연결을 먼저 확인해주세요</h3><p>카탈로그는 살펴볼 수 있지만 초안·검수 현황을 0건으로 단정하지 않습니다.</p></div> : activeTasks.length ? <ul className="admin-ops-task-list">{activeTasks.map((draft) => <li key={draft.id}><button type="button" onClick={() => draft.state === "draft" || draft.state === "changes_requested" ? openEditor(draft.courseId) : openReview(draft)}><span><strong>{draft.after.koreanTitle}</strong><small>{operationTime(draft.updatedAt)} · 수정본 v{draft.version}</small></span>{statusFor(draft)}</button></li>)}</ul> : <div className="admin-ops-empty"><h3>진행 중인 변경이 없습니다</h3><p>{writable ? "강의를 선택해 수정 초안을 작성하세요. 저장만으로 공개 화면이 바뀌지는 않습니다." : "운영 저장소에 진행 중인 수정본이 없습니다."}</p></div>}
          <div className="admin-ops-section-heading"><h2>최근 작업</h2><button type="button" onClick={() => navigate("history")}>변경 이력 보기</button></div>
          {recentEvents.length ? <ul className="admin-ops-task-list">{recentEvents.slice(0,5).map((event) => <li key={event.id}><span><strong>{ADMIN_ACTION_LABELS[event.action]}</strong><small>{courses.find((item) => item.id === event.courseId)?.courseCode ?? event.courseId} · {operationTime(event.occurredAt)}{event.selfReview ? " · 동일인 검수" : ""}</small></span></li>)}</ul> : <p className="admin-ops-muted">{ready ? "아직 작업 이력이 없습니다." : "운영 저장소 연결 후 작업 이력을 확인할 수 있습니다."}</p>}
        </div> : view === "catalog" && (mode === "preview" || courses.length > 0) ? <>
          <div className="admin-ops-toolbar"><label className="admin-ops-field" htmlFor="admin-ops-course-search"><span>과정 검색</span><input id="admin-ops-course-search" type="search" maxLength={160} value={query} onChange={(event) => setQuery(event.target.value)} placeholder="한국어 표시명, 원제, 대학, 과목 코드" /></label><p>{mode === "live" && !courses.length && publication.state !== "empty" ? "게시 목록 확인 대기" : `${matchingCourses.length}개 과정`}</p></div>
          <div id="admin-ops-course-search-context" role="status">
            {selectedCourseOutsideResults && currentMetadata ? <p className="admin-ops-muted">현재 편집 중인 ‘{currentMetadata.koreanTitle}’은 검색 결과에 없습니다. 저장하지 않은 입력은 유지됩니다.</p> : null}
          </div>
          <div className="admin-ops-catalog-layout"><aside className="admin-ops-catalog-list" aria-label="편집할 과정 선택">{matchingCourses.length ? matchingCourses.map((item) => <button type="button" key={item.id} aria-pressed={course?.id === item.id} onClick={(event) => {
            if (event.detail === 0 && !busyRef.current) {
              if (course?.id === item.id) document.getElementById("admin-ops-editor-title")?.focus();
              else requestedEditorFocusRef.current = { courseId: item.id, from: event.currentTarget };
            }
            openEditor(item.id);
          }}><strong>{getCurrentCourseMetadata(snapshot,item).koreanTitle}</strong><span>{item.university} · {item.courseCode}</span>{statusFor(getActiveCourseDraft(snapshot,item.id))}</button>) : <p className="admin-ops-muted">{mode === "live" && !courses.length && publication.state !== "empty" ? "게시 목록을 확인한 뒤 과정을 검색할 수 있습니다." : query ? "검색 조건에 맞는 과정이 없습니다." : "표시할 과정이 없습니다."}</p>}</aside>
            {course && currentMetadata && buffer ? <OperationsEditor key={course.id} needsNewReview={!!activeDraft && needsNewReview(activeDraft)} unverified={!!activeDraft && queueState(activeDraft) === "unverified"} change={publication.change} resetRequested={resetCourseId === course.id} onResetRequest={(open) => setResetCourseId(open ? course.id : null)} onReset={() => resetInput(course)} course={course} current={currentMetadata} draft={activeDraft} buffer={buffer} ready={writable} busy={busy} dirty={bufferIsDirty(buffer,snapshot,course)} sourceChanged={sourceChanged}
              onRebase={() => updateEditor(course, { ...editorBuffer(snapshot, course), metadata: getInitialCourseMetadata(course), reason: "", sourceRebased: true })}
              onChange={(field: keyof EditableCourseMetadata, value: string) => updateEditor(course, { ...buffer, metadata: { ...buffer.metadata, [field]: value } as EditableCourseMetadata })}
              onReason={(reason) => updateEditor(course, { ...buffer, reason })}
              onSave={() => save(course,buffer)} onSubmit={() => activeDraft && draftAction(activeDraft,"submit")} onReview={() => activeDraft && openReview(activeDraft)} /> : <div className="admin-ops-empty"><h2>{missingEditorCourse && ready ? "링크의 과정을 편집할 수 없습니다" : "편집할 강의가 없습니다"}</h2><p>{missingEditorCourse && ready ? "현재 편집 목록에 없는 과정입니다. 목록에서 대상을 직접 선택해주세요." : "공개 카탈로그를 먼저 확인해주세요."}</p></div>}
          </div>
        </> : view === "catalog" || accessPending ? null : view === "review" ? <>
          <div className="admin-ops-toolbar admin-ops-review-toolbar"><label className="admin-ops-field" htmlFor="admin-ops-review-filter"><span>검수 상태</span><select id="admin-ops-review-filter" value={visibleReviewFilter} disabled={busy} onChange={(event) => {
            const filter = event.target.value;
            const selected = eligibleQueue.find((draft) => filter === "all" || queueState(draft) === filter);
            setReviewFilter(filter);
            writeLocation({ view: "review", draftId: selected?.id ?? "", courseId: selected?.courseId ?? selectedCourseId });
          }}><option value="all">모든 검수 작업</option><option value="in_review">검토 대기</option><option value="approved">게시 승인</option>
            {pendingCount > 0 || visibleReviewFilter === "unverified" ? <option value="unverified">원본 확인 대기 ({pendingCount})</option> : null}
            {heldCount > 0 || visibleReviewFilter === "held" ? <option value="held">재검수 필요 ({heldCount})</option> : null}
            <option value="changes_requested">수정 요청</option></select></label><p role="status">{ready ? `수정본 ${queue.length}개` : "현황 확인 대기"}</p></div>
          <div className="admin-ops-catalog-layout"><aside className="admin-ops-catalog-list" aria-label="검수할 수정본 선택">{queue.map((draft) => <button type="button" key={draft.id} aria-pressed={reviewDraft?.id === draft.id} onClick={() => openReview(draft)}><strong>{draft.after.koreanTitle}</strong><span>수정본 v{draft.version} · {operationTime(draft.updatedAt)}</span>{statusFor(draft)}</button>)}</aside>
            {reviewDraft && reviewCourse ? <OperationsReview needsNewReview={needsNewReview(reviewDraft)} unverified={queueState(reviewDraft) === "unverified"} change={publication.change} draft={reviewDraft} course={reviewCourse} actorId={snapshot.actor.id} lead={lead} ready={writable} busy={busy} mode={mode} buffer={reviewBuffers[noteKey(reviewDraft)] ?? EMPTY_OPERATIONS_REVIEW} onBuffer={(change) => {
              if (message?.kind === "info") setMessage(null);
              setReviewBuffers((previous) => updateReviewInput(previous, reviewDraft, change));
            }} onAction={(action) => draftAction(reviewDraft,action)} onEdit={() => openEditor(reviewDraft.courseId)} /> : <div className="admin-ops-empty"><h2>{reviewDraft && ready ? "수정본에 연결된 강의를 확인할 수 없습니다" : missingReviewDraft ? "선택한 수정본이 현재 검수 목록에 없습니다" : emptyFilter ? "이 상태의 수정본이 없습니다" : ready ? "검수할 수정본이 없습니다" : "검수 작업을 아직 확인할 수 없습니다"}</h2><p>{reviewDraft && ready ? "현재 게시 목록에서 원본을 확인할 수 없어 검수와 게시를 중지했습니다. 다른 강의로 대체하지 않았습니다." : missingReviewDraft ? "이미 게시되었거나 현재 조회 범위에 없는 수정본입니다. 다른 수정본을 대신 선택하지 않았습니다." : emptyFilter ? "검수 상태를 바꾸거나 모든 검수 작업을 확인하세요." : ready ? "초안을 저장하고 검토를 요청하면 이곳에서 변경 전후를 확인할 수 있습니다." : "운영 저장소 연결과 콘텐츠 운영 권한을 먼저 확인해주세요."}</p>{missingReviewDraft || emptyFilter ? <button type="button" disabled={busy} onClick={() => { document.getElementById("admin-ops-review-filter")?.focus(); setReviewFilter("all"); writeLocation({ view: "review", draftId: "" }); }}>검수 목록 다시 보기</button> : <button type="button" onClick={() => navigate("catalog")}>강의 편집 열기</button>}</div>}
          </div>
        </> : <div className="admin-ops-history"><h2>변경 작업 기록</h2><p className="admin-ops-muted">저장·검토 요청·승인·수정 요청·게시의 시각과 수정본 버전을 확인합니다. 전후 내용은 당시 기록으로 보존합니다.</p>{recentEvents.length ? <div className="admin-ops-table-scroll" role="region" aria-label="변경 이력 표" tabIndex={0}><table><caption className="sr-only">콘텐츠 운영 작업 이력</caption><thead><tr><th scope="col">시각</th><th scope="col">과정</th><th scope="col">작업·버전</th><th scope="col">사유·변경 내용</th><th scope="col">처리자</th></tr></thead><tbody>{recentEvents.map((event) => <tr key={event.id}><td>{operationTime(event.occurredAt)}</td><td>{courses.find((item) => item.id === event.courseId)?.courseCode ?? event.courseId}</td><td>{ADMIN_ACTION_LABELS[event.action]} · v{event.version}</td><td>{event.note || "—"}{event.before && event.after ? <details className="admin-ops-audit-diff"><summary>당시 변경 전후 보기</summary><OperationsDiff before={event.before} after={event.after} beforeLabel="작업 전" afterLabel="작업 후" /></details> : <span className="admin-ops-muted">전후 내용이 없는 이전 형식 기록</span>}</td><td>{mode === "preview" ? "미리보기 운영자" : event.actorId === user.id ? "내 계정" : "다른 운영자"}{event.selfReview ? <span>동일인 검수</span> : null}</td></tr>)}</tbody></table></div> : <div className="admin-ops-empty"><h3>{ready ? "아직 작업 이력이 없습니다" : "작업 이력을 아직 확인할 수 없습니다"}</h3><p>{mode === "preview" ? "미리보기에서 수행한 실제 상태 변경부터 기록합니다." : "운영 저장소 연결 후 확인할 수 있습니다."}</p></div>}</div>}
      </section>
    </main>
  </div></AdminFrame>;
}
