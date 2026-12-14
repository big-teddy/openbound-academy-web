import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../src");
class MemoryStorage {
  values = new Map();
  get length() { return this.values.size; }
  key(index) { return [...this.values.keys()][index] ?? null; }
  getItem(key) { return this.values.get(key) ?? null; }
  setItem(key, value) { this.values.set(key, String(value)); }
  removeItem(key) { this.values.delete(key); }
}
const course = { id: "course", catalogBinding: { courseRevisionId: 10, courseEditionId: 20, learningObjectId: 30 } };
const lesson = { id: "one", catalogBinding: { lectureId: 40, sourceItemId: "official-one" } };
const USER = "learner-a";
const remoteNote = (overrides = {}) => ({ id: 100, body: "Earlier", timestampSeconds: 42,
  createdAt: "2026-11-02T00:00:00.000Z", updatedAt: "2026-11-02T00:00:00.000Z", syncVersion: 3, deletedAt: null, ...overrides });

/** Production recovery/journal/ownership/CAS modules, mocked transport only. */
function harness() {
  const window = { localStorage: new MemoryStorage(), sessionStorage: new MemoryStorage(), addEventListener() {}, removeEventListener() {} };
  const calls = [], notes = new Map(), requests = new Map(), overrides = {};
  const model = { completion: { version: 3, completed: false }, position: 0, positionWrites: 0, inserts: 0 };
  const defaults = {
    async createRemoteNote(_user, _course, _lesson, body, timestampSeconds, requestId) {
      if (requests.has(requestId)) return { ...notes.get(requests.get(requestId)) };
      const row = remoteNote({ id: 1000 + model.inserts++, body: body.trim(), timestampSeconds });
      notes.set(row.id, row); requests.set(requestId, row.id); return { ...row };
    },
    async readRemoteNoteForRecovery(_user, _course, _lesson, id) { return notes.has(id) ? { ...notes.get(id) } : null; },
    async updateRemoteNote(_user, before, body) {
      const row = notes.get(before.id);
      if (!row || row.syncVersion !== before.syncVersion || row.deletedAt) throw new Error("learning_note_conflict");
      const updated = { ...row, body: body.trim(), syncVersion: row.syncVersion + 1 };
      notes.set(row.id, updated); return { ...updated };
    },
    async deleteRemoteNote(_user, before) {
      const row = notes.get(before.id);
      if (!row || row.syncVersion !== before.syncVersion) throw new Error("learning_note_conflict");
      notes.set(row.id, { ...row, deletedAt: "2026-11-02T01:00:00.000Z", syncVersion: row.syncVersion + 1 });
    },
    async readRemoteCompletionVersion() { return { ...model.completion }; },
    async setRemoteLessonCompletion(_user, _course, _lesson, completed, isCurrent, options) {
      assert.equal(isCurrent(), true);
      assert.equal(options.expectedVersion, model.completion.version, "Recovery may not fetch a newer base and rebase an old intent");
      model.completion = { completed, version: (model.completion.version ?? 0) + 1 };
      model.position = 0;
    },
    async saveRemotePlaybackPosition(_user, _course, _lesson, seconds, options) {
      assert.equal(options.preserveFurthest, true); assert.equal(options.isCurrent(), true);
      if (model.completion.completed || model.position >= seconds) return;
      model.position = seconds; model.positionWrites += 1;
      model.completion.version = (model.completion.version ?? 0) + 1;
    },
  };
  const remote = Object.fromEntries(Object.keys(defaults).map(name => [name, async (...args) => {
    calls.push({ name, args }); return (overrides[name] ?? defaults[name])(...args);
  }]));
  const modules = new Map();
  function load(filename) {
    if (filename === path.join(root, "lib/learning/remote-learning.ts")) return remote;
    if (modules.has(filename)) return modules.get(filename).exports;
    const loadedModule = { exports: {} }; modules.set(filename, loadedModule);
    const compiled = ts.transpileModule(readFileSync(filename, "utf8"), { compilerOptions: {
      module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022,
    } }).outputText;
    vm.runInNewContext(compiled, { module: loadedModule, exports: loadedModule.exports, window, crypto: globalThis.crypto, Date, Error,
      AbortController, setTimeout, clearTimeout,
      require(name) {
        let target = name.startsWith("@/") ? path.join(root, name.slice(2)) : path.resolve(path.dirname(filename), name);
        if (!path.extname(target)) target += ".ts";
        return load(target);
      },
    });
    return loadedModule.exports;
  }
  const api = load(path.join(root, "lib/learning/pending-write-recovery.ts"));
  const journal = load(path.join(root, "lib/learning/pending-learning-writes.ts"));
  const local = load(path.join(root, "lib/learning/local-learner-data.ts"));
  const edits = load(path.join(root, "lib/learning/local-note-edit-draft.ts"));
  const volatile = load(path.join(root, "lib/learning/volatile-note-drafts.ts"));
  const scope = api.learningWriteScope(USER, course, lesson);
  const plain = value => JSON.parse(JSON.stringify(value));
  return {
    ...api, journal, local, edits, volatile, scope, window, calls, notes, requests, overrides, model, defaults, plain,
    begin: payload => journal.beginPendingLearningWrite(scope, payload),
    read: () => journal.readPendingLearningWrites(scope),
    recover: (kinds, current, timeoutMs, currentLesson = lesson) => api.recoverPendingLearningWrites(USER, course, currentLesson, kinds, current, timeoutMs),
    legacyOwner(id = USER) { for (const storage of [window.localStorage, window.sessionStorage]) storage.setItem(local.LOCAL_LEARNER_OWNER_KEY, JSON.stringify({ ownerId: id })); },
    setDraft(body) { window.localStorage.setItem(`${local.LOCAL_NOTE_DRAFT_KEY_PREFIX}course:one`, body); },
    getDraft() { return window.localStorage.getItem(`${local.LOCAL_NOTE_DRAFT_KEY_PREFIX}course:one`); },
  };
}

test("position recovery never replays or clears a different or unidentified YouTube timeline", async () => {
  const h = harness();
  const originalId = "i4u7SZjoAs4";
  const replacementId = "yLb_a1EE888";
  const original = h.begin({ kind: "position", positionSeconds: 51, youtubeVideoId: originalId });
  const legacy = h.begin({ kind: "position", positionSeconds: 74 });
  const current = h.begin({ kind: "position", positionSeconds: 12, youtubeVideoId: replacementId });
  const result = await h.recover(["position"], () => true, undefined, { ...lesson, playback: { kind: "youtube", videoId: replacementId } });
  assert.equal(result.recovered.length, 1);
  assert.equal(result.recovered[0].id, current.id);
  assert.equal(h.model.position, 12);
  assert.equal(h.model.positionWrites, 1);
  assert.deepEqual(h.plain(result.conflicts.map(({ id }) => id)).sort(), [original.id, legacy.id].sort());
  assert.deepEqual(h.plain(h.read().operations.map(({ id }) => id)).sort(), [original.id, legacy.id].sort());
});

test("an explicit completion acknowledgement resets only the current tagged timeline", () => {
  const h = harness();
  const oldVideo = "i4u7SZjoAs4", currentVideo = "yLb_a1EE888";
  const record = { course: { lessonId: "one", completedLessonIds: ["two"], positionSecondsByLesson: { one: 71 },
    youtubePositionsByLesson: { one: { [oldVideo]: 51, [currentVideo]: 18 } }, updatedAt: "2026-11-01T00:00:00.000Z" } };
  const key = h.local.LOCAL_PROGRESS_KEY;
  h.window.localStorage.setItem(key, JSON.stringify(record));
  const operation = h.begin({ kind: "completion", completed: false, baseVersion: 3 });
  assert.equal(h.acknowledgePendingLearningWrite(operation, { ...lesson, playback: { kind: "youtube", videoId: currentVideo } }), true);
  const after = JSON.parse(h.window.localStorage.getItem(key));
  const legacyCourse = { ...record.course };
  delete legacyCourse.youtubePositionsByLesson;
  assert.deepEqual(after, { course: legacyCourse });
  assert.deepEqual(JSON.parse(h.window.localStorage.getItem(h.local.LOCAL_VIDEO_PROGRESS_KEY)),
    { course: { one: { [oldVideo]: 51, [currentVideo]: 0 } } });
});

test("lost create ACK retries the same request ID without a duplicate row and clears only its exact raw composer", async () => {
  const h = harness(); h.setDraft(" New note ");
  const op = h.begin({ kind: "note-create", body: "New note", timestampSeconds: 42, draftBody: " New note " });
  h.notes.set(100, remoteNote({ body: "New note" })); h.requests.set(op.id, 100);
  const result = await h.recover(["note-create"]);
  assert.equal(result.recovered.length, 1); assert.equal(result.remaining.length, 0);
  assert.equal(h.calls[0].args[5], op.id); assert.equal(h.model.inserts, 0); assert.equal(h.notes.size, 1);
  assert.equal(h.getDraft(), null); assert.equal(h.read().operations.length, 0);
});

test("newer composer and unrelated edit input survive acknowledgement", async () => {
  const h = harness(); h.setDraft("Newer input");
  const op = h.begin({ kind: "note-create", body: "Already submitted", timestampSeconds: null, draftBody: "Earlier input" });
  const result = await h.recover(["note-create"]);
  assert.equal(result.recovered[0].id, op.id); assert.equal(h.getDraft(), "Newer input");
  const edit = h.begin({ kind: "note-edit", noteId: 100, baseVersion: 3, body: "Desired", baseBody: "Earlier" });
  h.edits.writeLocalNoteEditDraft(h.scope, { noteId: "remote-100", body: "Newer edit", baseBody: "Earlier", baseVersion: 3 });
  const raw = h.window.sessionStorage.getItem(h.edits.getLocalNoteEditDraftKey(h.scope));
  assert.equal(h.acknowledgePendingLearningWrite(edit), true);
  assert.equal(h.window.sessionStorage.getItem(h.edits.getLocalNoteEditDraftKey(h.scope)), raw);
});

test("migration creates with no draftBody never clear coincidentally identical composers", async () => {
  const h = harness(); h.setDraft("Identical");
  h.begin({ kind: "note-create", body: "Identical", timestampSeconds: null });
  await h.recover(["note-create"]); assert.equal(h.getDraft(), "Identical");
});

test("deleted idempotent create results remain conflicts and never resurrect notes or discard the composer", async () => {
  const h = harness(); h.setDraft("Deleted note");
  const op = h.begin({ kind: "note-create", body: "Deleted note", timestampSeconds: 42, draftBody: "Deleted note" });
  h.notes.set(100, remoteNote({ body: "Deleted note", deletedAt: "2026-11-02T01:00:00.000Z" })); h.requests.set(op.id, 100);
  const result = await h.recover(["note-create"]);
  assert.equal(result.conflicts.length, 1); assert.equal(result.remaining.length, 1); assert.equal(h.model.inserts, 0);
  assert.equal(h.getDraft(), "Deleted note");
});

test("already-desired edit settles without rewriting a newer version and cleans its exact edit draft", async () => {
  const h = harness(); h.notes.set(100, remoteNote({ body: "Desired", syncVersion: 8 }));
  const op = h.begin({ kind: "note-edit", noteId: 100, baseVersion: 3, body: " Desired ", baseBody: "Earlier" });
  h.edits.writeLocalNoteEditDraft(h.scope, { noteId: "remote-100", body: op.body, baseBody: op.baseBody, baseVersion: op.baseVersion });
  const result = await h.recover(["note-edit"]);
  assert.equal(result.recovered.length, 1); assert.equal(h.calls.filter(call => call.name === "updateRemoteNote").length, 0);
  assert.equal(h.edits.readLocalNoteEditDraft(h.scope), null);
});

test("edit retries only its original CAS and confirms one lost ACK with a read", async () => {
  const h = harness(); h.notes.set(100, remoteNote());
  h.begin({ kind: "note-edit", noteId: 100, baseVersion: 3, body: "Desired", baseBody: "Earlier" });
  h.overrides.updateRemoteNote = async (...args) => { await h.defaults.updateRemoteNote(...args); throw new Error("lost ACK"); };
  const result = await h.recover(["note-edit"]);
  assert.equal(result.recovered.length, 1); assert.equal(h.notes.get(100).body, "Desired");
  assert.equal(h.calls.filter(call => call.name === "updateRemoteNote").length, 1);
  assert.equal(h.calls.filter(call => call.name === "readRemoteNoteForRecovery").length, 2);
});

test("newer remote edits conflict without rebasing and reconstruct only a missing draft", async () => {
  const h = harness(); h.notes.set(100, remoteNote({ body: "Other device", syncVersion: 7 }));
  h.begin({ kind: "note-edit", noteId: 100, baseVersion: 3, body: "My retained edit", baseBody: "Earlier" });
  const result = await h.recover(["note-edit"]);
  assert.equal(result.conflicts.length, 1); assert.equal(result.remaining.length, 1);
  const draft = h.edits.readLocalNoteEditDraft(h.scope);
  assert.equal(draft.body, "My retained edit"); assert.equal(draft.conflict, true);
  assert.equal(h.calls.some(call => call.name === "updateRemoteNote"), false);
  h.edits.writeLocalNoteEditDraft(h.scope, { noteId: "remote-100", body: "Even newer input", baseBody: "Other device", baseVersion: 7 });
  await h.recover(["note-edit"]); assert.equal(h.edits.readLocalNoteEditDraft(h.scope).body, "Even newer input");
});

for (const remote of [null, remoteNote({ deletedAt: "2026-11-02T00:00:00.000Z" })]) {
  test("missing or already-deleted delete targets settle without a second delete", async () => {
    const h = harness(); if (remote) h.notes.set(100, remote);
    h.begin({ kind: "note-delete", noteId: 100, baseVersion: 3 });
    const result = await h.recover(["note-delete"]);
    assert.equal(result.recovered.length, 1); assert.equal(h.calls.some(call => call.name === "deleteRemoteNote"), false);
  });
}

test("delete with a newer target version stays pending/conflicted without deleting it", async () => {
  const h = harness(); h.notes.set(100, remoteNote({ syncVersion: 9 }));
  h.begin({ kind: "note-delete", noteId: 100, baseVersion: 3 });
  const result = await h.recover(["note-delete"]);
  assert.equal(result.conflicts.length, 1); assert.equal(h.notes.get(100).deletedAt, null);
});

test("delete lost ACK is confirmed read-only exactly once", async () => {
  const h = harness(); h.notes.set(100, remoteNote()); h.begin({ kind: "note-delete", noteId: 100, baseVersion: 3 });
  h.overrides.deleteRemoteNote = async (...args) => { await h.defaults.deleteRemoteNote(...args); throw new Error("lost ACK"); };
  const result = await h.recover(["note-delete"]);
  assert.equal(result.recovered.length, 1);
  assert.equal(h.calls.filter(call => call.name === "readRemoteNoteForRecovery").length, 2);
  assert.equal(h.calls.filter(call => call.name === "deleteRemoteNote").length, 1);
});

test("unprepared opposite completion remains unchanged and requires manual review", async () => {
  const h = harness(); const op = h.begin({ kind: "completion", completed: true, baseVersion: "unprepared" });
  const result = await h.recover(["completion"]);
  assert.equal(result.conflicts.length, 1); assert.deepEqual(h.plain(h.read().operations), h.plain([op]));
  assert.equal(h.calls.some(call => call.name === "setRemoteLessonCompletion"), false);
});

test("newer opposite completion conflicts, never obtains a new base version to overwrite it", async () => {
  const h = harness(); h.model.completion = { completed: false, version: 9 };
  h.begin({ kind: "completion", completed: true, baseVersion: 3 });
  const result = await h.recover(["completion"]);
  assert.equal(result.conflicts.length, 1); assert.equal(h.model.completion.completed, false);
  assert.equal(h.calls.some(call => call.name === "setRemoteLessonCompletion"), false);
});

test("completion retry passes its exact base, including null for a missing row, and confirms a lost ACK", async () => {
  const h = harness(); h.model.completion = { completed: false, version: null };
  h.begin({ kind: "completion", completed: true, baseVersion: null });
  h.overrides.setRemoteLessonCompletion = async (...args) => { await h.defaults.setRemoteLessonCompletion(...args); throw new Error("lost ACK"); };
  const result = await h.recover(["completion"]);
  assert.equal(result.recovered.length, 1); assert.equal(h.model.completion.completed, true);
  const write = h.calls.find(call => call.name === "setRemoteLessonCompletion"); assert.equal(write.args[5].expectedVersion, null);
  assert.equal(h.calls.filter(call => call.name === "readRemoteCompletionVersion").length, 2);
});

test("already-desired completion retires only that lesson's local markers without changing other state", async () => {
  const h = harness(); h.legacyOwner(); h.model.completion = { completed: true, version: 9 };
  const record = { course: { lessonId: "two", completedLessonIds: ["one", "two"], positionSecondsByLesson: { one: 42, two: 99 }, updatedAt: "2026-11-01T00:00:00.000Z" }, other: { lessonId: "x", completedLessonIds: ["x"], updatedAt: "2026-11-01T01:00:00.000Z" } };
  h.window.localStorage.setItem(h.local.LOCAL_PROGRESS_KEY, JSON.stringify(record));
  h.begin({ kind: "completion", completed: true, baseVersion: "unprepared" });
  const result = await h.recover(["completion"]);
  assert.equal(result.recovered.length, 1); assert.equal(h.calls.some(call => call.name === "setRemoteLessonCompletion"), false);
  const remaining = JSON.parse(h.window.localStorage.getItem(h.local.LOCAL_PROGRESS_KEY));
  assert.deepEqual(remaining, { ...record, course: { ...record.course, completedLessonIds: ["two"], positionSecondsByLesson: { two: 99 } } });
});

test("failed checkpoint cleanup retains the journal until cleanup can complete", () => {
  const h = harness(); h.legacyOwner();
  h.window.localStorage.setItem(h.local.LOCAL_PROGRESS_KEY, JSON.stringify({ course: { lessonId: "one", completedLessonIds: ["one"], updatedAt: "2026-11-01T00:00:00.000Z" } }));
  const op = h.begin({ kind: "completion", completed: true, baseVersion: 3 });
  const set = h.window.localStorage.setItem.bind(h.window.localStorage);
  h.window.localStorage.setItem = (key, value) => { if (key === h.local.LOCAL_PROGRESS_KEY) throw new Error("QuotaExceededError"); set(key, value); };
  assert.equal(h.acknowledgePendingLearningWrite(op), false); assert.equal(h.read().operations.length, 1);
  h.window.localStorage.setItem = set;
  assert.equal(h.acknowledgePendingLearningWrite(op), true); assert.equal(h.read().operations.length, 0);
});

test("retired or replaced journal snapshots cannot clean newer input", () => {
  const h = harness(); h.setDraft("New note");
  const op = h.begin({ kind: "note-create", body: "New note", timestampSeconds: null, draftBody: "New note" });
  const updated = h.journal.replacePendingLearningWrite(op, { kind: "note-create", body: "Changed", timestampSeconds: null, draftBody: "Changed" });
  assert.ok(updated); assert.equal(h.acknowledgePendingLearningWrite(op), false); assert.equal(h.getDraft(), "New note");
});

test("scope change/disposal after a read prevents mutation and acknowledgement", async () => {
  const h = harness(); let active = true; h.notes.set(100, remoteNote());
  h.begin({ kind: "note-edit", noteId: 100, baseVersion: 3, body: "Desired", baseBody: "Earlier" });
  h.overrides.readRemoteNoteForRecovery = async (...args) => { const row = await h.defaults.readRemoteNoteForRecovery(...args); active = false; return row; };
  const result = await h.recover(["note-edit"], () => active);
  assert.equal(result.blocked, true); assert.equal(result.recovered.length, 0); assert.equal(result.remaining.length, 0);
  assert.equal(h.calls.some(call => call.name === "updateRemoteNote"), false); assert.equal(h.read().operations.length, 1);
});

test("requested kinds do not replay unrelated operations", async () => {
  const h = harness(); h.begin({ kind: "note-create", body: "Retain", timestampSeconds: null });
  const result = await h.recover(["completion"]);
  assert.equal(result.remaining.length, 0); assert.equal(h.calls.length, 0); assert.equal(h.read().operations.length, 1);
});

test("B's confirmed cloud write never reads or changes A's protected legacy checkpoint/draft", async () => {
  const h = harness(); h.legacyOwner("learner-a"); h.setDraft("A private composer");
  const raw = JSON.stringify({ course: { lessonId: "one", completedLessonIds: ["one"], updatedAt: "2026-11-01T00:00:00.000Z" } });
  h.window.localStorage.setItem(h.local.LOCAL_PROGRESS_KEY, raw);
  const scope = h.learningWriteScope("learner-b", course, lesson);
  h.journal.beginPendingLearningWrite(scope, { kind: "note-create", body: "B note", timestampSeconds: null, draftBody: "B note" });
  const result = await h.recoverPendingLearningWrites("learner-b", course, lesson, ["note-create"]);
  assert.equal(result.recovered.length, 1); assert.equal(h.getDraft(), "A private composer");
  assert.equal(h.window.localStorage.getItem(h.local.LOCAL_PROGRESS_KEY), raw);
  assert.equal(h.journal.readPendingLearningWrites(scope).operations.length, 0);
});

test("disposal after a create commits retains its request ID for one-row recovery on the next attempt", async () => {
  const h = harness(); let active = true; h.setDraft("Pending create");
  const op = h.begin({ kind: "note-create", body: "Pending create", timestampSeconds: null, draftBody: "Pending create" });
  h.overrides.createRemoteNote = async (...args) => { const created = await h.defaults.createRemoteNote(...args); active = false; return created; };
  const stopped = await h.recover(["note-create"], () => active);
  assert.equal(stopped.blocked, true); assert.equal(h.model.inserts, 1); assert.equal(h.read().operations[0].id, op.id);
  active = true; delete h.overrides.createRemoteNote;
  const recovered = await h.recover(["note-create"], () => active);
  assert.equal(recovered.recovered.length, 1); assert.equal(h.model.inserts, 1); assert.equal(h.getDraft(), null);
});

test("a request-scope conflict is explicit and preserves the pending create", async () => {
  const h = harness(); h.begin({ kind: "note-create", body: "Keep", timestampSeconds: null });
  h.overrides.createRemoteNote = async () => { throw Object.assign(new Error("note_request_scope_conflict"), { code: "22023" }); };
  const result = await h.recover(["note-create"]);
  assert.equal(result.conflicts.length, 1); assert.equal(result.remaining.length, 1);
});

test("failed matching composer cleanup cannot retire its successful write journal", () => {
  const h = harness(); h.setDraft("Keep until cleanup");
  const op = h.begin({ kind: "note-create", body: "Keep until cleanup", timestampSeconds: null, draftBody: "Keep until cleanup" });
  const remove = h.window.localStorage.removeItem.bind(h.window.localStorage);
  h.window.localStorage.removeItem = key => { if (key === `${h.local.LOCAL_NOTE_DRAFT_KEY_PREFIX}course:one`) throw new Error("denied"); remove(key); };
  assert.equal(h.acknowledgePendingLearningWrite(op), false); assert.equal(h.read().operations.length, 1);
  assert.equal(h.getDraft(), "Keep until cleanup");
});

test("failed edit cleanup leaves its persisted draft and journal without a hiding tombstone", () => {
  const h = harness(); const op = h.begin({ kind: "note-edit", noteId: 100, baseVersion: 3, body: "Typed", baseBody: "Earlier" });
  h.edits.writeLocalNoteEditDraft(h.scope, { noteId: "remote-100", body: op.body, baseBody: op.baseBody, baseVersion: op.baseVersion });
  const key = h.edits.getLocalNoteEditDraftKey(h.scope), raw = h.window.sessionStorage.getItem(key);
  const remove = h.window.sessionStorage.removeItem.bind(h.window.sessionStorage);
  h.window.sessionStorage.removeItem = name => { if (name === key) throw new Error("denied"); remove(name); };
  assert.equal(h.acknowledgePendingLearningWrite(op), false);
  assert.equal(h.edits.readLocalNoteEditDraft(h.scope).body, "Typed");
  assert.equal(h.window.sessionStorage.getItem(key), raw); assert.equal(h.read().operations.length, 1);
});

test("an unconfirmed CAS failure has one confirmation read and remains pending without retry loops", async () => {
  const h = harness(); h.begin({ kind: "completion", completed: true, baseVersion: 3 });
  h.overrides.setRemoteLessonCompletion = async () => { throw new Error("offline"); };
  const result = await h.recover(["completion"]);
  assert.equal(result.recovered.length, 0); assert.equal(result.conflicts.length, 0); assert.equal(result.remaining.length, 1);
  assert.equal(h.calls.filter(call => call.name === "setRemoteLessonCompletion").length, 1);
  assert.equal(h.calls.filter(call => call.name === "readRemoteCompletionVersion").length, 2);
});

test("B completion acknowledgement leaves A's local completed markers and position untouched", async () => {
  const h = harness(); h.legacyOwner("learner-a"); h.model.completion = { completed: true, version: 4 };
  const raw = JSON.stringify({ course: { lessonId: "one", completedLessonIds: ["one"], positionSecondsByLesson: { one: 42 }, updatedAt: "2026-11-01T00:00:00.000Z" } });
  h.window.localStorage.setItem(h.local.LOCAL_PROGRESS_KEY, raw);
  const scope = h.learningWriteScope("learner-b", course, lesson);
  h.journal.beginPendingLearningWrite(scope, { kind: "completion", completed: true, baseVersion: 3 });
  const result = await h.recoverPendingLearningWrites("learner-b", course, lesson, ["completion"]);
  assert.equal(result.recovered.length, 1); assert.equal(h.window.localStorage.getItem(h.local.LOCAL_PROGRESS_KEY), raw);
});

test("position recovery is monotonic and acknowledges only its journal, not legacy completion/position data", async () => {
  const h = harness(); h.legacyOwner(); h.model.position = 10;
  const raw = JSON.stringify({ course: { lessonId: "two", completedLessonIds: ["one"], positionSecondsByLesson: { one: 100, two: 99 }, updatedAt: "2026-11-01T00:00:00.000Z" } });
  h.window.localStorage.setItem(h.local.LOCAL_PROGRESS_KEY, raw);
  h.begin({ kind: "position", positionSeconds: 42 });
  const result = await h.recover(["position"]);
  assert.equal(result.recovered.length, 1); assert.equal(h.model.position, 42); assert.equal(h.model.positionWrites, 1);
  assert.equal(h.window.localStorage.getItem(h.local.LOCAL_PROGRESS_KEY), raw);
});

test("position lost ACK remains durable then retries without a second mutation or backwards seek", async () => {
  const h = harness(); h.model.position = 10; h.begin({ kind: "position", positionSeconds: 42 });
  h.overrides.saveRemotePlaybackPosition = async (...args) => { await h.defaults.saveRemotePlaybackPosition(...args); throw new Error("lost ACK"); };
  const first = await h.recover(["position"]);
  assert.equal(first.remaining.length, 1); assert.equal(h.model.position, 42); assert.equal(h.model.positionWrites, 1);
  delete h.overrides.saveRemotePlaybackPosition;
  h.model.position = 90;
  const second = await h.recover(["position"]);
  assert.equal(second.recovered.length, 1); assert.equal(h.model.position, 90); assert.equal(h.model.positionWrites, 1);
});

test("a completed server lecture settles position recovery without resetting completion or its version", async () => {
  const h = harness(); h.model.completion = { completed: true, version: 9 }; h.begin({ kind: "position", positionSeconds: 42 });
  const result = await h.recover(["position"]);
  assert.equal(result.recovered.length, 1); assert.equal(h.model.positionWrites, 0);
  assert.deepEqual(h.model.completion, { completed: true, version: 9 });
});

for (const completed of [true, false]) {
  test(`prepared completion ${completed} runs before an earlier position journal so reset/CAS ordering is safe`, async () => {
    const h = harness(); h.model.completion = { completed: !completed, version: 3 };
    h.begin({ kind: "position", positionSeconds: 42 });
    h.begin({ kind: "completion", completed, baseVersion: 3 });
    const result = await h.recover(["position", "completion"]);
    assert.equal(result.recovered.length, 2); assert.equal(result.remaining.length, 0);
    const writes = h.calls.filter(call => ["setRemoteLessonCompletion", "saveRemotePlaybackPosition"].includes(call.name));
    assert.deepEqual(writes.map(call => call.name), ["setRemoteLessonCompletion", "saveRemotePlaybackPosition"]);
    assert.equal(h.model.completion.completed, completed); assert.equal(h.model.position, completed ? 0 : 42);
  });
}

test("position recovery waits while an opposite completion remains conflicted or unprepared", async () => {
  const h = harness(); h.model.completion = { completed: true, version: 9 };
  h.begin({ kind: "position", positionSeconds: 42 });
  h.begin({ kind: "completion", completed: false, baseVersion: "unprepared" });
  const result = await h.recover(["position", "completion"]);
  assert.equal(result.conflicts.length, 1); assert.equal(result.remaining.length, 2);
  assert.equal(h.calls.some(call => call.name === "saveRemotePlaybackPosition"), false);
});

test("a blackholed recovery read returns pending at its deadline and a late response cannot mutate or acknowledge", async () => {
  const h = harness(); h.notes.set(100, remoteNote());
  const first = h.begin({ kind: "note-edit", noteId: 100, baseVersion: 3, body: "Keep my edit", baseBody: "Earlier" });
  const second = h.begin({ kind: "note-delete", noteId: 101, baseVersion: 1 });
  let release;
  const blackhole = new Promise(resolve => { release = resolve; });
  h.overrides.readRemoteNoteForRecovery = async () => blackhole;
  const result = await h.recover(["note-edit", "note-delete"], () => true, 5);
  assert.equal(result.blocked, false); assert.equal(result.recovered.length, 0); assert.equal(result.remaining.length, 2);
  assert.equal(h.calls.length, 1, "Stop after the first timeout instead of waiting for each queued operation");
  assert.deepEqual(h.plain(h.read().operations.map(op => op.id)), [first.id, second.id]);
  release(remoteNote());
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(h.calls.some(call => call.name === "updateRemoteNote" || call.name === "deleteRemoteNote"), false);
  assert.equal(h.notes.get(100).body, "Earlier"); assert.equal(h.read().operations.length, 2);
});

test("a write response arriving after the deadline leaves its stable journal until later reconciliation", async () => {
  const h = harness(); h.setDraft("Keep original raw");
  const operation = h.begin({ kind: "note-create", body: "Keep original raw", timestampSeconds: null, draftBody: "Keep original raw" });
  let release;
  h.overrides.createRemoteNote = (...args) => new Promise(resolve => {
    release = async () => resolve(await h.defaults.createRemoteNote(...args));
  });
  const timedOut = await h.recover(["note-create"], () => true, 5);
  assert.equal(timedOut.remaining[0].id, operation.id); assert.equal(h.getDraft(), "Keep original raw");
  await release(); await new Promise(resolve => setImmediate(resolve));
  assert.equal(h.model.inserts, 1); assert.equal(h.read().operations[0].id, operation.id); assert.equal(h.getDraft(), "Keep original raw");
  delete h.overrides.createRemoteNote;
  const recovered = await h.recover(["note-create"]);
  assert.equal(recovered.recovered.length, 1); assert.equal(h.model.inserts, 1); assert.equal(h.getDraft(), null);
});
