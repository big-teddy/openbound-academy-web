import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import { setImmediate as nextTurn } from "node:timers/promises";
import ts from "typescript";
import { createAuthSessionMonitor } from "../src/lib/auth/auth-session-monitor.ts";
import * as learningAuth from "../src/lib/auth/learning-auth-error.ts";

function load(path, context) {
  const exports = {};
  const output = ts.transpileModule(readFileSync(new URL(path, import.meta.url), "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
  }).outputText;
  vm.runInNewContext(output, { exports, ...context });
  return exports;
}
function deferred() {
  let resolve;
  const promise = new Promise((yes) => { resolve = yes; });
  return { promise, resolve };
}
function text(node) {
  if (node == null || typeof node === "boolean") return "";
  if (typeof node !== "object") return String(node);
  return [node.props?.children].flat(Infinity).map(text).join("");
}
function nodes(node) {
  if (!node || typeof node !== "object") return [];
  return [node, ...[node.props?.children].flat(Infinity).flatMap(nodes)];
}
function routingHarness(fetchResponse) {
  const calls = [];
  let timeout;
  const loaded = load("../src/lib/auth/post-sign-in-destination.ts", {
    AbortController,
    setTimeout(callback, delay) { timeout = callback; calls.push(["timeout", delay]); return 1; },
    clearTimeout(id) { calls.push(["clear", id]); },
    fetch: async (path, options) => { calls.push([path, options]); return fetchResponse(path, options); },
  });
  return { ...loaded, calls, timeout: () => timeout() };
}

test("post-login navigation uses a no-store same-origin server hint bound to the current identity", async () => {
  for (const [destination, expected] of [["/admin", "admin"], [null, "learner"]]) {
    const harness = routingHarness(async () => ({ ok: true, json: async () => ({ destination, userId: "account-a" }) }));
    assert.equal(await harness.readPostSignInDestination("account-a"), expected);
    const request = harness.calls.find((call) => call[0] === "/api/auth/destination");
    assert.equal(request[1].credentials, "same-origin");
    assert.equal(request[1].cache, "no-store");
    assert.deepEqual(harness.calls[0], ["timeout", 5000]);
    assert.ok(harness.calls.some((call) => call[0] === "clear"));
  }
});

test("role-check failures, malformed hints, and changed identities never masquerade as learners", async () => {
  for (const payload of [null, [], {}, { destination: "/admin", userId: "account-b" },
    { destination: "https://evil.test", userId: "account-a" }, { destination: "/account", userId: "account-a" }]) {
    const harness = routingHarness(async () => ({ ok: true, json: async () => payload }));
    assert.equal(await harness.readPostSignInDestination("account-a"), "unavailable");
  }
  assert.equal(await routingHarness(async () => ({ ok: false })).readPostSignInDestination("account-a"), "unavailable");
  assert.equal(await routingHarness(async () => { throw new Error("Offline"); }).readPostSignInDestination("account-a"), "unavailable");
});

test("role checks time out and abort without leaving an authentication screen locked indefinitely", async () => {
  const harness = routingHarness((_path, options) => new Promise((_resolve, reject) => {
    options.signal.addEventListener("abort", () => reject(new Error("aborted")), { once: true });
  }));
  const pending = harness.readPostSignInDestination("account-a");
  harness.timeout();
  assert.equal(await pending, "unavailable");
});

test("identity-bound abort signals cancel obsolete navigation checks", async () => {
  const harness = routingHarness((_path, options) => new Promise((_resolve, reject) => {
    options.signal.addEventListener("abort", () => reject(new Error("aborted")), { once: true });
  }));
  const controller = new AbortController();
  const pending = harness.readPostSignInDestination("account-a", controller.signal);
  controller.abort();
  assert.equal(await pending, "unavailable");
});

function boundaryHarness(resolve = async () => "learner", refresh = async () => ({ error: null }), session = null, sessionRead) {
  const hooks = [];
  let hookIndex = 0;
  let tree;
  let callback;
  let dirty = false;
  let mounted = true;
  const cleanups = [];
  const effects = [];
  const timers = new Map();
  const requests = [];
  const listeners = new Map();
  const resumed = [];
  let foreground;
  let nextTimer = 0;
  const props = { viewerId: null, children: "learner-private-content" };
  const router = { refreshes: 0, paths: [], refresh() { this.refreshes += 1; }, replace(path) { this.paths.push(path); } };
  const react = {
    Fragment: "fragment",
    useRef(value) { const index = hookIndex++; return hooks[index] ??= { current: value }; },
    useState(initial) {
      const index = hookIndex++;
      if (!(index in hooks)) hooks[index] = initial;
      return [hooks[index], (value) => {
        assert.equal(mounted, true, "No state writes after unmount");
        hooks[index] = typeof value === "function" ? value(hooks[index]) : value; dirty = true;
      }];
    },
    useEffect(effect) { const index = hookIndex++; if (!(index in hooks)) { hooks[index] = true; effects.push(effect); } },
  };
  const jsx = (type, value) => ({ type, props: value });
  const loaded = load("../src/components/auth/auth-session-boundary.tsx", {
    AbortController,
    setTimeout(fn) { const id = ++nextTimer; timers.set(id, fn); return id; },
    clearTimeout(id) { timers.delete(id); },
    window: { addEventListener(name, fn) { listeners.set(name, fn); }, removeEventListener(name) { listeners.delete(name); } },
    require(name) {
      if (name === "react") return react;
      if (name === "react/jsx-runtime") return { jsx, jsxs: jsx };
      if (name === "next/navigation") return { useRouter: () => router };
      if (name === "@/lib/auth/auth-session-monitor") return { createAuthSessionMonitor };
      if (name === "@/lib/auth/learning-auth-error") return learningAuth;
      if (name === "@/lib/auth/learning-resume") return {
        subscribeToForegroundReturn(fn) { foreground = fn; return () => { foreground = null; }; },
        notifyLearningSessionResumed(id) { resumed.push(id); },
      };
      if (name === "@/lib/auth/post-sign-in-destination") return { readPostSignInDestination: (id, signal) => {
        requests.push({ id, signal }); return resolve(id, signal);
      } };
      if (name === "@/lib/supabase/client") return { createClient: () => ({ auth: { refreshSession: refresh, getSession: sessionRead ?? (async () => ({ data: { session } })), onAuthStateChange(fn) {
        callback = fn; return { data: { subscription: { unsubscribe() {} } } };
      } } }) };
      if (name === "@/components/auth/auth-sheet") return { AuthSheet: function AuthSheet() {} };
      throw new Error(`Unexpected import: ${name}`);
    },
  });
  function render() {
    hookIndex = 0; dirty = false;
    tree = loaded.AuthSessionBoundary(props);
    for (const effect of effects.splice(0)) cleanups.push(effect());
  }
  render();
  return {
    router, requests, resumed, get tree() { return tree; }, get text() { return text(tree); },
    foreground() { foreground?.(); if (dirty) render(); },
    event(id, event = id ? "SIGNED_IN" : "SIGNED_OUT") { callback(event, id ? { user: { id }, access_token: "test-rotated-value" } : null); if (dirty) render(); },
    click(label) { const button = nodes(tree).find((node) => node.type === "button" && text(node) === label); assert.ok(button); button.props.onClick(); if (dirty) render(); },
    checkConnection() { listeners.get(learningAuth.CHECK_LEARNING_SESSION_EVENT)(); if (dirty) render(); },
    async settle() { for (const [id, fn] of [...timers]) { timers.delete(id); fn(); } await nextTurn(); if (dirty) render(); },
    props(value) { Object.assign(props, value); render(); },
    retry() { const button = nodes(tree).find((node) => node.type === "button"); assert.ok(button); button.props.onClick(); if (dirty) render(); },
    unmount() { for (const cleanup of cleanups) cleanup?.(); mounted = false; },
  };
}

test("identity changes suspend old learner content before resolving admin navigation", async () => {
  const pending = deferred();
  const harness = boundaryHarness(() => pending.promise);
  harness.event("admin-a");
  assert.doesNotMatch(harness.text, /learner-private-content/);
  assert.match(harness.text, /계정 상태를 확인/);
  assert.equal(harness.requests.length, 0, "No new auth work inside the auth callback");
  await harness.settle();
  pending.resolve("admin"); await harness.settle();
  assert.deepEqual(harness.router.paths, ["/admin"]);
  assert.equal(harness.router.refreshes, 1);
});

test("ordinary login refreshes its existing page and does not navigate to admin", async () => {
  const harness = boundaryHarness();
  harness.event("learner-a"); await harness.settle();
  assert.equal(harness.router.refreshes, 1);
  assert.deepEqual(harness.router.paths, []);
  harness.props({ viewerId: "learner-a" });
  assert.match(harness.text, /learner-private-content/);
});

test("logout hides A's private learning UI before anonymous server props arrive", async () => {
  const harness = boundaryHarness();
  harness.event("learner-a"); await harness.settle();
  harness.props({ viewerId: "learner-a", children: "A-private-notes-and-progress" });
  assert.match(harness.text, /A-private/);
  harness.event(null);
  assert.doesNotMatch(harness.text, /A-private/);
  assert.match(harness.text, /계정 상태를 확인/);
  await harness.settle();
  harness.props({ viewerId: null, children: "guest-learning" });
  assert.match(harness.text, /guest-learning/);
  assert.match(harness.text, /계정 연결이 종료되었습니다/);
});

test("TOKEN_REFRESHED for the same learner keeps the exact learning subtree without routing or reauthentication UI", async () => {
  const h = boundaryHarness(); h.event("learner-a"); await h.settle();
  h.props({ viewerId: "learner-a", children: "private-player-note-draft-and-progress" });
  const tree = h.tree, refreshes = h.router.refreshes;
  for (let i = 0; i < 24; i++) h.event("learner-a", "TOKEN_REFRESHED");
  await h.settle();
  assert.equal(h.tree, tree);
  assert.equal(h.router.refreshes, refreshes);
  assert.doesNotMatch(h.text, /계정 연결이 종료|다시 로그인/);
  h.event(null, "TOKEN_REFRESHED");
  assert.equal(h.tree, tree, "A transient event without a session is not terminal SIGNED_OUT");
});

test("foreground return joins SDK session recovery once and only refreshes read projections", async () => {
  const pending = deferred(); let reads = 0, forced = 0;
  const h = boundaryHarness(undefined, async () => { forced++; return { error: null }; }, null,
    () => { reads++; return pending.promise; });
  h.event("learner-a"); await h.settle(); h.props({ viewerId: "learner-a" });
  const refreshes = h.router.refreshes;
  h.foreground(); h.foreground(); assert.equal(reads, 1);
  pending.resolve({ data: { session: { user: { id: "learner-a" } } }, error: null }); await h.settle();
  assert.deepEqual(h.resumed, ["learner-a"]); assert.equal(forced, 0);
  assert.equal(h.router.refreshes, refreshes); assert.match(h.text, /learner-private-content/);
  assert.doesNotMatch(h.text, /계정 연결이 종료/); h.unmount();
});

test("foreground network failure keeps private input; a later return rechecks and recovers", async () => {
  let offline = true;
  const h = boundaryHarness(undefined, undefined, null, async () => offline
    ? { data: { session: null }, error: { status: 503 } }
    : { data: { session: { user: { id: "learner-a" } } }, error: null });
  h.event("learner-a"); await h.settle(); h.props({ viewerId: "learner-a" });
  h.foreground(); await h.settle();
  assert.match(h.text, /learner-private-content/); assert.match(h.text, /네트워크가 복구되면/);
  assert.doesNotMatch(h.text, /계정 연결이 종료/); assert.equal(h.resumed.length, 0);
  offline = false; h.foreground(); await h.settle(); assert.deepEqual(h.resumed, ["learner-a"]);
  assert.doesNotMatch(h.text, /네트워크가 복구되면/); h.unmount();
});

test("foreground confirmed expiry hides old content, while a late A read cannot affect B", async () => {
  const pending = deferred(); const h = boundaryHarness(undefined, undefined, null, () => pending.promise);
  h.event("learner-a"); await h.settle(); h.props({ viewerId: "learner-a" }); h.foreground();
  h.event("learner-b"); await h.settle(); h.props({ viewerId: "learner-b", children: "B-private" });
  pending.resolve({ data: { session: null }, error: null }); await h.settle();
  assert.match(h.text, /B-private/); assert.deepEqual(h.resumed, []); h.unmount();
  const expired = boundaryHarness(undefined, undefined, null, async () => ({ data: { session: null }, error: { status: 401 } }));
  expired.event("learner-a"); await expired.settle(); expired.props({ viewerId: "learner-a" });
  expired.foreground(); await expired.settle(); assert.doesNotMatch(expired.text, /learner-private-content/);
  assert.match(expired.text, /계정 연결이 종료/); expired.unmount();
});

test("a pending foreground read from a previous A login cannot sign out a new A login after A-B-A", async () => {
  const pending = deferred(); const h = boundaryHarness(undefined, undefined, null, () => pending.promise);
  h.event("learner-a"); await h.settle(); h.props({ viewerId: "learner-a" }); h.foreground();
  h.event("learner-b"); await h.settle(); h.props({ viewerId: "learner-b" });
  h.event("learner-a"); await h.settle(); h.props({ viewerId: "learner-a", children: "new-A-private" });
  pending.resolve({ data: { session: null }, error: null }); await h.settle();
  assert.match(h.text, /new-A-private/); assert.doesNotMatch(h.text, /계정 연결이 종료/);
  assert.deepEqual(h.resumed, []); h.unmount();
});

test("terminal session loss hides private content and offers a dismissible in-place re-login dialog", async () => {
  const h = boundaryHarness(); h.event("learner-a"); await h.settle();
  h.props({ viewerId: "learner-a", children: "A-private-notes" });
  h.event(null);
  assert.doesNotMatch(h.text, /A-private-notes/);
  assert.match(h.text, /계정 연결이 종료되었습니다/);
  assert.doesNotMatch(h.text, /세션이 만료/);
  h.click("다시 로그인");
  let dialog = nodes(h.tree).find(node => node.type?.name === "AuthSheet");
  assert.ok(dialog?.props.open); assert.equal(dialog.props.viewer, null);
  h.props({ viewerId: null, children: "guest-player" });
  dialog = nodes(h.tree).find(node => node.type?.name === "AuthSheet");
  assert.ok(dialog?.props.open, "Server refresh must not dismiss the recovery flow");
  assert.deepEqual(h.router.paths, []);
  h.click("나중에");
  assert.doesNotMatch(h.text, /계정 연결이 종료되었습니다/);
  assert.equal(nodes(h.tree).some(node => node.type?.name === "AuthSheet"), false);
});

test("manual connection checks do not replay learning mutations or turn a retryable error into sign-out", async () => {
  let calls = 0;
  const h = boundaryHarness(undefined, async () => { calls++; return { error: { status: 503 } }; });
  h.event("learner-a"); await h.settle();
  h.props({ viewerId: "learner-a", children: "private-draft" });
  h.checkConnection(); await h.settle();
  assert.equal(calls, 1); assert.match(h.text, /private-draft/);
  assert.match(h.text, /네트워크를 확인/); assert.doesNotMatch(h.text, /계정 연결이 종료/);
});

test("a confirmed terminal refresh error from the actual connection action hides old account data", async () => {
  const h = boundaryHarness(undefined, async () => ({ error: { status: 400, code: "refresh_token_not_found" } }));
  h.event("learner-a"); await h.settle();
  h.props({ viewerId: "learner-a", children: "private-draft" });
  h.checkConnection(); await h.settle();
  assert.doesNotMatch(h.text, /private-draft/); assert.match(h.text, /다시 로그인/);
});

test("a late connection check from A cannot sign B out or overwrite its current UI", async () => {
  const pending = deferred();
  const h = boundaryHarness(undefined, () => pending.promise);
  h.event("learner-a"); await h.settle(); h.props({ viewerId: "learner-a", children: "A" });
  h.checkConnection(); h.event("learner-b"); await h.settle();
  h.props({ viewerId: "learner-b", children: "B-private" });
  pending.resolve({ error: { status: 401 } }); await h.settle();
  assert.match(h.text, /B-private/); assert.doesNotMatch(h.text, /계정 연결이 종료/);
});

test("a proactive refresh rejection never logs out an SDK-preserved, still-valid access session", async () => {
  const h = boundaryHarness(undefined, async () => ({ error: { status: 400, code: "refresh_token_not_found" } }), { user: { id: "learner-a" } });
  h.event("learner-a"); await h.settle(); h.props({ viewerId: "learner-a", children: "private-player-and-draft" });
  h.checkConnection(); await h.settle();
  assert.match(h.text, /private-player-and-draft/); assert.doesNotMatch(h.text, /계정 연결이 종료/);
});

test("a delayed A server render never resurfaces A's notes while B is being resolved", async () => {
  const pending = deferred();
  const harness = boundaryHarness((id) => id === "learner-b" ? pending.promise : Promise.resolve("learner"));
  harness.event("learner-a"); await harness.settle();
  harness.props({ viewerId: "learner-a", children: "A-private-notes" });
  harness.event("learner-b"); await harness.settle();
  harness.props({ viewerId: "learner-a", children: "stale-A-private-notes" });
  assert.doesNotMatch(harness.text, /private-notes/);
  pending.resolve("learner"); await harness.settle();
  harness.props({ viewerId: "learner-b", children: "B-private-notes" });
  assert.equal(harness.text, "B-private-notes");
  harness.event("learner-b");
  assert.equal(harness.text, "B-private-notes", "A same-account session refresh must not unmount the room");
});

test("sign-out aborts pending admin checks and never asks for an anonymous destination", async () => {
  const pending = deferred();
  const harness = boundaryHarness(() => pending.promise);
  harness.event("admin-a"); await harness.settle();
  harness.event(null); await harness.settle();
  assert.equal(harness.requests[0].signal.aborted, true);
  assert.equal(harness.requests.length, 1);
  pending.resolve("admin"); await harness.settle();
  assert.deepEqual(harness.router.paths, []);
  assert.equal(harness.router.refreshes, 1);
});

test("late role results from an obsolete account cannot navigate a newer identity", async () => {
  const first = deferred();
  const harness = boundaryHarness((id) => id === "admin-a" ? first.promise : Promise.resolve("learner"));
  harness.event("admin-a"); await harness.settle();
  harness.event("learner-b"); await harness.settle();
  first.resolve("admin"); await harness.settle();
  assert.equal(harness.requests[0].signal.aborted, true);
  assert.deepEqual(harness.router.paths, []);
  assert.equal(harness.router.refreshes, 1);
});

test("unmount disposes role resolution and prevents stale routing or state writes", async () => {
  const pending = deferred();
  const harness = boundaryHarness(() => pending.promise);
  harness.event("admin-a"); await harness.settle();
  harness.unmount(); pending.resolve("admin"); await harness.settle();
  assert.deepEqual(harness.router.paths, []);
  assert.equal(harness.router.refreshes, 0);
  assert.equal(harness.requests[0].signal.aborted, true);
});

test("role-check failure stays explicit, permits learner refresh, and has a real retry", async () => {
  let attempts = 0;
  const harness = boundaryHarness(async () => ++attempts === 1 ? "unavailable" : "admin");
  harness.event("admin-a"); await harness.settle();
  assert.equal(harness.router.refreshes, 1);
  assert.match(harness.text, /권한/);
  assert.match(harness.text, /다시 확인/);
  harness.props({ viewerId: "admin-a" });
  assert.match(harness.text, /확인하지 못했습니다/);
  assert.match(harness.text, /learner-private-content/);
  harness.retry(); await harness.settle();
  assert.equal(attempts, 2);
  assert.deepEqual(harness.router.paths, ["/admin"]);
});
