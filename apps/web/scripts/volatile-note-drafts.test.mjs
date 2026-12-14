import assert from "node:assert/strict";
import test from "node:test";
import { readVolatileNoteDraft, keepVolatileNoteDraft, clearVolatileNoteDraft,
  readVolatileNoteEditDraft, keepVolatileNoteEditDraft, clearVolatileLearnerDrafts, clearDeletedAccountVolatileDrafts } from "../src/lib/learning/volatile-note-drafts.ts";
import { getLocalNoteEditDraftKey, readLocalNoteEditDraft, writeLocalNoteEditDraft } from "../src/lib/learning/local-note-edit-draft.ts";

function inBrowser(run) {
  const previous = globalThis.window;
  const denied = { getItem() { throw new Error("denied"); }, setItem() { throw new Error("denied"); }, removeItem() { throw new Error("denied"); } };
  globalThis.window = { localStorage: denied, sessionStorage: denied };
  try { return run(); } finally { clearVolatileLearnerDrafts(); globalThis.window = previous; }
}
const scopeA = ["learner-a", "course", "one"], scopeB = ["learner-b", "course", "one"];
const keyA = JSON.stringify(scopeA), keyB = JSON.stringify(scopeB);
const editA = { viewerId: "learner-a", courseId: "course", lessonId: "one" };
const editB = { ...editA, viewerId: "learner-b" };

test("volatile composers survive a remounted reader but cannot cross viewer/course/lecture scopes", () => inBrowser(() => {
  keepVolatileNoteDraft(keyA, "A's unpersisted input");
  assert.equal(readVolatileNoteDraft(keyA), "A's unpersisted input");
  assert.equal(readVolatileNoteDraft(keyB), undefined);
  assert.equal(readVolatileNoteDraft(JSON.stringify(["learner-a", "other-course", "one"])), undefined);
  assert.equal(readVolatileNoteDraft(JSON.stringify(["learner-a", "course", "two"])), undefined);
  keepVolatileNoteDraft(keyB, "B's independent input");
  assert.equal(readVolatileNoteDraft(keyA), "A's unpersisted input");
}));

test("late composer cleanup cannot delete a newer unpersisted input", () => inBrowser(() => {
  keepVolatileNoteDraft(keyA, "earlier"); keepVolatileNoteDraft(keyA, "newer");
  clearVolatileNoteDraft(keyA, "earlier"); assert.equal(readVolatileNoteDraft(keyA), "newer");
  clearVolatileNoteDraft(keyA, "newer"); assert.equal(readVolatileNoteDraft(keyA), undefined);
}));

test("failed edit storage retains its base version for safe recovery after re-login", () => inBrowser(() => {
  const draft = { noteId: "remote-1", body: "A's typed edit", baseBody: "Earlier body", baseVersion: 3 };
  assert.equal(writeLocalNoteEditDraft(editA, draft), false, "Memory is not a durable save");
  assert.deepEqual(readLocalNoteEditDraft(editA), { ...draft, restored: true });
  assert.equal(readLocalNoteEditDraft(editB), null);
  assert.equal(writeLocalNoteEditDraft(editA, null), false);
  assert.equal(readLocalNoteEditDraft(editA), null, "A failed cancel must not resurrect the old edit in this tab");
}));

test("explicit account-data cleanup clears only that account's memory drafts", () => inBrowser(() => {
  keepVolatileNoteDraft(keyA, "A"); keepVolatileNoteDraft(keyB, "B");
  keepVolatileNoteEditDraft(getLocalNoteEditDraftKey(editA), { noteId: "a", body: "A edit" });
  keepVolatileNoteEditDraft(getLocalNoteEditDraftKey(editB), { noteId: "b", body: "B edit" });
  clearVolatileLearnerDrafts("learner-a");
  assert.equal(readVolatileNoteDraft(keyA), undefined);
  assert.equal(readVolatileNoteEditDraft(getLocalNoteEditDraftKey(editA)), undefined);
  assert.equal(readVolatileNoteDraft(keyB), "B");
  assert.equal(readVolatileNoteEditDraft(getLocalNoteEditDraftKey(editB)).body, "B edit");
}));

test("server rendering can neither populate nor read the browser-only memory vault", () => {
  const previous = globalThis.window; delete globalThis.window;
  try {
    keepVolatileNoteDraft(keyA, "Never retain this on a server");
    keepVolatileNoteEditDraft(getLocalNoteEditDraftKey(editA), { noteId: "a", body: "Never on server" });
    assert.equal(readVolatileNoteDraft(keyA), undefined);
    globalThis.window = {};
    assert.equal(readVolatileNoteDraft(keyA), undefined);
    assert.equal(readVolatileNoteEditDraft(getLocalNoteEditDraftKey(editA)), undefined);
  } finally { clearVolatileLearnerDrafts(); globalThis.window = previous; }
});

test("confirmed account deletion erases that owner's volatile-only input only after explicit device cleanup", () => inBrowser(() => {
  keepVolatileNoteDraft(keyA, "A"); keepVolatileNoteDraft(keyB, "B");
  assert.equal(clearDeletedAccountVolatileDrafts("learner-a", "learner-b", true), false);
  assert.equal(clearDeletedAccountVolatileDrafts("learner-a", "learner-a", false), false);
  assert.equal(readVolatileNoteDraft(keyA), "A");
  assert.equal(clearDeletedAccountVolatileDrafts("learner-a", "learner-a", true), true);
  assert.equal(readVolatileNoteDraft(keyA), undefined); assert.equal(readVolatileNoteDraft(keyB), "B");
}));

test("a vault-owned unload warning survives reader unmount and clears only after the last meaningful RAM draft is recovered", () => inBrowser(() => {
  const listeners = new Map();
  window.addEventListener = (name, listener) => listeners.set(name, listener);
  window.removeEventListener = name => listeners.delete(name);
  keepVolatileNoteDraft(keyA, "A only in RAM"); keepVolatileNoteDraft(keyB, "B only in RAM");
  assert.equal(listeners.size, 1, "repeated writes deduplicate the same document listener");
  const event = { prevented: false, preventDefault() { this.prevented = true; } };
  listeners.get("beforeunload")(event); assert.equal(event.prevented, true);
  // No mounted learning component is involved. Account-scoped cleanup must not
  // remove B's warning just because A logged out or cleared its own data.
  clearVolatileLearnerDrafts("learner-a"); assert.equal(listeners.size, 1);
  clearVolatileNoteDraft(keyB, "stale body"); assert.equal(listeners.size, 1);
  clearVolatileNoteDraft(keyB, "B only in RAM"); assert.equal(listeners.size, 0);
}));

test("empty composers and null edit tombstones do not warn, but an unsaved deletion of edit text still does", () => inBrowser(() => {
  const listeners = new Map();
  window.addEventListener = (name, listener) => listeners.set(name, listener);
  window.removeEventListener = name => listeners.delete(name);
  keepVolatileNoteDraft(keyA, "  "); keepVolatileNoteEditDraft(getLocalNoteEditDraftKey(editA), null);
  assert.equal(listeners.size, 0);
  keepVolatileNoteEditDraft(getLocalNoteEditDraftKey(editA), { noteId: "a", body: "", baseBody: "Previous text" });
  assert.equal(listeners.size, 1);
  keepVolatileNoteEditDraft(getLocalNoteEditDraftKey(editA), null); assert.equal(listeners.size, 0);
}));
