"use client";

import type { Course, Lesson } from "@/data/catalog";
import {
  readPendingLearningWrites, clearPendingLearningWrite,
  type PendingLearningWrite, type PendingLearningWriteScope, type PendingLearningWritePayload,
} from "./pending-learning-writes.ts";
import {
  LOCAL_NOTE_DRAFT_KEY_PREFIX, captureLearnerDeviceValue,
  getLocalLearnerOwnership, inspectLearnerDeviceSnapshotValue,
  isLearnerDeviceSnapshotAccessible, replaceLearnerDeviceSnapshot,
} from "./local-learner-data.ts";
import { retireDeviceCompletionCheckpoint } from "./local-progress.ts";
import { getLocalNoteEditDraftKey, readLocalNoteEditDraft, writeLocalNoteEditDraft } from "./local-note-edit-draft.ts";
import { clearVolatileNoteDraft, clearVolatileNoteEditDraft, readVolatileNoteEditDraft } from "./volatile-note-drafts.ts";
import type { NoteEditDraft } from "./note-mutation-scope.ts";
import { withLearningRequestDeadline } from "./learning-request-deadline.ts";
import {
  createRemoteNote, updateRemoteNote, deleteRemoteNote,
  readRemoteNoteForRecovery, readRemoteCompletionVersion, setRemoteLessonCompletion, saveRemotePlaybackPosition,
} from "./remote-learning.ts";

export type PendingKind = PendingLearningWritePayload["kind"];
export type PendingWriteRecoveryResult = {
  recovered: PendingLearningWrite[];
  remaining: PendingLearningWrite[];
  conflicts: PendingLearningWrite[];
  blocked: boolean;
};
type EditOperation = Extract<PendingLearningWrite, { kind: "note-edit" }>;
type Outcome = "settled" | "conflict" | "pending" | "stale";
const same = (first: PendingLearningWrite, second: PendingLearningWrite) =>
  JSON.stringify(first, Object.keys(first).sort()) === JSON.stringify(second, Object.keys(second).sort());

export function learningWriteScope(userId: string, course: Course, lesson: Lesson): PendingLearningWriteScope {
  const revision = course.catalogBinding?.courseRevisionId;
  if (!lesson.catalogBinding || !Number.isSafeInteger(revision) || Number(revision) <= 0) throw new Error("learning_recovery_binding_unavailable");
  return { viewerId: userId, courseId: course.id, lessonId: lesson.id, courseRevisionId: revision! };
}

function expectedExists(operation: PendingLearningWrite) {
  const journal = readPendingLearningWrites(operation);
  return !journal.blocked && journal.operations.some((current) => same(current, operation));
}

function editMatches(draft: NoteEditDraft | null | undefined, operation: EditOperation) {
  return Boolean(draft && draft.noteId === `remote-${operation.noteId}` && draft.body === operation.body &&
    draft.baseBody === operation.baseBody && draft.baseVersion === operation.baseVersion);
}

function clearMatchingComposer(operation: Extract<PendingLearningWrite, { kind: "note-create" }>, foreign: boolean) {
  if (typeof operation.draftBody !== "string") return true;
  if (!foreign) {
    const key = `${LOCAL_NOTE_DRAFT_KEY_PREFIX}${operation.courseId}:${operation.lessonId}`;
    const snapshot = captureLearnerDeviceValue(key);
    if (!snapshot || !isLearnerDeviceSnapshotAccessible(snapshot, operation.viewerId)) return false;
    const inspected = inspectLearnerDeviceSnapshotValue(snapshot);
    if (inspected.kind !== "available") return false;
    if (inspected.value === operation.draftBody) {
      if (!replaceLearnerDeviceSnapshot(snapshot, null)) return false;
      const after = captureLearnerDeviceValue(key);
      if (!after || after.scopes.some(({ value }) => value !== null)) return false;
    }
  }
  clearVolatileNoteDraft(JSON.stringify([operation.viewerId, operation.courseId, operation.lessonId]), operation.draftBody);
  return true;
}

function clearMatchingEdit(operation: EditOperation, foreign: boolean) {
  const key = getLocalNoteEditDraftKey(operation);
  if (foreign) {
    if (editMatches(readVolatileNoteEditDraft(key), operation)) clearVolatileNoteEditDraft(key);
    return true;
  }
  const current = readLocalNoteEditDraft(operation);
  if (current && !editMatches(current, operation)) return true;
  const snapshot = captureLearnerDeviceValue(key);
  if (!snapshot || !isLearnerDeviceSnapshotAccessible(snapshot, operation.viewerId)) return false;
  const inspected = inspectLearnerDeviceSnapshotValue(snapshot);
  if (inspected.kind !== "available") return false;
  if (inspected.value !== null) {
    try {
      const record = JSON.parse(inspected.value);
      if (!record || record.version !== 1 || record.viewerId !== operation.viewerId || !record.draft ||
        typeof record.draft !== "object" || Array.isArray(record.draft) ||
        typeof record.draft.noteId !== "string" || typeof record.draft.body !== "string" ||
        (record.draft.baseBody !== undefined && typeof record.draft.baseBody !== "string") ||
        (record.draft.baseVersion !== undefined && (!Number.isSafeInteger(record.draft.baseVersion) || record.draft.baseVersion < 1)) ||
        Object.keys(record).some((field) => !["version", "viewerId", "draft"].includes(field)) ||
        Object.keys(record.draft).some((field) => !["noteId", "body", "baseBody", "baseVersion", "conflict", "restored"].includes(field))) return false;
      if (editMatches(record.draft, operation)) {
        if (!replaceLearnerDeviceSnapshot(snapshot, null)) return false;
        const after = captureLearnerDeviceValue(key);
        if (!after || after.scopes.some(({ value }) => value !== null)) return false;
      }
    } catch { return false; }
  }
  if (editMatches(readVolatileNoteEditDraft(key), operation)) clearVolatileNoteEditDraft(key);
  return true;
}

/** Caller invokes only after a confirmed server effect. Cleanup is conditional:
 * newer input is preserved, and the journal stays until required cleanup works.
 * A different legacy owner is never read/erased by this account's ACK. */
export function acknowledgePendingLearningWrite(operation: PendingLearningWrite, lesson?: Lesson): boolean {
  if (!expectedExists(operation)) return false;
  const needsLegacyCleanup = operation.kind === "completion" || operation.kind === "note-edit" ||
    (operation.kind === "note-create" && typeof operation.draftBody === "string");
  if (needsLegacyCleanup) {
    const ownership = getLocalLearnerOwnership(operation.viewerId);
    if (ownership.kind === "corrupt" || ownership.kind === "unavailable") return false;
    const foreign = ownership.kind === "owned" && !ownership.ownedByViewer;
    if (operation.kind === "note-create" && !clearMatchingComposer(operation, foreign)) return false;
    if (operation.kind === "note-edit" && !clearMatchingEdit(operation, foreign)) return false;
    if (operation.kind === "completion" && !foreign) {
      const videoId = lesson?.id === operation.lessonId && lesson.playback?.kind === "youtube" ? lesson.playback.videoId : undefined;
      if (!retireDeviceCompletionCheckpoint(operation.courseId, operation.lessonId, operation.viewerId, videoId)) return false;
    }
  }
  return clearPendingLearningWrite(operation);
}

function retainEditConflict(operation: PendingLearningWrite) {
  if (operation.kind !== "note-edit") return;
  const current = readLocalNoteEditDraft(operation);
  if (current && !editMatches(current, operation)) return;
  writeLocalNoteEditDraft(operation, { noteId: `remote-${operation.noteId}`, body: operation.body,
    baseBody: operation.baseBody, baseVersion: operation.baseVersion, conflict: true });
}

async function recoverOne(operation: PendingLearningWrite, course: Course, lesson: Lesson, current: () => boolean): Promise<Outcome> {
  if (!current()) return "stale";
  const userId = operation.viewerId;
  if (operation.kind === "position") {
    // Never relabel an older queued checkpoint with the currently published video.
    const videoId = lesson.playback?.kind === "youtube" ? lesson.playback.videoId : undefined;
    if (operation.youtubeVideoId !== videoId) return "conflict";
    try {
      await saveRemotePlaybackPosition(userId, course, lesson, operation.positionSeconds,
        { preserveFurthest: true, isCurrent: current });
      return current() ? "settled" : "stale";
    } catch { return current() ? "pending" : "stale"; }
  }
  if (operation.kind === "note-create") {
    try {
      const note = await createRemoteNote(userId, course, lesson, operation.body, operation.timestampSeconds, operation.id);
      if (!current()) return "stale";
      return note.deletedAt || note.body !== operation.body.trim() || note.timestampSeconds !== operation.timestampSeconds ? "conflict" : "settled";
    } catch (error) {
      if (!current()) return "stale";
      return error && typeof error === "object" && "message" in error &&
        String(error.message).includes("note_request_scope_conflict") ? "conflict" : "pending";
    }
  }
  if (operation.kind === "completion") {
    const state = await readRemoteCompletionVersion(userId, course, lesson);
    if (!current()) return "stale";
    if (state.completed === operation.completed) return "settled";
    if (operation.baseVersion === "unprepared" || state.version !== operation.baseVersion) return "conflict";
    try {
      await setRemoteLessonCompletion(userId, course, lesson, operation.completed, current, { expectedVersion: operation.baseVersion });
      return current() ? "settled" : "stale";
    } catch {
      if (!current()) return "stale";
      const confirmed = await readRemoteCompletionVersion(userId, course, lesson);
      if (!current()) return "stale";
      return confirmed.completed === operation.completed ? "settled" : confirmed.version !== operation.baseVersion ? "conflict" : "pending";
    }
  }
  const note = await readRemoteNoteForRecovery(userId, course, lesson, operation.noteId);
  if (!current()) return "stale";
  if (operation.kind === "note-delete") {
    if (!note || note.deletedAt) return "settled";
    if (note.syncVersion !== operation.baseVersion) return "conflict";
    try {
      await deleteRemoteNote(userId, { ...note, syncVersion: operation.baseVersion });
      return current() ? "settled" : "stale";
    } catch {
      if (!current()) return "stale";
      const confirmed = await readRemoteNoteForRecovery(userId, course, lesson, operation.noteId);
      if (!current()) return "stale";
      return !confirmed || confirmed.deletedAt ? "settled" : confirmed.syncVersion !== operation.baseVersion ? "conflict" : "pending";
    }
  }
  if (!note || note.deletedAt) return "conflict";
  if (note.body === operation.body.trim()) return "settled";
  if (note.syncVersion !== operation.baseVersion || note.body !== operation.baseBody) return "conflict";
  try {
    await updateRemoteNote(userId, { ...note, syncVersion: operation.baseVersion }, operation.body);
    return current() ? "settled" : "stale";
  } catch {
    if (!current()) return "stale";
    const confirmed = await readRemoteNoteForRecovery(userId, course, lesson, operation.noteId);
    if (!current()) return "stale";
    if (!confirmed || confirmed.deletedAt) return "conflict";
    return confirmed.body === operation.body.trim() ? "settled" : confirmed.syncVersion !== operation.baseVersion || confirmed.body !== operation.baseBody ? "conflict" : "pending";
  }
}

export async function recoverPendingLearningWrites(
  userId: string, course: Course, lesson: Lesson, kinds: PendingKind[], isCurrent: () => boolean = () => true,
  timeoutMs = 20_000,
): Promise<PendingWriteRecoveryResult> {
  const stopped = (): PendingWriteRecoveryResult => ({ recovered: [], remaining: [], conflicts: [], blocked: true });
  if (!isCurrent()) return stopped();
  let scope: PendingLearningWriteScope;
  try { scope = learningWriteScope(userId, course, lesson); } catch { return stopped(); }
  const source = readPendingLearningWrites(scope);
  if (source.blocked) return stopped();
  const selected = new Set(kinds), recovered: PendingLearningWrite[] = [], conflicts: PendingLearningWrite[] = [];
  // Completion can reset position and uses a prepared CAS version. Recover it
  // before a position write increments that version or no-ops a pending undo.
  const operations = source.operations.filter(({ kind }) => selected.has(kind))
    .sort((first, second) => Number(second.kind === "completion") - Number(first.kind === "completion"));
  for (const operation of operations) {
    if (!isCurrent()) return stopped();
    if (operation.kind === "position") {
      const outstanding = readPendingLearningWrites(scope);
      if (outstanding.blocked) return stopped();
      if (outstanding.operations.some(({ kind }) => kind === "completion")) continue;
    }
    const current = () => isCurrent() && expectedExists(operation);
    let outcome: Outcome = "pending";
    let timedOut = false;
    try {
      outcome = await withLearningRequestDeadline((signal) =>
        recoverOne(operation, course, lesson, () => !signal.aborted && current()), timeoutMs);
    } catch (error) {
      // A server may have committed despite the missing response. Keep the
      // original UUID/CAS journal and do not wait another deadline per entry.
      timedOut = error instanceof Error && error.message === "learning_request_timeout";
    }
    if (!isCurrent()) return stopped();
    if (timedOut) break;
    if (outcome === "settled" && current() && acknowledgePendingLearningWrite(operation, lesson)) recovered.push(operation);
    else if (outcome === "conflict" && current()) { retainEditConflict(operation); conflicts.push(operation); }
  }
  if (!isCurrent()) return stopped();
  const final = readPendingLearningWrites(scope);
  if (final.blocked) return stopped();
  const remaining = final.operations.filter(({ kind }) => selected.has(kind));
  return { recovered, remaining, conflicts: conflicts.filter((operation) => remaining.some((entry) => same(entry, operation))), blocked: false };
}
