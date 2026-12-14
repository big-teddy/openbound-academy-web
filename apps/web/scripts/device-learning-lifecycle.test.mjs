import assert from "node:assert/strict";
import test from "node:test";
import vm from "node:vm";
import { readFileSync } from "node:fs";
import ts from "typescript";
import { subscribeToDeviceLearningChanges } from "../src/lib/learning/device-learning-events.ts";

test("device views coalesce relevant storage/resume events and cancel them when unmounted", () => {
  const previousWindow = globalThis.window, previousDocument = globalThis.document;
  const listeners = new Map(), documentListeners = new Map(), frames = new Map();
  let id = 0, refreshed = 0;
  globalThis.window = {
    requestAnimationFrame: callback => { frames.set(++id, callback); return id; },
    cancelAnimationFrame: id => frames.delete(id),
    addEventListener: (name, callback) => listeners.set(name, callback),
    removeEventListener: name => listeners.delete(name),
  };
  globalThis.document = {
    visibilityState: "hidden",
    addEventListener: (name, callback) => documentListeners.set(name, callback),
    removeEventListener: name => documentListeners.delete(name),
  };
  try {
    const stop = subscribeToDeviceLearningChanges(() => refreshed++);
    listeners.get("storage")({ key: "unrelated-setting" });
    documentListeners.get("visibilitychange")();
    assert.equal(frames.size, 0);
    for (const key of ["openbound.learning:v1", "openbound.saved-courses:v1", "openbound.notes:v2:course:one"]) {
      listeners.get("storage")({ key });
    }
    listeners.get("focus")(); listeners.get("pageshow")();
    globalThis.document.visibilityState = "visible";
    documentListeners.get("visibilitychange")();
    assert.equal(frames.size, 1);
    for (const [key, callback] of frames) { frames.delete(key); callback(); }
    assert.equal(refreshed, 1);
    listeners.get("storage")({ key: null });
    stop();
    assert.equal(frames.size + listeners.size + documentListeners.size, 0);
  } finally { globalThis.window = previousWindow; globalThis.document = previousDocument; }
});

test("only visible activation can claim a resume selection; storage updates only refresh", () => {
  const previousWindow = globalThis.window, previousDocument = globalThis.document;
  const events = new Map(), documentEvents = new Map();
  let frame, refreshed = 0, activated = 0;
  globalThis.window = {
    requestAnimationFrame: fn => { frame = fn; return 1; }, cancelAnimationFrame: () => { frame = null; },
    addEventListener: (name, fn) => events.set(name, fn), removeEventListener: name => events.delete(name),
  };
  globalThis.document = {
    visibilityState: "visible", addEventListener: (name, fn) => documentEvents.set(name, fn),
    removeEventListener: name => documentEvents.delete(name),
  };
  try {
    const stop = subscribeToDeviceLearningChanges(() => refreshed++, { onActivate: () => activated++ });
    events.get("storage")({ key: "openbound.learning:v1" }); frame();
    assert.equal(refreshed, 1); assert.equal(activated, 0);
    events.get("focus")(); events.get("storage")({ key: "openbound.learning:v1" }); frame();
    assert.equal(refreshed, 2); assert.equal(activated, 1);
    globalThis.document.visibilityState = "hidden";
    events.get("focus")(); frame();
    assert.equal(activated, 1);
    globalThis.document.visibilityState = "visible";
    documentEvents.get("visibilitychange")(); events.get("pageshow")({ persisted: false }); frame();
    assert.equal(activated, 2);
    events.get("pageshow")({ persisted: true }); frame();
    assert.equal(activated, 3, "only a restored page, not a late initial load, claims activation");
    stop(); assert.equal(events.size + documentEvents.size, 0); assert.equal(frame, null);
  } finally { globalThis.window = previousWindow; globalThis.document = previousDocument; }
});

test("periodic learning saves, hidden-page and pagehide flushes all use exact checkpoints and clean up", () => {
  const source = readFileSync(new URL("../src/components/learning/learning-playback.tsx", import.meta.url), "utf8");
  const start = source.indexOf("  useEffect(() => {\n    const saveCurrentPosition =");
  const end = source.indexOf("  const selectLesson =", start);
  const effect = source.slice(start, end);
  const intervals = new Map(), listeners = new Map(), documentListeners = new Map(), saves = [];
  let cleanup, time = 15;
  const document = { visibilityState: "visible", addEventListener: (name, callback) => documentListeners.set(name, callback), removeEventListener: name => documentListeners.delete(name) };
  vm.runInNewContext(ts.transpileModule(effect, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText, {
    activeLesson: { id: "two" }, persistPlaybackPositionRef: { current: (...args) => saves.push(args) },
    exitCheckpointRef: { current() {} },
    playerRef: { current: { getCurrentTime: () => time } }, useEffect: callback => { cleanup = callback(); }, document,
    window: {
      setInterval: (callback, delay) => { assert.equal(delay, 15000); intervals.set(1, callback); return 1; },
      clearInterval: id => intervals.delete(id), addEventListener: (name, callback) => listeners.set(name, callback), removeEventListener: name => listeners.delete(name),
    },
  });
  for (time = 15; time <= 7200; time += 15) intervals.get(1)();
  time = 7201; document.visibilityState = "hidden"; documentListeners.get("visibilitychange")();
  time = 7202; listeners.get("pagehide")();
  assert.deepEqual(saves.at(-1), ["two", 7202, true]);
  assert.equal(saves.length, 482);
  cleanup();
  assert.equal(intervals.size + listeners.size + documentListeners.size, 0);
});

test("other tabs refreshing state every five seconds cannot indefinitely restart the playback timer", () => {
  const source = readFileSync(new URL("../src/components/learning/learning-playback.tsx", import.meta.url), "utf8");
  const start = source.indexOf("  useEffect(() => {\n    const saveCurrentPosition =");
  const end = source.indexOf("  const selectLesson =", start);
  const effect = ts.transpileModule(source.slice(start, end), { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
  let time = 0, id = 0, cleanup, previousDeps;
  const timers = new Map(), saves = [], ref = { current: null };
  const window = {
    setInterval: callback => { const key = ++id; timers.set(key, { callback, next: time + 15 }); return key; },
    clearInterval: key => timers.delete(key), addEventListener() {}, removeEventListener() {},
  };
  function render() {
    const persist = (...args) => saves.push(args);
    ref.current = persist;
    vm.runInNewContext(effect, {
      activeLesson: { id: "one" }, persistPlaybackPosition: persist, persistPlaybackPositionRef: ref,
      exitCheckpointRef: { current() {} },
      playerRef: { current: { getCurrentTime: () => time } }, window,
      document: { visibilityState: "visible", addEventListener() {}, removeEventListener() {} },
      useEffect(callback, deps) {
        if (previousDeps && deps.every((value, index) => Object.is(value, previousDeps[index]))) return;
        cleanup?.(); previousDeps = deps; cleanup = callback();
      },
    });
  }
  render();
  for (time = 1; time <= 31; time++) {
    if (time % 5 === 0) render();
    for (const timer of timers.values()) if (timer.next <= time) { timer.callback(); timer.next += 15; }
  }
  assert.equal(saves.length, 2, "15s and 30s checkpoints must still run under cross-tab updates");
  assert.deepEqual(saves.map(args => args[1]), [15, 30]);
  cleanup(); assert.equal(timers.size, 0);
});

test("suspension and pagehide synchronously checkpoint even while the account request is stalled", () => {
  const source = readFileSync(new URL("../src/components/learning/learning-playback.tsx", import.meta.url), "utf8");
  const effect = source.slice(source.indexOf("  useEffect(() => {\n    const saveCurrentPosition ="), source.indexOf("  const selectLesson ="));
  const events = new Map(), documentEvents = new Map(), order = [];
  let cleanup;
  const document = { visibilityState: "hidden", addEventListener: (name, fn) => documentEvents.set(name, fn), removeEventListener: name => documentEvents.delete(name) };
  vm.runInNewContext(ts.transpileModule(effect, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText, {
    activeLesson: { id: "one" }, persistPlaybackPositionRef: { current: () => order.push("network-pending") },
    exitCheckpointRef: { current: () => order.push("synchronous-device-copy") }, playerRef: { current: { getCurrentTime: () => 120 } },
    useEffect: effect => { cleanup = effect(); }, document,
    window: { setInterval: () => 1, clearInterval() {}, addEventListener: (name, fn) => events.set(name, fn), removeEventListener: name => events.delete(name) },
  });
  documentEvents.get("visibilitychange")(); events.get("pagehide")();
  assert.deepEqual(order, ["synchronous-device-copy", "network-pending", "synchronous-device-copy", "network-pending"]);
  cleanup(); assert.equal(events.size + documentEvents.size, 0);
});
