import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";
import { isLearningAuthError } from "../src/lib/auth/learning-auth-error.ts";
import * as model from "../src/lib/learning/learning-progress-model.ts";
import { getLocalHomeCatalog } from "../src/data/catalog.ts";
import * as entryContext from "../src/data/course-entry-context.ts";
import * as courseOutline from "../src/data/course-outline.ts";
import { createNoteMutationScope } from "../src/lib/learning/note-mutation-scope.ts";
import * as learningHistory from "../src/lib/learning/learning-history.ts";
import { withLearningRequestDeadline } from "../src/lib/learning/learning-request-deadline.ts";

const course = {
  id: "completion-course", title: "Completion course", source: "Official university",
  university: "University", courseCode: "C101", academicStage: "undergraduate",
  thumbnail: { kind: "youtube-original", url: "/original.jpg" },
  syllabus: ["one", "two", "three"].map((id, index) => ({
    id, title: `Lesson ${id}`, sourceLabel: `Lecture ${index + 1}`,
    playback: { kind: "video", mediaUrl: "https://example.edu/lecture.mp4" },
  })),
};
const mixedCourse = {
  ...course,
  syllabus: [
    course.syllabus[0],
    { ...course.syllabus[1], id: "bonus", sourceLabel: "Optional bonus", optional: true },
    course.syllabus[1],
    { ...course.syllabus[2], id: "tail", sourceLabel: "Optional tail", optional: true },
  ],
};
const compile = (source) => ts.transpileModule(source, { compilerOptions: {
  target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX,
} }).outputText;
const playbackSource = readFileSync(new URL("../src/components/learning/learning-playback.tsx", import.meta.url), "utf8");
const jsx = (type, props) => ({ type, props });
const component = (name) => ({ [name]: () => null })[name];
function find(tree, predicate) {
  if (Array.isArray(tree)) return tree.flatMap((child) => find(child, predicate));
  if (!tree || typeof tree !== "object") return [];
  return [...(predicate(tree) ? [tree] : []), ...find(tree.props?.children, predicate)];
}
function deferred() {
  let resolve, reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

test("returning after a completed lecture selects the next required gap, not its stale playback time", () => {
  assert.equal(model.getCourseResumeLesson(course, "one", new Set(["one"])).id, "two");
  assert.equal(model.getCourseResumeLesson(course, "three", new Set(["one", "three"])).id, "two");
  assert.equal(model.getCourseResumeLesson(course, "two", new Set(["one"])).id, "two", "unfinished playback remains in place");
  assert.equal(model.getCourseResumeLesson(course, "missing", new Set(["one"])).id, "two");
  assert.equal(model.getCourseResumeLesson(course, "three", new Set(["one", "two", "three"])).id, "three", "a completed path remains reviewable");
});

test("optional lectures do not block the next required lesson or manufacture incomplete progress", () => {
  const optional = { ...course, syllabus: [course.syllabus[0], { id: "bonus", optional: true }, ...course.syllabus.slice(1)] };
  assert.equal(model.getCourseResumeLesson(optional, "one", new Set(["one"])).id, "two");
  assert.equal(model.summarizeCourseCompletion(optional, new Set(["one", "two", "three"])).progressPercent, 100);
  assert.equal(model.summarizeCourseCompletion(optional, new Set(["bonus", "unknown"])).progressPercent, 0);
});

test("only completion of every required lecture can display 100 percent", () => {
  const required = Array.from({ length: 200 }, (_, index) => ({ id: `lesson-${index + 1}` }));
  const longCourse = { ...course, syllabus: [...required, { id: "bonus", optional: true }] };
  const completed = new Set(required.slice(0, -1).map((lesson) => lesson.id));
  completed.add("bonus");

  assert.deepEqual(model.summarizeCourseCompletion(longCourse, completed), {
    completedCount: 199,
    requiredCount: 200,
    complete: false,
    progressPercent: 99,
  });

  completed.delete("bonus");
  completed.add(required.at(-1).id);
  assert.deepEqual(model.summarizeCourseCompletion(longCourse, completed), {
    completedCount: 200,
    requiredCount: 200,
    complete: true,
    progressPercent: 100,
  });
});

test("an empty syllabus is not complete and displays zero percent", () => {
  assert.deepEqual(model.summarizeCourseCompletion({ ...course, syllabus: [] }, new Set(["one"])), {
    completedCount: 0,
    requiredCount: 0,
    complete: false,
    progressPercent: 0,
  });
});

function projectDevice(progress, learningCourse = course) {
  const exports = {};
  vm.runInNewContext(compile(readFileSync(new URL("../src/lib/learning/use-my-learning.ts", import.meta.url), "utf8")), {
    exports, require(name) {
      if (name === "react") return {};
      if (name === "@/lib/learning/learning-progress-model") return model;
      if (name === "@/lib/learning/local-progress") return { readLearningProgress: () => ({ [learningCourse.id]: progress }) };
      if (name === "@/lib/learning/local-learner-data") return { canAccessLocalLearnerData: () => true, getLocalLearnerOwnership: () => ({ kind: "empty" }) };
      if (name === "@/lib/learning/local-notes") return { readLocalNotes: () => [] };
      if (name === "@/lib/learning/use-saved-courses") return { readLocalSavedCourses: () => new Set() };
      return {};
    },
  });
  return exports.projectDeviceCourses([learningCourse]);
}

test("the shared device library retains a surviving checkpoint and its exact time after a lecture was removed", () => {
  const progress = Object.freeze({
    lessonId: "removed-lecture",
    completedLessonIds: Object.freeze(["removed-lecture"]),
    positionSecondsByLesson: Object.freeze({ "removed-lecture": 95, one: 0, two: 42, three: 210 }),
    updatedAt: "2026-11-17T00:00:00Z",
  });
  const [item] = projectDevice(progress).inProgress;
  assert.equal(item.lessonId, "two", "use syllabus order, not elapsed time as a proxy for recency");
  assert.equal(item.positionSeconds, 42, "do not reset or transfer a different lecture's time");
  assert.equal(item.completedCount, 0, "a removed completion is not part of the current path");

  const [explicit] = projectDevice({ ...progress, lessonId: "one" }).inProgress;
  assert.equal(explicit.lessonId, "one", "a surviving explicit selection still wins");
  const [unfinished] = projectDevice({ ...progress, completedLessonIds: ["two"] }).inProgress;
  assert.equal(unfinished.lessonId, "three", "completed lectures do not supply a fallback checkpoint");
});

test("the actual device library updates 33% → 67% → completed and restores progress on undo", () => {
  const base = { lessonId: "one", updatedAt: "2026-10-31T00:00:00Z", positionSecondsByLesson: { one: 120, two: 42 } };
  let snapshot = projectDevice({ ...base, completedLessonIds: ["one"] });
  assert.equal(snapshot.inProgress[0].lessonId, "two");
  assert.equal(snapshot.inProgress[0].positionSeconds, 42);
  assert.equal(snapshot.inProgress[0].progressPercent, 33);
  snapshot = projectDevice({ ...base, lessonId: "two", completedLessonIds: ["one", "two"] });
  assert.equal(snapshot.inProgress[0].lessonId, "three");
  assert.equal(snapshot.inProgress[0].positionSeconds, 0);
  assert.equal(snapshot.inProgress[0].progressPercent, 67);
  snapshot = projectDevice({ ...base, completedLessonIds: ["one", "two", "three"] });
  assert.equal(snapshot.inProgress.length, 0);
  assert.equal(snapshot.completed[0].progressPercent, 100);
  assert.equal(snapshot.completed[0].positionSeconds, 0);
  snapshot = projectDevice({ ...base, lessonId: "two", completedLessonIds: ["one", "three"] });
  assert.equal(snapshot.completed.length, 0);
  assert.equal(snapshot.inProgress[0].lessonId, "two");
  assert.equal(snapshot.inProgress[0].completedCount, 2);
});

const completionSource = playbackSource.slice(playbackSource.indexOf("  const toggleComplete ="), playbackSource.indexOf("  const storeLocalNotes ="));
const conflictSource = playbackSource.slice(playbackSource.indexOf("function hasLearningConflict"), playbackSource.indexOf("export function LearningPlayback"));
function completionHarness({
  remote = false, writeOk = true, ready = true, request = deferred(),
  reload = async () => ({ completedLessonIds: [] }), journal = {}, completedIds = [],
  lessonId = "one", preflight, savedCompletedIds = ["one"], deadline = (run) => run(new AbortController().signal),
} = {}) {
  const owner = {};
  const lesson = course.syllabus.find((item) => item.id === lessonId);
  const state = { completed: new Set(completedIds), pending: null, pendingWrites: 0, sync: null, notices: [], writes: [], calls: 0, sends: 0, intents: [], acknowledged: [] };
  const ownerRef = { current: owner };
  const operationRef = { current: null };
  const summaryRef = { current: false };
  const bindings = {
    isLearningAuthError,
    withLearningRequestDeadline: deadline,
    learningWriteScope: () => ({}),
    readPendingLearningWrites: () => ({ operations: [], blocked: false }),
    beginPendingLearningWrite: (_scope, payload) => ({ ...payload, id: "completion-request" }),
    replacePendingLearningWrite: (op, payload) => ({ ...op, ...payload }),
    rememberPendingWrite(op) { state.intents.push(op); }, forgetPendingWrite() {},
    acknowledgePendingLearningWrite(op) { state.acknowledged.push(op); return true; },
    setRecoveryAttempt() {},
    completedLessonIds: state.completed, completionOperationRef: operationRef,
    completionRevisionRef: { current: 0 },
    progressReady: ready,
    completionOwnerRef: ownerRef, completionScopeKey: "owner-course-revision",
    completionVisitKey: "owner-course-lesson-visit",
    completionSummaryRequestedRef: summaryRef, summarizeCourseCompletion: model.summarizeCourseCompletion,
    activeLesson: remote ? { ...lesson, catalogBinding: { lectureId: 1 } } : lesson,
    course, noteScopeKey: "owner-course-lesson", viewerState: { user: remote ? { id: "learner" } : null },
    setCompletedLessonIds(value) { state.completed = value; },
    setCompletionArrivalKey(value) { state.completionArrival = value; },
    setPendingCompletion(value) { state.pendingWrites += 1; state.pending = typeof value === "function" ? value(state.pending) : value; },
    setSyncState(value) { state.sync = value; }, setNotice(value) { state.notices.push(value); },
    writeCourseProgress(...args) { state.writes.push(args); return writeOk; },
    setLocalLessonCompletion(...args) {
      state.writes.push(args);
      return writeOk ? { completedLessonIds: savedCompletedIds } : null;
    },
    async setRemoteLessonCompletion(_user, _course, _lesson, _completed, isCurrent, options) {
      state.calls += 1;
      state.isCurrent = isCurrent;
      if (!isCurrent()) throw new Error("learning_session_changed");
      if (preflight) await preflight.promise;
      if (!isCurrent()) throw new Error("learning_session_changed");
      options?.beforeWrite?.(5);
      if (!isCurrent()) throw new Error("learning_session_changed");
      state.sends += 1;
      return request.promise;
    },
    loadRemoteCourseProgress: reload,
    ...journal,
  };
  const toggle = vm.runInNewContext(compile(`${conflictSource}\n(function(bindings) {
    const { ${Object.keys(bindings).join(", ")} } = bindings;
    ${completionSource}
    return toggleComplete;
  })`), { Error })(bindings);
  return { state, toggle, request, ownerRef, operationRef, summaryRef, flush: () => new Promise(setImmediate) };
}

test("device completion is reversible and a rejected write rolls back without a false success", () => {
  const ok = completionHarness(); ok.toggle();
  assert.deepEqual([...ok.state.completed], ["one"]);
  assert.equal(ok.state.writes[0][1], "one");
  assert.equal(ok.state.notices.at(-1).tone, "success");
  const failed = completionHarness({ writeOk: false }); failed.toggle();
  assert.equal(failed.state.completed.size, 0);
  assert.equal(failed.state.notices.at(-1).tone, "error");
  assert.equal(failed.state.sync, "error");
});

test("completion captures its original CAS version in durable storage before awaiting acknowledgement", async () => {
  const intents = [];
  const h = completionHarness({ remote: true, journal: {
    beginPendingLearningWrite(_scope, payload) { intents.push(payload); return { ...payload, id: "completion-request" }; },
    replacePendingLearningWrite(op, payload) { intents.push(payload); return { ...op, ...payload }; },
  } });
  h.toggle();
  assert.deepEqual(intents.map(intent => intent.baseVersion), ["unprepared", 5]);
  assert.equal(h.state.pending !== null, true);
  h.request.resolve(); await h.flush();
  assert.equal(h.state.sync, "synced");
});

test("completion does not send a request when its initial recovery journal cannot be persisted", () => {
  const h = completionHarness({ remote: true, journal: {
    beginPendingLearningWrite() { throw new Error("learning_recovery_storage_unavailable"); },
  } });
  h.toggle();
  assert.equal(h.state.calls, 0);
  assert.deepEqual([...h.state.completed], []);
  assert.equal(h.state.notices.at(-1).tone, "error");
});

test("an unresolved completion intent is not rebased by another toggle", () => {
  let checks = 0;
  const h = completionHarness({ remote: true, journal: {
    readPendingLearningWrites: () => ({ operations: [{ kind: "completion", baseVersion: 3, completed: true }], blocked: false }),
    setRecoveryAttempt() { checks++; },
  } });
  h.toggle();
  assert.equal(h.state.calls, 0); assert.equal(checks, 1);
  assert.deepEqual([...h.state.completed], []);
});

test("completion cannot overwrite records while the initial progress read is still unresolved", () => {
  const h = completionHarness({ ready: false, remote: true }); h.toggle();
  assert.equal(h.state.calls, 0);
  assert.equal(h.state.writes.length, 0);
  assert.equal(h.state.completed.size, 0);
});

test("a pending account completion cannot be submitted twice before the first write settles", async () => {
  const h = completionHarness({ remote: true }); h.toggle(); h.toggle();
  assert.equal(h.state.calls, 1);
  assert.ok(h.state.pending);
  assert.equal(h.state.notices.length, 0, "do not announce account persistence before acknowledgement");
  h.request.resolve(); await h.flush();
  assert.equal(h.state.pending, null);
  assert.equal(h.state.sync, "synced");
  assert.equal(h.state.notices.at(-1).tone, "success");
});

test("a failed account write reconciles the latest progress and releases its pending controls", async () => {
  const h = completionHarness({ remote: true, reload: async () => ({ completedLessonIds: ["two"] }) });
  h.toggle(); h.request.reject(new Error("failed")); await h.flush();
  assert.deepEqual([...h.state.completed], ["two"]);
  assert.equal(h.state.pending, null);
  assert.equal(h.state.notices.at(-1).tone, "error");
  assert.equal(h.state.sync, "error", "The latest read is not an acknowledgement of the unmatched write");
  assert.deepEqual(h.state.acknowledged, []);
});

test("completion and readback deadlines unlock navigation and recovery without acknowledging a hung write", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const readback = deferred();
  const h = completionHarness({
    remote: true, lessonId: "three", completedIds: ["one", "two"],
    deadline: (run) => withLearningRequestDeadline(run, 20), reload: () => readback.promise,
  });
  h.toggle();
  await h.flush();
  assert.equal(h.state.sends, 1);
  const courseWithBinding = { ...course, catalogBinding: { courseRevisionId: 42 } };
  const user = { id: "learner" };
  const pending = { scopeKey: JSON.stringify([user.id, course.id, 42]) };
  const intent = { ...h.state.intents.at(-1), viewerId: user.id, courseId: course.id, courseRevisionId: 42 };
  const inFlight = renderPlayback([...h.state.completed], "three", { learningCourse: courseWithBinding, user, pending, intents: [intent] });
  assert.equal(inFlight.player.props.completionPending, true);
  inFlight.player.props.onNext();
  assert.deepEqual(inFlight.pushes, []);
  assert.equal(find(inFlight.tree, node => node.props?.["aria-label"] === "중단된 저장 요청 복구").length, 0);

  t.mock.timers.tick(20);
  await h.flush();
  assert.ok(h.state.pending, "still waiting for readback");
  t.mock.timers.tick(20);
  await h.flush();
  assert.equal(h.state.pending, null);
  assert.equal(h.operationRef.current, null);
  assert.deepEqual([...h.state.completed], ["one", "two"]);
  assert.equal(h.summaryRef.current, false);
  assert.deepEqual(h.state.intents.map(({ id, baseVersion }) => [id, baseVersion]),
    [["completion-request", "unprepared"], ["completion-request", 5]]);
  assert.deepEqual(h.state.acknowledged, []);
  assert.match(h.state.notices.at(-1).message, /저장 결과.*확인하지 못했습니다/);
  const recoveredControls = renderPlayback([...h.state.completed], "three", { learningCourse: courseWithBinding, user, intents: [intent], sync: h.state.sync });
  assert.equal(recoveredControls.player.props.completionPending, false);
  assert.equal(recoveredControls.player.props.nextLabel, "내 학습으로");
  assert.equal(find(recoveredControls.tree, node => node.props?.["aria-label"] === "학습 경로 완료 안내").length, 0);
  const [retry] = find(recoveredControls.tree, node => node.type === "button" && node.props.children === "저장 결과 다시 확인");
  assert.equal(retry.props.disabled, false);
  recoveredControls.player.props.onNext();
  assert.deepEqual(recoveredControls.pushes, [`/my-learning?tab=in-progress#course-learning-${course.id}`]);

  const noticeCount = h.state.notices.length;
  h.request.resolve();
  readback.resolve({ completedLessonIds: ["one", "two", "three"] });
  await h.flush();
  assert.equal(h.state.notices.length, noticeCount);
  assert.deepEqual([...h.state.completed], ["one", "two"]);
  assert.equal(h.state.sends, 1);
  assert.deepEqual(h.state.acknowledged, []);
});

test("matching readback after a lost completion response confirms completion and the library destination", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const h = completionHarness({
    remote: true, lessonId: "three", completedIds: ["one", "two"],
    deadline: (run) => withLearningRequestDeadline(run, 20),
    reload: async () => ({ completedLessonIds: ["one", "two", "three"] }),
  });
  h.toggle();
  await h.flush();
  t.mock.timers.tick(20);
  await h.flush();
  assert.equal(h.state.pending, null);
  assert.equal(h.state.sync, "synced");
  assert.equal(h.state.notices.at(-1).tone, "success");
  assert.match(h.state.notices.at(-1).message, /완료를 확인/);
  assert.equal(h.summaryRef.current, true);
  assert.deepEqual(h.state.acknowledged.map(({ id, baseVersion }) => [id, baseVersion]), [["completion-request", 5]]);
  assert.equal(h.state.sends, 1);
  const room = renderPlayback([...h.state.completed], "three");
  assert.equal(room.player.props.nextLabel, "완료한 학습 보기");
  room.player.props.onNext();
  assert.deepEqual(room.pushes, [`/my-learning?tab=completed#course-learning-${course.id}`]);
  h.request.resolve();
  await h.flush();
  assert.equal(h.state.acknowledged.length, 1);
});

test("matching readback after a lost undo response confirms removal without a completion summary", async () => {
  const h = completionHarness({
    remote: true, completedIds: ["one", "two", "three"], reload: async () => ({ completedLessonIds: ["two", "three"] }),
  });
  h.toggle(); h.request.reject(new Error("response lost")); await h.flush();
  assert.deepEqual([...h.state.completed], ["two", "three"]);
  assert.equal(h.state.notices.at(-1).tone, "success");
  assert.match(h.state.notices.at(-1).message, /취소된 상태를 확인/);
  assert.equal(h.summaryRef.current, false);
  assert.deepEqual(h.state.acknowledged.map(({ id, baseVersion }) => [id, baseVersion]), [["completion-request", 5]]);
});

test("a late completion preflight cannot prepare or send a new RPC after the deadline", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const preflight = deferred();
  const readback = deferred();
  const h = completionHarness({
    remote: true, preflight, deadline: (run) => withLearningRequestDeadline(run, 20), reload: () => readback.promise,
  });
  h.toggle(); await h.flush();
  assert.equal(h.state.calls, 1);
  assert.equal(h.state.sends, 0);
  t.mock.timers.tick(20);
  await h.flush();
  assert.ok(h.state.pending, "The same operation is still awaiting confirmation");
  assert.equal(h.state.isCurrent(), false);
  preflight.resolve();
  await h.flush();
  assert.equal(h.state.sends, 0);
  assert.deepEqual(h.state.intents.map(({ id, baseVersion }) => [id, baseVersion]), [["completion-request", "unprepared"]]);
  assert.deepEqual(h.state.acknowledged, []);
  readback.resolve({ completedLessonIds: [] });
  await h.flush();
  assert.equal(h.state.pending, null);
});

test("matching but delayed readback cannot acknowledge another account or course revision's pending operation", async () => {
  for (const scopeKey of ["new-account-same-revision", "same-account-new-course-revision"]) {
    const readback = deferred();
    let reads = 0;
    const h = completionHarness({ remote: true, reload: () => { reads += 1; return readback.promise; } });
    h.toggle(); h.request.reject(new Error("response lost")); await h.flush();
    assert.equal(reads, 1);
    const newer = { scopeKey };
    h.ownerRef.current = {};
    h.operationRef.current = newer;
    h.state.pending = newer;
    h.state.completed = new Set(["three"]);
    readback.resolve({ completedLessonIds: ["one", "two", "three"] });
    await h.flush();
    assert.deepEqual([...h.state.completed], ["three"]);
    assert.equal(h.state.pending, newer);
    assert.equal(h.operationRef.current, newer);
    assert.equal(h.state.pendingWrites, 1);
    assert.deepEqual(h.state.notices, []);
    assert.deepEqual(h.state.acknowledged, []);
    assert.equal(h.summaryRef.current, false);
  }
});

test("authentication failure rolls back an unconfirmed completion and asks for connection verification without replay", async () => {
  let reads = 0;
  const h = completionHarness({ remote: true, reload: async () => { reads++; throw new Error("No blind auth retry"); } });
  h.toggle(); h.request.reject({ code: "PGRST303" }); await h.flush();
  assert.equal(h.state.completed.size, 0); assert.equal(h.state.pending, null);
  assert.equal(h.state.notices.at(-1).action, "check-session");
  assert.equal(h.state.calls, 1); assert.equal(reads, 0);
});

test("a delayed completion response cannot overwrite another owner's progress or newer pending operation", async () => {
  const h = completionHarness({ remote: true }); h.toggle();
  const newer = { scopeKey: "other-owner" };
  h.ownerRef.current = {};
  assert.equal(h.state.isCurrent(), false, "The network continuation shares the UI's owner boundary");
  h.operationRef.current = newer;
  h.state.pending = newer;
  h.state.completed = new Set(["three"]);
  h.request.resolve(); await h.flush();
  assert.deepEqual([...h.state.completed], ["three"]);
  assert.equal(h.state.notices.length, 0);
  assert.equal(h.state.pending, newer);
  assert.equal(h.operationRef.current, newer);
  assert.equal(h.state.pendingWrites, 1, "The obsolete request must not invoke a state setter in finally");
});

function renderPlayback(completedIds, lessonId = "three", {
  ready = true, sync, activeLessonId, failedInputScope, pathname = null, learningCourse = course, outline = false,
  user = null, pending = null, intents = [], courseContext = null, search = "", hash = "", playerClock, noteDraft = "",
  priorNoteView, compact = false, initialNotice = null, completedThisVisit = false,
} = {}) {
  const exports = {}, pushes = [];
  const history = [], writes = [], checkpoints = [], layoutEffects = [];
  const states = [];
  let cursor = 0;
  const window = {
    location: { search, hash, pathname },
    history: { pushState(_state, _title, href) { history.push(href); } },
    matchMedia: () => ({ matches: false }),
    requestAnimationFrame() {},
  };
  const document = { activeElement: null };
  vm.runInNewContext(compile(playbackSource), { exports, window, document, require(name) {
    if (name === "react/jsx-runtime") return { jsx, jsxs: jsx };
    if (name === "react") return {
      useState(initial) {
        const index = cursor++;
        states[index] = index === 0 && activeLessonId ? activeLessonId
          : index === 1 ? new Set(completedIds) : index === 2 && (outline || priorNoteView) ? (priorNoteView ? "notes" : "outline") : index === 16 ? pending : index === 17 ? ready
            : index === 4 ? priorNoteView?.draft ?? noteDraft
            : index === 3 && priorNoteView ? priorNoteView.notes
            : index === 6 && priorNoteView ? true : index === 7 && priorNoteView ? 42
            : index === 9 && priorNoteView ? "saved" : index === 24 && priorNoteView ? priorNoteView.scope
            : index === 18 && failedInputScope ? new Set([`${failedInputScope}:input`])
            : index === 21 ? intents
            : index === 25 && completedThisVisit
              ? JSON.stringify([JSON.stringify([user?.id ?? null, learningCourse.id, learningCourse.catalogBinding?.courseRevisionId ?? null]), activeLessonId ?? lessonId, 0])
            : index === 12 ? initialNotice : index === 14 ? compact
            : index === 11 && sync ? sync : initial;
        return [states[index], value => { states[index] = typeof value === "function" ? value(states[index]) : value; }];
      },
      useRef: current => ({ current }), useEffect() {}, useLayoutEffect(effect) { layoutEffects.push(effect); },
      useMemo: callback => callback(), useCallback: callback => callback,
    };
    if (name === "next/link") return { __esModule: true, default: component("Link") };
    if (name === "next/navigation") return { usePathname: () => pathname, useRouter: () => ({ push: href => pushes.push(href) }) };
    if (name === "@/lib/learning/learning-history") return learningHistory;
    if (name === "@/data/course-localization") return { getCourseTitle: course => course.title };
    if (name === "@/data/course-entry-context") return entryContext;
    if (name === "@/data/course-outline") return courseOutline;
    if (name === "@/lib/learning/learning-progress-model") return model;
    if (name === "@/components/learning/learning-notice") return {
      LearningNoticeToast: component("LearningNoticeToast"),
      isLearningNoticeVisible: (notice, scopeKey) => !notice?.scopeKey || notice.scopeKey === scopeKey,
    };
    if (name === "@/lib/learning/note-mutation-scope") return { createNoteMutationScope };
    if (name === "@/lib/learning/local-notes") return { getLocalNotesKey: () => "notes" };
    if (name === "@/lib/learning/local-learner-data") return { getLocalLearnerOwnership: () => ({ kind: "empty" }) };
    if (name === "@/lib/learning/local-progress") return {
      readDeviceVideoCheckpoint: () => ({ kind: "available", seconds: null }),
      readCourseProgress: () => ({ completedLessonIds: completedIds }),
      writeCourseProgress(courseId, nextLessonId, completedLessonIds) {
        writes.push({ courseId, nextLessonId, completedLessonIds: [...completedLessonIds] });
        return true;
      },
      writeCoursePlaybackPosition(courseId, lessonId, position, completedLessonIds) {
        checkpoints.push({ courseId, lessonId, position, completedLessonIds: [...completedLessonIds] });
        return true;
      },
      writeCoursePlaybackPositionIfCurrent(courseId, lessonId, position, completedLessonIds, _viewer, options) {
        assert.equal(options.expectedPositionSeconds, null);
        checkpoints.push({ courseId, lessonId, position, completedLessonIds: [...completedLessonIds] });
        return "saved";
      },
    };
    return new Proxy({}, { get: (_, key) => component(String(key)) });
  } });
  const tree = exports.LearningPlayback({ course: learningCourse, initialLessonId: lessonId, viewerState: { configured: Boolean(user), user }, entryContext: courseContext });
  const [player] = find(tree, node => node.type?.name === "EmbeddedLecturePlayer");
  if (playerClock !== undefined) {
    player.props.ref.current = { getCurrentTime: () => playerClock };
    for (const effect of layoutEffects) effect();
  }
  return { tree, player, pushes, states, history, writes, checkpoints, document };
}

test("note feedback and its keyboard actions stay inside the compact dialog only while it is open", () => {
  const scope = JSON.stringify([null, course.id, "one"]);
  const priorNoteView = { scope, draft: "Unsaved note", notes: [] };
  const notice = { tone: "error", scopeKey: scope, action: "check-session", message: "QA note save failed" };
  const isToast = (node) => node.type?.name === "LearningNoticeToast";
  const compact = renderPlayback([], "one", { compact: true, priorNoteView, initialNotice: notice });
  const [rail] = find(compact.tree, (node) => node.type?.name === "LearningRail");
  assert.equal(rail.props.modal, true);
  assert.ok(rail.props.notice && isToast(rail.props.notice), "a modal must own the only actionable notice");
  assert.equal(rail.props.notice.props.notice, notice);
  assert.equal(typeof rail.props.notice.props.onCheckSession, "function");
  assert.equal(find(compact.tree, isToast).length, 0, "notice must not also live in the inert background");

  for (const options of [{ priorNoteView }, { compact: true }]) {
    const fallback = renderPlayback([], "one", { ...options, initialNotice: notice });
    const [toast] = find(fallback.tree, isToast);
    assert.equal(toast?.props.notice, notice, "wide rails and closed dialogs retain the page notice");
    assert.equal(find(fallback.tree, (node) => node.type?.name === "LearningRail")[0]?.props.notice, undefined);
  }
});

test("switching guest lessons never renders the previous lesson's notes, composer, or clock while the new scope loads", () => {
  const firstView = {
    scope: JSON.stringify([null, course.id, "one"]),
    draft: "First lesson's unfinished composer",
    notes: [{ id: "first", body: "First lesson's saved note" }],
  };
  const getRail = (lessonId, priorNoteView) => {
    const { tree } = renderPlayback(["three"], lessonId, { priorNoteView });
    return find(tree, node => node.type?.name === "LearningRail")[0].props;
  };
  assert.equal(getRail("one", firstView).noteDraft, firstView.draft);
  const changed = getRail("two", firstView);
  assert.equal(changed.activeLesson.id, "two");
  assert.equal(changed.noteDraft, "");
  assert.equal(changed.notes.length, 0);
  assert.equal(changed.noteState, "loading");
  assert.equal(changed.captureTimestamp, false);
  assert.equal(changed.currentPlaybackTime, null);
  assert.equal(changed.completedCount, 1, "the course's completion is not affected by the note scope");
  const secondView = {
    scope: JSON.stringify([null, course.id, "two"]),
    draft: "Second lesson's unfinished composer",
    notes: [{ id: "second", body: "Second lesson's saved note" }],
  };
  assert.equal(getRail("two", secondView).noteDraft, secondView.draft);
  assert.equal(getRail("two", secondView).notes[0].id, "second");
  assert.equal(getRail("one", secondView).notes.length, 0);
  assert.equal(getRail("one", firstView).notes[0].id, "first");
});

test("after a completed lesson Next follows the same unfinished required target as device resume", () => {
  const progress = { lessonId: "one", completedLessonIds: ["one"], updatedAt: "2026-10-31T00:00:00Z" };
  const { inProgress: [item] } = projectDevice(progress, mixedCourse);
  assert.equal(item.lessonId, "two");
  assert.equal(item.progressPercent, 50);
  const h = renderPlayback(progress.completedLessonIds, progress.lessonId, { learningCourse: mixedCourse });
  assert.equal(h.player.props.nextLabel, "다음: 2강");
  h.player.props.onNext();
  assert.deepEqual(h.history, [`/learn/${mixedCourse.id}/two`]);
  assert.deepEqual(h.writes, [{ courseId: mixedCourse.id, nextLessonId: "two", completedLessonIds: ["one"] }]);
});

test("finishing the last required lesson out of order points back to the earlier required gap", () => {
  const h = renderPlayback(["two"], "two", { learningCourse: mixedCourse });
  assert.equal(h.player.props.nextLabel, "미완료: 1강");
  assert.equal(find(h.tree, node => node.props?.["aria-label"] === "학습 경로 완료 안내").length, 0);
  h.player.props.onNext();
  assert.deepEqual(h.history, [`/learn/${mixedCourse.id}/one`]);
  assert.deepEqual(h.writes[0].completedLessonIds, ["two"]);

  const lastOutstanding = { lessonId: "one", completedLessonIds: ["two", "one"], updatedAt: "2026-10-31T00:00:00Z" };
  const { completed: [item] } = projectDevice(lastOutstanding, mixedCourse);
  assert.equal(item.progressPercent, 100);
  const finished = renderPlayback(lastOutstanding.completedLessonIds, item.lessonId, { learningCourse: mixedCourse });
  assert.equal(finished.player.props.nextLabel, "완료한 학습 보기");
  finished.player.props.onNext();
  assert.deepEqual(finished.pushes, [`/my-learning?tab=completed#course-learning-${mixedCourse.id}`]);
});

test("a completed required path with a trailing optional lesson opens the completed library and stays completed on return", () => {
  const progress = { lessonId: "two", completedLessonIds: ["one", "two"], updatedAt: "2026-10-31T00:00:00Z" };
  const { inProgress, completed: [item] } = projectDevice(progress, mixedCourse);
  assert.equal(inProgress.length, 0);
  assert.equal(item.progressPercent, 100);
  assert.equal(item.lessonId, "two");
  const h = renderPlayback(progress.completedLessonIds, item.lessonId, { learningCourse: mixedCourse, outline: true });
  assert.equal(h.player.props.nextLabel, "완료한 학습 보기");
  h.player.props.onNext();
  assert.deepEqual(h.pushes, [`/my-learning?tab=completed#course-learning-${mixedCourse.id}`]);
  assert.deepEqual(h.writes, []);
  assert.equal(find(h.tree, node => node.props?.["aria-label"] === "학습 경로 완료 안내").length, 1);
  const [rail] = find(h.tree, node => node.type?.name === "LearningRail");
  assert.ok(rail.props.course.syllabus.some((lesson) => lesson.id === "tail"), "optional remains in the outline");
  rail.props.onSelectLesson("tail");
  assert.deepEqual(h.history, [`/learn/${mixedCourse.id}/tail`]);
  assert.deepEqual(h.writes[0].completedLessonIds, ["one", "two"]);
  assert.equal(projectDevice({ ...progress, lessonId: "tail" }, mixedCourse).completed[0].progressPercent, 100);
});

test("confirmed completion of an earlier final gap opens the completed library; a later review still follows the syllabus", () => {
  const all = ["two", "three", "one"];
  const transition = completionHarness({ completedIds: ["two", "three"], savedCompletedIds: all });
  transition.toggle();
  assert.deepEqual([...transition.state.completed], all);
  assert.equal(transition.state.completionArrival, "owner-course-lesson-visit");
  const justFinished = renderPlayback(all, "one", { completedThisVisit: true });
  assert.equal(justFinished.player.props.nextLabel, "완료한 학습 보기");
  justFinished.player.props.onNext();
  assert.deepEqual(justFinished.pushes, [`/my-learning?tab=completed#course-learning-${course.id}`]);
  assert.deepEqual(justFinished.history, []);
  const review = renderPlayback(all, "one");
  assert.equal(review.player.props.nextLabel, "다음: 2강");
});

test("manual browsing before completion and from an explicitly opened optional lesson keeps syllabus order", () => {
  const browsing = renderPlayback([], "one", { learningCourse: mixedCourse });
  assert.equal(browsing.player.props.nextLabel, "다음: Optional bonus");
  browsing.player.props.onNext();
  assert.deepEqual(browsing.history, [`/learn/${mixedCourse.id}/bonus`]);

  const reviewing = renderPlayback(["one", "two"], "bonus", { learningCourse: mixedCourse });
  assert.equal(reviewing.player.props.nextLabel, "다음: 2강");
  reviewing.player.props.onNext();
  assert.deepEqual(reviewing.history, [`/learn/${mixedCourse.id}/two`]);
});

test("the final completed path offers a clearly named completed-library destination", () => {
  const h = renderPlayback(["one", "two", "three"]);
  assert.equal(h.player.props.nextLabel, "완료한 학습 보기");
  h.player.props.onNext();
  assert.equal(h.pushes[0], "/my-learning?tab=completed#course-learning-completion-course");
  assert.equal(find(h.tree, node => node.props?.["aria-label"] === "학습 경로 완료 안내").length, 1);
});

test("returning to a native history URL uses its lecture instead of Next's older cached page prop", () => {
  const h = renderPlayback([], "one", { pathname: `/learn/${course.id}/three` });
  assert.equal(h.player.props.lesson.id, "three");
  const foreign = renderPlayback([], "one", { pathname: "/learn/other-course/three" });
  assert.equal(foreign.player.props.lesson.id, "one");
});

test("the last lecture still points to earlier required gaps instead of claiming the path is completed", () => {
  const h = renderPlayback(["one", "three"]);
  assert.equal(h.player.props.nextLabel, "미완료: 2강");
  assert.equal(find(h.tree, node => node.props?.["aria-label"] === "학습 경로 완료 안내").length, 0);
  assert.deepEqual(h.pushes, []);
  assert.equal(renderPlayback(["one", "two"]).player.props.nextLabel, "내 학습으로");
});

const mit = getLocalHomeCatalog().courses.find(({ id }) => id === "mit-8-01sc");
const unavailable = (lesson) => ({ ...lesson, availability: "temporarily-unavailable" });
const external = (lesson) => ({ ...lesson, playback: { ...lesson.playback, kind: "external", reason: "embed-disabled" } });
const textContent = (tree) => Array.isArray(tree) ? tree.map(textContent).join("")
  : typeof tree === "string" || typeof tree === "number" ? String(tree) : tree ? textContent(tree.props?.children) : "";

test("a blocked MIT Next offers the first later embedded required lecture and preserves the actual checkpoint and return path", () => {
  const [active, blocked, externalOnly, optional, next, alreadyComplete] = mit.syllabus;
  const learningCourse = { ...mit, syllabus: [active, unavailable(blocked), external(externalOnly), { ...optional, optional: true }, next, alreadyComplete] };
  const courseContext = entryContext.withCourseReturnAnchor({ kind: "search", label: "Classical Mechanics", href: "/search?q=Classical+Mechanics" }, mit.id, "results");
  const current = new URL(entryContext.buildLearningHref(mit.id, active.id, courseContext), "https://openbound.invalid");
  const h = renderPlayback([alreadyComplete.id], active.id, {
    learningCourse, courseContext, search: current.search, hash: "#notes", playerClock: 87, noteDraft: "보관된 초안", outline: true,
  });
  const [rail] = find(h.tree, (node) => node.type?.name === "LearningRail");
  const [recovery] = find(h.tree, (node) => node.props?.["aria-label"] === "다음 회차 안내");
  assert.equal(h.history.length, 0, "Rendering an alternative does not navigate");
  assert.equal(h.writes.length, 0, "Rendering an alternative does not write progress");
  h.player.props.onNext();
  assert.equal(h.player.props.nextLabel, `다음 가능 회차: ${next.title}`);
  assert.ok(recovery && textContent(recovery).includes(blocked.title), "The skipped lecture is named in the recovery message");
  assert.equal(find(recovery, (node) => node.props?.id === h.player.props.nextDescriptionId).length, 1);
  assert.deepEqual(h.pushes, []);
  assert.deepEqual(h.history, [`/learn/${mit.id}/${next.id}${current.search}#notes`]);
  assert.deepEqual(h.writes, [{ courseId: mit.id, nextLessonId: next.id, completedLessonIds: [alreadyComplete.id] }]);
  assert.ok(h.checkpoints.length > 0);
  assert.ok(h.checkpoints.every(({ courseId, lessonId, position, completedLessonIds }) =>
    courseId === mit.id && lessonId === active.id && position === 87 && completedLessonIds.join() === alreadyComplete.id));
  assert.equal(h.states[4], "보관된 초안");
  assert.equal(rail.props.requiredCount, 5);
  assert.equal(rail.props.course.syllabus[1].id, blocked.id);
  assert.equal(rail.props.completedLessonIds.has(blocked.id), false);
});

test("a blocked required gap still wraps to the next eligible earlier unfinished MIT lecture after completion", () => {
  const [earlier, externalOnly, blockedEarlier, active, blockedNext, complete] = mit.syllabus;
  const learningCourse = { ...mit, syllabus: [earlier, external(externalOnly), unavailable(blockedEarlier), active, unavailable(blockedNext), complete] };
  const h = renderPlayback([active.id, complete.id], active.id, { learningCourse });
  h.player.props.onNext();
  assert.equal(h.player.props.nextLabel, `다음 가능 회차: ${earlier.title}`);
  assert.deepEqual(h.history, [`/learn/${mit.id}/${earlier.id}`]);
  assert.deepEqual(h.writes, [{ courseId: mit.id, nextLessonId: earlier.id, completedLessonIds: [active.id, complete.id] }]);
  assert.equal(find(h.tree, (node) => node.props?.["aria-label"] === "학습 경로 완료 안내").length, 0);
});

test("an unavailable last required MIT gap opens the in-room outline without selecting an optional lecture or writing progress", () => {
  const [active, blocked, optional] = mit.syllabus;
  const learningCourse = { ...mit, syllabus: [active, unavailable(blocked), { ...optional, optional: true }] };
  const draft = "아직 보관하지 못한 노트";
  const h = renderPlayback([active.id], active.id, {
    learningCourse, noteDraft: draft, failedInputScope: JSON.stringify([null, mit.id, active.id]),
  });
  h.player.props.onNext();
  assert.equal(h.player.props.nextLabel, "목차 보기");
  assert.equal(h.states[2], "outline");
  const [recovery] = find(h.tree, (node) => node.props?.["aria-label"] === "다음 회차 안내");
  const [source] = find(recovery, (node) => node.props?.href?.endsWith("#source"));
  assert.equal(textContent(source), "과정 공식 출처");
  let prevented = false;
  source.props.onClick({ button: 0, preventDefault() { prevented = true; } });
  assert.equal(prevented, true);
  assert.equal(h.states[2], "outline");
  assert.equal(h.states[0], active.id);
  assert.equal(h.states[4], draft);
  assert.deepEqual(h.pushes, []);
  assert.deepEqual(h.history, []);
  assert.deepEqual(h.writes, []);
  assert.deepEqual(h.checkpoints, []);
  assert.equal(find(h.tree, (node) => node.props?.["aria-label"] === "학습 경로 완료 안내").length, 0);
});

test("manual next does not wrap on a blocked earlier gap and course source exit preserves context and the current clock", () => {
  const [blocked, earlier, active] = mit.syllabus;
  const learningCourse = { ...mit, syllabus: [unavailable(blocked), earlier, active] };
  const courseContext = entryContext.withCourseReturnAnchor({ kind: "search", label: "물리학", href: "/search?q=physics" }, mit.id, "results");
  const h = renderPlayback([], active.id, { learningCourse, courseContext, playerClock: 76 });
  assert.equal(h.player.props.nextLabel, "목차 보기");
  h.player.props.onNext();
  assert.equal(h.states[2], "outline");
  assert.deepEqual(h.checkpoints, []);
  const [source] = find(h.tree, (node) => node.props?.href?.endsWith("#source"));
  assert.equal(source.props.href, `${entryContext.buildCourseDetailHref(mit.id, courseContext)}#source`);
  let prevented = false;
  source.props.onClick({ button: 0, preventDefault() { prevented = true; } });
  assert.equal(prevented, false);
  assert.deepEqual(h.checkpoints.map(({ lessonId, position }) => [lessonId, position]), [[active.id, 76]]);
  assert.deepEqual(h.writes, []);
  assert.deepEqual(h.history, []);
  assert.deepEqual(h.pushes, []);
});

test("choosing a next available MIT lecture does not leave behind a note draft that could not be stored", () => {
  const [active, blocked, next] = mit.syllabus;
  const learningCourse = { ...mit, syllabus: [active, unavailable(blocked), next] };
  const h = renderPlayback([], active.id, {
    learningCourse, playerClock: 84, noteDraft: "아직 보관하지 못한 노트", failedInputScope: JSON.stringify([null, mit.id, active.id]),
  });
  h.player.props.onNext();
  assert.equal(h.states[0], active.id);
  assert.equal(h.states[4], "아직 보관하지 못한 노트");
  assert.deepEqual(h.pushes, []);
  assert.deepEqual(h.history, []);
  assert.deepEqual(h.writes, []);
  assert.deepEqual(h.checkpoints, []);
  assert.ok(h.states.some(value => typeof value?.message === "string" && value.message.includes("보관하지 못한 노트")));
});

const seminar = getLocalHomeCatalog().courses.find(({ id }) => id === "stanford-gsb-leadership-divisive-times-2026");
const seminarContext = entryContext.withCourseReturnAnchor({
  kind: "search", label: "Leadership for Society", href: "/search?q=Leadership+for+Society&format=seminar_series",
}, seminar.id, "results");

test("a completed Stanford seminar session returns to its original session list without selecting an unwatched session", () => {
  assert.equal(seminar.catalogFormat, "seminar_series");
  const last = seminar.syllabus.at(-1);
  assert.equal(last.title, "Polarization in Healthcare");
  assert.ok(seminar.syllabus.length > 1);
  const incoming = new URL(entryContext.buildLearningHref(seminar.id, last.id, seminarContext), "https://openbound.invalid");
  const courseContext = entryContext.readCourseEntryContext(Object.fromEntries(incoming.searchParams));
  const h = renderPlayback([last.id], incoming.pathname.split("/").at(-1), { learningCourse: seminar, courseContext });
  h.player.props.onNext();
  assert.deepEqual({ label: h.player.props.nextLabel, pushes: h.pushes, history: h.history, writes: h.writes }, {
    label: "회차 목록 보기",
    pushes: [`${entryContext.buildCourseDetailHref(seminar.id, seminarContext)}#syllabus`],
    history: [],
    writes: [],
  });
  const destination = new URL(h.pushes[0], "https://openbound.invalid");
  assert.equal(destination.pathname, `/courses/${seminar.id}`);
  assert.equal(destination.hash, "#syllabus");
  assert.equal(destination.searchParams.get("returnTo"), seminarContext.href);
});

test("watching every Stanford seminar session does not show the course path completion announcement", () => {
  const h = renderPlayback(seminar.syllabus.map(({ id }) => id), seminar.syllabus.at(-1).id, { learningCourse: seminar });
  assert.equal(find(h.tree, node => node.props?.["aria-label"] === "학습 경로 완료 안내").length, 0);
  assert.equal(h.player.props.nextLabel, "회차 목록 보기");
});

test("returning to seminar sessions retains an unstored note instead of leaving the learning room", () => {
  const last = seminar.syllabus.at(-1);
  const h = renderPlayback([last.id], last.id, {
    learningCourse: seminar, courseContext: seminarContext, failedInputScope: JSON.stringify([null, seminar.id, last.id]),
  });
  h.player.props.onNext();
  assert.deepEqual(h.pushes, []);
  assert.deepEqual(h.history, []);
  assert.deepEqual(h.writes, []);
  assert.ok(h.states.some(value => typeof value?.message === "string" && value.message.includes("보관하지 못한 노트")));
});

test("unreadable progress offers a retry for the visible lecture, not a stale original entry", () => {
  const h = renderPlayback([], "one", { ready: false, sync: "error", activeLessonId: "two" });
  assert.equal(h.player.props.progressReady, false);
  assert.equal(find(h.tree, node => node.props?.["aria-label"] === "학습 경로 완료 안내").length, 0);
  const [retry] = find(h.tree, node => node.type === "button" && node.props.children === "학습 기록 다시 확인");
  assert.ok(retry);
  const element = {};
  h.document.activeElement = element;
  const [workspace] = find(h.tree, node => node.props?.id === "lesson-workspace");
  const focused = [];
  workspace.props.ref.current = { focus: options => focused.push(options.preventScroll) };
  retry.props.onClick({ currentTarget: element });
  assert.deepEqual(focused, [true]);
  const attempt = h.states.find(value => value?.version === 1 && value?.lessonId);
  assert.equal(attempt.lessonId, "two");
  assert.equal(attempt.initialLessonId, "one");
  assert.equal(attempt.version, 1);
});

test("main learning exit controls retain unstored input instead of unmounting it", () => {
  const scope = JSON.stringify([null, course.id, "three"]);
  const h = renderPlayback(["one", "two", "three"], "three", { failedInputScope: scope });
  let prevented = false;
  const back = find(h.tree, node => node.props?.className === "context-back")[0];
  back.props.onClick({ button: 0, preventDefault() { prevented = true; } });
  assert.equal(prevented, true);
  h.player.props.onNext();
  assert.deepEqual(h.pushes, []);
  assert.ok(h.states.some(value => typeof value?.message === "string" && value.message.includes("보관하지 못한 노트")));
});

test("an old account's failed input cannot block the current viewer's learning exit", () => {
  const scope = JSON.stringify(["other-account", course.id, "three"]);
  const h = renderPlayback(["one", "two", "three"], "three", { failedInputScope: scope });
  h.player.props.onNext();
  assert.equal(h.pushes.length, 1);
});
