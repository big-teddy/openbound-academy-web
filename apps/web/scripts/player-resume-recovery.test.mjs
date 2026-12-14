import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { setImmediate as nextTurn } from "node:timers/promises";
import vm from "node:vm";
import ts from "typescript";
import * as courseOutline from "../src/data/course-outline.ts";
import { connectYouTubePlayer } from "../src/lib/learning/youtube-player-connection.ts";
import { reconcilePlaybackPositions } from "../src/lib/learning/playback-position-reconciliation.ts";
import { LEARNING_SESSION_RESUMED_EVENT } from "../src/lib/auth/learning-resume.ts";

const source = readFileSync(new URL("../src/components/learning/embedded-lecture-player.tsx", import.meta.url), "utf8");
const compiled = ts.transpileModule(source, { compilerOptions: {
  target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX,
} }).outputText;
const children = node => [node?.props?.children].flat(Infinity);
const nodes = node => !node || typeof node !== "object" ? [] : [node, ...children(node).flatMap(nodes)];
const text = node => node == null || typeof node === "boolean" ? "" : typeof node !== "object"
  ? String(node) : children(node).map(text).join("");

/** The production component and connection run together; only React/DOM and
 * the external YouTube transport are replaced, with dependency-aware effects. */
function mountPlayer(t, kind = "youtube", { initialPositionSeconds = 25, initialNativeError = false } = {}) {
  const hooks = [], effects = [], layouts = [], listeners = new Map(), players = [], nativeVideos = [], checkpoints = [];
  const handle = { current: null };
  let cursor = 0, dirty = false, mounted = true, tree, completions = 0, nexts = 0, attachedVideo;
  const changed = (previous, deps) => !previous || deps.some((value, index) => !Object.is(value, previous[index]));
  const queueEffect = (queue, effect, deps) => {
    const index = cursor++;
    const hook = hooks[index] ??= {};
    if (!changed(hook.deps, deps)) return;
    hook.deps = deps;
    queue.push(() => { hook.cleanup?.(); hook.cleanup = effect(); });
  };
  const react = {
    forwardRef: callback => callback,
    useRef(initial) { const index = cursor++; return hooks[index] ??= { current: initial }; },
    useState(initial) {
      const index = cursor++;
      if (!(index in hooks)) hooks[index] = initial;
      return [hooks[index], value => {
        assert.equal(mounted, true, "No state changes after player unmount");
        const next = typeof value === "function" ? value(hooks[index]) : value;
        if (!Object.is(next, hooks[index])) { hooks[index] = next; dirty = true; }
      }];
    },
    useCallback(callback, deps) {
      const index = cursor++;
      const hook = hooks[index] ??= {};
      if (changed(hook.deps, deps)) { hook.deps = deps; hook.callback = callback; }
      return hook.callback;
    },
    useEffect(effect, deps) { queueEffect(effects, effect, deps); },
    useImperativeHandle(ref, create, deps) {
      queueEffect(layouts, () => { ref.current = create(); return () => { ref.current = null; }; }, deps);
    },
  };
  const jsx = (type, props, key) => ({ type, props, key });
  const timers = new Map();
  let timerId = 0;
  const window = {
    setTimeout(callback, ms) { timers.set(++timerId, { callback, ms }); return timerId; },
    clearTimeout(id) { timers.delete(id); },
    YT: { Player: function Player(frame, { events }) {
      const player = { frame, events, time: 0, state: -1, failed: false, destroyed: 0, seeks: [], cues: [], playbackCommands: [],
        getCurrentTime() { if (this.failed) throw new Error("suspended transport"); return this.time; },
        getPlayerState() { return this.state; },
        destroy() { this.destroyed += 1; },
        seekTo(seconds, allowSeekAhead) {
          this.seeks.push([seconds, allowSeekAhead]);
          this.playbackCommands.push(["seekTo", seconds, allowSeekAhead]);
          // The documented provider behavior: seek can start an unplayed video.
          if (this.state !== 2) this.state = 1;
        },
        cueVideoById(request) {
          this.cues.push({ ...request });
          this.state = 5;
          this.time = request.startSeconds;
        },
        playVideo() { this.playbackCommands.push(["playVideo"]); },
      };
      players.push(player);
      return player;
    } },
    addEventListener(name, callback) { assert.equal(listeners.has(name), false); listeners.set(name, callback); },
    removeEventListener(name, callback) { if (listeners.get(name) === callback) listeners.delete(name); },
  };
  const exports = {};
  vm.runInNewContext(compiled, { exports, window, URL, require(name) {
    if (name === "react") return react;
    if (name === "react/jsx-runtime") return { jsx, jsxs: jsx };
    if (name === "@phosphor-icons/react") return new Proxy({}, { get: (_, name) => String(name) });
    if (name === "@/data/course-localization") return { getCourseTitle: course => course.title };
    if (name === "@/data/course-outline") return courseOutline;
    if (name === "@/lib/auth/learning-resume") return { LEARNING_SESSION_RESUMED_EVENT };
    if (name === "@/lib/learning/youtube-player-connection") return { connectYouTubePlayer };
    throw new Error(`Unexpected player import: ${name}`);
  } });
  const props = {
    course: { title: "Course", source: "Official source", thumbnail: { url: "/original.jpg" } },
    lesson: { id: "one", title: "Lesson", sourceLabel: "1강", playback: kind === "video" ? {
      kind, mediaUrl: "https://example.edu/lecture.mp4", providerLabel: "University", sourceUrl: "https://example.edu/course",
    } : kind === "external" ? {
      kind, providerLabel: "University", sourceUrl: "https://ocw.example.edu/courses/course/lecture-1", reason: "embed-disabled",
    } : {
      kind: "youtube", videoId: "official-video", providerLabel: "University", sourceUrl: "https://example.edu/course",
    } },
    initialPositionSeconds, completed: false, nextLabel: "Next", previousDisabled: true,
    onNext() { nexts += 1; }, onPrevious() {}, onToggleComplete() { completions += 1; },
    onPositionCheckpoint(seconds) { checkpoints.push(seconds); },
  };
  function render() {
    cursor = 0; dirty = false;
    tree = exports.EmbeddedLecturePlayer(props, handle);
    const video = nodes(tree).find(node => node.type === "video");
    if (attachedVideo && attachedVideo.key !== video?.key) attachedVideo.props.ref(null);
    if (video && attachedVideo?.key !== video.key) {
      const element = {
        currentTime: 0, duration: Number.NaN, readyState: 0, ended: false, playError: null, playPositions: [],
        networkState: 2, NETWORK_LOADING: 2,
        error: initialNativeError && nativeVideos.length === 0 ? { code: 4 } : null,
        play() {
          this.playPositions.push(this.currentTime);
          return this.playError ? Promise.reject(this.playError) : Promise.resolve();
        },
      };
      video.props.ref(element);
      nativeVideos.push(element);
    }
    attachedVideo = video;
    for (const node of nodes(tree)) {
      if (!node.props?.ref || typeof node.props.ref === "function") continue;
      node.props.ref.current ??= { focus() {}, scrollIntoView() {} };
    }
    for (const effect of layouts.splice(0)) effect();
    for (const effect of effects.splice(0)) effect();
  }
  function flush() { for (let count = 0; dirty && count < 10; count += 1) render(); assert.equal(dirty, false); }
  render(); flush();
  t.after(() => {
    for (const hook of hooks) hook?.cleanup?.();
    mounted = false;
    assert.equal(listeners.size, 0, "Player listener is removed on unmount");
    assert.equal(timers.size, 0, "No late load notices after unmount");
  });
  return {
    players, nativeVideos, checkpoints, get completions() { return completions; }, get nexts() { return nexts; }, get text() { return text(tree); },
    get officialLink() { return nodes(tree).find(node => node.type === "a" && node.props.target === "_blank"); },
    textForId(id) { return text(nodes(tree).find(node => node.props.id === id)); },
    complete() {
      const button = nodes(tree).find(node => node.type === "button" && text(node).trim() === "학습 완료");
      assert.ok(button && !button.props.disabled, "deliberate completion remains possible");
      button.props.onClick(); flush();
    },
    get iframeKey() { return nodes(tree).find(node => node.type === "iframe")?.key; },
    get listenerNames() { return [...listeners.keys()]; },
    async settle() { await nextTurn(); flush(); },
    ready(index = players.length - 1) { players[index].events.onReady(); flush(); },
    read() { return handle.current.getCurrentTime(); },
    updateInitialPosition(seconds) { props.initialPositionSeconds = seconds; render(); flush(); },
    replaceYouTubeVideo(videoId, seconds) {
      props.lesson = { ...props.lesson, playback: { ...props.lesson.playback, videoId } };
      props.initialPositionSeconds = seconds;
      render(); flush();
    },
    seekFromNote(seconds) { const result = handle.current.seekTo(seconds); flush(); return result; },
    resume() { listeners.get(LEARNING_SESSION_RESUMED_EVENT)(); flush(); },
    nativeMetadata(duration) {
      const element = nativeVideos.at(-1);
      element.readyState = 1;
      element.duration = duration;
      attachedVideo.props.onLoadedMetadata({ currentTarget: element });
      return element;
    },
    get nativeAction() { return nodes(tree).find(node => node.type === "button" && node.props.className === "native-player-key"); },
    get nativeLabel() { return attachedVideo?.props["aria-label"]; },
    get shell() { return nodes(tree).find(node => node.props?.className === "embedded-player-shell").props.ref.current; },
    toggleNative() { this.nativeAction.props.onClick(); flush(); },
    nativePause() { attachedVideo.props.onPause({ currentTarget: nativeVideos.at(-1) }); flush(); },
    get noticeTimers() { return timers.size; },
    expireNotice() {
      const [[id, timer]] = timers;
      assert.equal(timer.ms, 12_000);
      timers.delete(id);
      timer.callback();
      flush();
    },
    nativeError() { attachedVideo.props.onError({ currentTarget: nativeVideos.at(-1) }); flush(); },
    nativeState(state) {
      const element = nativeVideos.at(-1);
      element.ended = state === "ended";
      attachedVideo.props[state === "ended" ? "onEnded" : "onPlay"]?.({ currentTarget: element });
      flush();
    },
    youtubeState(data) {
      const player = players.at(-1);
      player.state = data;
      player.events.onStateChange({ data });
      flush();
    },
    get replayButton() {
      return nodes(tree).find(node => node.type === "button" && text(node).trim() === "처음부터 다시 보기");
    },
    replay() {
      assert.ok(this.replayButton, "An ended video offers an explicit replay action");
      assert.notEqual(this.replayButton.props.disabled, true, "Replay is actionable");
      this.replayButton.props.onClick();
      flush();
    },
    retry() {
      const button = nodes(tree).find(node => node.type === "button" && ["영상 연결 다시 시도", "다시 재생 시도"].includes(text(node).trim()));
      assert.ok(button, "A broken resumed connection offers an explicit retry");
      button.props.onClick(); flush();
    },
  };
}

test("an external-only lecture describes its official source and manual tracking without presenting a connection failure", async t => {
  const h = mountPlayer(t, "external");
  await h.settle();
  assert.match(h.text, /공식 출처에서 재생/);
  assert.doesNotMatch(h.text, /불러오지 못했습니다|다시 (?:시도|재생 시도)/);
  assert.match(text(h.officialLink), /공식 출처 열기/);
  assert.equal(h.officialLink.props.href, "https://ocw.example.edu/courses/course/lecture-1");
  assert.equal(h.officialLink.props.rel, "noreferrer");
  assert.equal(h.officialLink.props.onClick, undefined, "the link does not write progress or completion");
  assert.ok(h.officialLink.props["aria-describedby"]);
  const description = h.textForId(h.officialLink.props["aria-describedby"]);
  assert.match(description, /자동으로 저장되지 않습니다/);
  assert.match(description, /ocw\.example\.edu/);
  assert.match(description, /새 탭/);
  assert.equal(h.iframeKey, undefined);
  assert.equal(h.nativeVideos.length, 0);
  assert.equal(h.read(), null);
  assert.deepEqual(h.checkpoints, []);
  assert.equal(h.completions, 0);
  h.complete();
  assert.equal(h.completions, 1);
  assert.equal(h.nexts, 0);
});

test("a reopened YouTube lecture prepares the saved time without starting or checkpointing playback", async (t) => {
  const h = mountPlayer(t, "youtube", { initialPositionSeconds: 51 });
  await h.settle(); h.ready();
  const [player] = h.players;
  assert.deepEqual(player.cues, [{ videoId: "official-video", startSeconds: 51 }]);
  assert.deepEqual(player.playbackCommands, []);
  assert.equal(player.state, 5);
  assert.equal(h.read(), null);
  h.resume();
  assert.deepEqual(h.checkpoints, []);
  h.youtubeState(1);
  assert.equal(h.read(), 51);
  player.time = 53;
  h.youtubeState(2);
  assert.deepEqual(h.checkpoints, [53]);
});

test("late hydration may update an automatic cue but cannot replace an explicit note", async (t) => {
  const h = mountPlayer(t);
  await h.settle(); h.ready();
  const [player] = h.players;
  h.updateInitialPosition(51);
  h.youtubeState(2); // A provider pause before its first Playing event is still only a cue.
  assert.equal(h.seekFromNote(16), "cued");
  h.updateInitialPosition(61);
  assert.deepEqual(player.cues, [25, 51, 16].map(startSeconds => ({ videoId: "official-video", startSeconds })));
  assert.deepEqual(player.playbackCommands, []);
  assert.equal(h.read(), null);
  assert.deepEqual(h.checkpoints, []);
});

test("the first note seek in a reopened YouTube lecture prepares the timestamp without starting or checkpointing playback", async (t) => {
  const h = mountPlayer(t, "youtube", { initialPositionSeconds: 0 });
  await h.settle(); h.ready();
  const [player] = h.players;
  const result = h.seekFromNote(16);
  assert.notEqual(player.state, 1, "a note must not implicitly start an unplayed video");
  assert.equal(result, "cued");
  assert.deepEqual(player.cues, [{ videoId: "official-video", startSeconds: 16 }]);
  assert.deepEqual(player.playbackCommands, []);
  assert.equal(h.read(), null, "a cued timestamp is not a watched position");
  h.resume();
  assert.equal(h.read(), null, "the health probe does not publish the unplayed cue as a clock");
  player.failed = true;
  h.resume();
  assert.doesNotMatch(h.text, /영상 연결 다시 시도/, "waiting for play is not a failed connection");
  player.failed = false;
  player.state = 2;
  h.youtubeState(2);
  assert.deepEqual(h.checkpoints, [], "a pause before playback must not save the cued timestamp");
  h.updateInitialPosition(42);
  assert.deepEqual(player.playbackCommands, [], "late hydration cannot start or replace the queued note");

  player.state = 1;
  h.youtubeState(1);
  assert.equal(h.read(), 16);
  player.time = 19.25;
  player.state = 2;
  h.youtubeState(2);
  assert.deepEqual(h.checkpoints, [19.25], "a pause after playback saves the real clock, not the cue");
  assert.equal(h.seekFromNote(12), "seeked");
  assert.equal(player.state, 2, "an ordinary seek preserves pause");
  assert.deepEqual(player.seeks, [[12, true]]);
  player.state = 3;
  assert.equal(h.seekFromNote(8), "unavailable", "ambiguous buffering must not start or reset playback");
  assert.equal(player.cues.length, 1);
  assert.equal(player.seeks.length, 1);
});

test("a late learning-room resume cannot replace a note cue after PLAYING but before the real clock", async (t) => {
  const learning = readFileSync(new URL("../src/components/learning/learning-playback.tsx", import.meta.url), "utf8");
  const effect = learning.slice(learning.indexOf("  useEffect(() => {\n    let active = true;\n    const loadProgress ="),
    learning.indexOf("  useEffect(() => {\n    let active = true;\n\n    const scope ="));
  const code = ts.transpileModule(effect, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;

  for (const clock of ["zero", "unreadable", "ordinary resume without a note"]) await t.test(clock, async (t) => {
    const h = mountPlayer(t, "youtube", { initialPositionSeconds: 0 });
    await h.settle(); h.ready();
    const [player] = h.players;
    const positions = { current: {} }, confirmed = { current: {} };
    const lateRead = Promise.withResolvers();
    let finishEffect, readStarted = false, ready = false;
    vm.runInNewContext(code, {
      course: { syllabus: [{ id: "one" }] }, viewerState: { user: { id: "learner" } },
      initialLessonId: "one", progressLoadAttempt: null, recoveryAttempt: 0,
      activeLessonIdRef: { current: "one" }, displayedLessonIdRef: { current: "one" },
      // This cue comes from the room's note controls, not an incoming note-review link.
      noteReviewActiveRef: { current: false },
      accountProgressKnownRef: { current: false }, confirmedCompletedLessonIdsRef: { current: new Set() },
      courseActivityRevisionRef: { current: 0 },
      positionSecondsByLessonRef: positions, lastPersistedPositionRef: confirmed, positionSaveInFlightRef: { current: new Set() },
      completionRevisionRef: { current: 0 }, completionOperationRef: { current: null },
      hasRemoteLearningBindings: () => true, reconcilePlaybackPositions,
      recoverPendingLearningWrites: async () => ({ remaining: [], conflicts: [] }),
      updateRecoveredWrites() {}, migrateLocalCourseProgress: async () => {}, saveRemoteLastLesson: async () => {},
      loadRemoteCourseProgress() { readStarted = true; return lateRead.promise; },
      playerRef: { current: { getCurrentTime: h.read } }, setInitialPositionSeconds: h.updateInitialPosition,
      setCompletedLessonIds() {}, setProgressReady(value) { ready = value; }, setSyncState() {},
      useEffect: callback => { finishEffect = callback(); },
    });
    t.after(finishEffect);
    await nextTurn();
    assert.equal(readStarted, true);
    const noteSelected = clock !== "ordinary resume without a note";
    if (noteSelected) {
      assert.equal(h.seekFromNote(16), "cued");
      player.time = 0;
      player.failed = clock === "unreadable";
      player.state = 1;
      h.youtubeState(1);
      assert.equal(h.read(), player.failed ? null : 0);
    }
    lateRead.resolve({ completedLessonIds: [], positionSecondsByLesson: { one: 42 } });
    await nextTurn();
    assert.equal(ready, true);
    assert.equal(positions.current.one, 42, "the saved history remains available");
    assert.equal(confirmed.current.one, 42);
    assert.deepEqual(player.seeks, [], "late hydration never starts playback in the unplayed control case");
    assert.deepEqual(player.cues, [{ videoId: "official-video", startSeconds: noteSelected ? 16 : 42 }]);
    if (noteSelected) {
      player.failed = false;
      player.time = 19.25;
      player.state = 2;
      h.youtubeState(2);
      assert.deepEqual(h.checkpoints, [19.25], "a real position still checkpoints after the clock recovers");
    }
  });
});

test("replacing a video clears its note cue guard without blocking either video's resume", async (t) => {
  const h = mountPlayer(t, "youtube", { initialPositionSeconds: 0 });
  await h.settle(); h.ready();
  assert.equal(h.seekFromNote(16), "cued");

  h.replaceYouTubeVideo("next-video", 42);
  await h.settle(); h.ready();
  assert.equal(h.players[0].destroyed, 1);
  assert.deepEqual(h.players[0].cues, [{ videoId: "official-video", startSeconds: 16 }]);
  assert.deepEqual(h.players[1].cues, [{ videoId: "next-video", startSeconds: 42 }]);

  h.replaceYouTubeVideo("official-video", 0);
  await h.settle(); h.ready();
  assert.deepEqual(h.players[2].cues, [], "with no matching saved position the new player starts at zero");
  assert.deepEqual(h.players[2].playbackCommands, []);
  h.updateInitialPosition(31);
  assert.deepEqual(h.players[2].cues, [{ videoId: "official-video", startSeconds: 31 }], "the disposed video's cue must not resurrect on return");
  assert.deepEqual(h.checkpoints, []);
});

test("a failed resume probe keeps the iframe until retry, then restores the latest actual observation", async t => {
  const h = mountPlayer(t); await h.settle(); h.ready();
  assert.deepEqual(h.players[0].cues, [{ videoId: "official-video", startSeconds: 25 }]);
  h.youtubeState(1);
  h.players[0].time = 120.5; assert.equal(h.read(), 120.5);
  const originalFrame = h.iframeKey;
  h.players[0].failed = true; h.resume();
  assert.match(h.text, /영상 연결 다시 시도/);
  assert.equal(h.iframeKey, originalFrame);
  assert.equal(h.players.length, 1); assert.equal(h.players[0].destroyed, 0);
  h.retry(); await h.settle(); h.ready();
  assert.equal(h.players[0].destroyed, 1);
  assert.notEqual(h.iframeKey, originalFrame);
  assert.deepEqual(h.players[1].cues, [{ videoId: "official-video", startSeconds: 120.5 }]);
  assert.deepEqual(h.players[1].playbackCommands, [], "retry prepares the latest observed time without autoplay");
  assert.equal(h.completions, 0);
});

test("unchanged paused clocks and repeated confirmed-session resumes never remount, seek or complete", async t => {
  const h = mountPlayer(t); await h.settle(); h.ready(); h.players[0].time = 42;
  h.youtubeState(1);
  h.youtubeState(2);
  assert.deepEqual(h.listenerNames, [LEARNING_SESSION_RESUMED_EVENT], "No player polling/focus/online subscriptions");
  for (let count = 0; count < 8; count += 1) h.resume();
  assert.doesNotMatch(h.text, /영상 연결 다시 시도/);
  assert.equal(h.players.length, 1); assert.equal(h.players[0].destroyed, 0);
  assert.deepEqual(h.players[0].playbackCommands, []);
  assert.deepEqual(h.players[0].cues, [{ videoId: "official-video", startSeconds: 25 }]);
  assert.deepEqual(h.checkpoints, [42]); assert.equal(h.completions, 0);
});

test("a user retry checkpoints the newly readable real clock instead of replaying a stale initial seek", async t => {
  const h = mountPlayer(t); await h.settle(); h.ready();
  h.youtubeState(1);
  h.players[0].time = 90; h.read(); h.players[0].failed = true; h.resume();
  h.players[0].failed = false; h.players[0].time = 180.75;
  h.retry(); await h.settle(); h.ready();
  assert.deepEqual(h.checkpoints, [180.75]);
  assert.deepEqual(h.players[1].cues, [{ videoId: "official-video", startSeconds: 180.75 }]);
});

test("a healthy later probe restores controls without remounting or seeking the player", async t => {
  const h = mountPlayer(t); await h.settle(); h.ready();
  h.youtubeState(1);
  h.players[0].failed = true; h.resume();
  h.players[0].failed = false; h.players[0].time = 64; h.resume();
  assert.doesNotMatch(h.text, /영상 연결 다시 시도/);
  assert.equal(h.read(), 64); assert.equal(h.players.length, 1);
  assert.deepEqual(h.players[0].cues, [{ videoId: "official-video", startSeconds: 25 }]);
  assert.deepEqual(h.players[0].playbackCommands, []);
});

test("retry respects a real backwards seek instead of always choosing the furthest observed position", async t => {
  const h = mountPlayer(t); await h.settle(); h.ready();
  h.youtubeState(1);
  h.players[0].time = 240; h.read(); h.players[0].time = 12; h.read();
  h.players[0].failed = true; h.resume(); h.retry(); await h.settle(); h.ready();
  assert.deepEqual(h.players[1].cues, [{ videoId: "official-video", startSeconds: 12 }]);
});

test("an actual pause observation is retained even without a periodic parent read", async t => {
  const h = mountPlayer(t); await h.settle(); h.ready();
  h.youtubeState(1);
  h.players[0].time = 96.25; h.youtubeState(2);
  assert.deepEqual(h.checkpoints, [96.25]);
  h.players[0].failed = true; h.resume(); h.retry(); await h.settle(); h.ready();
  assert.deepEqual(h.players[1].cues, [{ videoId: "official-video", startSeconds: 96.25 }]);
});

test("retry preserves an observed return to zero rather than restoring the older starting offset", async t => {
  const h = mountPlayer(t); await h.settle(); h.ready();
  h.youtubeState(1);
  h.players[0].time = 0; h.read(); h.players[0].failed = true; h.resume();
  h.retry(); await h.settle(); h.ready();
  assert.deepEqual(h.players[1].cues, []);
  assert.deepEqual(h.players[1].playbackCommands, []);
});

for (const [observed, duration, expected] of [[96.25, 300, 96.25], [120, 90, 89], [0, 300, 0]]) {
  test(`native video retry restores the observed clock (${observed}s, duration ${duration}s)`, t => {
    const h = mountPlayer(t, "video");
    const original = h.nativeMetadata(300);
    assert.equal(original.currentTime, 25);
    original.currentTime = observed;
    assert.equal(h.read(), observed);
    h.nativeError();
    assert.equal(h.read(), null, "The failed element has been detached.");
    h.retry();
    assert.equal(h.nativeVideos.length, 2);
    assert.equal(h.read(), null, "The new element has not loaded metadata yet.");
    assert.equal(h.nativeMetadata(duration).currentTime, expected);
    assert.deepEqual(h.checkpoints, [], "Retry must not write an unreadable or fabricated clock.");
  });
}

test("keyboard playback belongs to direct media only and preserves the real resume clock", async t => {
  const h = mountPlayer(t, "video");
  const video = h.nativeMetadata(140);
  assert.equal(h.nativeLabel, "Course — Lesson");
  assert.equal(h.nativeAction?.props.type, "button");
  assert.equal(text(h.nativeAction), "영상 재생");
  assert.deepEqual(video.playPositions, [], "Focus and metadata must not start playback");
  video.paused = true;
  h.toggleNative();
  await h.settle();
  assert.deepEqual(video.playPositions, [25]);
  assert.deepEqual(h.checkpoints, []);
  video.paused = false;
  h.nativeState("playing");
  assert.equal(text(h.nativeAction), "영상 일시정지");
  video.currentTime = 28.25;
  video.readyState = 3;
  let pauses = 0;
  video.pause = () => { pauses++; video.paused = true; };
  h.toggleNative();
  assert.equal(pauses, 1);
  assert.deepEqual(h.checkpoints, [], "Only the native pause event saves progress");
  h.nativePause();
  assert.deepEqual(h.checkpoints, [28.25]);
  assert.equal(text(h.nativeAction), "영상 재생");
  assert.equal(h.completions, 0);
  assert.equal(h.nexts, 0);
  const yt = mountPlayer(t);
  await yt.settle();
  assert.equal(yt.nativeAction, undefined);
});

test("a denied or interrupted direct play is recoverable without rebuilding or replacing the saved time", async t => {
  const h = mountPlayer(t, "video");
  const video = h.nativeMetadata(120);
  video.paused = true;
  video.playError = Object.assign(new Error("interrupted"), { name: "AbortError" });
  h.toggleNative();
  await h.settle();
  assert.doesNotMatch(h.text, /기본 재생 버튼/);
  video.playError = new Error("denied");
  h.toggleNative();
  await h.settle();
  assert.match(h.text, /기본 재생 버튼/);
  assert.deepEqual(h.checkpoints, []);
  assert.equal(h.nativeVideos.length, 1);
  video.playError = null;
  h.toggleNative();
  h.nativeState("playing");
  await h.settle();
  assert.doesNotMatch(h.text, /기본 재생 버튼/);
  assert.deepEqual(video.playPositions, [25, 25, 25]);
  h.nativeError();
  assert.equal(h.nativeAction, undefined);
  h.retry();
  assert.equal(text(h.nativeAction), "영상 재생");
  assert.deepEqual(h.nativeMetadata(120).playPositions, []);
});

test("media failure keeps focus near retry without stealing it from a learner's notes", t => {
  for (const inside of [true, false]) {
    const h = mountPlayer(t, "video");
    const focused = {};
    h.nativeVideos[0].ownerDocument = { activeElement: focused };
    const moves = [];
    h.shell.contains = el => inside && el === focused;
    h.shell.focus = options => moves.push(options.preventScroll);
    h.nativeError();
    assert.deepEqual(moves, inside ? [true] : []);
    assert.match(h.text, /다시 재생 시도/);
    assert.deepEqual(h.checkpoints, []);
  }
});

test("slow metadata offers a non-destructive manual retry and tolerates late arrival", async t => {
  const h = mountPlayer(t, "video");
  assert.equal(h.noticeTimers, 1);
  assert.doesNotMatch(h.text, /영상 연결 다시 시도/);
  h.expireNotice();
  assert.match(h.text, /영상 연결 다시 시도/);
  assert.equal(h.nativeVideos.length, 1);
  assert.deepEqual(h.checkpoints, []);
  const existing = h.nativeMetadata(140);
  await h.settle();
  assert.doesNotMatch(h.text, /영상 연결 다시 시도/);
  assert.equal(h.nativeVideos.length, 1);
  assert.equal(existing.currentTime, 25);
  assert.deepEqual(existing.playPositions, []);
  assert.deepEqual(h.checkpoints, []);
});

test("retrying stalled initial metadata keeps the saved time and never autoplays", async t => {
  const h = mountPlayer(t, "video", { initialPositionSeconds: 37 });
  h.expireNotice();
  h.retry();
  assert.equal(h.nativeVideos.length, 2);
  assert.doesNotMatch(h.text, /영상 연결 다시 시도/);
  const video = h.nativeMetadata(120);
  await h.settle();
  assert.equal(video.currentTime, 37);
  assert.deepEqual(video.playPositions, []);
  assert.deepEqual(h.checkpoints, []);
  assert.equal(h.completions, 0);
});

test("a browser deferring metadata is not an outage and a real error cancels the timer", t => {
  const h = mountPlayer(t, "video");
  h.nativeVideos[0].networkState = 1;
  h.expireNotice();
  assert.doesNotMatch(h.text, /영상 연결 다시 시도/);
  const f = mountPlayer(t, "video");
  f.nativeError();
  assert.equal(f.noticeTimers, 0);
  assert.match(f.text, /다시 재생 시도/);
  assert.doesNotMatch(f.text, /영상 연결 다시 시도/);
});

test("native video retry does not let an unready zero overwrite the saved position", t => {
  const h = mountPlayer(t, "video");
  h.nativeVideos[0].currentTime = 0;
  assert.equal(h.read(), null, "A clock is not readable before metadata.");
  h.nativeError();
  h.retry();
  assert.equal(h.nativeMetadata(300).currentTime, 25);
});

test("a native load failure before hydration reveals retry and keeps the original saved time", t => {
  const h = mountPlayer(t, "video", { initialPositionSeconds: 25, initialNativeError: true });
  assert.match(h.text, /내장 재생을 불러오지 못했습니다/);
  assert.equal(h.officialLink.props.href, "https://example.edu/course");
  assert.deepEqual(h.checkpoints, []);
  h.retry();
  assert.equal(h.nativeMetadata(300).currentTime, 25);
  assert.deepEqual(h.nativeVideos[1].playPositions, []);
});

test("native media end offers replay without advancing or changing learning records", async t => {
  const h = mountPlayer(t, "video");
  const video = h.nativeMetadata(300);
  assert.equal(h.replayButton, undefined);
  video.currentTime = 300;
  h.nativeState("ended");
  assert.match(h.text, /영상 재생이 끝났습니다\./);
  assert.ok(h.replayButton);
  assert.deepEqual(video.playPositions, [], "ending alone does not play again");
  assert.equal(video.currentTime, 300);

  h.replay();
  await h.settle();
  assert.equal(video.currentTime, 0);
  assert.deepEqual(video.playPositions, [0], "rewind before the explicit play call");
  assert.ok(h.replayButton, "command acceptance does not assert that playback started");
  h.nativeState("playing");
  assert.equal(h.replayButton, undefined);
  assert.doesNotMatch(h.text, /영상 재생이 끝났습니다\./);
  assert.equal(h.nativeVideos.length, 1);
  assert.equal(h.nexts, 0);
  assert.equal(h.completions, 0);
  assert.deepEqual(h.checkpoints, []);
});

test("a rejected native replay keeps an actionable retry instead of claiming playback", async t => {
  const h = mountPlayer(t, "video");
  const video = h.nativeMetadata(300);
  video.currentTime = 300;
  video.playError = new Error("replay rejected");
  h.nativeState("ended");
  h.replay();
  await h.settle();
  assert.match(h.text, /처음부터 재생하지 못했습니다\./);
  assert.ok(h.replayButton);
  assert.notEqual(h.replayButton.props.disabled, true);
  assert.deepEqual(video.playPositions, [0]);
  video.playError = null;
  h.replay();
  await h.settle();
  assert.deepEqual(video.playPositions, [0, 0]);
  h.nativeState("playing");
  assert.equal(h.replayButton, undefined);
  assert.equal(h.nexts, 0);
  assert.equal(h.completions, 0);
  assert.deepEqual(h.checkpoints, []);
});

test("YouTube ended state exposes explicit replay; real playing state clears it", async t => {
  const h = mountPlayer(t);
  await h.settle();
  h.ready();
  const [player] = h.players;
  assert.equal(h.replayButton, undefined);
  h.youtubeState(1);
  h.youtubeState(0);
  assert.match(h.text, /영상 재생이 끝났습니다\./);
  assert.ok(h.replayButton);
  assert.deepEqual(player.playbackCommands, [], "ended state does not replay");

  h.replay();
  assert.deepEqual(player.playbackCommands, [["seekTo", 0, true], ["playVideo"]]);
  assert.ok(h.replayButton);
  h.youtubeState(1);
  assert.equal(h.replayButton, undefined);
  assert.equal(h.players.length, 1);
  assert.equal(h.nexts, 0);
  assert.equal(h.completions, 0);
  assert.deepEqual(h.checkpoints, []);
});
