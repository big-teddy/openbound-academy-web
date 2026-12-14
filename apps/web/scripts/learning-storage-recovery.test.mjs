import assert from "node:assert/strict";
import test from "node:test";
import vm from "node:vm";
import { readFileSync } from "node:fs";
import ts from "typescript";
import * as volatileDrafts from "../src/lib/learning/volatile-note-drafts.ts";

function storage() {
  const values = new Map();
  return {
    get length() { return values.size; },
    key: index => [...values.keys()][index] ?? null,
    getItem: key => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
    removeItem: key => values.delete(key),
  };
}

function deviceHarness() {
  const localStorage = storage(), sessionStorage = storage();
  const loaded = { exports: {} };
  const source = readFileSync(new URL("../src/lib/learning/local-learner-data.ts", import.meta.url), "utf8");
  vm.runInNewContext(ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText, { module: loaded, exports: loaded.exports, window: { localStorage, sessionStorage },
    require(name) { assert.equal(name, "./volatile-note-drafts.ts"); return volatileDrafts; },
  });
  return { localStorage, sessionStorage, api: loaded.exports };
}

test("a session-only draft shadowed by an older durable draft is not reported as safely stored", () => {
  const h = deviceHarness(), key = "openbound.note-draft:v1:course:one";
  h.localStorage.setItem(key, "Earlier draft");
  const write = h.localStorage.setItem;
  h.localStorage.setItem = () => { throw new Error("QuotaExceededError"); };
  assert.equal(h.api.writeLearnerDeviceValue(key, "Latest input"), false);
  assert.equal(h.localStorage.getItem(key), "Earlier draft", "never delete the durable recovery copy");
  assert.equal(h.sessionStorage.getItem(key), "Latest input", "retain the best-effort session copy too");
  h.localStorage.setItem = write;
  assert.equal(h.api.writeLearnerDeviceValue(key, "Latest input"), true);
  assert.equal(h.api.readLearnerDeviceValue(key), "Latest input");
  assert.equal(h.sessionStorage.getItem(key), null);
});

test("an unshadowed session fallback remains usable; total write failure never claims success", () => {
  const h = deviceHarness(), key = "openbound.note-draft:v1:course:one";
  h.localStorage.setItem = () => { throw new Error("QuotaExceededError"); };
  assert.equal(h.api.writeLearnerDeviceValue(key, "Session draft"), true);
  assert.equal(h.api.readLearnerDeviceValue(key), "Session draft");
  h.sessionStorage.setItem = () => { throw new Error("SecurityError"); };
  assert.equal(h.api.writeLearnerDeviceValue(key, "Cannot persist"), false);
  assert.equal(h.sessionStorage.getItem(key), "Session draft");
});

function recoveryHarness(initialOnline = true) {
  const listeners = new Map(), frames = new Map(), effects = [], refs = [];
  let onlineState = true, cursor = 0, mounted = false;
  const loaded = { exports: {} };
  const jsx = (type, props) => ({ type, props });
  const source = readFileSync(new URL("../src/components/learning/learning-storage-recovery.tsx", import.meta.url), "utf8");
  vm.runInNewContext(ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
  }).outputText, {
    module: loaded, exports: loaded.exports,
    navigator: { onLine: initialOnline },
    window: {
      requestAnimationFrame: fn => { frames.set(1, fn); return 1; },
      cancelAnimationFrame: id => frames.delete(id),
      addEventListener: (name, fn) => listeners.set(name, fn),
      removeEventListener: name => listeners.delete(name),
    },
    require(name) {
      if (name === "react/jsx-runtime") return { jsx, jsxs: jsx };
      if (name === "react") return {
        useState: () => [onlineState, value => { onlineState = value; }],
        useRef: value => refs[cursor++] ??= { current: value },
        useLayoutEffect: callback => callback(),
        useEffect: callback => { if (!mounted) effects.push(callback()); },
      };
      throw new Error(`Unexpected import: ${name}`);
    },
  });
  return {
    listeners,
    render(props) {
      cursor = 0;
      const tree = loaded.exports.LearningStorageRecovery(props);
      mounted = true;
      for (const [key, fn] of frames) { frames.delete(key); fn(); }
      return tree;
    },
    cleanup() { for (const stop of effects) stop(); },
  };
}

test("offline UI retains a manual retry and reconnect only retries checkpoints, never claims a write succeeded", () => {
  const h = recoveryHarness(false);
  let retries = 0;
  const props = { failed: false, onRetry: () => retries++ };
  h.render(props);
  const offline = h.render(props);
  assert.match(offline.props.children[0].props.children, /네트워크 연결이 끊겼습니다/);
  offline.props.children[1].props.onClick();
  assert.equal(retries, 1);
  h.listeners.get("online")();
  assert.equal(retries, 2);
  const failed = h.render({ ...props, failed: true, failureLabel: "새 노트 초안" });
  assert.match(failed.props.children[0].props.children, /확인하지 못했습니다/);
  assert.match(failed.props.children[0].props.children, /새 노트 초안/);
  assert.equal(h.render(props), null, "only a resolved caller state removes the failure UI");
  h.cleanup();
  assert.equal(h.listeners.size, 0);
});

test("a storage failure remains the leading warning even when the network is also offline", () => {
  const h = recoveryHarness(false);
  const props = { failed: true, failureLabel: "이어보기", onRetry() {} };
  h.render(props);
  const tree = h.render(props);
  const message = tree.props.children[0].props.children;
  assert.match(message, /^이어보기 저장을 확인하지 못했습니다/);
  assert.match(message, /창을 닫지 마세요/);
  assert.match(message, /네트워크도 연결되지 않았습니다/);
  h.cleanup();
});

test("a reconnect uses the latest callback and removes all listeners after unmount", () => {
  const h = recoveryHarness();
  let old = 0, current = 0;
  h.render({ failed: false, onRetry: () => old++ });
  h.render({ failed: false, onRetry: () => current++ });
  h.listeners.get("offline")();
  h.listeners.get("online")();
  assert.equal(old, 0);
  assert.equal(current, 1);
  h.cleanup();
  assert.equal(h.listeners.size, 0);
});

test("the actual recovery handler retries cached old-lesson positions and current paused input without replaying mutations", () => {
  const source = readFileSync(new URL("../src/components/learning/learning-playback.tsx", import.meta.url), "utf8");
  const start = source.indexOf("  const retryLearningStorage =");
  const end = source.indexOf("  const hasStorageFailure =", start);
  const positions = [], drafts = [], edits = [];
  const run = vm.runInNewContext(`${source.slice(start, end)}; retryLearningStorage`, {
    positionSecondsByLessonRef: { current: { one: 22, two: 40 } }, activeLesson: { id: "two" },
    viewerState: { user: null }, course: { id: "course" },
    storageFailures: new Set([`${JSON.stringify([null, "course", "one"])}:position`]),
    playerRef: { current: { getCurrentTime: () => 43 } },
    persistPlaybackPosition: (...args) => positions.push(args),
    noteScopeKey: "scope", noteDraft: "Input kept in memory", noteEditDraft: { body: "My edit" },
    draftStorageErrorScopesRef: { current: new Set(["scope", "scope:edit"]) },
    updateNoteDraft: value => drafts.push(value), updateNoteEditDraft: value => edits.push(value),
  });
  run();
  assert.deepEqual(positions, [["one", 22, true], ["two", 43, true]]);
  assert.deepEqual(drafts, ["Input kept in memory"]);
  assert.equal(edits[0].body, "My edit");
});

test("the actual unload guard is present only for unstored input and is removed on recovery", () => {
  const source = readFileSync(new URL("../src/components/learning/learning-playback.tsx", import.meta.url), "utf8");
  const start = source.indexOf("  useEffect(() => {\n    if (!hasUnstoredInput) return;");
  const end = source.indexOf("  const remainingLesson =", start);
  assert.ok(start > 0 && end > start);
  for (const hasUnstoredInput of [false, true]) {
    const listeners = new Map();
    let cleanup, prevented = false;
    vm.runInNewContext(ts.transpileModule(source.slice(start, end), {
      compilerOptions: { target: ts.ScriptTarget.ES2022 },
    }).outputText, {
      hasUnstoredInput, useEffect: callback => { cleanup = callback(); },
      window: { addEventListener: (name, fn) => listeners.set(name, fn), removeEventListener: name => listeners.delete(name) },
    });
    assert.equal(listeners.size, Number(hasUnstoredInput));
    if (hasUnstoredInput) {
      const event = { preventDefault: () => { prevented = true; } };
      listeners.get("beforeunload")(event);
      assert.equal(prevented, true);
      assert.equal(event.returnValue, "");
      cleanup();
      assert.equal(listeners.size, 0);
    }
  }
});
