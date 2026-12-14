import assert from "node:assert/strict";
import test from "node:test";
import {
  beginPendingLearningWrite, readPendingLearningWrites, replacePendingLearningWrite, clearPendingLearningWrite,
  getPendingLearningWritesKey, PENDING_LEARNING_WRITES_KEY_PREFIX,
} from "../src/lib/learning/pending-learning-writes.ts";
import {
  LOCAL_LEARNER_OWNER_KEY, LOCAL_PENDING_LEARNING_WRITES_KEY_PREFIX, LOCAL_PROGRESS_KEY, getLocalLearnerOwnership, releaseLocalLearnerClaimIfSettled,
  inspectAccountLearnerDeviceData, discardOwnedLearnerDeviceData, discardLocalLearnerDeviceData,
  hasPendingLocalLearnerData, getLocalLearnerMigrationOutcome, isCurrentOwnedLearnerDeviceSnapshot,
} from "../src/lib/learning/local-learner-data.ts";

class MemoryStorage {
  values = new Map();
  get length() { return this.values.size; }
  key(index) { return [...this.values.keys()][index] ?? null; }
  getItem(key) { return this.values.get(key) ?? null; }
  setItem(key, value) { this.values.set(key, String(value)); }
  removeItem(key) { this.values.delete(key); }
}
const a = { viewerId: "learner-a", courseId: "course", lessonId: "one", courseRevisionId: 10 };
const b = { ...a, viewerId: "learner-b" };
const note = { kind: "note-create", body: "A note", timestampSeconds: 42, draftBody: " A note " };
const storageError = error => error instanceof Error && error.message === "learning_recovery_storage_unavailable";
const operationKey = operation => `${getPendingLearningWritesKey(operation)}${operation.id}`;

function inBrowser(run) {
  const previous = globalThis.window;
  const storage = { localStorage: new MemoryStorage(), sessionStorage: new MemoryStorage() };
  globalThis.window = storage;
  try { return run(storage); } finally { globalThis.window = previous; }
}

test("begin synchronously verifies durable account-scoped bytes without claiming legacy data", () => inBrowser(({ localStorage, sessionStorage }) => {
  const operation = beginPendingLearningWrite(a, note);
  assert.equal(operation.version, 1); assert.match(operation.id, /^[0-9a-f-]{36}$/i);
  assert.equal(new Date(operation.createdAt).toISOString(), operation.createdAt);
  const key = operationKey(operation);
  assert.ok(key.startsWith(`${LOCAL_PENDING_LEARNING_WRITES_KEY_PREFIX}${a.viewerId}:`));
  const record = JSON.parse(localStorage.getItem(key));
  assert.deepEqual(record, operation); assert.equal(sessionStorage.getItem(key), null);
  assert.equal(localStorage.getItem(LOCAL_LEARNER_OWNER_KEY), null);
  assert.deepEqual(readPendingLearningWrites(a), { operations: [operation], blocked: false });
}));

test("intentional identical notes get distinct operation IDs, never automatic reuse by body", () => inBrowser(() => {
  const first = beginPendingLearningWrite(a, note), second = beginPendingLearningWrite(a, note);
  assert.notEqual(first.id, second.id);
  assert.deepEqual(readPendingLearningWrites(a).operations, [first, second]);
  assert.equal(clearPendingLearningWrite(first), true);
  assert.deepEqual(readPendingLearningWrites(a).operations, [second]);
  assert.deepEqual(getLocalLearnerOwnership(a.viewerId), { kind: "empty" });
}));

test("B writes an independent journal without reading or claiming A's journal or legacy data", () => inBrowser(({ localStorage }) => {
  const operation = beginPendingLearningWrite(a, note), key = operationKey(operation), raw = localStorage.getItem(key);
  localStorage.setItem(LOCAL_LEARNER_OWNER_KEY, JSON.stringify({ ownerId: a.viewerId }));
  localStorage.setItem(LOCAL_PROGRESS_KEY, "protected A progress");
  const get = localStorage.getItem.bind(localStorage);
  localStorage.getItem = name => { assert.ok(name.startsWith(getPendingLearningWritesKey(b).slice(0, -1)), "Do not read foreign payloads or markers"); return get(name); };
  assert.deepEqual(readPendingLearningWrites(b), { operations: [], blocked: false });
  const second = beginPendingLearningWrite(b, note);
  assert.deepEqual(readPendingLearningWrites(b).operations, [second]);
  assert.equal(clearPendingLearningWrite({ ...operation, viewerId: b.viewerId }), false);
  assert.equal(replacePendingLearningWrite({ ...operation, viewerId: b.viewerId }, note), null);
  localStorage.getItem = get;
  assert.equal(localStorage.getItem(key), raw);
  assert.equal(localStorage.getItem(LOCAL_PROGRESS_KEY), "protected A progress");
  assert.equal(JSON.parse(localStorage.getItem(LOCAL_LEARNER_OWNER_KEY)).ownerId, a.viewerId);
}));

test("course, lesson and revision scopes remain independent", () => inBrowser(() => {
  const original = beginPendingLearningWrite(a, note);
  for (const scope of [{ ...a, courseId: "other" }, { ...a, lessonId: "two" }, { ...a, courseRevisionId: 11 }]) {
    assert.deepEqual(readPendingLearningWrites(scope), { operations: [], blocked: false });
    const operation = beginPendingLearningWrite(scope, note);
    assert.deepEqual(readPendingLearningWrites(scope).operations, [operation]);
  }
  assert.deepEqual(readPendingLearningWrites(a).operations, [original]);
}));

test("completion preparation uses exact expected payload and stale clear cannot discard its replacement", () => inBrowser(({ localStorage }) => {
  const first = beginPendingLearningWrite(a, { kind: "completion", completed: true, baseVersion: "unprepared" });
  const updated = replacePendingLearningWrite(first, { kind: "completion", completed: true, baseVersion: 4 });
  assert.ok(updated); assert.equal(updated.id, first.id); assert.equal(updated.createdAt, first.createdAt);
  const raw = localStorage.getItem(operationKey(updated));
  assert.equal(clearPendingLearningWrite(first), false);
  assert.equal(replacePendingLearningWrite(first, { kind: "completion", completed: false, baseVersion: 5 }), null);
  assert.equal(localStorage.getItem(operationKey(updated)), raw);
  assert.equal(clearPendingLearningWrite(updated), true);
  assert.equal(localStorage.getItem(operationKey(updated)), null);
  assert.equal(localStorage.getItem(LOCAL_LEARNER_OWNER_KEY), null);
}));

test("a same-owner independent append does not prevent exact-operation retirement", () => inBrowser(() => {
  const first = beginPendingLearningWrite(a, { kind: "note-edit", noteId: 12, baseVersion: 3, body: "New", baseBody: "Earlier" });
  const second = beginPendingLearningWrite(a, { kind: "note-delete", noteId: 22, baseVersion: 6 });
  assert.equal(clearPendingLearningWrite(first), true);
  assert.deepEqual(readPendingLearningWrites(a).operations, [second]);
  assert.equal(replacePendingLearningWrite(second, { kind: "completion", completed: true, baseVersion: null }), null);
}));

test("multiple positions in the same lesson retain independent exact-operation recovery IDs", () => inBrowser(() => {
  const first = beginPendingLearningWrite(a, { kind: "position", positionSeconds: 120 });
  const second = beginPendingLearningWrite(a, { kind: "position", positionSeconds: 180 });
  assert.notEqual(first.id, second.id);
  assert.deepEqual(readPendingLearningWrites(a).operations, [first, second]);
  assert.equal(clearPendingLearningWrite(first), true);
  assert.deepEqual(readPendingLearningWrites(a).operations, [second]);
}));

test("position journal accepts exact integer bounds and rejects invalid or extra-field payloads", () => inBrowser(({ localStorage }) => {
  for (const positionSeconds of [0, 1_209_600]) {
    const saved = beginPendingLearningWrite(a, { kind: "position", positionSeconds });
    assert.equal(saved.positionSeconds, positionSeconds);
    assert.equal(clearPendingLearningWrite(saved), true);
  }
  for (const positionSeconds of [-1, 1_209_601, 1.5, NaN, Infinity, "120", null]) {
    assert.throws(() => beginPendingLearningWrite(a, { kind: "position", positionSeconds }), storageError);
  }
  assert.throws(() => beginPendingLearningWrite(a, { kind: "position", positionSeconds: 120, completion: true }), storageError);
  assert.equal(localStorage.values.size, 0);
}));

test("position journals remain independent from a different legacy owner and account's position", () => inBrowser(({ localStorage }) => {
  localStorage.setItem(LOCAL_LEARNER_OWNER_KEY, JSON.stringify({ ownerId: a.viewerId }));
  localStorage.setItem(LOCAL_PROGRESS_KEY, "A protected progress");
  const first = beginPendingLearningWrite(a, { kind: "position", positionSeconds: 300 });
  const second = beginPendingLearningWrite(b, { kind: "position", positionSeconds: 90 });
  assert.deepEqual(readPendingLearningWrites(a).operations, [first]);
  assert.deepEqual(readPendingLearningWrites(b).operations, [second]);
  assert.equal(clearPendingLearningWrite({ ...first, viewerId: b.viewerId }), false);
  assert.equal(localStorage.getItem(LOCAL_PROGRESS_KEY), "A protected progress");
  assert.equal(clearPendingLearningWrite(second), true);
  assert.deepEqual(readPendingLearningWrites(a).operations, [first]);
}));

test("two tabs appending between the first tab's read and write retain both unique operation keys", () => inBrowser(({ localStorage }) => {
  const set = localStorage.setItem.bind(localStorage);
  let second, interleaved = false;
  localStorage.setItem = (key, value) => {
    if (!interleaved && key.startsWith(getPendingLearningWritesKey(a))) {
      interleaved = true;
      second = beginPendingLearningWrite(a, { ...note, body: "Concurrent second tab" });
    }
    set(key, value);
  };
  const first = beginPendingLearningWrite(a, note);
  assert.deepEqual(new Set(readPendingLearningWrites(a).operations.map(({ id }) => id)), new Set([first.id, second.id]));
  assert.deepEqual(JSON.parse(localStorage.getItem(operationKey(first))), first);
  assert.deepEqual(JSON.parse(localStorage.getItem(operationKey(second))), second);
}));

test("retiring one operation cannot delete a concurrently appended operation", () => inBrowser(({ localStorage }) => {
  const first = beginPendingLearningWrite(a, note);
  const remove = localStorage.removeItem.bind(localStorage);
  let second;
  localStorage.removeItem = key => {
    if (key === operationKey(first)) second = beginPendingLearningWrite(a, { ...note, body: "Concurrent new save" });
    remove(key);
  };
  assert.equal(clearPendingLearningWrite(first), true);
  assert.deepEqual(readPendingLearningWrites(a).operations, [second]);
}));

test("preparing completion cannot overwrite another tab's concurrent note save", () => inBrowser(({ localStorage }) => {
  const first = beginPendingLearningWrite(a, { kind: "completion", completed: true, baseVersion: "unprepared" });
  const set = localStorage.setItem.bind(localStorage);
  let second, interleaved = false;
  localStorage.setItem = (key, value) => {
    if (!interleaved && key === operationKey(first)) {
      interleaved = true;
      second = beginPendingLearningWrite(a, note);
    }
    set(key, value);
  };
  const prepared = replacePendingLearningWrite(first, { kind: "completion", completed: true, baseVersion: 3 });
  assert.ok(prepared);
  assert.deepEqual(new Set(readPendingLearningWrites(a).operations.map(({ id }) => id)), new Set([prepared.id, second.id]));
  assert.equal(readPendingLearningWrites(a).operations.find(({ id }) => id === prepared.id).baseVersion, 3);
}));

test("an unknown key beneath the current lesson prefix blocks replay without deleting any sibling", () => inBrowser(({ localStorage }) => {
  const first = beginPendingLearningWrite(a, note), raw = localStorage.getItem(operationKey(first));
  const futureKey = `${getPendingLearningWritesKey(a)}future-unsupported-key`;
  localStorage.setItem(futureKey, "{future raw journal");
  assert.deepEqual(readPendingLearningWrites(a), { operations: [], blocked: true });
  assert.equal(clearPendingLearningWrite(first), false);
  assert.throws(() => beginPendingLearningWrite(a, note), storageError);
  assert.equal(localStorage.getItem(operationKey(first)), raw);
  assert.equal(localStorage.getItem(futureKey), "{future raw journal");
}));

test("an earlier shared-collection format is protected rather than silently ignored", () => inBrowser(({ localStorage }) => {
  const key = getPendingLearningWritesKey(a).slice(0, -1);
  localStorage.setItem(key, '{"version":99,"operations":[]}');
  assert.deepEqual(readPendingLearningWrites(a), { operations: [], blocked: true });
  assert.throws(() => beginPendingLearningWrite(a, note), storageError);
  assert.equal(localStorage.getItem(key), '{"version":99,"operations":[]}');
}));

for (const change of [
  () => "{malformed",
  record => JSON.stringify({ ...record, version: 2 }),
  record => JSON.stringify({ ...record, futureField: true }),
  record => JSON.stringify({ ...record, id: "00000000-0000-4000-8000-000000000001" }),
  record => JSON.stringify({ ...record, body: " " }),
  record => JSON.stringify({ ...record, viewerId: "other-owner" }),
  record => JSON.stringify([record, record]),
]) {
  test("malformed, unsupported, mismatched or duplicate records stay byte-exact and block mutation", () => inBrowser(({ localStorage }) => {
    const operation = beginPendingLearningWrite(a, note), key = operationKey(operation);
    const raw = change(JSON.parse(localStorage.getItem(key)));
    localStorage.setItem(key, raw);
    assert.deepEqual(readPendingLearningWrites(a), { operations: [], blocked: true });
    assert.throws(() => beginPendingLearningWrite(a, note), storageError);
    assert.equal(clearPendingLearningWrite(operation), false);
    assert.equal(replacePendingLearningWrite(operation, note), null);
    assert.equal(localStorage.getItem(key), raw);
  }));
}

test("denied durable writes never succeed through a session-only fallback", () => inBrowser(({ localStorage, sessionStorage }) => {
  localStorage.setItem = () => { throw new Error("QuotaExceededError"); };
  assert.throws(() => beginPendingLearningWrite(a, note), storageError);
  assert.equal(localStorage.getItem(getPendingLearningWritesKey(a)), null);
  assert.equal(sessionStorage.getItem(getPendingLearningWritesKey(a)), null, "Clean up only the unchanged attempted session record");
  assert.equal(localStorage.getItem(LOCAL_LEARNER_OWNER_KEY), null);
}));

test("unreadable durable storage blocks creation even when session storage works", () => inBrowser(({ localStorage, sessionStorage }) => {
  localStorage.getItem = () => { throw new Error("SecurityError"); };
  assert.throws(() => beginPendingLearningWrite(a, note), storageError);
  assert.equal(sessionStorage.values.size, 0);
  assert.deepEqual(readPendingLearningWrites(a), { operations: [], blocked: true });
}));

test("an existing session-only record is retained as blocked, not promoted or silently accepted", () => inBrowser(({ localStorage, sessionStorage }) => {
  const operation = beginPendingLearningWrite(a, note), key = operationKey(operation), raw = localStorage.getItem(key);
  localStorage.removeItem(key); sessionStorage.setItem(key, raw);
  assert.deepEqual(readPendingLearningWrites(a), { operations: [], blocked: true });
  assert.equal(clearPendingLearningWrite(operation), false);
  assert.equal(localStorage.getItem(key), null); assert.equal(sessionStorage.getItem(key), raw);
}));

test("a denied legacy owner marker does not block independent authenticated recovery", () => inBrowser(({ localStorage }) => {
  const set = localStorage.setItem.bind(localStorage);
  localStorage.setItem = (key, value) => { if (key === LOCAL_LEARNER_OWNER_KEY) throw new Error("Owner marker denied"); set(key, value); };
  const operation = beginPendingLearningWrite(a, note);
  assert.deepEqual(readPendingLearningWrites(a).operations, [operation]);
  assert.equal(localStorage.getItem(LOCAL_LEARNER_OWNER_KEY), null);
}));

test("authenticated journals do not need legacy claims and never become anonymous migration data", () => inBrowser(({ localStorage, sessionStorage }) => {
  const operation = beginPendingLearningWrite(a, note), key = operationKey(operation), raw = localStorage.getItem(key);
  localStorage.removeItem(LOCAL_LEARNER_OWNER_KEY); sessionStorage.removeItem(LOCAL_LEARNER_OWNER_KEY);
  assert.deepEqual(readPendingLearningWrites(a), { operations: [operation], blocked: false });
  assert.deepEqual(readPendingLearningWrites(b), { operations: [], blocked: false });
  assert.deepEqual(getLocalLearnerOwnership(), { kind: "empty" });
  assert.equal(localStorage.getItem(key), raw); assert.equal(localStorage.getItem(LOCAL_LEARNER_OWNER_KEY), null);
}));

test("silent durable write refusal is detected rather than announced as persisted", () => inBrowser(({ localStorage, sessionStorage }) => {
  localStorage.setItem = () => {};
  assert.throws(() => beginPendingLearningWrite(a, note), storageError);
  assert.equal(localStorage.values.size, 0); assert.equal(sessionStorage.values.size, 0);
}));

test("pending namespace participates in exact-account raw backup/cleanup without legacy claims", () => inBrowser(({ localStorage }) => {
  const operation = beginPendingLearningWrite(a, note), key = operationKey(operation);
  assert.equal(PENDING_LEARNING_WRITES_KEY_PREFIX, LOCAL_PENDING_LEARNING_WRITES_KEY_PREFIX);
  assert.equal(releaseLocalLearnerClaimIfSettled(a.viewerId), true);
  const inspection = inspectAccountLearnerDeviceData(a.viewerId);
  assert.equal(inspection.kind, "owned");
  assert.ok(inspection.snapshot.records.some(record => record.key === key && record.value.includes(operation.id)));
  assert.equal(discardOwnedLearnerDeviceData(b.viewerId, inspection.snapshot), false);
  assert.equal(discardOwnedLearnerDeviceData(a.viewerId, inspection.snapshot), true);
  assert.equal(localStorage.getItem(key), null);
  beginPendingLearningWrite(a, note);
  assert.equal(discardLocalLearnerDeviceData(), true); assert.equal(localStorage.getItem(key), null);
}));

test("backup/deletion for B includes only B journal while preserving A legacy records and journals", () => inBrowser(({ localStorage }) => {
  const first = beginPendingLearningWrite(a, note), second = beginPendingLearningWrite(b, note);
  const aKey = operationKey(first), bKey = operationKey(second);
  localStorage.setItem(LOCAL_LEARNER_OWNER_KEY, JSON.stringify({ ownerId: a.viewerId }));
  localStorage.setItem(LOCAL_PROGRESS_KEY, "A protected progress");
  const inspection = inspectAccountLearnerDeviceData(b.viewerId);
  assert.equal(inspection.kind, "owned");
  assert.deepEqual(inspection.snapshot.records.map(({ key }) => key), [bKey]);
  assert.equal(discardOwnedLearnerDeviceData(b.viewerId, inspection.snapshot), true);
  assert.equal(localStorage.getItem(bKey), null);
  assert.equal(JSON.parse(localStorage.getItem(aKey)).id, first.id);
  assert.equal(localStorage.getItem(LOCAL_PROGRESS_KEY), "A protected progress");
  assert.equal(JSON.parse(localStorage.getItem(LOCAL_LEARNER_OWNER_KEY)).ownerId, a.viewerId);
  assert.ok(second.id);
}));

test("malformed own journal payloads are backed up raw; malformed and foreign keys stay protected", () => inBrowser(({ localStorage }) => {
  const aKey = getPendingLearningWritesKey(a), bKey = getPendingLearningWritesKey(b);
  localStorage.setItem(aKey, "{invalid own journal");
  localStorage.setItem(bKey, "foreign journal");
  localStorage.setItem(`${PENDING_LEARNING_WRITES_KEY_PREFIX}%invalid:opaque`, "unknown owner");
  const inspection = inspectAccountLearnerDeviceData(a.viewerId);
  assert.equal(inspection.kind, "owned");
  assert.deepEqual(inspection.snapshot.records.map(({ key, value }) => [key, value]), [[aKey, "{invalid own journal"]]);
  assert.equal(discardOwnedLearnerDeviceData(a.viewerId, inspection.snapshot), true);
  assert.equal(localStorage.getItem(bKey), "foreign journal");
  assert.equal(localStorage.getItem(`${PENDING_LEARNING_WRITES_KEY_PREFIX}%invalid:opaque`), "unknown owner");
}));

test("logout warning detects only the current account's pending journal, without guest claiming", () => inBrowser(({ localStorage }) => {
  beginPendingLearningWrite(a, note);
  assert.equal(hasPendingLocalLearnerData(a.viewerId), true);
  assert.equal(hasPendingLocalLearnerData(b.viewerId), false);
  assert.equal(hasPendingLocalLearnerData(null), false);
  assert.equal(getLocalLearnerMigrationOutcome(a.viewerId), "pending");
  assert.equal(getLocalLearnerMigrationOutcome(b.viewerId), "settled");
  localStorage.setItem(LOCAL_LEARNER_OWNER_KEY, JSON.stringify({ ownerId: a.viewerId }));
  localStorage.setItem(LOCAL_PROGRESS_KEY, "A protected data");
  beginPendingLearningWrite(b, note);
  assert.equal(hasPendingLocalLearnerData(b.viewerId), true);
}));

test("a new same-account journal after backup invalidates deletion, foreign journals do not", () => inBrowser(({ localStorage }) => {
  const first = beginPendingLearningWrite(a, note);
  const inspection = inspectAccountLearnerDeviceData(a.viewerId);
  beginPendingLearningWrite(b, note);
  assert.equal(isCurrentOwnedLearnerDeviceSnapshot(a.viewerId, inspection.snapshot), true);
  beginPendingLearningWrite({ ...a, lessonId: "two" }, note);
  assert.equal(isCurrentOwnedLearnerDeviceSnapshot(a.viewerId, inspection.snapshot), false);
  assert.equal(discardOwnedLearnerDeviceData(a.viewerId, inspection.snapshot), false);
  assert.notEqual(localStorage.getItem(operationKey(first)), null);
}));

test("invalid payloads and oversized raw composer strings never write a journal", () => inBrowser(({ localStorage }) => {
  for (const invalid of [
    { ...note, body: " " }, { ...note, timestampSeconds: -1 }, { ...note, timestampSeconds: 1.5 },
    { ...note, draftBody: "x".repeat(10001) }, { ...note, authToken: "not-supported" },
    { kind: "note-edit", noteId: 0, baseVersion: 1, body: "New", baseBody: "Old" },
    { kind: "completion", completed: "true", baseVersion: null },
  ]) assert.throws(() => beginPendingLearningWrite(a, invalid), storageError);
  assert.equal(localStorage.values.size, 0);
}));

test("SSR cannot create, expose or mutate a pending journal", () => {
  const previous = globalThis.window; delete globalThis.window;
  try {
    assert.deepEqual(readPendingLearningWrites(a), { operations: [], blocked: true });
    assert.throws(() => beginPendingLearningWrite(a, note), storageError);
  } finally { globalThis.window = previous; }
});
