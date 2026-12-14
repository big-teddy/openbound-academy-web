import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";
import * as journal from "../src/lib/learning/pending-learning-writes.ts";
import * as learner from "../src/lib/learning/local-learner-data.ts";
import { MAX_LEARNING_NOTE_LENGTH } from "../src/lib/learning/local-note-schema.ts";

const scope = { viewerId: "qa-a", courseId: "course", lessonId: "one", courseRevisionId: 10 };
const other = { ...scope, viewerId: "qa-b" };
const tagged = { kind: "position", positionSeconds: 51, youtubeVideoId: "i4u7SZjoAs4" };
const note = { kind: "note-create", body: "Synthetic note", timestampSeconds: 16 };
const legacyKey = (operation) => `${journal.getPendingLearningWritesKey(operation)}${operation.id}`;
const videoKey = (operation) => `${journal.getPendingVideoPositionWritesKey(operation)}${operation.id}`;
const storageError = (error) => error?.message === "learning_recovery_storage_unavailable";

// Frozen verbatim from repository commit 4869acd65be610c2c1d8a4bda372b33d1df7f772,
// apps/web/src/lib/learning/pending-learning-writes.ts. Keep the actual parser,
// without requiring historical Git objects or network access in shallow CI.
const oldSource = [
  "\"use client\";",
  "",
  "import {",
  "  LOCAL_PENDING_LEARNING_WRITES_KEY_PREFIX,",
  "  getPendingLearningAccountKeyPrefix,",
  "} from \"./local-learner-data.ts\";",
  "import { MAX_LEARNING_NOTE_LENGTH } from \"./local-note-schema.ts\";",
  "",
  "export type PendingLearningWriteScope = {",
  "  viewerId: string;",
  "  courseId: string;",
  "  lessonId: string;",
  "  courseRevisionId: number;",
  "};",
  "export type PendingLearningWritePayload =",
  "  | { kind: \"note-create\"; body: string; timestampSeconds: number | null; draftBody?: string | null }",
  "  | { kind: \"note-edit\"; noteId: number; baseVersion: number; body: string; baseBody: string }",
  "  | { kind: \"note-delete\"; noteId: number; baseVersion: number }",
  "  | { kind: \"position\"; positionSeconds: number }",
  "  | { kind: \"completion\"; completed: boolean; baseVersion: number | null | \"unprepared\" };",
  "export type PendingLearningWrite = PendingLearningWriteScope & PendingLearningWritePayload & {",
  "  version: 1;",
  "  id: string;",
  "  createdAt: string;",
  "};",
  "",
  "export const PENDING_LEARNING_WRITES_KEY_PREFIX = LOCAL_PENDING_LEARNING_WRITES_KEY_PREFIX;",
  "const commonKeys = [\"version\", \"id\", \"viewerId\", \"courseId\", \"lessonId\", \"courseRevisionId\", \"createdAt\"];",
  "const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;",
  "const isRecord = (value: unknown): value is Record<string, unknown> => Boolean(value && typeof value === \"object\" && !Array.isArray(value));",
  "const positiveInteger = (value: unknown): value is number => Number.isSafeInteger(value) && Number(value) > 0;",
  "const text = (value: unknown): value is string => typeof value === \"string\" && value.length > 0 && value.length <= 500;",
  "const noteBody = (value: unknown): value is string => typeof value === \"string\" && value.length <= MAX_LEARNING_NOTE_LENGTH && Boolean(value.trim());",
  "const knownKeys = (value: Record<string, unknown>, keys: string[]) => Object.keys(value).every((key) => keys.includes(key));",
  "",
  "function isScope(value: PendingLearningWriteScope) {",
  "  return value && text(value.viewerId) && text(value.courseId) && text(value.lessonId) && positiveInteger(value.courseRevisionId);",
  "}",
  "",
  "function payload(value: unknown): PendingLearningWritePayload | null {",
  "  if (!isRecord(value)) return null;",
  "  if (value.kind === \"note-create\" && knownKeys(value, [\"kind\", \"body\", \"timestampSeconds\", \"draftBody\"]) && noteBody(value.body) &&",
  "    (value.timestampSeconds === null || (Number.isSafeInteger(value.timestampSeconds) && Number(value.timestampSeconds) >= 0)) &&",
  "    (value.draftBody === undefined || value.draftBody === null || (typeof value.draftBody === \"string\" && value.draftBody.length <= MAX_LEARNING_NOTE_LENGTH))) {",
  "    return { kind: \"note-create\", body: value.body, timestampSeconds: value.timestampSeconds as number | null,",
  "      ...(value.draftBody !== undefined ? { draftBody: value.draftBody as string | null } : {}) };",
  "  }",
  "  if (value.kind === \"note-edit\" && knownKeys(value, [\"kind\", \"noteId\", \"baseVersion\", \"body\", \"baseBody\"]) &&",
  "    positiveInteger(value.noteId) && positiveInteger(value.baseVersion) && noteBody(value.body) && typeof value.baseBody === \"string\" && value.baseBody.length <= MAX_LEARNING_NOTE_LENGTH) {",
  "    return { kind: \"note-edit\", noteId: value.noteId, baseVersion: value.baseVersion, body: value.body, baseBody: value.baseBody };",
  "  }",
  "  if (value.kind === \"note-delete\" && knownKeys(value, [\"kind\", \"noteId\", \"baseVersion\"]) && positiveInteger(value.noteId) && positiveInteger(value.baseVersion)) {",
  "    return { kind: \"note-delete\", noteId: value.noteId, baseVersion: value.baseVersion };",
  "  }",
  "  if (value.kind === \"position\" && knownKeys(value, [\"kind\", \"positionSeconds\"]) &&",
  "    Number.isSafeInteger(value.positionSeconds) && Number(value.positionSeconds) >= 0 && Number(value.positionSeconds) <= 1_209_600) {",
  "    return { kind: \"position\", positionSeconds: Number(value.positionSeconds) };",
  "  }",
  "  if (value.kind === \"completion\" && knownKeys(value, [\"kind\", \"completed\", \"baseVersion\"]) && typeof value.completed === \"boolean\" &&",
  "    (value.baseVersion === null || value.baseVersion === \"unprepared\" || positiveInteger(value.baseVersion))) {",
  "    return { kind: \"completion\", completed: value.completed, baseVersion: value.baseVersion };",
  "  }",
  "  return null;",
  "}",
  "",
  "function operation(value: unknown, scope: PendingLearningWriteScope): PendingLearningWrite | null {",
  "  if (!isRecord(value) || value.version !== 1 || typeof value.id !== \"string\" || !uuid.test(value.id) ||",
  "    typeof value.createdAt !== \"string\" || !Number.isFinite(Date.parse(value.createdAt)) || new Date(value.createdAt).toISOString() !== value.createdAt ||",
  "    value.viewerId !== scope.viewerId || value.courseId !== scope.courseId || value.lessonId !== scope.lessonId || value.courseRevisionId !== scope.courseRevisionId) return null;",
  "  const rawPayload = Object.fromEntries(Object.entries(value).filter(([key]) => !commonKeys.includes(key)));",
  "  const parsed = payload(rawPayload);",
  "  if (!parsed) return null;",
  "  return { version: 1, id: value.id, viewerId: scope.viewerId, courseId: scope.courseId, lessonId: scope.lessonId,",
  "    courseRevisionId: scope.courseRevisionId, createdAt: value.createdAt, ...parsed };",
  "}",
  "",
  "export function getPendingLearningWritesKey(scope: PendingLearningWriteScope) {",
  "  return `${getPendingLearningAccountKeyPrefix(scope.viewerId)}${encodeURIComponent(JSON.stringify([scope.courseId, scope.lessonId, scope.courseRevisionId]))}:`;",
  "}",
  "",
  "type StoredOperation = { key: string; raw: string; operation: PendingLearningWrite };",
  "type Collection = { records: StoredOperation[]; operations: PendingLearningWrite[] };",
  "",
  "function scopeKeys(storage: Storage, prefix: string) {",
  "  const keys: string[] = [];",
  "  for (let index = 0; index < storage.length; index += 1) {",
  "    const key = storage.key(index);",
  "    if (key?.startsWith(prefix)) keys.push(key);",
  "  }",
  "  return keys;",
  "}",
  "",
  "function collection(scope: PendingLearningWriteScope): Collection | null {",
  "  if (typeof window === \"undefined\" || !isScope(scope)) return null;",
  "  let prefix: string;",
  "  try { prefix = getPendingLearningWritesKey(scope); } catch { return null; }",
  "  try {",
  "    // No session-only fallback: an acknowledged network write must have a",
  "    // recovery intent that survives closing every tab. A pre-existing session",
  "    // copy is ambiguous and is preserved rather than promoted or overwritten.",
  "    if (scopeKeys(window.sessionStorage, prefix).length ||",
  "      window.sessionStorage.getItem(prefix.slice(0, -1)) !== null ||",
  "      window.localStorage.getItem(prefix.slice(0, -1)) !== null) return null;",
  "    const records: StoredOperation[] = [];",
  "    for (const key of scopeKeys(window.localStorage, prefix)) {",
  "      const raw = window.localStorage.getItem(key);",
  "      if (raw === null) continue;",
  "      const parsed = operation(JSON.parse(raw), scope);",
  "      if (!parsed || key !== `${prefix}${parsed.id}`) return null;",
  "      records.push({ key, raw, operation: parsed });",
  "    }",
  "    return { records, operations: records.map(({ operation }) => operation) };",
  "  } catch { return null; }",
  "}",
  "",
  "function store(key: string, expectedRaw: string | null, next: PendingLearningWrite | null) {",
  "  const raw = next === null ? null : JSON.stringify(next);",
  "  try {",
  "    if (window.localStorage.getItem(key) !== expectedRaw || window.sessionStorage.getItem(key) !== null) return false;",
  "    // Each intent owns a unique key. Two tabs appending to the same lesson can",
  "    // never replace a stale copy of a shared collection and lose either write.",
  "    if (raw === null) window.localStorage.removeItem(key);",
  "    else window.localStorage.setItem(key, raw);",
  "    return window.localStorage.getItem(key) === raw && window.sessionStorage.getItem(key) === null;",
  "  } catch { return false; }",
  "}",
  "",
  "export function readPendingLearningWrites(scope: PendingLearningWriteScope): { operations: PendingLearningWrite[]; blocked: boolean } {",
  "  const source = collection(scope);",
  "  return source ? { operations: source.operations, blocked: false } : { operations: [], blocked: true };",
  "}",
  "",
  "export function beginPendingLearningWrite(scope: PendingLearningWriteScope, nextPayload: PendingLearningWritePayload): PendingLearningWrite {",
  "  const fail = () => { throw new Error(\"learning_recovery_storage_unavailable\"); };",
  "  const parsed = payload(nextPayload);",
  "  const source = parsed ? collection(scope) : null;",
  "  if (!source || !parsed) return fail();",
  "  let id: string;",
  "  try { id = crypto.randomUUID(); } catch { return fail(); }",
  "  const next: PendingLearningWrite = { version: 1, id, viewerId: scope.viewerId, courseId: scope.courseId,",
  "    lessonId: scope.lessonId, courseRevisionId: scope.courseRevisionId, createdAt: new Date().toISOString(), ...parsed };",
  "  if (!store(`${getPendingLearningWritesKey(scope)}${id}`, null, next)) return fail();",
  "  return next;",
  "}",
  "",
  "function expectedCollection(expected: PendingLearningWrite) {",
  "  if (!isScope(expected)) return null;",
  "  const valid = operation(expected, expected);",
  "  const source = valid ? collection(expected) : null;",
  "  return source?.records.find(({ operation }) => operation.id === expected.id && JSON.stringify(operation) === JSON.stringify(valid)) ?? null;",
  "}",
  "",
  "export function replacePendingLearningWrite(expected: PendingLearningWrite, nextPayload: PendingLearningWritePayload): PendingLearningWrite | null {",
  "  if (!isScope(expected)) return null;",
  "  const parsed = payload(nextPayload);",
  "  const current = parsed && parsed.kind === expected.kind ? expectedCollection(expected) : null;",
  "  if (!current || !parsed) return null;",
  "  const next: PendingLearningWrite = { version: 1, id: expected.id, viewerId: expected.viewerId, courseId: expected.courseId,",
  "    lessonId: expected.lessonId, courseRevisionId: expected.courseRevisionId, createdAt: expected.createdAt, ...parsed };",
  "  return store(current.key, current.raw, next) ? next : null;",
  "}",
  "",
  "export function clearPendingLearningWrite(expected: PendingLearningWrite): boolean {",
  "  const current = expectedCollection(expected);",
  "  if (!current) return false;",
  "  return store(current.key, current.raw, null);",
  "}",
  "",
].join("\n");
assert.equal(createHash("sha256").update(oldSource).digest("hex"), "1b4c9ca6f9b0fe84db4b67a54a84bd469f915579c787443711ff81dc19ecae5f", "immutable v1 fixture provenance");
const oldCode = ts.transpileModule(oldSource, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } }).outputText;

class MemoryStorage {
  values = new Map();
  get length() { return this.values.size; }
  key(index) { return [...this.values.keys()][index] ?? null; }
  getItem(key) { return this.values.get(key) ?? null; }
  setItem(key, value) { this.values.set(key, String(value)); }
  removeItem(key) { this.values.delete(key); }
}

function fixture(t) {
  const previous = globalThis.window;
  const window = { localStorage: new MemoryStorage(), sessionStorage: new MemoryStorage() };
  globalThis.window = window;
  t.after(() => { globalThis.window = previous; });
  const exports = {};
  vm.runInNewContext(oldCode, { exports, window, crypto, Date, require(name) {
    if (name === "./local-learner-data.ts") return learner;
    if (name === "./local-note-schema.ts") return { MAX_LEARNING_NOTE_LENGTH };
    throw new Error(`Unexpected legacy dependency ${name}`);
  } });
  return { ...window, old: exports };
}

function intermediate(localStorage, payload = tagged, owner = scope) {
  const operation = journal.beginPendingLearningWrite(owner, payload);
  const raw = JSON.stringify(operation);
  localStorage.removeItem(videoKey(operation));
  localStorage.setItem(legacyKey(operation), raw);
  return { operation, raw };
}

test("tagged positions use v2 while the immutable reader can create, prepare and clear its v1 siblings", (t) => {
  const { localStorage, old } = fixture(t);
  const position = journal.beginPendingLearningWrite(scope, tagged);
  assert.ok(videoKey(position).startsWith("openbound.pending-learning-writes:v2:qa-a:"));
  assert.equal(localStorage.getItem(legacyKey(position)), null);
  const created = old.beginPendingLearningWrite(scope, note);
  const completion = old.beginPendingLearningWrite(scope, { kind: "completion", completed: true, baseVersion: "unprepared" });
  const unbound = old.beginPendingLearningWrite(scope, { kind: "position", positionSeconds: 11 });
  const prepared = old.replacePendingLearningWrite(completion, { kind: "completion", completed: true, baseVersion: 3 });
  assert.ok(prepared);
  const originalRead = old.readPendingLearningWrites(scope);
  assert.equal(originalRead.blocked, false);
  assert.deepEqual(new Set(originalRead.operations.map(({ id }) => id)), new Set([created.id, prepared.id, unbound.id]));
  assert.equal(old.clearPendingLearningWrite(created), true);
  assert.equal(old.clearPendingLearningWrite(prepared), true);
  assert.equal(old.clearPendingLearningWrite(unbound), true);
  assert.deepEqual(journal.readPendingLearningWrites(scope), { operations: [position], blocked: false });
});

test("a new reader merges legacy notes, unbound positions and completion with tagged positions without moving legacy rows", (t) => {
  const { localStorage } = fixture(t);
  const legacy = [note, { kind: "position", positionSeconds: 11 }, { kind: "completion", completed: false, baseVersion: 3 }]
    .map((payload) => journal.beginPendingLearningWrite(scope, payload));
  const originals = legacy.map((operation) => [legacyKey(operation), localStorage.getItem(legacyKey(operation))]);
  const position = journal.beginPendingLearningWrite(scope, tagged);
  assert.deepEqual(new Set(journal.readPendingLearningWrites(scope).operations.map(({ id }) => id)), new Set([...legacy, position].map(({ id }) => id)));
  for (const [key, raw] of originals) assert.equal(localStorage.getItem(key), raw);
});

test("an intermediate v1 tagged intent moves byte-exactly with its UUID and no longer blocks old notes", (t) => {
  const { localStorage, old } = fixture(t);
  const sibling = journal.beginPendingLearningWrite(scope, note);
  const { operation, raw } = intermediate(localStorage);
  assert.equal(old.readPendingLearningWrites(scope).blocked, true);
  const read = journal.readPendingLearningWrites(scope);
  assert.equal(read.blocked, false);
  assert.deepEqual(new Set(read.operations.map(({ id }) => id)), new Set([operation.id, sibling.id]));
  assert.equal(localStorage.getItem(legacyKey(operation)), null);
  assert.equal(localStorage.getItem(videoKey(operation)), raw);
  assert.equal(old.readPendingLearningWrites(scope).blocked, false);
  assert.equal(old.readPendingLearningWrites(scope).operations[0].id, sibling.id);
  assert.equal(journal.clearPendingLearningWrite(operation), true);
  assert.equal(localStorage.getItem(videoKey(operation)), null);
});

test("migration preserves whitespace and serialized field order rather than regenerating an intent", (t) => {
  const { localStorage } = fixture(t);
  const { operation } = intermediate(localStorage);
  const raw = JSON.stringify(Object.fromEntries(Object.entries(operation).reverse()), null, 2);
  localStorage.setItem(legacyKey(operation), raw);
  assert.deepEqual(journal.readPendingLearningWrites(scope), { operations: [operation], blocked: false });
  assert.equal(localStorage.getItem(videoKey(operation)), raw);
  assert.equal(localStorage.getItem(legacyKey(operation)), null);
});

for (const failure of ["throw", "silent"]) test(`a ${failure} v2 copy refusal leaves the original and its sibling untouched`, (t) => {
  const { localStorage } = fixture(t);
  const sibling = journal.beginPendingLearningWrite(scope, note), siblingRaw = localStorage.getItem(legacyKey(sibling));
  const { operation, raw } = intermediate(localStorage);
  const set = localStorage.setItem.bind(localStorage);
  localStorage.setItem = (key, value) => {
    if (key === videoKey(operation)) { if (failure === "throw") throw new Error("quota"); return; }
    set(key, value);
  };
  assert.deepEqual(journal.readPendingLearningWrites(scope), { operations: [], blocked: true });
  assert.equal(localStorage.getItem(legacyKey(operation)), raw);
  assert.equal(localStorage.getItem(legacyKey(sibling)), siblingRaw);
  assert.equal(localStorage.getItem(videoKey(operation)), null);
  localStorage.setItem = set;
  assert.equal(journal.readPendingLearningWrites(scope).blocked, false);
});

test("interrupted deletion retains both identical copies and a later read settles the same UUID only once", (t) => {
  const { localStorage } = fixture(t);
  const { operation, raw } = intermediate(localStorage);
  const remove = localStorage.removeItem.bind(localStorage);
  localStorage.removeItem = (key) => { if (key === legacyKey(operation)) throw new Error("blocked remove"); remove(key); };
  assert.equal(journal.readPendingLearningWrites(scope).blocked, true);
  assert.equal(localStorage.getItem(legacyKey(operation)), raw);
  assert.equal(localStorage.getItem(videoKey(operation)), raw);
  localStorage.removeItem = remove;
  assert.deepEqual(journal.readPendingLearningWrites(scope), { operations: [operation], blocked: false });
  assert.equal(localStorage.getItem(legacyKey(operation)), null);
  assert.equal(journal.clearPendingLearningWrite(operation), true);
  assert.equal(localStorage.values.size, 0);
});

test("a changed source during copy is never deleted or chosen over its older destination", (t) => {
  const { localStorage } = fixture(t);
  const { operation, raw } = intermediate(localStorage);
  const changed = JSON.stringify({ ...operation, positionSeconds: 99 });
  const set = localStorage.setItem.bind(localStorage);
  localStorage.setItem = (key, value) => { set(key, value); if (key === videoKey(operation)) set(legacyKey(operation), changed); };
  assert.equal(journal.readPendingLearningWrites(scope).blocked, true);
  assert.equal(localStorage.getItem(legacyKey(operation)), changed);
  assert.equal(localStorage.getItem(videoKey(operation)), raw);
});

test("a session copy appearing during migration prevents retirement of the original", (t) => {
  const { localStorage, sessionStorage } = fixture(t);
  const { operation, raw } = intermediate(localStorage);
  const set = localStorage.setItem.bind(localStorage);
  localStorage.setItem = (key, value) => { set(key, value); if (key === videoKey(operation)) sessionStorage.setItem(key, value); };
  assert.equal(journal.readPendingLearningWrites(scope).blocked, true);
  assert.equal(localStorage.getItem(legacyKey(operation)), raw);
  assert.equal(localStorage.getItem(videoKey(operation)), raw);
  localStorage.setItem = set;
  sessionStorage.removeItem(videoKey(operation));
  assert.deepEqual(journal.readPendingLearningWrites(scope), { operations: [operation], blocked: false });
});

test("conflicting duplicate UUID bytes block without normalizing, deleting or replaying either copy", (t) => {
  const { localStorage } = fixture(t);
  const { operation, raw } = intermediate(localStorage);
  const changed = JSON.stringify({ ...operation, positionSeconds: 99 });
  localStorage.setItem(videoKey(operation), changed);
  assert.equal(journal.readPendingLearningWrites(scope).blocked, true);
  assert.equal(journal.clearPendingLearningWrite(operation), false);
  assert.equal(journal.replacePendingLearningWrite(operation, tagged), null);
  assert.equal(localStorage.getItem(legacyKey(operation)), raw);
  assert.equal(localStorage.getItem(videoKey(operation)), changed);
});

test("tagged operations replace and clear by exact bytes without affecting another account or an earlier UUID", (t) => {
  const { localStorage } = fixture(t);
  const first = journal.beginPendingLearningWrite(scope, tagged), foreign = journal.beginPendingLearningWrite(other, tagged);
  const foreignRaw = localStorage.getItem(videoKey(foreign));
  const next = journal.replacePendingLearningWrite(first, { ...tagged, positionSeconds: 52 });
  assert.ok(next); assert.equal(next.id, first.id);
  assert.equal(journal.clearPendingLearningWrite(first), false);
  assert.equal(journal.clearPendingLearningWrite({ ...next, viewerId: other.viewerId }), false);
  assert.equal(journal.clearPendingLearningWrite(next), true);
  assert.equal(localStorage.getItem(videoKey(foreign)), foreignRaw);
});

test("replacement cannot silently move a position intent between video-bound and unbound namespaces", (t) => {
  const { localStorage } = fixture(t);
  const bound = journal.beginPendingLearningWrite(scope, tagged);
  const unbound = journal.beginPendingLearningWrite(scope, { kind: "position", positionSeconds: 11 });
  const before = [...localStorage.values];
  assert.equal(journal.replacePendingLearningWrite(bound, { kind: "position", positionSeconds: 52 }), null);
  assert.equal(journal.replacePendingLearningWrite(unbound, tagged), null);
  assert.deepEqual([...localStorage.values], before);
});

test("v2 does not accept a legacy operation type and cannot prevent the old reader using its valid v1 note", (t) => {
  const { localStorage, old } = fixture(t);
  const valid = journal.beginPendingLearningWrite(scope, note), raw = localStorage.getItem(legacyKey(valid));
  localStorage.setItem(videoKey(valid), raw);
  assert.equal(journal.readPendingLearningWrites(scope).blocked, true);
  assert.equal(old.readPendingLearningWrites(scope).blocked, false);
  assert.equal(old.clearPendingLearningWrite(valid), true);
  assert.equal(localStorage.getItem(videoKey(valid)), raw, "a legacy note ACK cannot delete the unrecognized namespace");
});

test("session ambiguity and unknown v2 data are retained fail-closed", (t) => {
  const { localStorage, sessionStorage } = fixture(t);
  const first = journal.beginPendingLearningWrite(scope, tagged), raw = localStorage.getItem(videoKey(first));
  sessionStorage.setItem(videoKey(first), raw);
  assert.equal(journal.readPendingLearningWrites(scope).blocked, true);
  assert.throws(() => journal.beginPendingLearningWrite(scope, note), storageError);
  assert.equal(localStorage.getItem(videoKey(first)), raw);
  sessionStorage.removeItem(videoKey(first));
  const unknown = `${journal.getPendingVideoPositionWritesKey(scope)}unknown`;
  localStorage.setItem(unknown, "{unrecognized");
  assert.equal(journal.readPendingLearningWrites(scope).blocked, true);
  assert.equal(localStorage.getItem(unknown), "{unrecognized");
  assert.equal(localStorage.getItem(videoKey(first)), raw);
});

test("existing account-scoped backup and global cleanup include the versioned position namespace", (t) => {
  const { localStorage } = fixture(t);
  const first = journal.beginPendingLearningWrite(scope, tagged), foreign = journal.beginPendingLearningWrite(other, tagged);
  assert.equal(learner.getLocalLearnerMigrationOutcome(scope.viewerId), "pending");
  const inspected = learner.inspectAccountLearnerDeviceData(scope.viewerId);
  assert.equal(inspected.kind, "owned");
  assert.deepEqual(inspected.snapshot.records.map(({ key }) => key), [videoKey(first)]);
  assert.equal(learner.discardOwnedLearnerDeviceData(scope.viewerId, inspected.snapshot), true);
  assert.equal(localStorage.getItem(videoKey(first)), null);
  assert.notEqual(localStorage.getItem(videoKey(foreign)), null);
  assert.equal(learner.discardLocalLearnerDeviceData(), true);
  assert.equal(localStorage.values.size, 0);
});
