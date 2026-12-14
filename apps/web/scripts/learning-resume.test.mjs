import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import ts from "typescript";
import { setImmediate as nextTurn } from "node:timers/promises";
import { subscribeToForegroundReturn, subscribeToLearningSessionResume, notifyLearningSessionResumed } from "../src/lib/auth/learning-resume.ts";
import { createNoteMutationScope } from "../src/lib/learning/note-mutation-scope.ts";

function lifecycle() {
  const original = { window: globalThis.window, document: globalThis.document, now: Date.now };
  const events = new Map(), documentEvents = new Map(), intervals = new Map();
  let clock = 1_000, id = 0;
  globalThis.window = {
    navigator: { onLine: true },
    addEventListener: (name, fn) => events.set(name, fn), removeEventListener: name => events.delete(name),
    dispatchEvent: event => events.get(event.type)?.(event),
    setInterval: fn => { intervals.set(++id, fn); return id; }, clearInterval: id => intervals.delete(id),
  };
  globalThis.document = {
    visibilityState: "visible", addEventListener: (name, fn) => documentEvents.set(name, fn),
    removeEventListener: name => documentEvents.delete(name),
  };
  Date.now = () => clock;
  return { events, documentEvents, intervals, advance(ms) { clock += ms; },
    restore() { globalThis.window = original.window; globalThis.document = original.document; Date.now = original.now; } };
}

test("foreground lifecycle coalesces return signals, skips hidden/offline/initial loads and cleans up", () => {
  const f = lifecycle(); let checks = 0;
  try {
    const stop = subscribeToForegroundReturn(() => checks++);
    f.events.get("pageshow")({ persisted: false }); assert.equal(checks, 0);
    f.events.get("focus")(); f.events.get("online")(); f.documentEvents.get("resume")();
    assert.equal(checks, 1);
    document.visibilityState = "hidden"; f.documentEvents.get("visibilitychange")();
    assert.equal(f.intervals.size, 0);
    f.advance(3_600_000); f.events.get("focus")(); assert.equal(checks, 1);
    window.navigator.onLine = false; document.visibilityState = "visible";
    f.documentEvents.get("visibilitychange")(); assert.equal(checks, 1);
    window.navigator.onLine = true; f.events.get("online")(); assert.equal(checks, 2);
    f.advance(2_000); f.events.get("pageshow")({ persisted: true }); assert.equal(checks, 3);
    stop(); assert.equal(f.events.size + f.documentEvents.size + f.intervals.size, 0);
  } finally { f.restore(); }
});

test("an OS sleep timer gap reconnects once without polling during normal visible study", () => {
  const f = lifecycle(); let checks = 0;
  try {
    const stop = subscribeToForegroundReturn(() => checks++);
    for (let i = 0; i < 120; i++) { f.advance(30_000); [...f.intervals.values()][0](); }
    assert.equal(checks, 0, "normal clock ticks must never fetch Auth/data");
    f.advance(7_200_000); [...f.intervals.values()][0](); assert.equal(checks, 1);
    f.events.get("focus")(); assert.equal(checks, 1);
    f.advance(30_000); [...f.intervals.values()][0](); assert.equal(checks, 1);
    stop();
  } finally { f.restore(); }
});

test("session resume hints are exact-account scoped, including guest and cleanup", () => {
  const f = lifecycle(), originalCustomEvent = globalThis.CustomEvent;
  globalThis.CustomEvent = class { constructor(type, init) { this.type = type; this.detail = init.detail; } };
  try {
    let refresh = 0;
    const stop = subscribeToLearningSessionResume("a", () => refresh++);
    notifyLearningSessionResumed("b"); notifyLearningSessionResumed(null); assert.equal(refresh, 0);
    notifyLearningSessionResumed("a"); assert.equal(refresh, 1); stop();
    notifyLearningSessionResumed("a"); assert.equal(refresh, 1);
    const stopGuest = subscribeToLearningSessionResume(null, () => refresh++);
    notifyLearningSessionResumed("a"); notifyLearningSessionResumed(null); assert.equal(refresh, 2); stopGuest();
  } finally { globalThis.CustomEvent = originalCustomEvent; f.restore(); }
});

function deferred() { let resolve, reject; const promise = new Promise((yes, no) => { resolve = yes; reject = no; }); return { promise, resolve, reject }; }
const source = readFileSync(new URL("../src/components/learning/learning-playback.tsx", import.meta.url), "utf8");
const effectSource = source.slice(source.indexOf("  useEffect(() => {\n    const userId = viewerState.user?.id;"), source.indexOf("  useEffect(() => {\n    const authStatus ="));
function projection({ progress, notes } = {}) {
  let callback, cleanup;
  const scope = createNoteMutationScope(); scope.activate("a-course-one");
  const state = { completed: [], notes: ["old"], notice: null, writes: 0 };
  const revision = { current: 0 }, operation = { current: null };
  const owner = { current: {} }, activityRevision = { current: 0 };
  const accountProgressKnown = { current: false }, confirmedCompletion = { current: new Set() };
  const positions = { current: { one: 120, two: 30, dirty: 80 } };
  const confirmed = { current: { two: 30, dirty: 40 } };
  const bindings = {
    viewerState: { user: { id: "a" } }, hasRemoteLearningBindings: () => true,
    course: { id: "course", syllabus: [{ id: "one" }, { id: "two" }, { id: "dirty" }] },
    activeLesson: { id: "one", catalogBinding: {} }, noteScopeKey: "a-course-one", progressReady: true,
    completionRevisionRef: revision, completionOperationRef: operation, noteMutationScopeRef: { current: scope },
    completionOwnerRef: owner, courseActivityRevisionRef: activityRevision,
    accountProgressKnownRef: accountProgressKnown, confirmedCompletedLessonIdsRef: confirmedCompletion,
    positionSecondsByLessonRef: positions, lastPersistedPositionRef: confirmed, positionSaveInFlightRef: { current: new Set() },
    subscribeToLearningSessionResume(id, fn) { assert.equal(id, "a"); callback = fn; return () => { callback = null; }; },
    loadRemoteCourseProgress: progress ?? (async () => ({ completedLessonIds: ["two"], positionSecondsByLesson: { one: 5, two: 60, dirty: 10 } })),
    loadRemoteNotes: notes ?? (async () => [{ body: "latest" }]), remoteNoteToItem: note => note.body,
    saveRemoteLastLesson() { state.writes += 1; },
    setCompletedLessonIds(value) { state.completed = [...value]; }, setNotes(value) { state.notes = typeof value === "function" ? value(state.notes) : value; },
    setNotesStorageScope() {}, setNotice(value) { state.notice = typeof value === "function" ? value(state.notice) : value; },
    useEffect(effect) { cleanup = effect(); },
  };
  vm.runInNewContext(ts.transpileModule(effectSource, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText, bindings);
  return { state, revision, operation, positions, confirmed, scope, owner, activityRevision, accountProgressKnown,
    confirmedCompletion, resume: () => callback(), stop: () => cleanup() };
}

test("account resume reads fresh completion/notes without seeking, replacing drafts or writing activity", async () => {
  const f = projection(); f.resume(); await nextTurn();
  assert.deepEqual(f.state.completed, ["two"]); assert.deepEqual(Array.from(f.state.notes), ["latest"]);
  assert.equal(f.accountProgressKnown.current, true);
  assert.equal(f.confirmedCompletion.current.has("two"), true);
  assert.equal(f.state.writes, 0);
  assert.equal(f.positions.current.one, 120); assert.equal(f.positions.current.two, 60);
  assert.equal(f.positions.current.dirty, 80, "unconfirmed local position remains protected"); f.stop();
});

test("a stale account recovery read cannot reopen checkpoint or activity writes", async (t) => {
  for (const change of ["account scope", "activity revision"]) await t.test(change, async (t) => {
    const progress = deferred();
    const f = projection({ progress: () => progress.promise });
    t.after(f.stop);
    f.resume();
    if (change === "account scope") f.owner.current = {};
    else f.activityRevision.current++;
    progress.resolve({ completedLessonIds: ["one"], positionSecondsByLesson: {} });
    await nextTurn();
    assert.equal(f.accountProgressKnown.current, false);
    assert.equal(f.confirmedCompletion.current.size, 0);
    assert.deepEqual(f.state.completed, []);
    assert.equal(f.state.writes, 0);
  });
});

test("late resume reads cannot undo a completion or note mutation that began after the read", async () => {
  const p = deferred(), n = deferred(); const f = projection({ progress: () => p.promise, notes: () => n.promise });
  f.resume(); f.revision.current++;
  const mutation = f.scope.begin("a-course-one"); f.scope.finish(mutation);
  p.resolve({ completedLessonIds: ["stale"], positionSecondsByLesson: {} }); n.resolve([{ body: "stale" }]); await nextTurn();
  assert.deepEqual(f.state.completed, []); assert.deepEqual(f.state.notes, ["old"]); f.stop();
});

test("pending mutations and unmounted or superseded resume requests keep current records", async () => {
  const p = deferred(), n = deferred(); const f = projection({ progress: () => p.promise, notes: () => n.promise });
  f.operation.current = {}; const mutation = f.scope.begin("a-course-one"); f.resume(); await nextTurn();
  assert.deepEqual(f.state.completed, []); assert.deepEqual(f.state.notes, ["old"]);
  f.operation.current = null; f.scope.finish(mutation); f.resume(); f.stop();
  p.resolve({ completedLessonIds: ["stale"], positionSecondsByLesson: {} }); n.resolve([{ body: "stale" }]); await nextTurn();
  assert.deepEqual(f.state.completed, []); assert.deepEqual(f.state.notes, ["old"]);
});

test("resume read failure preserves current data and offers session recovery instead of replaying writes", async () => {
  const f = projection({ progress: async () => { throw new Error("offline"); } }); f.resume(); await nextTurn();
  assert.deepEqual(f.state.completed, []); assert.deepEqual(Array.from(f.state.notes), ["latest"]);
  assert.equal(f.state.notice.action, "check-session"); assert.match(f.state.notice.message, /초안은 유지/); f.stop();
});

test("unconfirmed other-lesson positions and device-only notes survive account reconciliation", async () => {
  const f = projection(); f.positions.current.two = 120; delete f.confirmed.current.two;
  const local = { id: "local-one", remoteId: null, body: "not uploaded" }; f.state.notes = [local];
  f.resume(); await nextTurn();
  assert.equal(f.positions.current.two, 120);
  assert.equal(f.state.notes[1], local); assert.equal(f.state.notes[0], "latest"); f.stop();
});

test("a local note CAS compares only local rows and retains remote rows on a local conflict", () => {
  const storeSource = source.slice(source.indexOf("  const storeLocalNotes ="), source.indexOf("  const updateNoteDraft ="));
  const remote = { id: "remote-one", remoteId: 1, body: "account" }, local = { id: "local-one", remoteId: null, body: "device" };
  let displayed = [remote, local], allow = true, args;
  const bindings = {
    viewerState: { user: { id: "a" } }, course: { id: "course" }, activeLesson: { id: "one" }, noteScopeKey: "a-course-one",
    notes: displayed, canAccessLocalLearnerData: () => true, claimLocalLearnerData() {}, setNotice() {},
    setNotes(value) { displayed = typeof value === "function" ? value(displayed) : value; },
    writeLocalNotes(...values) { args = values; return allow; }, readLocalNotes: () => [{ id: local.id, body: "newer device copy" }],
  };
  const store = vm.runInNewContext(ts.transpileModule(`(function(bindings) { const { ${Object.keys(bindings).join(",")} } = bindings; ${storeSource}; return storeLocalNotes; })`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText)(bindings);
  assert.equal(store([remote, { ...local, body: "edited" }]), true);
  assert.equal(args[2].length, 1); assert.equal(args[2][0].body, "edited"); assert.equal(args[4].length, 1); assert.equal(args[4][0], local);
  allow = false; assert.equal(store([remote]), false);
  assert.equal(displayed[0], remote); assert.equal(displayed[1].body, "newer device copy");
});
