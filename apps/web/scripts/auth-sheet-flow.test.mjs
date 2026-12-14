import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import test from "node:test";
import { setImmediate as nextTurn } from "node:timers/promises";
import ts from "typescript";
import { createMagicLinkRequestGate } from "../src/lib/auth/magic-link-request-gate.ts";
import { normalizeReturnPath } from "../src/lib/auth/return-path.ts";

const source = readFileSync(new URL(
  "../src/components/auth/auth-sheet.tsx", import.meta.url,
), "utf8");
const pendingSource = readFileSync(new URL(
  "../src/lib/auth/pending-magic-link.ts", import.meta.url,
), "utf8");
function compile(value) {
  return ts.transpileModule(value, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      jsx: ts.JsxEmit.ReactJSX,
    },
  }).outputText;
}
const compiledSheet = compile(source);
const compiledPending = compile(pendingSource);

function deferred() {
  let resolve, reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}
const sameDependencies = (left, right) => Boolean(left && right &&
  left.length === right.length && left.every((value, index) => Object.is(value, right[index])));
function descendants(node) {
  if (!node || typeof node !== "object") return [];
  const children = node.props?.children;
  return [node, ...(Array.isArray(children) ? children.flat(Infinity) : [children])
    .flatMap(descendants)];
}
function textContent(node) {
  if (node == null || typeof node === "boolean") return "";
  if (typeof node !== "object") return String(node);
  const children = node.props?.children;
  return (Array.isArray(children) ? children.flat(Infinity) : [children])
    .map(textContent).join("");
}

/**
 * Execute the complete production TSX, not a copied state machine or regex.
 * Setters queue a render; effects clean up/re-run only when their real deps
 * change, and DOM refs attach before effects. Tests can deliberately settle a
 * network response after an event but before the next render/commit.
 * This is an in-memory behavior test, not a browser/accessibility claim.
 */
function createHarness(options = {}) {
  const hooks = [];
  let hookIndex = 0;
  let mounted = true;
  let dirty = false;
  let tree = null;
  let effects = [];
  let layoutEffects = [];
  let now = 1_800_000_000_000;
  let timerId = 0;
  const timers = new Map();
  const storage = new Map(options.storage ?? []);
  const subscribers = new Set();
  let subscriptionStarts = 0;
  const calls = [];
  const focuses = [];
  const redirects = [];
  const stateAfterUnmount = [];
  const refs = new Set();
  const elementsByKey = new Map();
  let elementsByNode = new Map();
  const fakeDocument = { body: { parentElement: null, isConnected: true }, activeElement: null };
  fakeDocument.activeElement = fakeDocument.body;
  let closes = 0;
  const router = { refreshes: 0, replacements: [], refresh() { this.refreshes += 1; }, replace(path) { this.replacements.push(path); } };
  const props = {
    open: true, configured: true, viewer: null,
    onClose() { closes += 1; props.open = false; dirty = true; },
    ...options.props,
  };
  const fakeWindow = {
    location: {
      pathname: "/learn/course/lesson", search: "?note=example",
      origin: "https://openbound.example", href: "https://openbound.example/learn/course/lesson",
      assign(url) { redirects.push(url); },
    },
    sessionStorage: {
      getItem(key) { if (options.storageThrows) throw new Error("Storage disabled"); return storage.get(key) ?? null; },
      setItem(key, value) { if (options.storageThrows) throw new Error("Storage disabled"); storage.set(key, value); },
      removeItem(key) { if (options.storageThrows) throw new Error("Storage disabled"); storage.delete(key); },
    },
    setTimeout(callback, delay = 0) {
      const id = ++timerId;
      timers.set(id, { callback, due: now + Math.max(0, delay), frame: false });
      return id;
    },
    clearTimeout(id) { timers.delete(id); },
    setInterval(callback, delay) {
      const id = ++timerId;
      timers.set(id, { callback, due: now + delay, frame: false, interval: delay });
      return id;
    },
    clearInterval(id) { timers.delete(id); },
    requestAnimationFrame(callback) {
      const id = ++timerId;
      timers.set(id, { callback, due: now + 1, frame: true });
      return id;
    },
    cancelAnimationFrame(id) { timers.delete(id); },
  };
  class FakeDate extends Date {
    constructor(...args) { super(...(args.length ? args : [now])); }
    static now() { return now; }
  }
  function stateSlot(kind, initialize) {
    const index = hookIndex++;
    if (!hooks[index]) hooks[index] = { kind, value: initialize() };
    assert.equal(hooks[index].kind, kind, `Hook order changed at ${index}`);
    return [index, hooks[index]];
  }
  function registerEffect(kind, effect, dependencies) {
    const [, slot] = stateSlot(kind, () => undefined);
    if (!sameDependencies(slot.dependencies, dependencies)) {
      (kind === "layout" ? layoutEffects : effects).push({ slot, effect, dependencies });
    }
  }
  const react = {
    useState(initial) {
      const [index, slot] = stateSlot("state", () => typeof initial === "function" ? initial() : initial);
      return [slot.value, (next) => {
        if (!mounted) { stateAfterUnmount.push(index); return; }
        const value = typeof next === "function" ? next(slot.value) : next;
        if (!Object.is(value, slot.value)) { slot.value = value; dirty = true; }
      }];
    },
    useRef(initial) { return stateSlot("ref", () => ({ current: initial }))[1].value; },
    useId() { return stateSlot("id", () => `auth-test-${hookIndex}`)[1].value; },
    useEffect(effect, dependencies) { registerEffect("effect", effect, dependencies); },
    useLayoutEffect(effect, dependencies) { registerEffect("layout", effect, dependencies); },
    useCallback(callback, dependencies) {
      const [, slot] = stateSlot("callback", () => callback);
      if (!sameDependencies(slot.dependencies, dependencies)) {
        slot.value = callback; slot.dependencies = dependencies;
      }
      return slot.value;
    },
    useMemo(factory, dependencies) {
      const [, slot] = stateSlot("memo", () => undefined);
      if (!sameDependencies(slot.dependencies, dependencies)) {
        slot.value = factory(); slot.dependencies = dependencies;
      }
      return slot.value;
    },
  };
  const auth = {
    onAuthStateChange(callback) {
      subscriptionStarts += 1;
      subscribers.add(callback);
      return { data: { subscription: { unsubscribe() { subscribers.delete(callback); } } } };
    },
    signInWithOtp(args) {
      calls.push({ method: "send", args: structuredClone(args) });
      return options.send ? options.send(args) : Promise.resolve({ error: null, data: { user: null, session: null } });
    },
    verifyOtp(args) {
      calls.push({ method: "verify", args: structuredClone(args) });
      return options.verify ? options.verify(args) : Promise.resolve({ error: { code: "otp_expired" }, data: { user: null, session: null } });
    },
    signInWithOAuth(args) {
      calls.push({ method: "google", args: structuredClone(args) });
      return options.google ? options.google(args) : Promise.resolve({ error: null, data: { url: "https://supabase.example/auth/v1/authorize?provider=google" } });
    },
    signOut(args) {
      calls.push({ method: "signout", args: structuredClone(args) });
      return options.signout ? options.signout(args) : Promise.resolve({ error: null });
    },
    getSession() { return Promise.resolve({ data: { session: null }, error: null }); },
  };
  const supabase = { auth };
  const jsxRuntime = {
    jsx(type, nodeProps, key) { return { type, key, props: nodeProps ?? {} }; },
    jsxs(type, nodeProps, key) { return { type, key, props: nodeProps ?? {} }; },
    Fragment: "fragment",
  };
  const authOptions = {
    getEmailAuthOptions: () => ({ mode: options.mode ?? "otp", otpLength: options.codeLength ?? 6 }),
    getGoogleSignInAvailability: async () => options.googleAvailability
      ? options.googleAvailability() : options.googleAvailable ?? true,
    validateGoogleAuthorizationUrl: (url) => {
      try { return new URL(url).origin === "https://supabase.example" && new URL(url).pathname === "/auth/v1/authorize" ? url : null; }
      catch { return null; }
    },
  };
  const modules = {
    "react": react,
    "react/jsx-runtime": jsxRuntime,
    "@phosphor-icons/react": new Proxy({}, { get: (_, name) => `icon:${String(name)}` }),
    "next/link": { __esModule: true, default: "a" },
    "next/image": { default: "img" },
    "next/navigation": { useRouter: () => router },
    "@/components/auth/turnstile-challenge": { TurnstileChallenge: "turnstile" },
    "@/components/ui/use-accessible-dialog": {
      useAccessibleDialog() { return { backdropRef: react.useRef(null), dialogRef: react.useRef(null) }; },
    },
    "@/lib/auth/magic-link-request-gate": { createMagicLinkRequestGate },
    "@/lib/auth/return-path": { normalizeReturnPath },
    "@/lib/auth/post-sign-in-destination": { readPostSignInDestination: (userId) => options.destination
      ? options.destination(userId) : Promise.resolve("learner") },
    "@/lib/learning/local-learner-data": { hasPendingLocalLearnerData: () => false },
    "@/lib/site": { getTurnstileSiteKey: () => options.captcha ? "site-key" : null, getPublicOperatorConfig: () => options.operatorConfig ?? { isComplete: options.supportReady ?? true, contactEmail: options.supportReady === false ? null : "support@example.test" } },
    "@/lib/supabase/client": { createClient: () => options.clientUnavailable ? null : supabase },
    "@/lib/supabase/config": { getSupabasePublicConfig: () => ({ url: "https://supabase.example", publishableKey: "mock-public-key" }) },
  };
  const context = vm.createContext({
    Date: FakeDate, URL, Error,
    window: fakeWindow, document: fakeDocument,
    setTimeout: fakeWindow.setTimeout,
    clearTimeout: fakeWindow.clearTimeout,
    require(name) {
      if (name in modules) return modules[name];
      if (/auth-options$/.test(name)) return authOptions;
      throw new Error(`Unexpected AuthSheet import: ${name}`);
    },
  });
  function evaluateModule(compiled) {
    const exports = {};
    // Each CommonJS module needs its own lexical exports object: the pending
    // helper's exported cooldown constants must not become AuthSheet exports.
    vm.runInContext(`(function(exports, require) { ${compiled}\n})`, context)(exports, context.require);
    return exports;
  }
  modules["@/lib/auth/pending-magic-link"] = evaluateModule(compiledPending);
  const { AuthSheet } = evaluateModule(compiledSheet);

  function commitEffects(queue) {
    for (const { slot, effect, dependencies } of queue) {
      slot.cleanup?.();
      slot.dependencies = dependencies;
      slot.cleanup = effect();
    }
  }
  function render() {
    assert.ok(mounted, "Cannot render an unmounted sheet");
    dirty = false; hookIndex = 0; effects = []; layoutEffects = [];
    tree = AuthSheet(props);
    for (const ref of refs) ref.current = null;
    refs.clear();
    for (const element of elementsByKey.values()) element.isConnected = false;
    elementsByNode = new Map();
    function attach(node, parentElement, path) {
      if (!node || typeof node !== "object") return;
      const ref = node.props.ref;
      // React preserves native node identity across ordinary rerenders. A
      // focused email input must remain contained by the current dialog after
      // async provider availability inserts a new sibling button.
      const key = ref && typeof ref === "object" ? ref
        : node.props.id ?? node.props["aria-label"] ?? `${path}:${String(node.type)}`;
      let element = elementsByKey.get(key);
      if (!element) {
        element = {
          contains(candidate) {
            let current = candidate;
            while (current) {
              if (current === element) return true;
              current = current.parentElement;
            }
            return false;
          },
          focus() {
            if (!element.isConnected || element.disabled) return;
            fakeDocument.activeElement = element;
            focuses.push(element.focusName);
          },
        };
        elementsByKey.set(key, element);
      }
      Object.assign(element, {
        parentElement, isConnected: true, disabled: Boolean(node.props.disabled),
        focusName: node.props.id ?? node.props["aria-label"] ?? textContent(node),
      });
      elementsByNode.set(node, element);
      if (typeof ref === "function") ref(element);
      else if (ref) { ref.current = element; refs.add(ref); }
      const children = node.props.children;
      (Array.isArray(children) ? children.flat(Infinity) : [children])
        .forEach((child, index) => attach(child, element, `${path}.${index}`));
    }
    attach(tree, fakeDocument.body, "root");
    if (!fakeDocument.activeElement.isConnected) fakeDocument.activeElement = fakeDocument.body;
    commitEffects(layoutEffects);
    commitEffects(effects);
    return tree;
  }
  function flush() {
    for (let count = 0; dirty && count < 25; count += 1) render();
    assert.equal(dirty, false, "AuthSheet render/effect loop did not settle");
    return tree;
  }
  function advance(milliseconds, { framesOnly = false } = {}) {
    const until = now + milliseconds;
    for (let count = 0; count < 5000; count += 1) {
      const due = [...timers].filter(([, timer]) => timer.due <= until && (!framesOnly || timer.frame))
        .sort((left, right) => left[1].due - right[1].due)[0];
      if (!due) break;
      now = due[1].due;
      if (due[1].interval) due[1].due += due[1].interval;
      else timers.delete(due[0]);
      due[1].callback(now); flush();
    }
    now = until;
  }
  async function settle() { await nextTurn(); flush(); }
  function find(predicate) { return descendants(tree).find(predicate); }
  function button(pattern) {
    const result = find((node) => node.type === "button" && pattern.test(textContent(node)));
    assert.ok(result, `Button ${pattern} not found in: ${textContent(tree)}`);
    return result;
  }
  function input(kind = "email") {
    const result = find((node) => node.type === "input" &&
      (kind === "email" ? node.props.type === "email" : node.props.inputMode === "numeric"));
    assert.ok(result, `${kind} input not found in: ${textContent(tree)}`);
    return result;
  }
  function edit(kind, value, { commit = true } = {}) {
    input(kind).props.onChange({ target: { value } });
    if (commit) flush();
  }
  function form(kind = "email") {
    const field = input(kind);
    const result = find((node) => node.type === "form" && descendants(node).includes(field));
    assert.ok(result, `${kind} form not found`);
    return result;
  }
  function submit(kind = "email") { return form(kind).props.onSubmit({ preventDefault() {} }); }
  render(); flush();
  return {
    calls, storage, focuses, redirects, router, props, stateAfterUnmount,
    get text() { return textContent(tree); },
    get nodes() { return descendants(tree); },
    get now() { return now; },
    get closes() { return closes; },
    get subscriptionStarts() { return subscriptionStarts; },
    get subscriptions() { return subscribers.size; },
    get activeFocus() { return fakeDocument.activeElement.focusName ?? "body"; },
    focus(node) { assert.ok(elementsByNode.has(node), "Cannot focus a detached test node"); elementsByNode.get(node).focus(); },
    find, button, input, edit, form, submit, flush, advance, settle,
    rerender(nextProps = {}) { Object.assign(props, nextProps); dirty = true; flush(); },
    authEvent(event, session) { for (const callback of [...subscribers]) callback(event, session); },
    unmount() {
      mounted = false;
      for (const slot of hooks) slot.cleanup?.();
      for (const ref of refs) ref.current = null;
      for (const element of elementsByKey.values()) element.isConnected = false;
      fakeDocument.activeElement = fakeDocument.body;
      refs.clear(); tree = null;
    },
    close({ commit = true } = {}) {
      const close = find((node) => node.type === "button" && node.props["aria-label"] === "계정 창 닫기");
      assert.ok(close); close.props.onClick();
      if (commit) flush();
    },
  };
}

test("idle guest navigation leaves auth observation to the root until the sheet is used", async () => {
  const sheet = createHarness({ props: { open: false } });
  await sheet.settle();
  sheet.rerender();
  assert.equal(sheet.subscriptionStarts, 0);
  assert.equal(sheet.subscriptions, 0);
  sheet.rerender({ open: true });
  await sheet.settle();
  assert.equal(sheet.subscriptions, 1);
  sheet.close();
  sheet.rerender({ open: true });
  assert.equal(sheet.subscriptionStarts, 1);
  sheet.unmount();
  assert.equal(sheet.subscriptions, 0);
});

test("a closed sheet still observes pending email and existing account transitions", async () => {
  const first = createHarness({ mode: "magic_link" });
  await first.settle();
  first.edit("email", "learner@example.com");
  await first.submit();
  await first.settle();
  first.unmount();
  const pending = createHarness({
    mode: "magic_link", storage: [...first.storage], props: { open: false },
  });
  assert.equal(pending.subscriptions, 1);
  pending.authEvent("SIGNED_IN", { user: { id: "learner" } });
  await pending.settle();
  assert.equal(pending.storage.size, 0);
  pending.unmount();
  assert.equal(pending.subscriptions, 0);

  const signedIn = createHarness({ props: { open: false, viewer: { id: "learner", email: "learner@example.com" } } });
  await signedIn.settle();
  assert.equal(signedIn.subscriptions, 1);
  signedIn.unmount();
  assert.equal(signedIn.subscriptions, 0);
});

test("default learner sheet retains its ordinary copy and close-only guest button", async () => {
  const harness = createHarness();
  await harness.settle();
  assert.ok(harness.find((node) => node.type === "h2" && textContent(node) === "로그인"));
  assert.match(harness.text, /저장한 강의와 학습 기록을 다른 기기에서도 이어보세요/);
  assert.match(harness.text, /처음 로그인하면 학습 계정이 만들어집니다/);
  assert.equal(harness.find((node) => node.type === "a" && textContent(node) === "학습 화면으로 돌아가기"), undefined);
  harness.button(/로그인 없이 계속 학습하기/).props.onClick();
  harness.flush();
  assert.equal(harness.closes, 1);
  assert.deepEqual(harness.calls, []);
  assert.deepEqual(harness.router.replacements, []);
});

test("unconfigured learner sheet offers the same guest exit without suggesting signup is available", async () => {
  const harness = createHarness({ props: { configured: false } });
  await harness.settle();
  assert.match(harness.text, /로그인 연결 준비 중/);
  assert.doesNotMatch(harness.text, /처음 로그인하면 학습 계정이 만들어집니다/);
  harness.button(/로그인 없이 계속 학습하기/).props.onClick();
  harness.flush();
  assert.equal(harness.closes, 1);
  assert.deepEqual(harness.calls, []);
});

test("admin sheet explains its purpose and provides a real home link that closes the dialog", async () => {
  const harness = createHarness({ props: { purpose: "admin" } });
  await harness.settle();
  assert.ok(harness.find((node) => node.type === "h2" && textContent(node) === "관리자 로그인"));
  assert.match(harness.text, /승인된 관리자 계정으로 로그인하세요\. 로그인만으로 관리자 권한이 부여되지는 않습니다\./);
  assert.doesNotMatch(harness.text, /저장한 강의와 학습 기록|처음 로그인하면 학습 계정|로그인 없이 계속 학습하기/);
  const exit = harness.find((node) => node.type === "a" && textContent(node) === "학습 화면으로 돌아가기");
  assert.ok(exit);
  assert.equal(exit.props.href, "/");
  exit.props.onClick();
  harness.flush();
  assert.equal(harness.closes, 1);
  assert.deepEqual(harness.calls, []);
  assert.deepEqual(harness.router.replacements, []);
});

test("changing presentation purpose alone cannot initiate authentication or admin navigation", async () => {
  const checkedIds = [];
  const harness = createHarness({ destination: async (id) => { checkedIds.push(id); return "admin"; } });
  await harness.settle();
  harness.rerender({ purpose: "admin" });
  await harness.settle();
  harness.advance(0);
  assert.match(harness.text, /관리자 로그인/);
  assert.deepEqual(harness.calls, []);
  assert.deepEqual(checkedIds, []);
  assert.deepEqual(harness.router.replacements, []);
  assert.equal(harness.router.refreshes, 0);
  assert.equal(harness.closes, 0);
});

test("admin magic-link copy discusses permission checks without changing delivery or account options", async () => {
  const requests = [];
  for (const purpose of ["learning", "admin"]) {
    const harness = createHarness({ mode: "magic_link", props: { purpose } });
    await harness.settle();
    harness.edit("email", "operator@example.com");
    await harness.submit();
    await harness.settle();
    requests.push(harness.calls.find((call) => call.method === "send").args);
    assert.match(harness.text, /최근 받은 링크를 이 브라우저에서 열어주세요/);
    if (purpose === "admin") {
      assert.match(harness.text, /로그인 후 관리자 권한을 다시 확인합니다/);
      assert.doesNotMatch(harness.text, /이 기기의 학습 기록을 계정에 연결하려면|처음 로그인하면 학습 계정/);
    } else {
      assert.match(harness.text, /이 기기의 학습 기록을 계정에 연결하려면/);
    }
    assert.deepEqual(harness.router.replacements, []);
  }
  assert.deepEqual(requests[0], requests[1]);
  assert.equal(requests[1].options.shouldCreateUser, true, "Purpose is presentation only, not a change to sign-up policy");
});

test("admin presentation still defers a verified learner's destination to the server", async () => {
  const checkedIds = [];
  const session = { user: { id: "ordinary-learner" }, access_token: "mock-token" };
  const harness = await sentCodeHarness({
    props: { purpose: "admin" },
    verify: async () => ({ error: null, data: { session } }),
    destination: async (id) => { checkedIds.push(id); return "learner"; },
  });
  harness.edit("code", "000123");
  await harness.submit("code");
  await harness.settle(); harness.advance(0); await harness.settle();
  assert.deepEqual(checkedIds, ["ordinary-learner"]);
  assert.deepEqual(harness.router.replacements, []);
  assert.equal(harness.router.refreshes, 1);
  assert.equal(harness.closes, 1);
});

test("verified inline OTP can route an administrator through the server hint", async () => {
  const checkedIds = [];
  const session = { user: { id: "operator-a" }, access_token: "mock-token" };
  const harness = await sentCodeHarness({
    verify: async () => ({ error: null, data: { session } }),
    destination: async (id) => { checkedIds.push(id); return "admin"; },
  });
  harness.edit("code", "000123"); await harness.submit("code");
  await harness.settle(); harness.advance(0); await harness.settle();
  assert.deepEqual(checkedIds, ["operator-a"]);
  assert.deepEqual(harness.router.replacements, ["/admin"]);
  assert.equal(harness.closes, 1);
  assert.equal(harness.router.refreshes, 1);
});

for (const transition of ["signed-out", "different-user", "unmount"]) {
  test(`late standalone admin hint cannot navigate after ${transition}`, async () => {
    const pending = deferred();
    const harness = createHarness({ destination: () => pending.promise });
    harness.authEvent("SIGNED_IN", { user: { id: "operator-a" } });
    harness.advance(0); await harness.settle();
    if (transition === "signed-out") harness.authEvent("SIGNED_OUT", null);
    else if (transition === "different-user") harness.authEvent("SIGNED_IN", { user: { id: "learner-b" } });
    else harness.unmount();
    pending.resolve("admin"); await harness.settle();
    assert.deepEqual(harness.router.replacements, []);
    assert.deepEqual(harness.stateAfterUnmount, []);
  });
}

test("actual email submit serializes duplicate handlers before a React commit", async () => {
  const pending = deferred();
  const harness = createHarness({ send: () => pending.promise });
  await harness.settle();
  harness.edit("email", " learner@example.com ");
  const form = harness.form();
  const first = form.props.onSubmit({ preventDefault() {} });
  await form.props.onSubmit({ preventDefault() {} });
  assert.equal(harness.calls.filter((call) => call.method === "send").length, 1);
  assert.equal(harness.calls[0].args.email, "learner@example.com");
  pending.resolve({ error: null, data: { user: null, session: null } });
  await first; await harness.settle();
  assert.equal(harness.storage.size, 1);
  assert.doesNotMatch([...harness.storage.values()].join(""), /learner@example.com/);
});

test("actual email request survives close/reopen without a duplicate send", async () => {
  const pending = deferred();
  const harness = createHarness({ send: () => pending.promise });
  await harness.settle();
  harness.edit("email", "learner@example.com");
  const first = harness.submit();
  harness.close(); harness.rerender({ open: true });
  await harness.submit();
  assert.equal(harness.calls.filter((call) => call.method === "send").length, 1);
  pending.resolve({ error: null });
  await first; await harness.settle();
  assert.match(harness.text, /learner@example.com/);
});

for (const completion of ["success", "error", "throw"]) {
  test(`actual email ${completion} completion cannot update an unmounted sheet`, async () => {
    const pending = deferred();
    const harness = createHarness({ send: () => pending.promise });
    await harness.settle(); harness.edit("email", "learner@example.com");
    const request = harness.submit();
    harness.unmount();
    if (completion === "throw") pending.reject(new Error("Disconnected"));
    else pending.resolve({ error: completion === "error" ? { message: "Failed" } : null });
    await request;
    assert.deepEqual(harness.stateAfterUnmount, []);
    assert.equal(harness.storage.size, 0);
  });
}

test("actual email send failure releases the shared lock and allows a retry", async () => {
  let attempt = 0;
  const harness = createHarness({ send: async () => {
    if (attempt++ === 0) throw new Error("Disconnected");
    return { error: null };
  } });
  await harness.settle(); harness.edit("email", "learner@example.com");
  await harness.submit(); await harness.settle();
  assert.match(harness.text, /못했|다시 시도/);
  await harness.submit(); await harness.settle();
  assert.equal(harness.calls.filter((call) => call.method === "send").length, 2);
  assert.equal(harness.storage.size, 1);
});

async function sentCodeHarness(options = {}) {
  const harness = createHarness(options);
  await harness.settle();
  harness.edit("email", "learner@example.com");
  await harness.submit(); await harness.settle();
  harness.input("code");
  return harness;
}

test("OTP send keeps a same-tab close/reopen attempt but never persists email or code", async () => {
  const harness = await sentCodeHarness();
  harness.edit("code", "000123");
  harness.close(); harness.rerender({ open: true });
  assert.match(harness.text, /learner@example.com/);
  assert.equal(harness.calls.filter((call) => call.method === "send").length, 1);
  assert.doesNotMatch([...harness.storage.values()].join(""), /learner@example.com|000123/);
});

test("OTP verification preserves a leading zero and uses the sent email", async () => {
  const pending = deferred();
  const harness = await sentCodeHarness({ verify: () => pending.promise });
  harness.edit("code", "000123");
  const form = harness.form("code");
  const first = form.props.onSubmit({ preventDefault() {} });
  await form.props.onSubmit({ preventDefault() {} });
  assert.deepEqual(harness.calls.filter((call) => call.method === "verify"), [{
    method: "verify", args: { email: "learner@example.com", token: "000123", type: "email" },
  }]);
  pending.resolve({ error: { code: "otp_expired" }, data: { session: null } });
  await first; await harness.settle();
  assert.equal(harness.input("code").props.value, "000123");
});

for (const code of ["", "12345", "1234567", "12ab34", "１２３４５６"]) {
  test(`invalid OTP ${JSON.stringify(code)} makes no verification request`, async () => {
    const harness = await sentCodeHarness();
    harness.edit("code", code);
    await harness.submit("code"); await harness.settle();
    assert.equal(harness.calls.filter((call) => call.method === "verify").length, 0);
  });
}

for (const failure of ["error", "throw", "empty-session"]) {
  test(`OTP ${failure} is not reported as a successful login and releases the lock`, async () => {
    let attempt = 0;
    const harness = await sentCodeHarness({ verify: async () => {
      attempt += 1;
      if (failure === "throw") throw new Error("Disconnected");
      return { error: failure === "error" ? { code: "otp_expired" } : null, data: { user: null, session: null } };
    } });
    harness.edit("code", "000123");
    await harness.submit("code"); await harness.settle();
    assert.equal(harness.closes, 0);
    assert.equal(harness.props.open, true);
    assert.ok(harness.find((node) => node.props.role === "alert"));
    assert.equal(harness.input("code").props.value, "000123");
    await harness.submit("code"); await harness.settle();
    assert.equal(attempt, 2);
  });
}

for (const ordering of ["event-first", "response-first"]) {
  test(`OTP login completion is idempotent with ${ordering}`, async () => {
    const pending = deferred();
    const harness = await sentCodeHarness({ verify: () => pending.promise });
    harness.edit("code", "000123");
    const request = harness.submit("code");
    const session = { user: { id: "learner-a", email: "learner@example.com" }, access_token: "mock-token" };
    if (ordering === "event-first") harness.authEvent("SIGNED_IN", session);
    pending.resolve({ error: null, data: { session, user: session.user } });
    await request; await harness.settle();
    if (ordering === "response-first") harness.authEvent("SIGNED_IN", session);
    harness.advance(0); await harness.settle();
    harness.authEvent("SIGNED_IN", session);
    harness.authEvent("TOKEN_REFRESHED", session);
    harness.advance(0); await harness.settle();
    assert.equal(harness.storage.size, 0);
    assert.equal(harness.closes, 1);
    assert.equal(harness.props.open, false);
    assert.equal(harness.router.refreshes, 1);
  });
}

test("changing the OTP email binds the next successful attempt to the new recipient", async () => {
  const harness = await sentCodeHarness();
  const change = harness.button(/이메일.*(수정|변경|바꾸|다시)|다른 이메일/);
  change.props.onClick(); harness.flush();
  harness.advance(1, { framesOnly: true });
  harness.edit("email", "second@example.com");
  harness.advance(60_000);
  await harness.submit(); await harness.settle();
  harness.edit("code", "000123");
  await harness.submit("code"); await harness.settle();
  const verification = harness.calls.find((call) => call.method === "verify");
  assert.equal(verification.args.email, "second@example.com");
});

test("OTP resend cannot run before cooldown, including calls to a disabled handler", async () => {
  const harness = await sentCodeHarness();
  const resend = harness.button(/다시 보내|재전송|새 코드|다시 받/);
  assert.equal(resend.props.disabled, true);
  await resend.props.onClick(); await harness.settle();
  assert.equal(harness.calls.filter((call) => call.method === "send").length, 1);
});

test("failed OTP resend preserves the original attempt and code form", async () => {
  let sends = 0;
  const harness = await sentCodeHarness({ send: async () => {
    sends += 1;
    return { error: sends > 1 ? { code: "over_email_send_rate_limit" } : null };
  } });
  const originalStored = [...harness.storage];
  harness.edit("code", "000123");
  harness.advance(60_000);
  await harness.button(/다시 보내|재전송|새 코드|다시 받/).props.onClick();
  await harness.settle();
  assert.equal(sends, 2);
  assert.deepEqual([...harness.storage], originalStored);
  assert.match(harness.text, /learner@example.com/);
  assert.equal(harness.input("code").props.value, "000123");
  assert.ok(harness.find((node) => node.props.role === "alert"));
});

test("full reload requires the email again while keeping the prior send cooldown", async () => {
  const previous = await sentCodeHarness();
  const harness = createHarness({ storage: [...previous.storage] });
  await harness.settle();
  assert.equal(harness.input("email").props.value, "");
  harness.edit("email", "learner@example.com");
  await harness.submit(); await harness.settle();
  assert.equal(harness.calls.filter((call) => call.method === "send").length, 0);
  harness.advance(60_000);
  await harness.submit(); await harness.settle();
  assert.equal(harness.calls.filter((call) => call.method === "send").length, 1);
});

test("Google URL creation is serialized and uses an explicit safe callback", async () => {
  const pending = deferred();
  const harness = createHarness({ google: () => pending.promise });
  await harness.settle();
  const google = harness.button(/Google/);
  google.props.onClick(); google.props.onClick();
  await harness.settle();
  const requests = harness.calls.filter((call) => call.method === "google");
  assert.equal(requests.length, 1);
  assert.equal(requests[0].args.provider, "google");
  assert.equal(requests[0].args.options.skipBrowserRedirect, true);
  const callback = new URL(requests[0].args.options.redirectTo);
  assert.equal(callback.origin, "https://openbound.example");
  assert.equal(callback.pathname, "/auth/callback");
  assert.equal(callback.searchParams.get("next"), "/learn/course/lesson?note=example");
  pending.resolve({ error: null, data: { url: "https://supabase.example/auth/v1/authorize?provider=google" } });
  await harness.settle();
  assert.deepEqual(harness.redirects, ["https://supabase.example/auth/v1/authorize?provider=google"]);
});

for (const transition of ["close-before-commit", "close-reopen", "identity", "unmount"]) {
  test(`Google late authorization URL cannot redirect after ${transition}`, async () => {
    const pending = deferred();
    const harness = createHarness({ google: () => pending.promise });
    await harness.settle(); harness.button(/Google/).props.onClick();
    if (transition === "unmount") harness.unmount();
    else if (transition === "identity") harness.authEvent("SIGNED_IN", { user: { id: "another-account" } });
    else {
      harness.close({ commit: transition !== "close-before-commit" });
      if (transition === "close-reopen") harness.rerender({ open: true });
    }
    pending.resolve({ error: null, data: { url: "https://supabase.example/auth/v1/authorize?provider=google" } });
    if (transition === "unmount") await nextTurn();
    else await harness.settle();
    assert.deepEqual(harness.redirects, []);
    assert.deepEqual(harness.stateAfterUnmount, []);
  });
}

test("an untrusted Google authorization URL never navigates", async () => {
  const harness = createHarness({ google: async () => ({ error: null, data: { url: "https://evil.example/auth/v1/authorize" } }) });
  await harness.settle(); harness.button(/Google/).props.onClick(); await harness.settle();
  assert.deepEqual(harness.redirects, []);
  assert.ok(harness.find((node) => node.props.role === "alert"));
});

test("Google and email cannot be started concurrently through captured handlers", async () => {
  const pending = deferred();
  const harness = createHarness({ google: () => pending.promise });
  await harness.settle(); harness.edit("email", "learner@example.com");
  const email = harness.form();
  harness.button(/Google/).props.onClick();
  await email.props.onSubmit({ preventDefault() {} });
  assert.deepEqual(harness.calls.map((call) => call.method), ["google"]);
  pending.resolve({ error: { message: "Provider unavailable" }, data: { url: null } });
  await harness.settle();
  await harness.submit(); await harness.settle();
  assert.deepEqual(harness.calls.map((call) => call.method), ["google", "send"]);
});

test("sign-out exceptions preserve the account and release the shared lock", async () => {
  let attempts = 0;
  const harness = createHarness({
    props: { viewer: { id: "learner-a", email: "learner@example.com", displayName: "Learner" } },
    signout: async () => { attempts += 1; throw new Error("Disconnected"); },
  });
  await harness.settle(); harness.advance(1, { framesOnly: true });
  harness.button(/이 브라우저에서 로그아웃/).props.onClick(); harness.flush();
  const confirm = harness.button(/^로그아웃$/);
  confirm.props.onClick(); confirm.props.onClick();
  await harness.settle();
  assert.equal(attempts, 1);
  assert.equal(harness.props.open, true);
  assert.equal(harness.closes, 0);
  assert.ok(harness.find((node) => node.props.role === "alert"));
  harness.button(/^로그아웃$/).props.onClick(); await harness.settle();
  assert.equal(attempts, 2);
});

for (const transition of ["auth-event", "viewer-props"]) {
  for (const completion of ["success", "error", "throw"]) {
    test(`a new viewer suppresses an old email ${completion} via ${transition}`, async () => {
      const pending = deferred();
      const harness = createHarness({ send: () => pending.promise });
      await harness.settle(); harness.edit("email", "old-recipient@example.com");
      const request = harness.submit();
      if (transition === "auth-event") harness.authEvent("SIGNED_IN", { user: { id: "new-viewer" } });
      else {
        harness.rerender({ viewer: { id: "new-viewer", email: "new@example.com", displayName: "New viewer" } });
        harness.advance(1, { framesOnly: true });
      }
      if (completion === "throw") pending.reject(new Error("Old request failed"));
      else pending.resolve({ error: completion === "error" ? { message: "Old request failed" } : null });
      await request; await harness.settle();
      assert.equal(harness.storage.size, 0);
      assert.ok(!harness.find((node) => node.props.role === "alert"));
      assert.doesNotMatch(harness.text, /old-recipient@example.com.*로 보냈/);
      if (transition === "auth-event") {
        harness.advance(0); await harness.settle();
        assert.equal(harness.closes, 1);
        assert.equal(harness.router.refreshes, 1);
      } else {
        assert.match(harness.text, /new@example.com/);
        assert.equal(harness.closes, 0);
      }
    });
  }
}

test("email send also blocks a captured Google handler before the next commit", async () => {
  const pending = deferred();
  const harness = createHarness({ send: () => pending.promise });
  await harness.settle(); harness.edit("email", "learner@example.com");
  const google = harness.button(/Google/);
  const request = harness.submit();
  google.props.onClick();
  assert.deepEqual(harness.calls.map((call) => call.method), ["send"]);
  pending.resolve({ error: null }); await request; await harness.settle();
});

test("OTP resend success replaces the timestamp, clears code, and re-locks its cooldown", async () => {
  const harness = await sentCodeHarness();
  const previous = [...harness.storage.values()][0];
  harness.edit("code", "000123"); harness.advance(60_000);
  const resend = harness.button(/다시 보내|재전송/);
  resend.props.onClick(); resend.props.onClick();
  await harness.settle();
  assert.equal(harness.calls.filter((call) => call.method === "send").length, 2);
  assert.notEqual([...harness.storage.values()][0], previous);
  assert.equal(harness.input("code").props.value, "");
  assert.equal(harness.button(/다시 보내|재전송/).props.disabled, true);
});

test("close-before-commit blocks an already captured email submit handler", async () => {
  const harness = createHarness();
  await harness.settle(); harness.edit("email", "learner@example.com");
  const email = harness.form();
  harness.close({ commit: false });
  await email.props.onSubmit({ preventDefault() {} });
  assert.deepEqual(harness.calls, []);
});

test("a dismissed OTP verification can finish authentication without reopening the sheet", async () => {
  const pending = deferred();
  const harness = await sentCodeHarness({ verify: () => pending.promise });
  harness.edit("code", "000123"); const request = harness.submit("code");
  harness.close();
  const session = { user: { id: "learner-a" }, access_token: "mock-token" };
  harness.authEvent("SIGNED_IN", session);
  pending.resolve({ error: null, data: { session } });
  await request; await harness.settle(); harness.advance(0); await harness.settle();
  assert.equal(harness.props.open, false);
  assert.equal(harness.storage.size, 0);
  assert.equal(harness.router.refreshes, 1);
});

for (const availability of [false, null]) {
  test(`Google availability ${availability} keeps email fallback usable`, async () => {
    const harness = createHarness({ googleAvailability: async () => availability });
    await harness.settle();
    assert.ok(!harness.find((node) => node.type === "button" && /Google/.test(textContent(node))));
    harness.edit("email", "learner@example.com");
    await harness.submit(); await harness.settle();
    assert.equal(harness.calls.filter((call) => call.method === "send").length, 1);
  });
}

test("expired CAPTCHA blocks the actual email handler until a fresh challenge", async () => {
  const harness = createHarness({ captcha: true });
  await harness.settle(); harness.edit("email", "learner@example.com");
  await harness.submit(); assert.deepEqual(harness.calls, []);
  harness.find((node) => node.type === "turnstile").props.onToken("mock-captcha");
  harness.flush(); await harness.submit(); await harness.settle();
  assert.equal(harness.calls[0].args.options.captchaToken, "mock-captcha");
  harness.advance(60_000);
  await harness.button(/다시 보내|재전송/).props.onClick(); await harness.settle();
  assert.equal(harness.calls.filter((call) => call.method === "send").length, 1);
});

test("production focus effects focus the code stage and the email-edit return", async () => {
  const harness = await sentCodeHarness();
  harness.advance(1, { framesOnly: true });
  assert.equal(harness.focuses.at(-1), "auth-code");
  harness.button(/이메일 수정/).props.onClick(); harness.flush();
  harness.advance(1, { framesOnly: true });
  assert.equal(harness.focuses.at(-1), "auth-email");
});

for (const transition of ["close-reopen", "identity", "unmount"]) {
  for (const completion of ["success", "error", "throw"]) {
    test(`late sign-out ${completion} cannot alter the UI after ${transition}`, async () => {
      const pending = deferred();
      const harness = createHarness({
        props: { viewer: { id: "learner-a", email: "learner@example.com", displayName: "Learner" } },
        signout: () => pending.promise,
      });
      await harness.settle(); harness.advance(1, { framesOnly: true });
      harness.button(/이 브라우저에서 로그아웃/).props.onClick(); harness.flush();
      harness.button(/^로그아웃$/).props.onClick();
      if (transition === "unmount") harness.unmount();
      else if (transition === "identity") {
        harness.authEvent("SIGNED_IN", { user: { id: "learner-b" } });
        harness.rerender({ viewer: { id: "learner-b", email: "second@example.com", displayName: "Second learner" } });
        harness.advance(1, { framesOnly: true });
      } else { harness.close(); harness.rerender({ open: true }); }
      const before = { closes: harness.closes, refreshes: harness.router.refreshes, text: harness.text };
      if (completion === "throw") pending.reject(new Error("Old sign-out failed"));
      else pending.resolve({ error: completion === "error" ? { message: "Old sign-out failed" } : null });
      await nextTurn();
      if (transition !== "unmount") harness.flush();
      assert.equal(harness.closes, before.closes);
      assert.equal(harness.router.refreshes, before.refreshes);
      assert.ok(!harness.find((node) => node.props.role === "alert"));
      assert.deepEqual(harness.stateAfterUnmount, []);
      if (transition === "close-reopen") {
        assert.equal(harness.props.open, true);
        assert.equal(harness.text, before.text);
      }
    });
  }
}

test("a captured previous account sign-out handler cannot sign out the next identity", async () => {
  const harness = createHarness({
    props: { viewer: { id: "learner-a", email: "learner@example.com", displayName: "Learner" } },
  });
  await harness.settle(); harness.advance(1, { framesOnly: true });
  harness.button(/이 브라우저에서 로그아웃/).props.onClick(); harness.flush();
  const previousConfirmation = harness.button(/^로그아웃$/);
  harness.authEvent("SIGNED_IN", { user: { id: "learner-b" } });
  previousConfirmation.props.onClick();
  await harness.settle();
  assert.equal(harness.calls.filter((call) => call.method === "signout").length, 0);
});

test("blocked session storage still allows an in-memory OTP attempt", async () => {
  const harness = await sentCodeHarness({ storageThrows: true });
  harness.edit("code", "000123");
  await harness.submit("code"); await harness.settle();
  assert.equal(harness.storage.size, 0);
  assert.equal(harness.calls.find((call) => call.method === "verify").args.email, "learner@example.com");
});

for (const length of [8, 10]) {
  test(`OTP respects the configured ${length}-digit length without numeric coercion`, async () => {
    const harness = await sentCodeHarness({ codeLength: length });
    harness.edit("code", "000123");
    await harness.submit("code"); await harness.settle();
    assert.equal(harness.calls.filter((call) => call.method === "verify").length, 0);
    const token = `0${"1".repeat(length - 1)}`;
    harness.edit("code", token);
    await harness.submit("code"); await harness.settle();
    assert.equal(harness.calls.find((call) => call.method === "verify").args.token, token);
  });
}

test("the non-OTP rollout mode still renders and persists a magic-link flow", async () => {
  const harness = createHarness({ mode: "magic_link" });
  await harness.settle(); harness.edit("email", "learner@example.com");
  await harness.submit(); await harness.settle();
  assert.match(harness.text, /최근 받은 링크/);
  assert.ok(!harness.find((node) => node.type === "input" && node.props.inputMode === "numeric"));
  assert.equal(harness.storage.size, 1);
  const restored = createHarness({ mode: "magic_link", storage: [...harness.storage] });
  await restored.settle();
  assert.match(restored.text, /최근.*링크/);
  assert.doesNotMatch(restored.text, /learner@example.com/);
});

test("Google availability arriving after unmount cannot update a disposed sheet", async () => {
  const pending = deferred();
  const harness = createHarness({ googleAvailability: () => pending.promise });
  harness.unmount(); pending.resolve(true); await nextTurn();
  assert.deepEqual(harness.stateAfterUnmount, []);
});

test("unconfigured operator support is disclosed without changing the sign-in flow",async()=>{
  const prelaunch=createHarness({supportReady:false}); await prelaunch.settle();
  assert.match(prelaunch.text,/공식 지원 창구는 아직 열리지 않았습니다/);
  assert.match(prelaunch.text,/계정을 만들지 않고도 학습/);
  assert.ok(prelaunch.find(node=>node.type==="button" && /인증코드 받기|로그인 링크 받기/.test(textContent(node))));
  const ready=createHarness({supportReady:true}); await ready.settle();
  assert.doesNotMatch(ready.text,/공식 지원 창구는 아직/);
  const admin=createHarness({supportReady:false,props:{purpose:"admin"}}); await admin.settle();
  assert.doesNotMatch(admin.text,/공식 지원 창구는 아직/);
});

test("prelaunch disclosure distinguishes a missing operator identity from an unavailable support channel",async()=>{
  for(const operatorName of [null,"Test operator"]){
    for(const contactEmail of [null,"support@example.test"]){
      const harness=createHarness({operatorConfig:{operatorName,contactEmail,isComplete:Boolean(operatorName&&contactEmail)}}); await harness.settle();
      assert.equal(/공식 지원 창구는 아직 열리지/.test(harness.text),!contactEmail);
      assert.equal(/운영 주체 정보는 아직 공개되지/.test(harness.text),Boolean(contactEmail&&!operatorName));
      assert.equal(/공개 전 준비 단계/.test(harness.text),!(operatorName&&contactEmail));
    }
  }
});

for (const control of ["email", "close"]) {
  for (const timing of ["before-availability", "after-availability-before-frame"]) {
    test(`late Google availability preserves ${control} focus chosen ${timing}`, async () => {
      const pending = deferred();
      const harness = createHarness({ googleAvailability: () => pending.promise });
      await harness.settle(); harness.advance(1, { framesOnly: true });
      const focusControl = () => harness.focus(control === "email" ? harness.input("email")
        : harness.find((node) => node.props["aria-label"] === "계정 창 닫기"));
      if (timing === "before-availability") focusControl();
      pending.resolve(true); await harness.settle();
      if (timing === "after-availability-before-frame") focusControl();
      const expected = control === "email" ? "auth-email" : "계정 창 닫기";
      assert.equal(harness.activeFocus, expected);
      const before = [...harness.focuses];
      harness.advance(1, { framesOnly: true });
      assert.equal(harness.activeFocus, expected);
      assert.deepEqual(harness.focuses, before);
    });
  }
}

test("late Google availability may advance initial heading focus when no control was chosen", async () => {
  const pending = deferred();
  const harness = createHarness({ googleAvailability: () => pending.promise });
  await harness.settle(); harness.advance(1, { framesOnly: true });
  assert.notEqual(harness.activeFocus, "auth-email");
  pending.resolve(true); await harness.settle();
  harness.advance(1, { framesOnly: true });
  assert.equal(harness.activeFocus, "Google로 계속하기");
});

test("a new OTP sent phase still focuses its code input from another dialog control", async () => {
  const pending = deferred();
  const harness = createHarness({ send: () => pending.promise });
  await harness.settle(); harness.edit("email", "learner@example.com");
  harness.focus(harness.find((node) => node.props["aria-label"] === "계정 창 닫기"));
  const request = harness.submit();
  pending.resolve({ error: null }); await request; await harness.settle();
  harness.advance(1, { framesOnly: true });
  assert.equal(harness.activeFocus, "auth-code");
});
