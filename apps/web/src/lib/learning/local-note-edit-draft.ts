"use client";

import {
  canAccessLocalLearnerData,
  claimLocalLearnerData,
  LOCAL_NOTE_DRAFT_KEY_PREFIX,
} from "./local-learner-data.ts";
import { MAX_LEARNING_NOTE_LENGTH } from "./local-note-schema.ts";
import type { NoteEditDraft } from "./note-mutation-scope.ts";
import { readVolatileNoteEditDraft, keepVolatileNoteEditDraft, clearVolatileNoteEditDraft } from "./volatile-note-drafts.ts";

type EditDraftScope = { viewerId: string | null; courseId: string; lessonId: string };

export function getLocalNoteEditDraftKey(scope: EditDraftScope) {
  return `${LOCAL_NOTE_DRAFT_KEY_PREFIX}edit:${encodeURIComponent(JSON.stringify([
    scope.viewerId, scope.courseId, scope.lessonId,
  ]))}`;
}

export function hasVolatileNoteEditDraft(scope: EditDraftScope) {
  return readVolatileNoteEditDraft(getLocalNoteEditDraftKey(scope)) !== undefined;
}

function isDraft(value: unknown): value is NoteEditDraft {
  if (!value || typeof value !== "object") return false;
  const draft = value as Record<string, unknown>;
  return typeof draft.noteId === "string" && draft.noteId.length > 0 && draft.noteId.length <= 200 &&
    typeof draft.body === "string" && draft.body.length <= MAX_LEARNING_NOTE_LENGTH &&
    (draft.baseBody === undefined || (typeof draft.baseBody === "string" && draft.baseBody.length <= MAX_LEARNING_NOTE_LENGTH)) &&
    (draft.baseVersion === undefined || (Number.isSafeInteger(draft.baseVersion) && Number(draft.baseVersion) >= 1)) &&
    (draft.conflict === undefined || typeof draft.conflict === "boolean");
}

/** Tab-local recovery only: never publish an edit or share it with another tab. */
export function readLocalNoteEditDraft(scope: EditDraftScope): NoteEditDraft | null {
  if (typeof window === "undefined") return null;
  const volatile = readVolatileNoteEditDraft(getLocalNoteEditDraftKey(scope));
  if (volatile !== undefined) return volatile;
  if (!canAccessLocalLearnerData(scope.viewerId)) return null;
  try {
    const raw = window.sessionStorage.getItem(getLocalNoteEditDraftKey(scope));
    if (raw === null) return null;
    const record: unknown = JSON.parse(raw);
    if (!record || typeof record !== "object" || !("version" in record) || record.version !== 1 ||
      !("viewerId" in record) || record.viewerId !== scope.viewerId ||
      !("draft" in record) || !isDraft(record.draft)) return null;
    return { ...record.draft, restored: true };
  } catch {
    return null;
  }
}

export function writeLocalNoteEditDraft(scope: EditDraftScope, draft: NoteEditDraft | null): boolean {
  if (typeof window === "undefined" || (draft !== null && !isDraft(draft))) return false;
  const key = getLocalNoteEditDraftKey(scope);
  keepVolatileNoteEditDraft(key, draft);
  if (!canAccessLocalLearnerData(scope.viewerId)) return false;
  try {
    const storage = window.sessionStorage;
    if (draft === null) {
      storage.removeItem(key);
      const removed = storage.getItem(key) === null;
      if (removed) clearVolatileNoteEditDraft(key);
      return removed;
    }
    if (!isDraft(draft)) return false;
    const { noteId, body, conflict, baseBody, baseVersion } = draft;
    const value = JSON.stringify({ version: 1, viewerId: scope.viewerId,
      draft: { noteId, body, conflict, baseBody, baseVersion } });
    storage.setItem(key, value);
    if (storage.getItem(key) !== value) return false;
    if (scope.viewerId) claimLocalLearnerData(scope.viewerId);
    clearVolatileNoteEditDraft(key);
    return true;
  } catch {
    return false;
  }
}
