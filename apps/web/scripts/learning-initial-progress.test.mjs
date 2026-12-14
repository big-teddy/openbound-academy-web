import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import ts from "typescript";
import { setImmediate as nextTurn } from "node:timers/promises";
import { reconcilePlaybackPositions } from "../src/lib/learning/playback-position-reconciliation.ts";
import { getDevicePlaybackPositions } from "../src/lib/learning/learning-progress-model.ts";

const source = readFileSync(new URL("../src/components/learning/learning-playback.tsx", import.meta.url), "utf8");
const effect = source.slice(source.indexOf("  useEffect(() => {\n    let active = true;\n    const loadProgress ="), source.indexOf("  useEffect(() => {\n    let active = true;\n\n    const scope ="));
const effectCode = ts.transpileModule(effect, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
function deferred() { let resolve; const promise = new Promise(yes => { resolve = yes; }); return { promise, resolve }; }
function fixture({ migration = Promise.resolve(), activity = Promise.resolve(), deviceProgress, entryWriteOk = true,
  priorCompleted = [], noteReview = false, recoveryBlocked = false } = {}) {
  const read = deferred(), current = { current: "one" }, displayed = { current: "one" };
  const positions = { current: {} }, confirmed = { current: {} }, inFlight = { current: new Set() };
  const activityRevision = { current: 0 };
  const state = { initial: [], ready: false, completed: priorCompleted, anchors: [], live: null, sync: null, notice: null, entryWrites: [] };
  let cleanup;
  const bindings = {
    viewerState: { user: deviceProgress === undefined ? { id: "a" } : null },
    course: { id: "course", syllabus: ["one", "two", "three"].map(id => ({ id, playback: { kind: "youtube", videoId: `video-${id}` } })) },
    recoveryAttempt: 0, updateRecoveredWrites() {},
    recoverPendingLearningWrites: async () => ({ recovered: [], remaining: [], conflicts: [], blocked: recoveryBlocked }),
    initialLessonId: "one", progressLoadAttempt: null, activeLessonIdRef: current, displayedLessonIdRef: displayed,
    noteReviewActiveRef: { current: noteReview },
    accountProgressKnownRef: { current: false }, confirmedCompletedLessonIdsRef: { current: new Set(priorCompleted) },
    courseActivityRevisionRef: activityRevision,
    positionSecondsByLessonRef: positions, lastPersistedPositionRef: confirmed, positionSaveInFlightRef: inFlight,
    completionRevisionRef: { current: 0 }, completionOperationRef: { current: null },
    reconcilePlaybackPositions, hasRemoteLearningBindings: () => true,
    migrateLocalCourseProgress: () => migration,
    saveRemoteLastLesson: async (_id, _course, lesson) => { state.anchors.push(lesson.id); await activity; },
    loadRemoteCourseProgress: () => read.promise,
    playerRef: { current: { getCurrentTime: () => state.live } },
    setProgressReady: value => { state.ready = value; },
    setSyncState: value => { state.sync = value; },
    setNotice: update => { state.notice = typeof update === "function" ? update(state.notice) : update; },
    isLearningNoticeVisible: (notice, key) => notice.scopeKey === undefined || notice.scopeKey === key,
    setCompletedLessonIds: value => { state.completed = [...value]; }, setInitialPositionSeconds: value => state.initial.push(value),
    getLocalLearnerOwnership: () => ({ kind: "unclaimed" }), getDevicePlaybackPositions,
    readCourseProgress: () => deviceProgress ?? null,
    writeCourseProgress(...args) { state.entryWrites.push(args); return entryWriteOk; },
    useEffect: fn => { cleanup = fn(); },
  };
  const run = () => vm.runInNewContext(effectCode, bindings);
  run();
  return { state, current, displayed, positions, confirmed, inFlight, read, stop: () => cleanup(),
    recheck(canWrite) {
      cleanup();
      entryWriteOk = canWrite;
      bindings.progressLoadAttempt = { initialLessonId: "one", lessonId: current.current };
      run();
    },
  };
}
const response = { completedLessonIds: [], positionSecondsByLesson: { one: 5, two: 10, three: 20 } };

test("opening a timestamped note in a completed lesson reads device progress without replacing the selected lecture", (t) => {
  const deviceProgress = Object.freeze({ lessonId: "two", completedLessonIds: ["one"],
    youtubePositionsByLesson: { two: { "video-two": 37 } } });
  const f = fixture({ deviceProgress, noteReview: true });
  t.after(f.stop);
  assert.equal(f.state.ready, true);
  assert.deepEqual(f.state.completed, ["one"]);
  assert.equal(f.positions.current.two, 37);
  assert.deepEqual(f.state.entryWrites, []);
});

test("timestamped note review reads confirmed account progress without claiming its lesson as the resume target", async (t) => {
  const f = fixture({ noteReview: true });
  t.after(f.stop);
  f.read.resolve({ completedLessonIds: ["one"], positionSecondsByLesson: { two: 37 } });
  await nextTurn();
  assert.equal(f.state.ready, true);
  assert.deepEqual(f.state.completed, ["one"]);
  assert.equal(f.state.sync, "synced");
  assert.equal(f.positions.current.two, 37);
  assert.deepEqual(f.state.anchors, []);
});

test("reviewing a completed device lecture without a note preserves the active resume selection", (t) => {
  const f = fixture({ deviceProgress: { lessonId: "two", completedLessonIds: ["one"],
    youtubePositionsByLesson: { two: { "video-two": 37 } } } });
  t.after(f.stop);
  assert.deepEqual(f.state.completed, ["one"]);
  assert.deepEqual(f.state.entryWrites, []);
  assert.deepEqual(f.state.initial, [0]);
  assert.equal(f.positions.current.two, 37);
  assert.equal(f.state.ready, true);
});

test("account review waits for the current revision's completion record before claiming activity", async (t) => {
  const f = fixture();
  t.after(f.stop);
  await nextTurn();
  assert.deepEqual(f.state.anchors, [], "the completed state is not yet known");
  f.read.resolve({ completedLessonIds: ["one"], positionSecondsByLesson: { one: 19, two: 37 } });
  await nextTurn();
  assert.deepEqual(f.state.anchors, [], "review leaves the account anchor untouched");
  assert.deepEqual(f.state.completed, ["one"]);
  assert.deepEqual(f.state.initial, [0]);
  assert.equal(f.positions.current.two, 37);
  assert.equal(f.state.ready, true);
});

test("a deferred initial GET cannot replace a new B position or seek an already-playing B backwards", async () => {
  const f = fixture(); await nextTurn();
  f.current.current = "two"; f.displayed.current = "two"; f.positions.current.two = 42; f.state.live = 43;
  f.read.resolve(response); await nextTurn();
  assert.equal(f.positions.current.two, 43); assert.equal(f.confirmed.current.two, undefined);
  assert.equal(f.state.initial.length, 0); assert.equal(f.state.ready, true); f.stop();
});

test("an ACK received while the initial GET is pending remains authoritative for later Back/Forward", async () => {
  const f = fixture(); f.positions.current.two = 10; f.confirmed.current.two = 10; await nextTurn();
  f.positions.current.two = 42; f.confirmed.current.two = 42; f.current.current = "three"; f.displayed.current = "three";
  f.read.resolve(response); await nextTurn();
  assert.equal(f.positions.current.two, 42); assert.equal(f.confirmed.current.two, 42);
  assert.equal(f.state.initial.at(-1), 20); f.stop();
});

test("migration delay does not write an obsolete entry lecture after the user selects another one", async () => {
  const migration = deferred(), f = fixture({ migration: migration.promise });
  f.current.current = "two"; f.displayed.current = "two"; migration.resolve(); await nextTurn();
  assert.deepEqual(f.state.anchors, [], "selection waits for the account read");
  f.read.resolve(response); await nextTurn();
  assert.deepEqual(f.state.anchors, ["two"]);
  assert.equal(f.state.initial.at(-1), 10); f.stop();
});

test("the account read claims the latest unfinished selection, not the old review", async (t) => {
  const f = fixture();
  t.after(f.stop);
  await nextTurn();
  f.current.current = "two"; f.displayed.current = "two";
  f.read.resolve({ completedLessonIds: ["one"], positionSecondsByLesson: { two: 37 } });
  await nextTurn();
  assert.deepEqual(f.state.anchors, ["two"]);
  assert.equal(f.state.initial.at(-1), 37);
});

test("a completed review during the initial activity save still settles the correct recovery status", async (t) => {
  for (const recoveryBlocked of [false, true]) await t.test(String(recoveryBlocked), async (t) => {
    const activity = deferred();
    const f = fixture({ activity: activity.promise, recoveryBlocked });
    t.after(f.stop);
    f.read.resolve({ completedLessonIds: ["two"], positionSecondsByLesson: { one: 37 } });
    await nextTurn();
    assert.deepEqual(f.state.anchors, ["one"]);
    f.current.current = "two"; f.displayed.current = "two";
    activity.resolve();
    await nextTurn();
    assert.equal(f.state.ready, true);
    assert.equal(f.state.sync, recoveryBlocked ? "error" : "synced");
    assert.deepEqual(f.state.anchors, ["one"]);
    assert.deepEqual(f.state.completed, ["two"]);
  });
});

test("an uncommitted selection never labels the old displayed player's clock as the new lecture", async () => {
  const f = fixture(); await nextTurn(); f.current.current = "two"; f.state.live = 99;
  f.read.resolve(response); await nextTurn();
  assert.equal(f.positions.current.two, 10); assert.equal(f.state.initial.at(-1), 10); f.stop();
});

test("a denied device entry write still shows confirmed completion and resume without unlocking mutations", (t) => {
  const deviceProgress = Object.freeze({
    lessonId: "one", completedLessonIds: Object.freeze(["two"]),
    positionSecondsByLesson: { one: 39 },
    youtubePositionsByLesson: { one: { "video-one": 37 } },
  });
  const f = fixture({ deviceProgress, entryWriteOk: false });
  t.after(f.stop);
  assert.deepEqual(f.state.completed, ["two"]);
  assert.deepEqual(f.state.initial, [37]);
  assert.equal(f.confirmed.current.one, 37);
  assert.equal(f.state.ready, false);
  assert.equal(f.state.sync, "error");
  assert.match(f.state.notice.message, /학습 시작 위치를 저장하지 못했습니다/);
  assert.equal(f.state.entryWrites.length, 1);
  assert.deepEqual(f.state.anchors, [], "guest entry must not touch the remote anchor");
  assert.deepEqual(deviceProgress.completedLessonIds, ["two"]);
});

test("an absent or unreadable device record cannot replace already visible completion during a denied retry", (t) => {
  const f = fixture({ deviceProgress: null, entryWriteOk: false, priorCompleted: ["two"] });
  t.after(f.stop);
  assert.deepEqual(f.state.completed, ["two"]);
  assert.equal(f.state.ready, false);
  assert.equal(f.state.sync, "error");
});

const savedDeviceProgress = { lessonId: "one", completedLessonIds: ["two"], positionSecondsByLesson: { one: 37 } };

test("a failed entry recheck keeps the error until a successful write clears that notice", (t) => {
  const f = fixture({ deviceProgress: savedDeviceProgress, entryWriteOk: false });
  t.after(f.stop);
  const failureMessage = f.state.notice.message;
  f.recheck(false);
  assert.equal(f.state.notice.message, failureMessage);
  assert.equal(f.state.ready, false);
  assert.equal(f.state.sync, "error");
  f.recheck(true);
  assert.equal(f.state.notice, null);
  assert.equal(f.state.ready, true);
  assert.equal(f.state.sync, "device");
  assert.deepEqual(f.state.initial, [37, 37, 37]);
  assert.deepEqual(f.state.completed, ["two"]);
  assert.equal(f.state.entryWrites.length, 3);
});

test("entry recheck never clears other pending errors or another lesson's entry notice", (t) => {
  const f = fixture({ deviceProgress: savedDeviceProgress, entryWriteOk: false });
  t.after(f.stop);
  const otherError = { tone: "error", source: "note-draft", scopeKey: JSON.stringify([null, "course", "one"]), message: "Note draft is still unsaved" };
  f.state.notice = otherError;
  f.recheck(false);
  assert.equal(f.state.notice, otherError);
  f.recheck(true);
  assert.equal(f.state.notice, otherError);

  const differentEntry = { tone: "error", source: "entry-position", scopeKey: JSON.stringify([null, "course", "two"]), message: "Lesson two entry failed" };
  f.state.notice = differentEntry;
  f.recheck(true);
  assert.equal(f.state.notice, differentEntry);
});
