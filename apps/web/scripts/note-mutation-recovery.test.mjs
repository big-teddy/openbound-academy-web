import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import test from "node:test";
import { setImmediate as nextTurn } from "node:timers/promises";
import ts from "typescript";
import * as courseOutline from "../src/data/course-outline.ts";
import * as learnerMaterials from "../src/data/learner-materials.ts";
import { isLearningAuthError } from "../src/lib/auth/learning-auth-error.ts";
import { buildLearningHistoryHref } from "../src/lib/learning/learning-history.ts";
import * as pendingJournal from "../src/lib/learning/pending-learning-writes.ts";
import { getYouTubePlaybackId } from "../src/lib/learning/learning-progress-model.ts";
import {
  createNoteMutationScope,
  updateScopedNoteEditDraft,
} from "../src/lib/learning/note-mutation-scope.ts";

function deferred() {
  let resolve, reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

class MemoryStorage {
  values = new Map();
  get length() { return this.values.size; }
  key(index) { return [...this.values.keys()][index] ?? null; }
  getItem(key) { return this.values.get(key) ?? null; }
  setItem(key, value) { this.values.set(key, String(value)); }
  removeItem(key) { this.values.delete(key); }
}

const playbackSource = readFileSync(new URL(
  "../src/components/learning/learning-playback.tsx", import.meta.url,
), "utf8");
// Execute the actual production handlers. Only network, UI setters and storage
// are replaced; this is not a source-pattern assertion or a rewritten model.
const handlerSource = playbackSource.slice(
  playbackSource.indexOf("  const addNote ="),
  playbackSource.indexOf("  const openRail ="),
);
const conversionSource = playbackSource.slice(
  playbackSource.indexOf("function remoteNoteToItem"),
  playbackSource.indexOf("export function LearningPlayback"),
);
const selectionSource = playbackSource.slice(
  playbackSource.indexOf("  const selectLesson = useCallback"),
  playbackSource.indexOf("  useEffect(() => {\n    const onPopState ="),
);
const notesEffectSource = playbackSource.slice(
  playbackSource.indexOf("  useEffect(() => {\n    let active = true;\n\n    const scope = noteMutationScopeRef.current;"),
  playbackSource.indexOf("  useEffect(() => {\n    if (viewerState.user) return;\n    return subscribeToDeviceLearningChanges"),
);
const draftSource = playbackSource.slice(
  playbackSource.indexOf("  const updateNoteDraft ="),
  playbackSource.indexOf("  const addNote ="),
);
const positionSource = playbackSource.slice(
  playbackSource.indexOf("  const persistPlaybackPosition = useCallback"),
  playbackSource.indexOf("  const persistPlaybackPositionRef ="),
);
const editDraftSource = playbackSource.slice(
  playbackSource.indexOf("  const updateNoteEditDraft ="),
  playbackSource.indexOf('  useEffect(() => {\n    const query = window.matchMedia'),
);
const exitCheckpointSource = playbackSource.slice(
  playbackSource.indexOf("  const exitCheckpointRef ="),
  playbackSource.indexOf("  useEffect(() => {\n    const saveCurrentPosition ="),
);
const handlerContext = vm.createContext({ Error, getYouTubePlaybackId, displayOutlineLabel: courseOutline.displayOutlineLabel });
const makeHandlers = vm.runInContext(ts.transpileModule(`
${conversionSource}
(function(bindings) {
  const {
    noteDraft, noteState, notes, noteScopeKey, noteDraftStorageKey,
    noteMutationScopeRef, viewerState, activeLesson, course,
    notesStorageScope, MAX_LEARNING_NOTE_LENGTH,
    setNoteState, setNotice, setNotes, setNoteDraft, setNotesStorageScope,
    setNoteEditDrafts, updateScopedNoteEditDraft, noteEditDraft, updateNoteEditDraft,
    createRemoteNote, updateRemoteNote, deleteRemoteNote, loadRemoteNotes,
    canAccessLocalLearnerData, readLearnerDeviceValue, removeLearnerDeviceValue,
    storeLocalNotes,
    unpersistedNoteDraftsRef = { current: {} },
    draftStorageErrorScopesRef = { current: new Set() },
    markStorageFailure = () => {},
    clearVolatileNoteDraft = () => {},
    isLearningAuthError = () => false,
    getLocalLearnerOwnership = () => ({ kind: "unclaimed" }),
    buildLearningHistoryHref,
    setLessonNavigationEpoch = () => {},
    learningWriteScope = () => ({}),
    readPendingLearningWrites = () => ({ operations: [], blocked: false }),
    beginPendingLearningWrite = (_scope, payload) => ({ ...payload, id: "test-request" }),
    rememberPendingWrite = () => {}, forgetPendingWrite = () => {},
    acknowledgePendingLearningWrite = () => true,
    setRecoveryAttempt = () => {},
    accountProgressKnownRef = { current: true },
    completedLessonIds = new Set(),
    readCourseProgress = () => null,
    writeCourseProgress = () => true,
    saveRemoteLastLesson = async () => undefined,
    hasRemoteLearningBindings,
    setSyncState = () => undefined,
  } = bindings;
  const captureTimestamp = false;
  const playerRef = { current: null };
  const formatTimestamp = () => "";
  const useCallback = (callback) => callback;
  const persistPlaybackPosition = () => undefined;
  const setActiveLessonId = () => undefined;
  const setInitialPositionSeconds = () => undefined;
  const confirmedCompletedLessonIdsRef = { current: completedLessonIds };
  const completionOwnerRef = { current: {} };
  const selectionEpochRef = { current: 0 };
  const courseActivityRevisionRef = { current: 0 };
  const activeLessonIdRef = { current: activeLesson.id };
  const exitCheckpointRef = { current() {} };
  const positionSecondsByLessonRef = { current: {} };
  const railMode = null;
  const setRailMode = () => undefined;
  const setLectureAnnouncement = () => undefined;
  const previousRailMode = { current: null };
  const railRestoreTargetRef = { current: null };
  const railRef = { current: null };
  const activeNoticeScopeRef = { current: noteScopeKey };
  const window = {
    location: { search: "", hash: "" }, history: { pushState() {} },
    matchMedia: () => ({ matches: false }), requestAnimationFrame() {},
    crypto: { randomUUID: () => "fixture-device-note" },
  };
  ${handlerSource}
  ${selectionSource}
  return { add: addNote, update: editNote, delete: removeNote, selectLesson };
})`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText,
handlerContext);

const mountNotesEffect = vm.runInContext(ts.transpileModule(`
(function(bindings) {
  const {
    noteMutationScopeRef, noteScopeKey, noteDraftStorageKey, noteStorageKey,
    viewerState, activeLesson, course, setNoteViewScope = () => {}, setCaptureTimestamp, setCurrentPlaybackTime,
    setNoteDraft, setNotes, setNotesStorageScope, setNoteState, setNotice,
    readLocalNoteEditDraft, setNoteEditDrafts, updateScopedNoteEditDraft,
    hasVolatileNoteEditDraft = () => false,
    draftStorageErrorScopesRef = { current: new Set() },
    canAccessLocalLearnerData, readLearnerDeviceValue,
    hasRemoteLearningBindings, migrateLocalNotes, readLocalNotes,
    unpersistedNoteDraftsRef = { current: {} },
    readVolatileNoteDraft = () => undefined,
    markStorageFailure = () => {},
    lessonNavigationEpoch = 0,
    recoveryAttempt = 0,
    updateRecoveredWrites = () => {},
    recoverPendingLearningWrites = async () => ({ recovered: [], remaining: [], conflicts: [], blocked: false }),
  } = bindings;
  let cleanup;
  const useEffect = (effect) => { cleanup = effect(); };
  ${notesEffectSource}
  return cleanup;
})`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText,
handlerContext);

const makeDraftHandler = vm.runInContext(ts.transpileModule(`
(function(bindings) {
  const {
    setNoteDraft, setNoteState, setNotice, canAccessLocalLearnerData,
    writeLearnerDeviceValue, claimLocalLearnerData, viewerState,
    noteDraftStorageKey, noteScopeKey, draftStorageErrorScopesRef,
    unpersistedNoteDraftsRef = { current: {} },
    markStorageFailure = () => {},
    keepVolatileNoteDraft = () => {}, clearVolatileNoteDraft = () => {},
  } = bindings;
  ${draftSource}
  return updateNoteDraft;
})`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText,
handlerContext);

const makePositionHandler = vm.runInContext(ts.transpileModule(`
(function(bindings) {
  const {
    completedLessonIds, lastPersistedPositionRef, positionSaveInFlightRef,
    positionSecondsByLessonRef, positionStorageErrorScopesRef, course,
    viewerState, setSyncState, setNotice, saveRemotePlaybackPosition,
    writeCoursePlaybackPosition, activeNoticeScopeRef,
    noteReviewActiveRef = { current: false },
    accountProgressKnownRef = { current: true },
    hasRemoteLearningBindings = () => true,
    completionOwnerRef = { current: {} },
    confirmedCompletedLessonIdsRef = { current: completedLessonIds },
    getLocalLearnerOwnership = () => ({ kind: "unclaimed" }),
    markStorageFailure = () => {},
    withLearningRequestDeadline = run => run({ aborted: false }),
    learningWriteScope = () => ({}),
    readPendingLearningWrites = () => ({ operations: [], blocked: false }),
    beginPendingLearningWrite = (_scope, payload) => ({ ...payload, id: "position-request" }),
    acknowledgePendingLearningWrite = () => true,
    rememberPendingWrite = () => {}, forgetPendingWrite = () => {},
  } = bindings;
  const checkpointDeviceVideo = bindings.checkpointDeviceVideo ?? ((lessonId, videoId, seconds) =>
    writeCoursePlaybackPosition(
      course.id, lessonId, seconds, [...confirmedCompletedLessonIdsRef.current], null,
      { preserveCompletion: true, preserveLastLesson: true, youtubeVideoId: videoId },
    ) ? "saved" : "unavailable");
  const useCallback = (callback) => callback;
  ${positionSource}
  return persistPlaybackPosition;
})`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText,
handlerContext);

const makeEditDraftHandler = vm.runInContext(ts.transpileModule(`
(function(bindings) {
  const {
    setNoteEditDrafts, updateScopedNoteEditDraft, noteScopeKey,
    viewerState, course, activeLesson, writeLocalNoteEditDraft,
    draftStorageErrorScopesRef, setNotice,
    markStorageFailure = () => {},
  } = bindings;
  ${editDraftSource}
  return updateNoteEditDraft;
})`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText,
handlerContext);

const mountExitCheckpoint = vm.runInContext(ts.transpileModule(`
(function(bindings) {
  const { progressReady, completedLessonIds, activeLesson, playerRef,
    noteReviewActiveRef = { current: false },
    confirmedCompletedLessonIdsRef = { current: completedLessonIds },
    lastPersistedPositionRef, positionSecondsByLessonRef,
    writeCoursePlaybackPosition, course, viewerState } = bindings;
  const activeVideoId = getYouTubePlaybackId(activeLesson);
  const checkpointDeviceVideo = bindings.checkpointDeviceVideo ?? ((lessonId, videoId, seconds) =>
    writeCoursePlaybackPosition(
      course.id, lessonId, seconds, [...confirmedCompletedLessonIdsRef.current], null,
      { preserveCompletion: true, preserveLastLesson: true, youtubeVideoId: videoId },
    ) ? "saved" : "unavailable");
  const cleanups = [];
  const useRef = (value) => ({ current: value });
  const useLayoutEffect = (effect) => { const cleanup = effect(); if (cleanup) cleanups.push(cleanup); };
  ${exitCheckpointSource}
  return () => { for (const cleanup of cleanups) cleanup(); };
})`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText,
handlerContext);

test("a note replay never records its cue or revised clock as ordinary playback progress", () => {
  const noteReviewActiveRef = { current: true };
  const positionSecondsByLessonRef = { current: { one: 19, two: 37 } };
  const quiet = () => assert.fail("passive note review must not write a checkpoint");
  const base = {
    course: { id: "course", syllabus: [{ id: "one", playback: { kind: "youtube", videoId: "video-one" } }] },
    completedLessonIds: new Set(), viewerState: { user: null }, progressReady: true,
    noteReviewActiveRef, positionSecondsByLessonRef, lastPersistedPositionRef: { current: { one: 19, two: 37 } },
    positionSaveInFlightRef: { current: new Set() }, positionStorageErrorScopesRef: { current: new Set() },
    writeCoursePlaybackPosition: quiet, setSyncState: quiet, setNotice: quiet,
  };
  makePositionHandler(base)("one", 48, true);
  mountExitCheckpoint({ ...base, activeLesson: base.course.syllabus[0],
    playerRef: { current: { getCurrentTime: () => 48 } } })();
  assert.deepEqual(positionSecondsByLessonRef.current, { one: 19, two: 37 });
});

test("closing a stale guest YouTube player has no unguarded checkpoint fallback", () => {
  const attempts = [];
  const dispose = mountExitCheckpoint({
    course: { id: "course" }, viewerState: { user: null }, progressReady: true,
    completedLessonIds: new Set(["previous"]),
    activeLesson: { id: "lecture-18", playback: { kind: "youtube", videoId: "N_qno8u4K9I" } },
    playerRef: { current: { getCurrentTime: () => 38.2 } },
    lastPersistedPositionRef: { current: { "lecture-18": 37 } },
    positionSecondsByLessonRef: { current: {} },
    checkpointDeviceVideo: (...args) => { attempts.push(args); return "superseded"; },
    writeCoursePlaybackPosition: () => assert.fail("must not overwrite the newer video checkpoint"),
  });
  dispose();
  assert.deepEqual(attempts, [["lecture-18", "N_qno8u4K9I", 38]]);
});

for (const viewerId of [null, "viewer-a"]) {
  test(`identity unmount checkpoints the last unsaved playback tail for ${viewerId ?? "guest"} without auth work`, () => {
    const writes = [];
    const positions = { current: {} };
    let playerDisposed = false;
    const unmount = mountExitCheckpoint({
      progressReady: true, completedLessonIds: new Set(["lesson-b"]),
      activeLesson: { id: "lesson-a" }, playerRef: { current: { getCurrentTime() {
        assert.equal(playerDisposed, false); return 12.8;
      } } }, lastPersistedPositionRef: { current: { "lesson-a": 5 } },
      positionSecondsByLessonRef: positions,
      writeCoursePlaybackPosition: (...args) => { writes.push(args); return true; },
      course: { id: "course" }, viewerState: { user: viewerId ? { id: viewerId } : null },
    });
    unmount(); playerDisposed = true;
    assert.deepEqual(JSON.parse(JSON.stringify(writes)), [["course", "lesson-a", 12, ["lesson-b"], viewerId,
      { preserveCompletion: true, preserveLastLesson: true }]]);
    assert.equal(positions.current["lesson-a"], 12);
  });
}

for (const scenario of ["not-loaded", "completed", "already-saved", "no-player"]) {
  test(`exit checkpoint does not invent or overwrite progress when ${scenario}`, () => {
    let writes = 0;
    const unmount = mountExitCheckpoint({
      progressReady: scenario !== "not-loaded",
      completedLessonIds: new Set(scenario === "completed" ? ["lesson-a"] : []),
      activeLesson: { id: "lesson-a" }, playerRef: { current: scenario === "no-player" ? null : { getCurrentTime: () => 12 } },
      lastPersistedPositionRef: { current: scenario === "already-saved" ? { "lesson-a": 12 } : {} },
      positionSecondsByLessonRef: { current: {} }, writeCoursePlaybackPosition: () => { writes += 1; return true; },
      course: { id: "course" }, viewerState: { user: { id: "viewer-a" } },
    });
    unmount(); assert.equal(writes, 0);
  });
}

test("session expiry during an unconfirmed completion preserves position without publishing the optimistic completion", () => {
  const writes = [];
  const unmount = mountExitCheckpoint({
    progressReady: true, completedLessonIds: new Set(["lesson-a"]),
    confirmedCompletedLessonIdsRef: { current: new Set(["lesson-b"]) },
    activeLesson: { id: "lesson-a" }, playerRef: { current: { getCurrentTime: () => 27 } },
    lastPersistedPositionRef: { current: {} }, positionSecondsByLessonRef: { current: {} },
    writeCoursePlaybackPosition: (...args) => { writes.push(args); return true; },
    course: { id: "course" }, viewerState: { user: { id: "viewer-a" } },
  });
  unmount();
  assert.equal(writes.length, 1); assert.equal(writes[0][2], 27);
  assert.deepEqual(Array.from(writes[0][3]), ["lesson-b"]);
});

test("periodic checkpoints continue during an optimistic completion that has not been acknowledged", async () => {
  const writes = [];
  const save = makePositionHandler({
    completedLessonIds: new Set(["lesson-a"]), confirmedCompletedLessonIdsRef: { current: new Set() },
    lastPersistedPositionRef: { current: {} }, positionSaveInFlightRef: { current: new Set() },
    positionSecondsByLessonRef: { current: {} }, positionStorageErrorScopesRef: { current: new Set() },
    activeNoticeScopeRef: { current: "scope" },
    course: { id: "course", syllabus: [{ id: "lesson-a", catalogBinding: {} }] },
    viewerState: { user: { id: "viewer-a" } }, setSyncState() {}, setNotice() {},
    saveRemotePlaybackPosition: async () => { throw new Error("session ended"); },
    writeCoursePlaybackPosition: (...args) => { writes.push(args); return true; },
  });
  save("lesson-a", 27); await nextTurn();
  assert.equal(writes.length, 1); assert.deepEqual(Array.from(writes[0][3]), []);
});

test("guest playback checkpoints preserve the account-required state and never touch protected account records", () => {
  let notices = 0, status = "account-required", writes = 0;
  const positions = { current: {} };
  const save = makePositionHandler({
    completedLessonIds: new Set(), lastPersistedPositionRef: { current: {} },
    positionSaveInFlightRef: { current: new Set() }, positionSecondsByLessonRef: positions,
    positionStorageErrorScopesRef: { current: new Set() }, activeNoticeScopeRef: { current: "guest" },
    course: { id: "course", syllabus: [{ id: "one" }] }, viewerState: { user: null },
    getLocalLearnerOwnership: () => ({ kind: "owned", ownerId: "learner-a", ownedByViewer: false }),
    setSyncState(value) { status = value; }, setNotice() { notices++; },
    writeCoursePlaybackPosition() { writes++; return false; }, saveRemotePlaybackPosition() { throw new Error("No guest remote writes"); },
  });
  for (let time = 5; time <= 60; time += 5) save("one", time, true);
  assert.equal(writes, 0); assert.equal(notices, 0); assert.equal(status, "account-required");
  assert.deepEqual(positions.current, {});
});

for (const result of ["success", "failure"]) {
  test(`a late position ${result} after account unmount never writes UI or regresses the exit checkpoint`, async () => {
    const previousWindow = globalThis.window;
    globalThis.window = { localStorage: new MemoryStorage(), sessionStorage: new MemoryStorage() };
    try {
    const pending = deferred();
    const owner = { current: {} };
    const positions = { current: {} };
    const fallback = [];
    const durableScope = { viewerId: "viewer-a", courseId: "course", lessonId: "lesson-a", courseRevisionId: 10 };
    const assertMounted = () => assert.notEqual(owner.current, null, "No obsolete account UI writes");
    const save = makePositionHandler({
      completedLessonIds: new Set(), lastPersistedPositionRef: { current: {} },
      positionSaveInFlightRef: { current: new Set() }, positionSecondsByLessonRef: positions,
      positionStorageErrorScopesRef: { current: new Set() }, completionOwnerRef: owner,
      activeNoticeScopeRef: { current: JSON.stringify(["viewer-a", "course", "lesson-a"]) },
      course: { id: "course", syllabus: [{ id: "lesson-a", catalogBinding: {} }] },
      viewerState: { user: { id: "viewer-a" } },
      setSyncState: assertMounted, setNotice: assertMounted, markStorageFailure: assertMounted,
      saveRemotePlaybackPosition: () => pending.promise,
      writeCoursePlaybackPosition: (...args) => { fallback.push(args); return true; },
      learningWriteScope: () => durableScope,
      readPendingLearningWrites: pendingJournal.readPendingLearningWrites,
      beginPendingLearningWrite: pendingJournal.beginPendingLearningWrite,
      acknowledgePendingLearningWrite: pendingJournal.clearPendingLearningWrite,
    });
    save("lesson-a", 10);
    save("lesson-a", 12, true);
    assert.deepEqual(pendingJournal.readPendingLearningWrites(durableScope).operations.map(op => op.positionSeconds), [10, 12]);
    owner.current = null;
    if (result === "success") pending.resolve(); else pending.reject(new Error("signed out"));
    await nextTurn();
    assert.equal(fallback.length, 0, "a stale account callback cannot touch shared legacy records");
    assert.deepEqual(pendingJournal.readPendingLearningWrites(durableScope).operations.map(op => op.positionSeconds), [10, 12],
      "captured account checkpoints remain durable for later owner-scoped recovery");
    } finally { globalThis.window = previousWindow; }
  });
}

function remoteNote(body = "Original note", version = 1) {
  return {
    id: 1, body, timestampSeconds: null, createdAt: "2026-09-30T00:00:00Z",
    updatedAt: "2026-09-30T00:00:00Z", syncVersion: version,
  };
}
function noteItem(body = "Original note", version = 1) {
  return { ...remoteNote(body, version), id: "remote-1", remoteId: 1 };
}

function createHarness(network = {}) {
  const scope = createNoteMutationScope();
  let generation;
  let renderedScopeKey = null;
  let lessonNavigationEpoch = 0, renderedNavigationEpoch = -1;
  const state = {
    notes: [noteItem()], draft: "New note", noteState: "saved", editDrafts: {}, volatileDrafts: {},
    captureTimestamp: true, playbackTime: 25, storageScope: "account", notices: [], removed: [],
  };
  const storage = new Map();
  const requests = [];
  const calls = {
    createRemoteNote: async (...args) => { requests.push(["add", args]); return remoteNote("New note"); },
    updateRemoteNote: async (...args) => { requests.push(["update", args]); return remoteNote(args[2], 2); },
    deleteRemoteNote: async (...args) => { requests.push(["delete", args]); },
    loadRemoteNotes: async () => [remoteNote("Other screen's newer body", 2)],
    migrateLocalNotes: async () => [remoteNote("Account loaded note")],
    readLocalNotes: () => [],
    readLocalNoteEditDraft: () => null,
    storeLocalNotes: () => true,
    ...network,
  };
  function render(viewer = "viewer-a", lesson = "lesson-a") {
    const key = JSON.stringify([viewer, "course", lesson]);
    // React runs the layout effect only when its scope-key dependency changes.
    // Ordinary state rerenders must keep an in-flight mutation current.
    if (key !== renderedScopeKey || lessonNavigationEpoch !== renderedNavigationEpoch) {
      if (generation !== undefined) scope.deactivate(generation);
      generation = scope.activate(key);
      renderedScopeKey = key;
      renderedNavigationEpoch = lessonNavigationEpoch;
    }
    const draftKey = `draft:${key}`;
    storage.set(draftKey, state.draft);
    const bindings = {
      noteDraft: state.draft, noteState: state.noteState, notes: state.notes,
      isLearningAuthError,
      buildLearningHistoryHref,
      lessonNavigationEpoch,
      setLessonNavigationEpoch(value) { lessonNavigationEpoch = value(lessonNavigationEpoch); },
      noteScopeKey: key, noteDraftStorageKey: draftKey,
      unpersistedNoteDraftsRef: { current: state.volatileDrafts },
      noteStorageKey: `notes:${key}`,
      noteMutationScopeRef: { current: scope },
      viewerState: { user: viewer === null ? null : { id: viewer } },
      activeLesson: { id: lesson, catalogBinding: {} }, course: {
        id: "course", syllabus: [
          { id: "lesson-a", catalogBinding: {} },
          { id: "lesson-b", catalogBinding: {} },
        ],
      },
      notesStorageScope: viewer === null ? "device" : "account", MAX_LEARNING_NOTE_LENGTH: 10000,
      noteEditDraft: state.editDrafts[key] ?? null,
      updateNoteEditDraft(draft) { state.editDrafts = updateScopedNoteEditDraft(state.editDrafts, key, draft); },
      setNoteState(value) { state.noteState = value; },
      setNotice(value) { state.notices.push(value); },
      setNotes(value) { state.notes = typeof value === "function" ? value(state.notes) : value; },
      setNoteDraft(value) { state.draft = typeof value === "function" ? value(state.draft) : value; },
      setNoteEditDrafts(value) { state.editDrafts = typeof value === "function" ? value(state.editDrafts) : value; },
      updateScopedNoteEditDraft,
      setNotesStorageScope(value) { state.storageScope = value; },
      setCaptureTimestamp(value) { state.captureTimestamp = value; },
      setCurrentPlaybackTime(value) { state.playbackTime = value; },
      hasRemoteLearningBindings: () => true, ...calls,
      canAccessLocalLearnerData: () => true,
      readLearnerDeviceValue: (key) => storage.get(key) ?? null,
      removeLearnerDeviceValue(key) { state.removed.push(key); storage.delete(key); return true; },
    };
    return { ...makeHandlers(bindings), mountNotesEffect: () => mountNotesEffect(bindings) };
  }
  return {
    state, storage, requests, render,
    unmount() {
      scope.invalidate();
      renderedScopeKey = null;
      generation = undefined;
    },
  };
}

function startMutation(handlers, kind) {
  if (kind === "add") return handlers.add();
  if (kind === "update") return handlers.update(noteItem(), "My unsaved edit");
  return handlers.delete(noteItem());
}

test("a note request is journaled before its network call and sends the exact durable request ID", async () => {
  const events = [];
  const requestId = "ad9ce417-a17d-4d0b-bab6-12c5cecfc370";
  const h = createHarness({
    beginPendingLearningWrite(_scope, payload) { events.push("journal"); return { ...payload, id: requestId }; },
    createRemoteNote: async (...args) => { events.push("request"); assert.equal(args[5], requestId); return remoteNote("New note"); },
    acknowledgePendingLearningWrite: () => { events.push("acknowledge"); return true; },
    forgetPendingWrite: () => events.push("retire"),
  });
  assert.equal((await h.render().add()).kind, "saved");
  assert.deepEqual(events, ["journal", "request", "acknowledge", "retire"]);
});

test("an unavailable durable journal prevents a cloud note request without clearing the composer", async () => {
  let requests = 0;
  const h = createHarness({
    beginPendingLearningWrite: () => { throw new Error("learning_recovery_storage_unavailable"); },
    createRemoteNote: async () => { requests++; return remoteNote(); },
  });
  assert.equal((await h.render().add()).kind, "failed");
  assert.equal(requests, 0);
  assert.equal(h.state.draft, "New note");
  assert.equal(h.state.noteState, "error");
});

test("an unresolved create intent is checked before a new save and cannot duplicate the network request", async () => {
  let requests = 0, checks = 0;
  const h = createHarness({
    readPendingLearningWrites: () => ({ operations: [{ kind: "note-create", id: "old-request" }], blocked: false }),
    setRecoveryAttempt: () => { checks++; },
    createRemoteNote: async () => { requests++; return remoteNote(); },
  });
  assert.equal((await h.render().add()).kind, "failed");
  assert.equal(requests, 0); assert.equal(checks, 1);
  assert.equal(h.state.draft, "New note");
});

test("a guest note save failure keeps the draft and offers the existing device retry, not account recovery", async () => {
  let writable = false;
  const h = createHarness({
    storeLocalNotes: () => writable,
    beginPendingLearningWrite() { assert.fail("guest note saves must not create a remote journal"); },
  });
  h.state.notes = [{ ...noteItem("Existing device note"), id: "local-existing", remoteId: null }];
  assert.equal((await h.render(null).add()).kind, "failed");
  assert.equal(h.state.noteState, "error");
  assert.equal(h.state.draft, "New note");
  assert.equal(h.state.notes.length, 1);
  const notice = h.state.notices.at(-1);
  assert.equal(notice.action, undefined);
  assert.match(notice.message, /이 기기에 노트가 저장됐는지 확인하지 못했습니다.*목록에 없다면.*노트 추가.*복사/);
  assert.doesNotMatch(notice.message, /복구 요청|저장 결과 다시 확인/);

  writable = true;
  assert.equal((await h.render(null).add()).kind, "saved");
  assert.equal(h.state.notes.length, 2);
  assert.equal(h.state.draft, "");
  assert.deepEqual(h.requests, []);
});

test("an authentication failure retains the composer and offers connection verification without replaying note creation", async () => {
  let writes = 0;
  const h = createHarness({ createRemoteNote: async () => { writes++; throw { code: "PGRST301" }; } });
  const outcome = await h.render().add();
  assert.equal(outcome.kind, "failed"); assert.equal(writes, 1);
  assert.equal(h.state.draft, "New note");
  assert.equal(h.state.notices.at(-1).action, "check-session");
  assert.match(h.state.notices.at(-1).message, /초안은 유지/);
});

test("a memory-restored composer re-arms both the warning and the real retry path after re-login", async () => {
  const key = JSON.stringify(["viewer-a", "course", "lesson-a"]);
  const scope = createNoteMutationScope(); scope.activate(key);
  const latches = { current: new Set() }, failures = new Set();
  let body;
  mountNotesEffect({
    noteMutationScopeRef: { current: scope }, noteScopeKey: key,
    noteDraftStorageKey: "draft", noteStorageKey: "notes",
    viewerState: { user: { id: "viewer-a" } }, activeLesson: { id: "lesson-a" }, course: { id: "course" },
    setCaptureTimestamp() {}, setCurrentPlaybackTime() {}, setNoteDraft(value) { body = value; },
    setNotes() {}, setNotesStorageScope() {}, setNoteState() {}, setNotice() {},
    readLocalNoteEditDraft: () => null, setNoteEditDrafts() {}, updateScopedNoteEditDraft,
    canAccessLocalLearnerData: () => true, readLearnerDeviceValue: () => "older durable value",
    hasRemoteLearningBindings: () => false, readLocalNotes: () => [], migrateLocalNotes() {},
    unpersistedNoteDraftsRef: { current: {} }, readVolatileNoteDraft: () => "latest memory draft",
    draftStorageErrorScopesRef: latches,
    markStorageFailure(scopeKey, failed) { if (failed) failures.add(scopeKey); },
  });
  await nextTurn();
  assert.equal(body, "latest memory draft");
  assert.equal(failures.has(`${key}:input`), true);
  assert.equal(latches.current.has(key), true, "Retry uses this latch, not only the visible warning set");
});

for (const kind of ["add", "update", "delete"]) {
  for (const transition of ["lesson", "viewer", "return-to-original", "unmount"]) {
    test(`${kind} completion cannot change UI after ${transition}`, async () => {
      const pending = deferred();
      const fn = { add: "createRemoteNote", update: "updateRemoteNote", delete: "deleteRemoteNote" }[kind];
      const harness = createHarness({ [fn]: () => pending.promise });
      const oldHandlers = harness.render();
      const mutation = startMutation(oldHandlers, kind);
      if (transition === "unmount") harness.unmount();
      else if (transition === "viewer") harness.render("viewer-b");
      else {
        harness.render("viewer-a", "lesson-b");
        if (transition === "return-to-original") harness.render();
      }
      harness.state.notes = [noteItem("Current scope's note")];
      harness.state.draft = "Current scope's draft";
      harness.state.noteState = "idle";
      const before = structuredClone(harness.state);
      pending.resolve(remoteNote("Old scope's saved body", 2));
      assert.equal((await mutation).kind, "stale");
      assert.deepEqual(harness.state, before);
    });
  }

  test(`${kind} failure stays failed and preserves the draft`, async () => {
    const fn = { add: "createRemoteNote", update: "updateRemoteNote", delete: "deleteRemoteNote" }[kind];
    const harness = createHarness({ [fn]: async () => { throw new Error("offline"); } });
    const mutation = startMutation(harness.render(), kind);
    assert.equal((await mutation).kind, "failed");
    assert.equal(harness.state.noteState, "error");
    assert.equal(harness.state.draft, "New note");
    assert.equal(harness.state.notes[0].body, "Original note");
    assert.equal(harness.state.notices.at(-1).tone, "error");
    assert.equal(harness.state.notices.at(-1).scopeKey, JSON.stringify(["viewer-a", "course", "lesson-a"]));
  });

  test(`${kind} confirmed save uses success feedback for its exact scope`, async () => {
    const harness = createHarness();
    assert.equal((await startMutation(harness.render(), kind)).kind, "saved");
    assert.equal(harness.state.notices.at(-1).tone, "success");
    assert.equal(harness.state.notices.at(-1).scopeKey, JSON.stringify(["viewer-a", "course", "lesson-a"]));
  });
}

for (const failure of ["false", "throw", "owner-denied"]) {
  test(`draft ${failure} failure preserves input and announces once until recovery`, () => {
    const key = JSON.stringify([null, "course", "lesson-a"]);
    const state = { draft: "", noteState: "idle", notice: null, notices: [] };
    let blocked = true;
    const update = makeDraftHandler({
      setNoteDraft: (value) => { state.draft = value; },
      setNoteState: (value) => { state.noteState = value; },
      setNotice: (value) => {
        state.notice = typeof value === "function" ? value(state.notice) : value;
        if (state.notice) state.notices.push(state.notice);
      },
      canAccessLocalLearnerData: () => !(blocked && failure === "owner-denied"),
      writeLearnerDeviceValue: () => {
        if (!blocked) return true;
        if (failure === "throw") throw new Error("blocked");
        return false;
      },
      claimLocalLearnerData() {}, viewerState: { user: null },
      noteDraftStorageKey: "draft:lesson-a", noteScopeKey: key,
      draftStorageErrorScopesRef: { current: new Set() },
    });
    update("Unsaved draft");
    assert.equal(state.draft, "Unsaved draft");
    assert.equal(state.noteState, "error");
    assert.equal(state.notice.tone, "error");
    assert.equal(state.notice.scopeKey, key);
    assert.equal(state.notice.source, "note-draft");
    state.notice = null; // Same effect as the actual notice dismissal callback.
    update("Unsaved draft continues");
    assert.equal(state.draft, "Unsaved draft continues");
    assert.equal(state.noteState, "error");
    assert.equal(state.notices.length, 1, "typing through one outage must not repeatedly alert");
    blocked = false;
    update("Recovered draft");
    assert.equal(state.noteState, "idle");
    assert.equal(state.notice.tone, "success");
    assert.equal(state.notice.source, "note-draft");
    blocked = true;
    update("A new failure");
    assert.equal(state.noteState, "error");
    assert.equal(state.notices.filter((notice) => notice.tone === "error").length, 2,
      "successful storage re-arms a new failure episode");
  });
}

for (const account of [false, true]) {
  test(`${account ? "account" : "device"} playback storage failure alerts once, then re-arms on actual save`, async () => {
    const state = { notice: null, notices: [], sync: "device" };
    let blocked = true;
    const save = makePositionHandler({
      completedLessonIds: new Set(), lastPersistedPositionRef: { current: {} },
      positionSaveInFlightRef: { current: new Set() },
      positionSecondsByLessonRef: { current: {} },
      positionStorageErrorScopesRef: { current: new Set() },
      activeNoticeScopeRef: { current: JSON.stringify([account ? "viewer-a" : null, "course", "lesson-a"]) },
      course: { id: "course", syllabus: [{ id: "lesson-a", catalogBinding: account ? {} : null }] },
      viewerState: { user: account ? { id: "viewer-a" } : null },
      setSyncState: (value) => { state.sync = value; },
      setNotice: (value) => {
        state.notice = typeof value === "function" ? value(state.notice) : value;
        if (state.notice) state.notices.push(state.notice);
      },
      saveRemotePlaybackPosition: async () => { if (blocked) throw new Error("offline"); },
      writeCoursePlaybackPosition: () => !blocked,
    });
    save("lesson-a", 10);
    await nextTurn();
    assert.equal(state.sync, "error");
    assert.equal(state.notice.tone, "error");
    assert.equal(state.notice.source, "playback-position");
    assert.equal(state.notice.scopeKey, JSON.stringify([account ? "viewer-a" : null, "course", "lesson-a"]));
    state.notice = null;
    save("lesson-a", 20);
    await nextTurn();
    assert.equal(state.notices.length, 1, "dismissal does not resolve a storage outage");
    blocked = false;
    save("lesson-a", 30);
    await nextTurn();
    assert.equal(state.notice.tone, "success");
    assert.equal(state.notice.source, "playback-position");
    assert.equal(state.sync, account ? "synced" : "device");
    blocked = true;
    save("lesson-a", 40);
    await nextTurn();
    assert.equal(state.notices.filter((notice) => notice.tone === "error").length, 2);
  });
}

for (const outcome of ["failure", "recovery"]) {
  test(`late position ${outcome} preserves another lesson's current error notice`, async () => {
    const keyA = JSON.stringify(["viewer-a", "course", "lesson-a"]);
    const keyB = JSON.stringify(["viewer-a", "course", "lesson-b"]);
    const activeScope = { current: keyA };
    const latches = { current: new Set() };
    const pending = deferred();
    let request = 0, fallbackWrites = 0;
    let currentNotice = null;
    const save = makePositionHandler({
      completedLessonIds: new Set(), lastPersistedPositionRef: { current: {} },
      positionSaveInFlightRef: { current: new Set() },
      positionSecondsByLessonRef: { current: {} },
      positionStorageErrorScopesRef: latches, activeNoticeScopeRef: activeScope,
      course: { id: "course", syllabus: [{ id: "lesson-a", catalogBinding: {} }] },
      viewerState: { user: { id: "viewer-a" } }, setSyncState() {},
      setNotice: (value) => { currentNotice = typeof value === "function" ? value(currentNotice) : value; },
      saveRemotePlaybackPosition: () => {
        request += 1;
        if (outcome === "recovery" && request === 1) return Promise.reject(new Error("offline"));
        return pending.promise;
      },
      writeCoursePlaybackPosition: () => { fallbackWrites += 1; return true; },
    });
    if (outcome === "recovery") {
      save("lesson-a", 10);
      await nextTurn();
      assert.equal(latches.current.has(keyA), true);
    }
    save("lesson-a", 20);
    activeScope.current = keyB;
    const lessonBError = { tone: "error", scopeKey: keyB, message: "B note has not saved" };
    currentNotice = lessonBError;
    if (outcome === "failure") pending.reject(new Error("offline"));
    else pending.resolve();
    await nextTurn();
    assert.equal(currentNotice, lessonBError);
    assert.equal(fallbackWrites, 1, "failed position still follows the existing device fallback path");
    assert.equal(latches.current.has(keyA), false,
      "an inactive failure must not consume its first future visible announcement");
  });
}

for (const account of [false, true]) {
  test(`${account ? "account" : "device"} retries the same paused position after a failed write`, async () => {
    let blocked = true, requests = 0;
    const stored = { current: {} };
    const key = JSON.stringify([account ? "viewer-a" : null, "course", "lesson-a"]);
    const save = makePositionHandler({
      completedLessonIds: new Set(), lastPersistedPositionRef: stored,
      positionSaveInFlightRef: { current: new Set() }, positionSecondsByLessonRef: { current: {} },
      positionStorageErrorScopesRef: { current: new Set() }, activeNoticeScopeRef: { current: key },
      course: { id: "course", syllabus: [{ id: "lesson-a", catalogBinding: account ? {} : null }] },
      viewerState: { user: account ? { id: "viewer-a" } : null }, setSyncState() {}, setNotice() {},
      saveRemotePlaybackPosition: async () => { requests++; if (blocked) throw new Error("offline"); },
      writeCoursePlaybackPosition: () => { if (!account) requests++; return account || !blocked; },
    });
    save("lesson-a", 31, true);
    await nextTurn();
    assert.equal(stored.current["lesson-a"], undefined, "attempted or device-only fallback is not confirmed account persistence");
    blocked = false;
    save("lesson-a", 31, true);
    await nextTurn();
    assert.equal(requests, 2);
    assert.equal(stored.current["lesson-a"], 31);
    save("lesson-a", 31, true);
    await nextTurn();
    assert.equal(requests, 2, "confirmed identical checkpoints remain deduplicated");
  });
}

test("explicit pause/exit checkpoints retain a small final movement without spamming ordinary polling", () => {
  const writes = [];
  const completed = new Set();
  const save = makePositionHandler({
    completedLessonIds: completed, lastPersistedPositionRef: { current: {} },
    positionSaveInFlightRef: { current: new Set() }, positionSecondsByLessonRef: { current: {} },
    positionStorageErrorScopesRef: { current: new Set() }, activeNoticeScopeRef: { current: "guest" },
    course: { id: "course", syllabus: [{ id: "lesson-a" }] }, viewerState: { user: null },
    setSyncState() {}, setNotice() {}, saveRemotePlaybackPosition() {},
    writeCoursePlaybackPosition: (_course, _lesson, seconds) => { writes.push(seconds); return true; },
  });
  save("lesson-a", 28);
  save("lesson-a", 31);
  assert.deepEqual(writes, [28]);
  save("lesson-a", 31, true);
  save("lesson-a", 31, true);
  for (const value of [null, NaN, Infinity, -1]) save("lesson-a", value, true);
  completed.add("lesson-a");
  save("lesson-a", 100, true);
  assert.deepEqual(writes, [28, 31]);
});

test("an account pause during hydration cannot overwrite a completed lecture's checkpoint", async () => {
  const accountProgressKnownRef = { current: false };
  const confirmedCompletedLessonIdsRef = { current: new Set() };
  const remote = [], local = [];
  const save = makePositionHandler({
    accountProgressKnownRef, confirmedCompletedLessonIdsRef,
    lastPersistedPositionRef: { current: {} }, positionSecondsByLessonRef: { current: {} },
    positionSaveInFlightRef: { current: new Set() }, positionStorageErrorScopesRef: { current: new Set() },
    activeNoticeScopeRef: { current: "qa" },
    course: { id: "course", syllabus: ["one", "two"].map(id => ({ id, catalogBinding: {} })) },
    viewerState: { user: { id: "qa" } }, setSyncState() {}, setNotice() {},
    saveRemotePlaybackPosition: async (_owner, _course, lesson, seconds) => { remote.push([lesson.id, seconds]); },
    writeCoursePlaybackPosition: (...args) => { local.push(args); return true; },
  });
  save("one", 35, true);
  await nextTurn();
  assert.deepEqual(remote, []);
  assert.deepEqual(local, []);
  confirmedCompletedLessonIdsRef.current.add("one");
  accountProgressKnownRef.current = true;
  save("one", 42, true);
  save("two", 43, true);
  await nextTurn();
  assert.deepEqual(remote, [["two", 43]], "normal unfinished learning can still persist after hydration");
  assert.deepEqual(local, []);
});

test("a stalled account save cannot suppress the latest real media position in memory", async () => {
  const pending = deferred(), positions = { current: {} }, writes = [];
  const save = makePositionHandler({
    completedLessonIds: new Set(), lastPersistedPositionRef: { current: {} }, positionSaveInFlightRef: { current: new Set() },
    positionSecondsByLessonRef: positions, positionStorageErrorScopesRef: { current: new Set() }, activeNoticeScopeRef: { current: "a" },
    course: { id: "course", syllabus: [{ id: "one", catalogBinding: {} }] }, viewerState: { user: { id: "a" } },
    setSyncState() {}, setNotice() {}, saveRemotePlaybackPosition: () => pending.promise,
    writeCoursePlaybackPosition: (...args) => { writes.push(args); return true; },
  });
  save("one", 10); save("one", 120, true); assert.equal(positions.current.one, 120);
  pending.reject(new Error("offline")); await nextTurn(); assert.equal(writes[0][2], 120);
});

test("a newer position is durably journaled while an older request is pending and survives its acknowledgement", async () => {
  const previousWindow = globalThis.window;
  globalThis.window = { localStorage: new MemoryStorage(), sessionStorage: new MemoryStorage() };
  try {
    const pending = deferred(), scope = { viewerId: "a", courseId: "course", lessonId: "one", courseRevisionId: 10 };
    let requests = 0;
    const save = makePositionHandler({
      completedLessonIds: new Set(), lastPersistedPositionRef: { current: {} }, positionSaveInFlightRef: { current: new Set() },
      positionSecondsByLessonRef: { current: {} }, positionStorageErrorScopesRef: { current: new Set() },
      activeNoticeScopeRef: { current: "a" }, course: { id: "course", syllabus: [{ id: "one", catalogBinding: {} }] },
      viewerState: { user: { id: "a" } }, setSyncState() {}, setNotice() {}, writeCoursePlaybackPosition: () => true,
      saveRemotePlaybackPosition: () => { requests++; return pending.promise; },
      learningWriteScope: () => scope,
      readPendingLearningWrites: pendingJournal.readPendingLearningWrites,
      beginPendingLearningWrite: pendingJournal.beginPendingLearningWrite,
      acknowledgePendingLearningWrite: pendingJournal.clearPendingLearningWrite,
    });
    save("one", 10); save("one", 120, true);
    assert.equal(requests, 1);
    assert.deepEqual(pendingJournal.readPendingLearningWrites(scope).operations.map(op => op.positionSeconds), [10, 120]);
    const durableValues = [...globalThis.window.localStorage.values.values()].map(raw => JSON.parse(raw));
    assert.equal(durableValues.some(op => op.kind === "position" && op.positionSeconds === 120), true,
      "latest clock is persisted before pagehide, catch, or a second network request");
    pending.resolve(); await nextTurn();
    assert.deepEqual(pendingJournal.readPendingLearningWrites(scope).operations.map(op => op.positionSeconds), [120],
      "older acknowledgement cannot retire the later checkpoint");
    save("one", 120, true); await nextTurn();
    assert.equal(requests, 2); assert.equal(pendingJournal.readPendingLearningWrites(scope).operations.length, 0);
  } finally { globalThis.window = previousWindow; }
});

test("position recovery never overwrites an unrelated current mutation error", async () => {
  const key = JSON.stringify([null, "course", "lesson-a"]);
  let blocked = true, currentNotice = null;
  const save = makePositionHandler({
    completedLessonIds: new Set(), lastPersistedPositionRef: { current: {} },
    positionSaveInFlightRef: { current: new Set() },
    positionSecondsByLessonRef: { current: {} },
    positionStorageErrorScopesRef: { current: new Set() },
    activeNoticeScopeRef: { current: key },
    course: { id: "course", syllabus: [{ id: "lesson-a" }] },
    viewerState: { user: null }, setSyncState() {}, saveRemotePlaybackPosition() {},
    writeCoursePlaybackPosition: () => !blocked,
    setNotice: (value) => { currentNotice = typeof value === "function" ? value(currentNotice) : value; },
  });
  save("lesson-a", 10);
  const noteFailure = { tone: "error", scopeKey: key, message: "Note draft is still unsaved" };
  currentNotice = noteFailure;
  blocked = false;
  save("lesson-a", 20);
  assert.equal(currentNotice, noteFailure);
});

test("draft failure episodes stay independent across lesson scopes", () => {
  const latches = { current: new Set() }, notices = [];
  let blocked = true;
  function draftFor(lesson) {
    return makeDraftHandler({
      setNoteDraft() {}, setNoteState() {},
      setNotice(value) { if (typeof value !== "function") notices.push(value); },
      canAccessLocalLearnerData: () => true, writeLearnerDeviceValue: () => !blocked,
      claimLocalLearnerData() {}, viewerState: { user: null },
      noteDraftStorageKey: `draft:${lesson}`, noteScopeKey: lesson,
      draftStorageErrorScopesRef: latches,
    });
  }
  const updateA = draftFor("lesson-a"), updateB = draftFor("lesson-b");
  updateA("A");
  updateB("B");
  blocked = false;
  updateB("B recovered");
  assert.equal(latches.current.has("lesson-a"), true);
  assert.equal(latches.current.has("lesson-b"), false);
  blocked = true;
  updateA("A still blocked");
  assert.equal(notices.filter((notice) => notice.scopeKey === "lesson-a").length, 1);
  updateB("B newly blocked");
  assert.equal(notices.filter((notice) => notice.scopeKey === "lesson-b").length, 2);
});

test("a delayed rejection cannot change a different viewer's UI", async () => {
  const pending = deferred();
  const harness = createHarness({ updateRemoteNote: () => pending.promise });
  const mutation = harness.render().update(noteItem(), "My edit");
  harness.render("viewer-b");
  harness.state.noteState = "idle";
  pending.reject(new Error("learning_note_conflict"));
  assert.equal((await mutation).kind, "stale");
  assert.equal(harness.state.noteState, "idle");
  assert.equal(harness.state.notices.length, 0);
});

for (const kind of ["add", "update", "delete"]) {
  test(`${kind} is invalidated at lesson selection before the next render commits`, async () => {
    const pending = deferred();
    const fn = { add: "createRemoteNote", update: "updateRemoteNote", delete: "deleteRemoteNote" }[kind];
    const harness = createHarness({ [fn]: () => pending.promise });
    const handlers = harness.render();
    const mutation = startMutation(handlers, kind);
    handlers.selectLesson("lesson-b");
    const before = structuredClone(harness.state);
    // Deliberately do not call render(B): this covers the commit gap.
    pending.resolve(remoteNote("Late A response", 2));
    assert.equal((await mutation).kind, "stale");
    assert.deepEqual(harness.state, before);
  });
}

test("in-room completed selection preserves device and account anchors, but unfinished selection still saves", () => {
  for (const viewer of [null, "viewer-a"]) {
    const local = [], remote = [];
    const h = createHarness({
      completedLessonIds: new Set(viewer ? ["lesson-b"] : []),
      readCourseProgress: () => ({ completedLessonIds: ["lesson-b"] }),
      writeCourseProgress: (_course, lesson) => { local.push(lesson); return true; },
      saveRemoteLastLesson: async (_viewer, _course, lesson) => { remote.push(lesson.id); },
    });
    const room = h.render(viewer);
    room.selectLesson("lesson-b");
    assert.deepEqual(local, []);
    assert.deepEqual(remote, []);
    room.selectLesson("lesson-a");
    assert.deepEqual(local, ["lesson-a"]);
    assert.deepEqual(remote, viewer ? ["lesson-a"] : []);
  }
});

test("in-room account selection does not claim a lecture before completion is known", () => {
  const unexpected = [];
  const h = createHarness({
    accountProgressKnownRef: { current: false },
    writeCourseProgress: () => { unexpected.push("device"); return true; },
    saveRemoteLastLesson: async () => { unexpected.push("account"); },
  });
  h.render().selectLesson("lesson-b");
  assert.deepEqual(unexpected, []);
});

test("switching to a completed review does not strand the previous account activity indicator", async (t) => {
  for (const fails of [false, true]) await t.test(String(fails), async () => {
    const pending = deferred(), local = [], remote = [], sync = [];
    const h = createHarness({
      completedLessonIds: new Set(["lesson-a"]),
      writeCourseProgress: (_course, lesson) => { local.push(lesson); return true; },
      saveRemoteLastLesson: async (_viewer, _course, lesson) => { remote.push(lesson.id); await pending.promise; },
      setSyncState: (state) => sync.push(state),
    });
    const room = h.render();
    room.selectLesson("lesson-b");
    room.selectLesson("lesson-a");
    assert.deepEqual(sync, ["syncing"]);
    if (fails) pending.reject(new Error("save failed"));
    else pending.resolve();
    await nextTurn();
    assert.deepEqual(sync, ["syncing", fails ? "error" : "synced"]);
    assert.deepEqual(local, ["lesson-b"]);
    assert.deepEqual(remote, ["lesson-b"]);
    assert.ok(h.state.notices.every((notice) => notice === null), "the review doesn't display the other lecture's error");
  });
});

test("a conflict reload is also scoped while its network read is pending", async () => {
  const read = deferred(), started = deferred();
  const harness = createHarness({
    updateRemoteNote: async () => { throw new Error("learning_note_conflict"); },
    loadRemoteNotes: () => { started.resolve(); return read.promise; },
  });
  const mutation = harness.render().update(noteItem(), "My edit");
  await started.promise;
  harness.render("viewer-a", "lesson-b");
  harness.state.notes = [noteItem("Lesson B")];
  harness.state.noteState = "idle";
  read.resolve([remoteNote("Lesson A server body", 2)]);
  assert.equal((await mutation).kind, "stale");
  assert.equal(harness.state.notes[0].body, "Lesson B");
  assert.equal(harness.state.noteState, "idle");
});

test("rapid double submission starts only one network request", async () => {
  const pending = deferred();
  let requests = 0;
  const harness = createHarness({ createRemoteNote: () => { requests += 1; return pending.promise; } });
  const handlers = harness.render();
  const first = handlers.add();
  assert.equal((await handlers.add()).kind, "ignored");
  assert.equal(requests, 1);
  pending.resolve(remoteNote("Saved new note"));
  assert.equal((await first).kind, "saved");
});

test("an ordinary same-scope rerender does not invalidate a pending mutation", async () => {
  const pending = deferred();
  const harness = createHarness({ createRemoteNote: () => pending.promise });
  const mutation = harness.render().add();
  harness.render();
  pending.resolve(remoteNote("Saved after same-scope rerender"));
  assert.equal((await mutation).kind, "saved");
  assert.equal(harness.state.notes.at(-1).body, "Saved after same-scope rerender");
});

for (const outcome of ["success", "failure"]) {
  test(`loadNotes ${outcome} cannot apply after selection before effect cleanup`, async () => {
    const pending = deferred();
    const harness = createHarness({ migrateLocalNotes: () => pending.promise });
    const handlers = harness.render();
    const cleanup = handlers.mountNotesEffect();
    await nextTurn(); // Start the remote read after journal recovery preflight.
    handlers.selectLesson("lesson-b");
    const before = structuredClone(harness.state);
    if (outcome === "success") pending.resolve([remoteNote("Old lesson load")]);
    else pending.reject(new Error("Old lesson read failed"));
    await nextTurn();
    // Deliberately keep the old effect active until after its read settles.
    assert.deepEqual(harness.state, before);
    cleanup();
  });
}

test("loadNotes scheduled after selection invalidation does not load an old draft", async () => {
  let reads = 0;
  const harness = createHarness({ migrateLocalNotes: async () => { reads += 1; return []; } });
  const handlers = harness.render();
  handlers.selectLesson("lesson-b");
  harness.state.draft = "Newly visible draft";
  harness.state.captureTimestamp = true;
  const before = structuredClone(harness.state);
  handlers.mountNotesEffect();
  await nextTurn();
  assert.deepEqual(harness.state, before);
  assert.equal(reads, 0);
});

test("an earlier same-scope query cannot overwrite a completed mutation", async () => {
  const read = deferred();
  const harness = createHarness({ migrateLocalNotes: () => read.promise });
  const handlers = harness.render();
  const cleanup = handlers.mountNotesEffect();
  // Invoke the previously rendered save callback at the query/commit boundary.
  assert.equal((await handlers.update(noteItem(), "Just saved edit")).kind, "saved");
  const afterSave = structuredClone(harness.state);
  read.resolve([remoteNote("Stale query body", 1)]);
  await nextTurn();
  assert.deepEqual(structuredClone(harness.state), afterSave);
  assert.equal(harness.state.notes[0].body, "Just saved edit");
  cleanup();
});

test("same-scope refresh while mutation is pending leaves draft and saving state intact", async () => {
  const write = deferred();
  let reads = 0;
  const harness = createHarness({
    createRemoteNote: () => write.promise,
    migrateLocalNotes: async () => { reads += 1; return []; },
  });
  const mutation = harness.render().add();
  const before = structuredClone(harness.state);
  const cleanup = harness.render().mountNotesEffect();
  await nextTurn();
  assert.equal(reads, 0);
  assert.deepEqual(harness.state, before);
  write.resolve(remoteNote("Confirmed write"));
  assert.equal((await mutation).kind, "saved");
  cleanup();
});

test("a current loadNotes read applies account notes without requiring a mutation token", async () => {
  const harness = createHarness();
  const cleanup = harness.render().mountNotesEffect();
  await nextTurn();
  assert.equal(harness.state.noteState, "saved");
  assert.equal(harness.state.notes[0].body, "Account loaded note");
  assert.equal(harness.state.storageScope, "account");
  cleanup();
});

test("protected unverified device notes are never presented as account-saved", async () => {
  const localNote = {
    id: "protected-device-note", body: "Readable part of a protected device collection",
    timestampSeconds: null, createdAt: "2026-09-30T00:00:00Z", updatedAt: "2026-09-30T00:00:00Z",
  };
  const harness = createHarness({
    migrateLocalNotes: async () => { throw new Error("unverified_device_notes"); },
    readLocalNotes: () => [localNote],
  });
  const cleanup = harness.render().mountNotesEffect();
  await new Promise((resolve) => setImmediate(resolve));

  assert.equal(harness.state.noteState, "error");
  assert.equal(harness.state.storageScope, "device");
  assert.equal(harness.state.notes[0].body, localNote.body);
  assert.equal(harness.state.notes[0].remoteId, null);
  assert.equal(harness.state.draft, "New note");
  assert.deepEqual(harness.state.removed, []);
  cleanup();
});

test("same-scope effect cleanup suppresses its previous read without reactivating the layout scope", async () => {
  const firstRead = deferred(), secondRead = deferred();
  let readCount = 0;
  const harness = createHarness({ migrateLocalNotes: () => ++readCount === 1 ? firstRead.promise : secondRead.promise });
  const firstCleanup = harness.render().mountNotesEffect();
  await nextTurn();
  assert.equal(readCount, 1, "the earlier request is actually in flight");
  firstCleanup();
  const secondCleanup = harness.render().mountNotesEffect();
  secondRead.resolve([remoteNote("Current refreshed list")]);
  await nextTurn();
  firstRead.resolve([remoteNote("Earlier list")]);
  await nextTurn();
  assert.equal(harness.state.notes[0].body, "Current refreshed list");
  secondCleanup();
});

test("a draft that failed device storage survives lesson changes in memory without leaking into another viewer", async () => {
  const harness = createHarness();
  const key = JSON.stringify(["viewer-a", "course", "lesson-a"]);
  harness.state.volatileDrafts[key] = "Latest unstored input";
  const stopA = harness.render().mountNotesEffect();
  await nextTurn();
  assert.equal(harness.state.draft, "Latest unstored input");
  assert.equal(harness.state.noteState, "error", "do not promise a restored in-memory input was backed up");
  stopA();
  harness.state.draft = "Other lecture draft";
  const stopB = harness.render("viewer-a", "lesson-b").mountNotesEffect();
  await nextTurn();
  assert.equal(harness.state.draft, "Other lecture draft");
  stopB();
  const stopAgain = harness.render().mountNotesEffect();
  await nextTurn();
  assert.equal(harness.state.draft, "Latest unstored input");
  stopAgain();
  harness.state.draft = "Other viewer's input";
  const stopOther = harness.render("viewer-b").mountNotesEffect();
  await nextTurn();
  assert.equal(harness.state.draft, "Other viewer's input");
  stopOther();
});

test("selecting the current lesson does not invalidate its pending save", async () => {
  const pending = deferred();
  const harness = createHarness({ createRemoteNote: () => pending.promise });
  const handlers = harness.render();
  const mutation = handlers.add();
  handlers.selectLesson("lesson-a");
  pending.resolve(remoteNote("New note"));
  assert.equal((await mutation).kind, "saved");
  assert.equal(harness.state.noteState, "saved");
});

test("an invalid lesson selection does not invalidate the current pending save", async () => {
  const pending = deferred();
  const harness = createHarness({ createRemoteNote: () => pending.promise });
  const handlers = harness.render();
  const mutation = handlers.add();
  handlers.selectLesson("unknown-lesson");
  pending.resolve(remoteNote("New note"));
  assert.equal((await mutation).kind, "saved");
});

test("batched A -> B -> A navigation leaves the final A note scope active and able to save", async () => {
  const harness = createHarness(); const handlers = harness.render();
  handlers.selectLesson("lesson-b"); handlers.selectLesson("lesson-a");
  assert.equal((await handlers.add()).kind, "saved");
  assert.equal(harness.state.notes.at(-1).body, "New note");
});

for (const pendingKind of ["load", "save"]) {
  test(`batched B -> A refreshes the final same-key note UI after an old ${pendingKind} becomes stale`, async () => {
    const old = deferred(); let reads = 0;
    const harness = createHarness({
      createRemoteNote: () => old.promise,
      migrateLocalNotes: () => ++reads === 1 && pendingKind === "load" ? old.promise : Promise.resolve([remoteNote("Fresh A")]),
    });
    const handlers = harness.render();
    const previous = pendingKind === "load" ? handlers.mountNotesEffect() : handlers.add();
    if (pendingKind === "load") await nextTurn();
    handlers.selectLesson("lesson-b"); handlers.selectLesson("lesson-a");
    const cleanup = harness.render().mountNotesEffect(); await nextTurn();
    assert.equal(harness.state.noteState, "saved"); assert.equal(harness.state.notes[0].body, "Fresh A");
    old.resolve(pendingKind === "load" ? [remoteNote("Stale A")] : remoteNote("Stale A"));
    if (pendingKind === "load") { await nextTurn(); previous(); }
    else assert.equal((await previous).kind, "stale");
    assert.equal(harness.state.noteState, "saved"); assert.equal(harness.state.notes[0].body, "Fresh A"); cleanup();
  });
}

test("exit checkpoint falls back to a real cached clock when the live player disconnects", () => {
  const writes = [];
  const stop = mountExitCheckpoint({
    progressReady: true, completedLessonIds: new Set(), activeLesson: { id: "one" },
    playerRef: { current: { getCurrentTime: () => null } }, lastPersistedPositionRef: { current: { one: 10 } },
    positionSecondsByLessonRef: { current: { one: 42 } }, writeCoursePlaybackPosition: (...args) => { writes.push(args); return true; },
    course: { id: "course" }, viewerState: { user: { id: "a" } },
  });
  stop(); assert.equal(writes[0][2], 42); assert.equal(writes[0][4], "a");
});

const jsx = (type, props, key) => ({ type, props, key });
const railModule = { exports: {} };
const railContext = vm.createContext({ module: railModule, exports: railModule.exports });
const railSource = readFileSync(new URL("../src/components/learning/learning-rail.tsx", import.meta.url), "utf8");
const compiledRail = ts.transpileModule(railSource, {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX },
}).outputText;
railContext.require = (name) => {
  if (name === "@/data/course-outline") return courseOutline;
  if (name === "react/jsx-runtime") return { jsx, jsxs: jsx };
  if (name === "react") return {
    forwardRef: (render) => render, useRef: () => ({ current: null }),
    useImperativeHandle() {}, useEffect() {}, useLayoutEffect() {},
    useCallback: (callback) => callback,
    useState: (initial) => [initial, () => undefined],
  };
  if (name === "@phosphor-icons/react") return new Proxy({}, { get: () => () => null });
  if (name === "@/components/ui/use-accessible-dialog") return { useAccessibleDialog: () => ({ dialogRef: { current: null } }) };
  if (name === "@/components/ui/navigation-selection-indicator") return { NavigationSelectionIndicator: () => null };
  if (name === "@/components/learning/learning-rail-scroll") return { getLearningOutlineScrollTop: () => 0 };
  if (name === "@/data/learner-materials") return learnerMaterials;
  if (name === "@/lib/learning/local-note-schema") return { MAX_LEARNING_NOTE_LENGTH: 10000 };
  throw new Error(`Unexpected rail import: ${name}`);
};
vm.runInContext(compiledRail, railContext);

function findElement(tree, predicate) {
  if (!tree || typeof tree !== "object") return null;
  if (predicate(tree)) return tree;
  for (const child of [tree.props?.children].flat(Infinity)) {
    const found = findElement(child, predicate);
    if (found) return found;
  }
  return null;
}
function renderRail(result, draftChanges, extra = {}) {
  return railModule.exports.LearningRail({
    activeLesson: { id: "lesson-a", sourceLabel: "A", playback: { kind: "video", mediaUrl: "https://example.test/lesson-a.mp4" } }, activeMode: "notes",
    course: {}, noteEditDraft: { noteId: "remote-1", body: "My unsaved edit" },
    notes: [noteItem()], noteDraft: "", noteState: "saved", modal: false,
    onUpdateNote: async () => result,
    onNoteEditDraftChange: (draft) => draftChanges.push(draft),
    ...extra,
  }, null);
}

for (const result of [
  { kind: "conflict", latestAvailable: true },
  { kind: "conflict", latestAvailable: false },
  { kind: "failed" }, { kind: "stale" }, { kind: "ignored" },
]) {
  test(`rail keeps the edit draft for ${result.kind}${result.latestAvailable ?? ""}`, async () => {
    const changes = [];
    const rail = renderRail(result, changes);
    const panel = findElement(rail, (element) => element.type?.name === "LectureNotes");
    assert.equal((await panel.props.onUpdateNote(noteItem())).kind, result.kind);
    assert.deepEqual(changes, []);
    assert.equal(panel.props.editingBody, "My unsaved edit");
  });
}

test("the note timestamp checkbox is named without changing how it toggles", () => {
  const toggles = [];
  const rail = renderRail(null, [], {
    captureTimestamp: true, currentPlaybackTime: 43,
    onTimestampToggle: value => toggles.push(value),
  });
  const panel = findElement(rail, element => element.type?.name === "LectureNotes");
  const field = findElement(panel.type(panel.props), element => element.type === "input" && element.props.type === "checkbox");
  assert.equal(field.props.name, "captureTimestamp");
  assert.equal(field.props.checked, true);
  field.props.onChange({ target: { checked: false } });
  assert.deepEqual(toggles, [false]);
});

test("rail clears the edit draft only after confirmed save", async () => {
  const changes = [];
  const panel = findElement(renderRail({ kind: "saved" }, changes),
    (element) => element.type?.name === "LectureNotes");
  await panel.props.onUpdateNote(noteItem());
  assert.deepEqual(changes, [null]);
});

test("server edit conflict returns conflict rather than saved, with newest note loaded", async () => {
  const harness = createHarness({ updateRemoteNote: async () => { throw new Error("learning_note_conflict"); } });
  const result = await harness.render().update(noteItem(), "My unsaved edit");
  assert.equal(result.kind, "conflict");
  assert.equal(result.latestAvailable, true);
  assert.equal(harness.state.noteState, "conflict");
  assert.equal(harness.state.notes[0].body, "Other screen's newer body");
  assert.equal(Object.values(harness.state.editDrafts)[0].body, "My unsaved edit");
  assert.equal(Object.values(harness.state.editDrafts)[0].conflict, true);
  assert.equal(harness.state.notices.at(-1).tone, "error");
});

test("failed conflict read preserves original note and marks conflict, never saved", async () => {
  const harness = createHarness({
    updateRemoteNote: async () => { throw new Error("learning_note_conflict"); },
    loadRemoteNotes: async () => { throw new Error("offline"); },
  });
  const result = await harness.render().update(noteItem(), "My unsaved edit");
  assert.equal(result.kind, "conflict");
  assert.equal(result.latestAvailable, false);
  assert.equal(harness.state.noteState, "conflict");
  assert.equal(harness.state.notes[0].body, "Original note");
});

test("edit drafts are retained independently when switching lesson scopes", () => {
  let drafts = updateScopedNoteEditDraft({}, "viewer-a:lesson-a", { noteId: "1", body: "A edit" });
  drafts = updateScopedNoteEditDraft(drafts, "viewer-a:lesson-b", { noteId: "2", body: "B edit" });
  assert.equal(drafts["viewer-a:lesson-a"].body, "A edit");
  drafts = updateScopedNoteEditDraft(drafts, "viewer-a:lesson-b", null);
  assert.equal(drafts["viewer-a:lesson-a"].body, "A edit");
  assert.equal(drafts["viewer-b:lesson-a"], undefined);
});

test("the production notes loader restores an edit without replacing a newer in-memory draft", async () => {
  const recovered = { noteId: "remote-1", body: "Recovered edit", baseBody: "Original note", baseVersion: 1, restored: true };
  const harness = createHarness({ readLocalNoteEditDraft: () => recovered });
  const cleanup = harness.render().mountNotesEffect();
  await nextTurn();
  const key = JSON.stringify(["viewer-a", "course", "lesson-a"]);
  assert.equal(harness.state.editDrafts[key].body, recovered.body);
  cleanup();
  harness.state.editDrafts[key] = { ...recovered, body: "Newer typed edit" };
  const nextCleanup = harness.render().mountNotesEffect();
  await nextTurn();
  assert.equal(harness.state.editDrafts[key].body, "Newer typed edit");
  nextCleanup();
});

test("failed edit recovery keeps typed input, warns once and clears only its own warning on recovery", () => {
  const key = JSON.stringify(["viewer-a", "course", "lesson-a"]);
  const state = { drafts: {}, notice: null, notices: [], writes: [] };
  let available = false;
  const update = makeEditDraftHandler({
    noteScopeKey: key, viewerState: { user: { id: "viewer-a" } },
    course: { id: "course" }, activeLesson: { id: "lesson-a" },
    draftStorageErrorScopesRef: { current: new Set() }, updateScopedNoteEditDraft,
    setNoteEditDrafts(value) { state.drafts = value(state.drafts); },
    writeLocalNoteEditDraft(scope, draft) { state.writes.push({ scope, draft }); return available; },
    setNotice(value) {
      state.notice = typeof value === "function" ? value(state.notice) : value;
      state.notices.push(state.notice);
    },
  });
  update({ noteId: "remote-1", body: "Still in memory" });
  assert.equal(state.drafts[key].body, "Still in memory");
  assert.equal(state.notice.tone, "error");
  assert.equal(state.notice.source, "note-edit-draft");
  update({ noteId: "remote-1", body: "Typing through the outage" });
  assert.equal(state.notices.length, 1);
  assert.equal(state.drafts[key].body, "Typing through the outage");
  available = true;
  update({ noteId: "remote-1", body: "Recovery works" });
  assert.equal(state.notice.tone, "success");
  update(null);
  assert.equal(state.drafts[key], undefined);
  assert.equal(state.writes.at(-1).draft, null);
  assert.deepEqual(JSON.parse(JSON.stringify(state.writes.at(-1).scope)), {
    viewerId: "viewer-a", courseId: "course", lessonId: "lesson-a",
  });
});

for (const change of ["body", "version"]) {
  test(`a restored edit cannot overwrite a changed ${change} before review`, async () => {
    const harness = createHarness();
    const key = JSON.stringify(["viewer-a", "course", "lesson-a"]);
    const current = noteItem("Original note", change === "version" ? 2 : 1);
    harness.state.notes = [current];
    harness.state.editDrafts[key] = { noteId: "remote-1", body: "Recovered edit", restored: true,
      baseBody: change === "body" ? "Earlier body" : "Original note", baseVersion: 1 };
    const result = await harness.render().update(current, "Recovered edit");
    assert.equal(result.kind, "conflict");
    assert.equal(harness.requests.length, 0, "review happens before any server write");
    assert.equal(harness.state.notes[0].body, "Original note");
    assert.equal(harness.state.editDrafts[key].body, "Recovered edit");
    assert.equal(harness.state.editDrafts[key].restored, false);
    assert.equal(harness.state.editDrafts[key].conflict, true);
    assert.equal((await harness.render().update(current, "Recovered edit")).kind, "saved");
    assert.equal(harness.requests.length, 1);
  });
}

test("an unchanged restored edit saves without a false conflict", async () => {
  const harness = createHarness();
  const key = JSON.stringify(["viewer-a", "course", "lesson-a"]);
  harness.state.editDrafts[key] = { noteId: "remote-1", body: "Recovered edit", restored: true, baseBody: "Original note", baseVersion: 1 };
  assert.equal((await harness.render().update(noteItem(), "Recovered edit")).kind, "saved");
});

test("a live device edit detects another tab's changed body before overwriting it", async () => {
  const h = createHarness();
  const key = JSON.stringify(["viewer-a", "course", "lesson-a"]);
  const latest = { ...noteItem("Other tab's latest body"), id: "local-one", remoteId: null };
  h.state.notes = [latest];
  h.state.editDrafts[key] = { noteId: latest.id, body: "My still-open edit", baseBody: "Original body", baseVersion: 1 };
  const outcome = await h.render().update(latest, "My still-open edit");
  assert.equal(outcome.kind, "conflict");
  assert.equal(h.state.notes[0].body, "Other tab's latest body");
  assert.equal(h.state.editDrafts[key].body, "My still-open edit");
  assert.equal(h.state.editDrafts[key].conflict, true);
  assert.equal((await h.render().update(latest, "My still-open edit")).kind, "saved", "explicit review allows a subsequent save");
});

test("a live account edit detects a changed sync version before making a new request", async () => {
  const h = createHarness();
  const key = JSON.stringify(["viewer-a", "course", "lesson-a"]);
  const latest = noteItem("Same body", 2);
  h.state.notes = [latest];
  h.state.editDrafts[key] = { noteId: latest.id, body: "My edit", baseBody: "Same body", baseVersion: 1 };
  assert.equal((await h.render().update(latest, "My edit")).kind, "conflict");
  assert.equal(h.requests.length, 0);
});

test("a restored local edit ignores the deliberately reset local sync version", async () => {
  const harness = createHarness();
  const key = JSON.stringify(["viewer-a", "course", "lesson-a"]);
  harness.state.editDrafts[key] = { noteId: "local-1", body: "Recovered edit", restored: true, baseBody: "Original note", baseVersion: 4 };
  const local = { ...noteItem(), id: "local-1", remoteId: null };
  assert.equal((await harness.render().update(local, "Recovered edit")).kind, "saved");
  assert.equal(harness.requests.length, 0);
});

test("a remotely deleted edit target still exposes its draft for recovery", () => {
  const draftChanges = [], composerChanges = [];
  const panel = findElement(renderRail({ kind: "conflict", latestAvailable: true }, draftChanges, {
    notes: [], noteState: "conflict", noteDraft: "Existing composer draft",
    onDraftChange: (body) => composerChanges.push(body),
  }), (element) => element.type?.name === "LectureNotes");
  const renderedPanel = panel.type(panel.props);
  const editor = findElement(renderedPanel, (element) => element.props?.id === "recovered-note-edit");
  assert.equal(editor.props.value, "My unsaved edit");
  const transfer = findElement(renderedPanel, (element) => element.props?.children === "새 노트 초안으로 옮기기");
  transfer.props.onClick();
  assert.deepEqual(composerChanges, ["Existing composer draft\n\nMy unsaved edit"]);
  assert.deepEqual(draftChanges, [null]);
});

test("note visual status does not claim automatic backup or duplicate the toast live announcement", () => {
  const panel = findElement(renderRail({ kind: "ignored" }, [], {
    noteState: "idle", noteEditDraft: null, noteDraft: "A real unfinished draft",
  }), (element) => element.type?.name === "LectureNotes");
  const rendered = panel.type(panel.props);
  const status = findElement(rendered, (element) => element.props?.className === "note-state is-idle");
  assert.equal(status.props["aria-live"], undefined);
  assert.ok(String(status.props.children).includes("초안"));
  assert.ok(!String(status.props.children).includes("자동 보관"));

  const conflictPanel = findElement(renderRail({ kind: "conflict" }, [], {
    noteState: "conflict",
  }), (element) => element.type?.name === "LectureNotes");
  const conflictTree = conflictPanel.type(conflictPanel.props);
  const conflict = findElement(conflictTree, (element) =>
    element.props?.className === "rail-empty" &&
    String(element.props.children).includes("다른 화면의 변경과 충돌")
  );
  assert.ok(conflict);
  assert.equal(conflict.props.role, undefined);
});

for (const saving of [false, true]) {
  test(`a restored edit has recovery help and saving=${saving} preserves input locking`, () => {
    const panel = findElement(renderRail({ kind: "ignored" }, [], {
      noteState: saving ? "saving" : "saved",
      noteEditDraft: { noteId: "remote-1", body: "Recovered edit", restored: true },
    }), (element) => element.type?.name === "LectureNotes");
    const tree = panel.type(panel.props);
    const editor = findElement(tree, (element) => element.props?.id === "edit-note-remote-1");
    assert.equal(editor.props.value, "Recovered edit");
    assert.equal(editor.props.disabled, saving);
    assert.equal(editor.props["aria-describedby"], "edit-note-hint-remote-1");
    const hint = findElement(tree, (element) => element.props?.id === "edit-note-hint-remote-1");
    assert.ok(String(hint.props.children).includes("수정 초안을 복원"));
    if (!saving) {
      const status = findElement(tree, (element) => element.props?.className === "note-state is-saved");
      assert.ok(String(status.props.children).includes("수정 초안"));
      assert.ok(!String(status.props.children).includes("저장됨"));
    }
  });
}
