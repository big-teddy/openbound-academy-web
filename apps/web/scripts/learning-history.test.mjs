import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import ts from "typescript";
import * as courseOutline from "../src/data/course-outline.ts";
import { setImmediate as nextTurn } from "node:timers/promises";
import { getLearningLessonId, buildLearningHistoryHref } from "../src/lib/learning/learning-history.ts";
import { createNoteMutationScope } from "../src/lib/learning/note-mutation-scope.ts";

test("history parsing accepts only a known lesson in the exact current course route", () => {
  for (const path of ["/learn/course/one", "/learn/course/one/", "/learn/%63ourse/%6Fne"]) assert.equal(getLearningLessonId(path, "course", ["one"]), "one");
  for (const path of [null, "/learn/other/one", "/courses/course/one", "/learn/course/unknown", "/learn/course/one/extra", "/learn/%ZZ/one", "/learn/course/%ZZ", "//learn/course/one", "/learn/course/one?x=y", "/learn/course/one#notes"]) assert.equal(getLearningLessonId(path, "course", ["one"]), null);
});

test("learning history encodes route identities and retains catalog context and hash", () => {
  assert.equal(buildLearningHistoryHref("course name", "one", "?from=search&returnTo=%2Fsearch%3Fq%3Dphysics", "#notes"), "/learn/course%20name/one?from=search&returnTo=%2Fsearch%3Fq%3Dphysics#notes");
});

const source = readFileSync(new URL("../src/components/learning/learning-playback.tsx", import.meta.url), "utf8");
const selectionSource = source.slice(source.indexOf("  const selectLesson = useCallback"), source.indexOf("  useEffect(() => {\n    const onPopState ="));
function deferred() { let resolve, reject; const promise = new Promise((yes, no) => { resolve = yes; reject = no; }); return { promise, resolve, reject }; }
function selectionHarness({ user = { id: "a" }, deviceProgress = null, writeOk = true } = {}) {
  const owner = {}, ownerRef = { current: owner }, active = { current: "one" }, epoch = { current: 0 };
  const state = { lesson: "one", position: 10, sync: null, events: [], history: [], notices: [], frames: [] };
  const scope = createNoteMutationScope(); scope.activate('["a","course","one"]');
  const requests = [];
  const bindings = {
    displayOutlineLabel: courseOutline.displayOutlineLabel,
    useCallback: fn => fn, course: { id: "course", syllabus: ["one", "two", "three"].map(id => ({ id, title: id, catalogBinding: {}, sourceLabel: id })) },
    activeLesson: { id: "one" }, activeLessonIdRef: active, selectionEpochRef: epoch, completionOwnerRef: ownerRef,
    accountProgressKnownRef: { current: true }, courseActivityRevisionRef: { current: 0 }, hasRemoteLearningBindings: () => true,
    completedLessonIds: new Set(["three"]), confirmedCompletedLessonIdsRef: { current: new Set() },
    exitCheckpointRef: { current: () => state.events.push("device-clock") }, persistPlaybackPosition: () => state.events.push("position"),
    playerRef: { current: { getCurrentTime: () => 15, focus: () => state.events.push("focus") } },
    noteMutationScopeRef: { current: scope }, activeNoticeScopeRef: { current: "one" }, viewerState: { user },
    setNotice: value => state.notices.push(value), setActiveLessonId: value => { state.lesson = value; },
    setLessonNavigationEpoch() {},
    setInitialPositionSeconds: value => { state.position = value; }, positionSecondsByLessonRef: { current: { one: 10, two: 20, three: 30 } },
    readCourseProgress: () => deviceProgress,
    writeCourseProgress: (...args) => { state.events.push(["selection", ...args]); return writeOk; },
    setSyncState: value => { state.sync = value; }, saveRemoteLastLesson: (_id, _course, lesson) => { const pending = deferred(); requests.push({ lesson: lesson.id, ...pending }); return pending.promise; },
    getLocalLearnerOwnership: () => ({ kind: "unclaimed" }), buildLearningHistoryHref,
    window: { location: { search: "?from=search", hash: "#notes" }, history: { pushState: (_state, _title, href) => state.history.push(href) }, matchMedia: () => ({ matches: false }), requestAnimationFrame: fn => state.frames.push(fn) },
    setLectureAnnouncement() {}, railMode: "notes", previousRailMode: { current: null }, railRestoreTargetRef: { current: null },
    setRailMode() {}, railRef: { current: { resetScroll() {} } },
  };
  const select = vm.runInNewContext(ts.transpileModule(`(function(bindings){const {${Object.keys(bindings).join(",")}}=bindings;${selectionSource};return selectLesson;})`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText)(bindings);
  return { state, requests, select, ownerRef, active, scope };
}

test("reselecting the current lecture adds no duplicate Back stop, request, checkpoint or focus jump", () => {
  const f = selectionHarness(); f.select("one"); assert.equal(f.state.events.length, 0); assert.equal(f.requests.length, 0); assert.equal(f.state.history.length, 0);
  f.select("two"); const count = f.state.events.length; f.select("two");
  assert.equal(f.requests.length, 1); assert.equal(f.state.history.length, 1); assert.equal(f.state.events.length, count);
});

test("rapid selection checkpoints the displayed clock before persisting the final explicit selection", () => {
  const f = selectionHarness(); f.select("two"); f.select("one");
  assert.equal(f.state.lesson, "one"); assert.ok(f.scope.snapshot('["a","course","one"]'));
  assert.deepEqual(f.state.events.slice(0, 2), ["device-clock", "position"]);
  assert.equal(f.state.events[2][2], "two"); assert.equal(f.state.events[2][4], "a");
  assert.deepEqual(f.state.history, ["/learn/course/two?from=search#notes", "/learn/course/one?from=search#notes"]);
});

test("Back from a completed lecture restores the already-saved device lecture without a write", () => {
  const f = selectionHarness({ user: null, writeOk: false,
    deviceProgress: { lessonId: "two", completedLessonIds: ["one"] } });
  f.select("two", false);
  assert.equal(f.state.lesson, "two");
  assert.equal(f.state.position, 20);
  assert.deepEqual(f.state.history, []);
  assert.deepEqual(f.state.events, ["device-clock", "position"]);
  assert.equal(f.state.sync, null, "an already-saved lecture cannot acquire a save error");
  assert.ok(f.scope.snapshot(JSON.stringify([null, "course", "two"])));
});

test("a different device history target or an explicit selection still attempts to save", () => {
  for (const [savedLessonId, addToHistory] of [["one", false], ["two", true]]) {
    const f = selectionHarness({ user: null, writeOk: false,
      deviceProgress: { lessonId: savedLessonId, completedLessonIds: ["one"] } });
    f.select("two", addToHistory);
    assert.equal(f.state.events[2][2], "two");
    assert.equal(f.state.sync, "error", "an actual failed save still has an explicit error");
  }
});

test("a late prior selection response or unmounted owner cannot change current sync state", async () => {
  const f = selectionHarness(); f.select("two"); f.select("three");
  f.requests[1].resolve(); await nextTurn(); assert.equal(f.state.sync, "synced");
  f.requests[0].reject(new Error("offline")); await nextTurn(); assert.equal(f.state.sync, "synced"); assert.equal(f.state.notices.length, 2, "only the two selection notice resets occurred");
  const other = selectionHarness(); other.select("two"); other.ownerRef.current = null;
  other.requests[0].resolve(); await nextTurn(); assert.equal(other.state.sync, "syncing");
});

test("popstate checks the whole course route, and URL restoration never adds another history entry", () => {
  const effect = source.slice(source.indexOf("  useEffect(() => {\n    const onPopState ="), source.indexOf("  const toggleComplete ="));
  const selected = [], events = new Map(); const location = { pathname: "/learn/other/two" };
  let cleanup;
  vm.runInNewContext(ts.transpileModule(effect, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText, {
    course: { id: "course", syllabus: [{ id: "one" }, { id: "two" }] }, getLearningLessonId,
    selectLesson: (...args) => selected.push(args), activeLessonIdRef: { current: "one" }, routeLessonId: null,
    useEffect: effect => { cleanup = effect(); }, useLayoutEffect: effect => effect(),
    window: { location, addEventListener: (name, fn) => events.set(name, fn), removeEventListener: name => events.delete(name) },
  });
  events.get("popstate")(); assert.equal(selected.length, 0);
  location.pathname = "/learn/course/two"; events.get("popstate")(); assert.deepEqual(selected[0], ["two", false]);
  cleanup(); assert.equal(events.size, 0);
});

test("a lagging Next pathname hook cannot undo the browser's newer synchronous history selection", () => {
  const effect = source.slice(source.indexOf("  useLayoutEffect(() => {\n    // Also runs when the room is remounted"), source.indexOf("  const toggleComplete ="));
  const selected = [];
  vm.runInNewContext(ts.transpileModule(effect, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText, {
    course: { id: "course", syllabus: [{ id: "one" }, { id: "two" }] }, routeLessonId: "one",
    activeLessonIdRef: { current: "two" }, getLearningLessonId, selectLesson: (...args) => selected.push(args),
    useLayoutEffect: effect => effect(), window: { location: { pathname: "/learn/course/two" } },
  });
  assert.equal(selected.length, 0);
});
