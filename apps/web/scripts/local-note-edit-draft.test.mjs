import assert from "node:assert/strict";
import test from "node:test";
import {
  getLocalNoteEditDraftKey,
  readLocalNoteEditDraft,
  writeLocalNoteEditDraft,
} from "../src/lib/learning/local-note-edit-draft.ts";
import {
  inspectAccountLearnerDeviceData,
  discardOwnedLearnerDeviceData,
} from "../src/lib/learning/local-learner-data.ts";
import { clearVolatileLearnerDrafts } from "../src/lib/learning/volatile-note-drafts.ts";

class MemoryStorage {
  values = new Map();
  get length() { return this.values.size; }
  key(index) { return [...this.values.keys()][index] ?? null; }
  getItem(key) { return this.values.get(key) ?? null; }
  setItem(key, value) { this.values.set(key, String(value)); }
  removeItem(key) { this.values.delete(key); }
}
const guest = { viewerId: null, courseId: "course", lessonId: "one" };
const account = { ...guest, viewerId: "account-a" };
const draft = { noteId: "remote-12", body: "  My unfinished edit\n", baseBody: "Original body", baseVersion: 3 };
function withStorage(run) {
  const previous = globalThis.window;
  const storage = { localStorage: new MemoryStorage(), sessionStorage: new MemoryStorage() };
  globalThis.window = storage;
  try { return run(storage); }
  finally { clearVolatileLearnerDrafts(); globalThis.window = previous; }
}

test("an edit survives a new reader after navigation/reload without publishing its body", () => withStorage(({ localStorage, sessionStorage }) => {
  assert.equal(writeLocalNoteEditDraft(guest, draft), true);
  assert.deepEqual(readLocalNoteEditDraft(guest), { ...draft, restored: true });
  assert.equal(localStorage.length, 0, "edit recovery never writes the saved-note collection");
  assert.equal(sessionStorage.length, 1);
  assert.ok(!sessionStorage.getItem(getLocalNoteEditDraftKey(guest)).includes('"restored"'));
}));

test("another tab does not receive this tab's edit recovery", () => withStorage((storage) => {
  assert.equal(writeLocalNoteEditDraft(guest, draft), true);
  const original = storage.sessionStorage;
  storage.sessionStorage = new MemoryStorage();
  assert.equal(readLocalNoteEditDraft(guest), null);
  storage.sessionStorage = original;
  assert.equal(readLocalNoteEditDraft(guest).body, draft.body);
}));

test("lesson, course and viewer identifiers cannot collide", () => {
  const scopes = [guest, account, { ...guest, courseId: "course:one", lessonId: "two" },
    { ...guest, courseId: "course", lessonId: "one:two" }, { ...guest, lessonId: "two" }];
  assert.equal(new Set(scopes.map(getLocalNoteEditDraftKey)).size, scopes.length);
});

test("accounts and signed-out visitors cannot read or clear another owner's edit", () => withStorage(({ sessionStorage }) => {
  assert.equal(writeLocalNoteEditDraft(account, draft), true);
  const before = [...sessionStorage.values];
  for (const scope of [guest, { ...account, viewerId: "account-b" }]) {
    assert.equal(readLocalNoteEditDraft(scope), null);
    assert.equal(writeLocalNoteEditDraft(scope, null), false);
    assert.equal(writeLocalNoteEditDraft(scope, draft), false);
  }
  assert.deepEqual([...sessionStorage.values], before);
  assert.equal(readLocalNoteEditDraft(account).body, draft.body);
}));

test("a mismatched record owner is never exposed even under the expected key", () => withStorage(({ sessionStorage }) => {
  sessionStorage.setItem(getLocalNoteEditDraftKey(guest), JSON.stringify({ version: 1, viewerId: "another-account", draft }));
  assert.equal(readLocalNoteEditDraft(guest), null);
}));

test("successful save/cancel clears only the exact edit recovery slot", () => withStorage(({ sessionStorage }) => {
  const other = { ...guest, lessonId: "two" };
  writeLocalNoteEditDraft(guest, draft);
  writeLocalNoteEditDraft(other, { ...draft, body: "Keep this other edit" });
  sessionStorage.setItem("unrelated.preference", "keep");
  assert.equal(writeLocalNoteEditDraft(guest, null), true);
  assert.equal(readLocalNoteEditDraft(guest), null);
  assert.equal(readLocalNoteEditDraft(other).body, "Keep this other edit");
  assert.equal(sessionStorage.getItem("unrelated.preference"), "keep");
}));

test("malformed, future, oversized and invalid edit records fail closed without deleting bytes", () => withStorage(({ sessionStorage }) => {
  const key = getLocalNoteEditDraftKey(guest);
  for (const raw of ["{broken", "null", JSON.stringify({ version: 2, viewerId: null, draft }),
    ...[{ ...draft, noteId: "" }, { ...draft, body: "x".repeat(10001) }, { ...draft, baseVersion: -1 },
      { ...draft, baseBody: 1 }, { ...draft, conflict: "yes" }].map(draft => JSON.stringify({ version: 1, viewerId: null, draft }))]) {
    sessionStorage.setItem(key, raw);
    assert.equal(readLocalNoteEditDraft(guest), null);
    assert.equal(sessionStorage.getItem(key), raw);
  }
}));

test("storage denial reports nondurable failure but retains an isolated tab-memory edit", () => withStorage((storage) => {
  storage.sessionStorage.setItem = () => { throw new Error("quota exceeded"); };
  assert.equal(writeLocalNoteEditDraft(guest, draft), false);
  storage.sessionStorage.getItem = () => { throw new Error("blocked"); };
  assert.deepEqual(readLocalNoteEditDraft(guest), { ...draft, restored: true });
}));

test("edit recovery remains part of the existing owned-data backup and cleanup boundary", () => withStorage(() => {
  assert.equal(writeLocalNoteEditDraft(account, draft), true);
  const inspection = inspectAccountLearnerDeviceData(account.viewerId);
  assert.equal(inspection.kind, "owned");
  assert.ok(inspection.snapshot.records.some(record => record.key === getLocalNoteEditDraftKey(account)));
  assert.equal(discardOwnedLearnerDeviceData(account.viewerId, inspection.snapshot), true);
  assert.equal(readLocalNoteEditDraft(account), null);
}));
