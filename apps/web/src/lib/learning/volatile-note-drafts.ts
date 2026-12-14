"use client";

import type { NoteEditDraft } from "./note-mutation-scope.ts";

// Last-resort, tab-memory-only recovery when both storage scopes are denied.
// Exact viewer/course/lesson keys keep a later account from reading a draft.
// Never populate server module state or persist these values to an auth store.
const composers = new Map<string, string>();
const edits = new Map<string, NoteEditDraft | null>();

function hasUnstoredInput() {
  return [...composers.values()].some((body) => Boolean(body.trim()))
    || [...edits.values()].some((draft) => draft !== null);
}

const warnBeforeUnload = (event: BeforeUnloadEvent) => {
  if (!hasUnstoredInput()) return;
  event.preventDefault();
  event.returnValue = "";
};

/** The vault, not one lecture's component, owns its last-copy warning. It must
 * survive SPA Back/Forward, account placeholders and logout without revealing
 * a draft's body or owner. Register only while RAM is the sole retained copy. */
function updateUnloadGuard() {
  if (typeof window === "undefined" || typeof window.addEventListener !== "function") return;
  if (hasUnstoredInput()) window.addEventListener("beforeunload", warnBeforeUnload);
  else window.removeEventListener("beforeunload", warnBeforeUnload);
}

export function readVolatileNoteDraft(scopeKey: string): string | undefined {
  return typeof window === "undefined" ? undefined : composers.get(scopeKey);
}

export function keepVolatileNoteDraft(scopeKey: string, value: string) {
  if (typeof window !== "undefined") { composers.set(scopeKey, value); updateUnloadGuard(); }
}

export function clearVolatileNoteDraft(scopeKey: string, expected: string) {
  if (typeof window !== "undefined" && composers.get(scopeKey) === expected) { composers.delete(scopeKey); updateUnloadGuard(); }
}

export function readVolatileNoteEditDraft(scopeKey: string): NoteEditDraft | null | undefined {
  if (typeof window === "undefined") return undefined;
  const draft = edits.get(scopeKey);
  return draft ? { ...draft, restored: true } : draft;
}

export function keepVolatileNoteEditDraft(scopeKey: string, draft: NoteEditDraft | null) {
  if (typeof window !== "undefined") { edits.set(scopeKey, draft ? { ...draft } : null); updateUnloadGuard(); }
}

export function clearVolatileNoteEditDraft(scopeKey: string) {
  if (typeof window !== "undefined") { edits.delete(scopeKey); updateUnloadGuard(); }
}

export function clearVolatileLearnerDrafts(viewerId?: string) {
  if (typeof window === "undefined") return;
  if (viewerId === undefined) { composers.clear(); edits.clear(); updateUnloadGuard(); return; }
  const matches = (key: string) => {
    try {
      const prefix = "openbound.note-draft:v1:edit:";
      const scope = JSON.parse(key.startsWith(prefix) ? decodeURIComponent(key.slice(prefix.length)) : key);
      return Array.isArray(scope) && scope[0] === viewerId;
    } catch { return false; }
  };
  for (const key of composers.keys()) if (matches(key)) composers.delete(key);
  for (const key of edits.keys()) if (matches(key)) edits.delete(key);
  updateUnloadGuard();
}

/** Only the confirmed deleted identity, and only after explicit device cleanup. */
export function clearDeletedAccountVolatileDrafts(expectedId: string, deletedId: unknown, requested: boolean) {
  if (!requested || deletedId !== expectedId) return false;
  clearVolatileLearnerDrafts(expectedId);
  return true;
}
