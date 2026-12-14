import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import test from "node:test";
import ts from "typescript";
import { createMagicLinkRequestGate } from "../src/lib/auth/magic-link-request-gate.ts";
import { getMagicLinkResendDelay } from "../src/lib/auth/pending-magic-link.ts";

const source = readFileSync(new URL("../src/components/account/account-data-controls.tsx", import.meta.url), "utf8");
const compiled = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
}).outputText;

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((ok, fail) => { resolve = ok; reject = fail; });
  return { promise, resolve, reject };
}

function createHarness({ mode = "otp", otpLength = 6, configured = true, exportFetch, inspectDevice } = {}) {
  const calls = { sends: [], verifications: [], fetches: [], downloads: [], refreshes: 0, storage: 0, stateAfterUnmount: 0 };
  const hooks = [];
  const timers = new Map();
  let clock = 1_000_000;
  let hookIndex = 0;
  let timerId = 0;
  let tree;
  let active = true;
  let effects = [];
  let authCallback;
  let currentUser = { id: "account-a", email: "a@example.test" };
  let getUserOperation = async () => ({ data: { user: currentUser }, error: null });
  let sendOperation = async () => ({ error: null });
  let verifyOperation = async () => ({ data: { user: currentUser, session: { user: currentUser } }, error: null });
  const react = {
    useState(initial) {
      const index = hookIndex++;
      hooks[index] ??= { value: typeof initial === "function" ? initial() : initial };
      return [hooks[index].value, (value) => {
        if (!active) calls.stateAfterUnmount += 1;
        hooks[index].value = typeof value === "function" ? value(hooks[index].value) : value;
      }];
    },
    useRef(initial) {
      const index = hookIndex++;
      hooks[index] ??= { current: initial };
      return hooks[index];
    },
    useCallback(callback, dependencies) {
      const index = hookIndex++;
      const previous = hooks[index];
      if (!previous || dependencies.length !== previous.dependencies.length ||
        dependencies.some((dep, i) => !Object.is(dep, previous.dependencies[i]))) {
        hooks[index] = { callback, dependencies };
      }
      return hooks[index].callback;
    },
    useEffect(effect, dependencies) {
      const index = hookIndex++;
      const previous = hooks[index];
      if (previous && dependencies.every((dependency, i) => Object.is(dependency, previous.dependencies[i]))) return;
      previous?.cleanup?.();
      hooks[index] = { dependencies };
      effects.push(() => { hooks[index].cleanup = effect(); });
    },
  };
  const supabase = { auth: {
    async getUser() { return getUserOperation(); },
    async signInWithOtp(options) { calls.sends.push(JSON.parse(JSON.stringify(options))); return sendOperation(); },
    async verifyOtp(options) { calls.verifications.push(JSON.parse(JSON.stringify(options))); return verifyOperation(); },
    onAuthStateChange(callback) {
      authCallback = callback;
      return { data: { subscription: { unsubscribe() { authCallback = undefined; } } } };
    },
  } };
  const jsx = (type, props) => ({ type, props });
  const exports = {};
  const modules = {
    react,
    "react/jsx-runtime": { jsx, jsxs: jsx },
    "next/navigation": { useRouter: () => ({ refresh() { calls.refreshes += 1; } }) },
    "@phosphor-icons/react": { DownloadSimple: "download-icon", EnvelopeSimple: "email-icon", Trash: "trash-icon", Warning: "warning-icon" },
    "@/components/auth/turnstile-challenge": { TurnstileChallenge: "turnstile" },
    "@/lib/auth/auth-options": { getEmailAuthOptions: () => ({ mode, otpLength }) },
    "@/lib/auth/magic-link-request-gate": { createMagicLinkRequestGate },
    "@/lib/auth/pending-magic-link": { getMagicLinkResendDelay: (attempt) => getMagicLinkResendDelay(attempt, clock) },
    "@/lib/site": { getTurnstileSiteKey: () => null },
    "@/lib/supabase/client": { createClient: () => configured ? supabase : null },
    "@/lib/learning/local-learner-data": {
      inspectAccountLearnerDeviceData: inspectDevice ?? (() => ({ kind: "empty" })),
      isCurrentOwnedLearnerDeviceSnapshot: () => false,
      discardOwnedLearnerDeviceData: () => { throw new Error("Reauthentication must not delete device records"); },
    },
    "@/lib/learning/volatile-note-drafts": { clearDeletedAccountVolatileDrafts() { throw new Error("Reauthentication must not delete memory drafts"); } },
  };
  class TestDate extends Date { static now() { return clock; } }
  const context = vm.createContext({
    exports, URL, Blob, AbortController, Date: TestDate,
    document: { createElement: () => ({ click() { calls.downloads.push(this.download); }, remove() {} }), body: { append() {} } },
    crypto: { randomUUID: () => "018f47a2-6d62-7bb5-9b36-7fcacaa301bf" },
    window: {
      location: { origin: "https://openbound.example" },
      setTimeout(callback, delay) { timers.set(++timerId, { callback, time: clock + delay }); return timerId; },
      clearTimeout(id) { timers.delete(id); },
      requestAnimationFrame(callback) { callback(); return 0; },
      cancelAnimationFrame() {},
      get sessionStorage() { calls.storage += 1; throw new Error("No email or code persistence"); },
      get localStorage() { calls.storage += 1; throw new Error("No email or code persistence"); },
    },
    async fetch(path, options) {
      calls.fetches.push(path);
      assert.equal(path, "/api/account/export", "No automatic account deletion is allowed");
      if (exportFetch) return exportFetch(options);
      return { ok: false, async json() { return { code: "recent_authentication_required" }; } };
    },
    require(name) { assert.ok(name in modules, `Unexpected import: ${name}`); return modules[name]; },
  });
  vm.runInContext(compiled, context);
  function render() {
    hookIndex = 0;
    tree = exports.AccountDataControls({ viewerId: "account-a" });
    const pendingEffects = effects;
    effects = [];
    pendingEffects.forEach((effect) => effect());
    return tree;
  }
  function descendants(node) {
    if (Array.isArray(node)) return node.flatMap((child) => descendants(child));
    if (!node || typeof node !== "object") return [];
    return [node, ...descendants(node.props?.children)];
  }
  function content(node) {
    if (Array.isArray(node)) return node.map(content).join("");
    if (node && typeof node === "object") return content(node.props?.children);
    return typeof node === "string" || typeof node === "number" ? String(node) : "";
  }
  function button(label) {
    const result = descendants(tree).find((node) => node.type === "button" && content(node).trim() === label);
    assert.ok(result, `Missing button ${label}; rendered: ${content(tree)}`);
    return result;
  }
  async function flush() { for (let i = 0; i < 16; i += 1) await Promise.resolve(); render(); }
  async function click(label) { button(label).props.onClick(); await flush(); }
  render();
  return {
    calls, button, descendants: () => descendants(tree), content, render, flush, click,
    async requireReauthentication() { await click("파일 받기"); },
    async send() {
      const sender = descendants(tree).find((node) => node.type === "button" && typeof node.props.onClick === "function" && content(node).includes("이메일"));
      assert.ok(sender); sender.props.onClick(); await flush();
    },
    input() { return descendants(tree).find((node) => node.type === "input" && node.props.id === "account-security-code"); },
    setCode(value) {
      const input = this.input(); assert.ok(input);
      input.props.onChange({ target: { value } }); render();
    },
    async verify() {
      const form = descendants(tree).find((node) => node.type === "form"); assert.ok(form);
      form.props.onSubmit({ preventDefault() {} }); await flush();
    },
    advance(milliseconds) {
      clock += milliseconds;
      for (const [id, timer] of timers) if (timer.time <= clock) { timers.delete(id); timer.callback(); }
      render();
    },
    setUser(user, event) { currentUser = user; if (event) authCallback?.(event, user ? { user } : null); render(); },
    setGetUser(operation) { getUserOperation = operation; },
    setSend(operation) { sendOperation = operation; },
    setVerify(operation) { verifyOperation = operation; },
    unmount() { hooks.forEach((hook) => hook?.cleanup?.()); active = false; },
  };
}

function ownedDevice() {
  const reads = [];
  const h = createHarness({ inspectDevice(owner) {
    reads.push(owner);
    return { kind: "owned", snapshot: { records: [{ key: "synthetic", value: "mock" }] } };
  } });
  const confirmation = () => h.descendants().find((n) => n.props.id === "account-delete-confirmation");
  const checks = () => h.descendants().filter((n) => n.props.type === "checkbox");
  return { h, reads, confirmation, checks };
}

for (const user of [null, { id: "account-b" }]) {
  test(`device review rejects stale actions on ${user ? "account switch" : "sign out"} even after A returns`, async () => {
    const { h, reads, confirmation, checks } = ownedDevice();
    await h.click("삭제 검토");
    confirmation().props.onChange({ target: { value: "계정 삭제" } }); h.render();
    const staleDelete = h.button("계정 영구 삭제").props.onClick;
    const staleBackup = h.button("기기 기록·초안 백업 받기").props.onClick;
    assert.equal(h.button("계정 영구 삭제").props.disabled, false);
    h.setUser(user, user ? "SIGNED_IN" : "SIGNED_OUT");
    staleBackup(); staleDelete(); await h.flush();
    assert.deepEqual(h.calls.downloads, []);
    assert.deepEqual(h.calls.fetches, []);
    assert.equal(confirmation(), undefined);
    assert.match(h.content(h.render()), /계정이 바뀌어/);
    await h.click("삭제 검토");
    assert.deepEqual(reads, ["account-a"]);
    h.setUser({ id: "account-a" }, "SIGNED_IN");
    await h.click("삭제 검토");
    staleBackup(); staleDelete(); await h.flush();
    assert.deepEqual(reads, ["account-a", "account-a"]);
    assert.deepEqual(h.calls.downloads, []);
    assert.deepEqual(h.calls.fetches, []);
    assert.equal(confirmation().props.value, "");
    assert.equal(checks()[0].props.checked, false);
    assert.equal(h.button("계정 영구 삭제").props.disabled, true);
  });
}

test("same-owner refresh keeps backup proof, switching away and back requires new proof", async () => {
  const { h, confirmation, checks } = ownedDevice();
  await h.click("삭제 검토");
  await h.click("기기 기록·초안 백업 받기");
  checks()[0].props.onChange({ target: { checked: true } }); h.render();
  checks()[1].props.onChange({ target: { checked: true } });
  confirmation().props.onChange({ target: { value: "계정 삭제" } }); h.render();
  h.setUser({ id: "account-a" }, "TOKEN_REFRESHED");
  assert.equal(h.button("계정 영구 삭제").props.disabled, false);
  h.setUser({ id: "account-b" }, "SIGNED_IN");
  h.setUser({ id: "account-a" }, "SIGNED_IN");
  assert.equal(confirmation(), undefined);
  await h.click("삭제 검토");
  assert.equal(checks()[0].props.checked, false);
  checks()[0].props.onChange({ target: { checked: true } }); h.render();
  assert.equal(checks()[1].props.checked, false);
  assert.equal(checks()[1].props.disabled, true);
  assert.equal(h.calls.downloads.length, 1);
  assert.deepEqual(h.calls.fetches, []);
});

const exportResponse = (owner = "account-a", body = async () => new Blob(["synthetic"])) => ({
  ok: true, headers: new Headers({"X-Openbound-Export-Owner":owner}), blob: body,
});
for (const stage of ["fetch", "body", "verification"]) {
  test(`switching A to B to A during ${stage} aborts and never delivers even a late export`, async () => {
    const delayed = deferred(); let options;
    const h = createHarness({ exportFetch: (init) => { options = init; return stage === "fetch" ? delayed.promise :
      exportResponse("account-a", stage === "body" ? () => delayed.promise : undefined); } });
    if (stage === "verification") h.setGetUser(() => delayed.promise);
    await h.click("파일 받기");
    assert.equal(options.headers["X-Openbound-Export-Owner"], "account-a");
    h.setUser({ id: "account-b" }, "SIGNED_IN");
    h.setUser({ id: "account-a" }, "SIGNED_IN");
    assert.equal(options.signal.aborted, true);
    delayed.resolve(stage === "fetch" ? exportResponse() : stage === "body" ? new Blob(["A"]) : { data:{user:{id:"account-a"}} });
    await h.flush();
    assert.deepEqual(h.calls.downloads, []);
    assert.match(h.content(h.render()), /계정이 바뀌어 요청을 중단/);
  });
}
test("an identity mismatch at reauthentication invalidates device review before a cross-tab event arrives", async () => {
  const { h, confirmation, reads } = ownedDevice();
  await h.click("삭제 검토");
  const stale = h.button("기기 기록·초안 백업 받기").props.onClick;
  h.setUser({ id: "account-b", email: "b@example.test" });
  await h.requireReauthentication();
  await h.send();
  assert.equal(confirmation(), undefined);
  stale(); await h.click("삭제 검토");
  assert.deepEqual(h.calls.downloads, []);
  assert.deepEqual(h.calls.sends, []);
  assert.deepEqual(reads, ["account-a"]);
});

test("same-owner token refresh permits exactly one download; an unannounced owner change or foreign result permits none", async () => {
  for (const scenario of ["same", "silent-switch", "foreign-response", "sign-out", "unmount"]) {
    const pending = deferred(); let signal;
    const h = createHarness({ exportFetch: (opts) => { signal = opts.signal; return pending.promise; } });
    await h.click("파일 받기");
    if (scenario === "unmount") h.unmount();
    else if (scenario === "sign-out") h.setUser(null, "SIGNED_OUT");
    else if (scenario === "silent-switch") h.setUser({ id:"account-b" });
    else h.setUser({ id:"account-a" }, "TOKEN_REFRESHED");
    pending.resolve(exportResponse(scenario === "foreign-response" ? "account-b" : "account-a"));
    await h.flush();
    assert.equal(signal.aborted, ["unmount", "sign-out"].includes(scenario), scenario);
    assert.equal(h.calls.downloads.length, scenario === "same" ? 1 : 0, scenario);
    assert.equal(h.calls.stateAfterUnmount, 0);
  }
});

test("magic-link mode retains the account callback and never creates a new user", async () => {
  const harness = createHarness({ mode: "magic_link" });
  await harness.requireReauthentication(); await harness.send();
  assert.equal(harness.calls.sends[0].email, "a@example.test");
  assert.equal(harness.calls.sends[0].options.shouldCreateUser, false);
  const callback = new URL(harness.calls.sends[0].options.emailRedirectTo);
  assert.equal(callback.pathname, "/auth/callback");
  assert.equal(callback.searchParams.get("next"), "/account?section=data");
  assert.equal(harness.input(), undefined);
  assert.match(harness.content(harness.render()), /같은 브라우저에서 링크/);
});

for (const otpLength of [6, 8, 10]) {
  test(`OTP reauthentication uses one ${otpLength}-digit field and a memory-only immutable email`, async () => {
    const harness = createHarness({ otpLength });
    await harness.requireReauthentication(); await harness.send();
    assert.equal(harness.descendants().filter((node) => node.type === "input").length, 1);
    assert.equal(harness.input().props.maxLength, undefined, "Pasted codes must not be silently truncated");
    assert.equal(harness.input().props.autoComplete, "one-time-code");
    harness.setCode("1".repeat(otpLength)); await harness.verify();
    assert.deepEqual(harness.calls.verifications, [{ email: "a@example.test", token: "1".repeat(otpLength), type: "email" }]);
    assert.equal(harness.calls.storage, 0);
    assert.equal(harness.calls.refreshes, 1);
    assert.match(harness.content(harness.render()), /보안 확인을 완료했습니다/);
    assert.deepEqual(harness.calls.fetches, ["/api/account/export"], "Verification never retries the sensitive action automatically");
  });
}

test("duplicate sends are single-flight and successful resend observes the same-email cooldown", async () => {
  const harness = createHarness(); const pending = deferred();
  await harness.requireReauthentication(); harness.setSend(() => pending.promise);
  await harness.send(); await harness.send();
  assert.equal(harness.calls.sends.length, 1);
  pending.resolve({ error: null }); await harness.flush();
  await harness.send(); assert.equal(harness.calls.sends.length, 1);
  harness.advance(60_000); harness.setSend(async () => ({ error: null }));
  await harness.send(); assert.equal(harness.calls.sends.length, 2);
});

for (const failure of ["error", "throw"]) {
  test(`initial send ${failure} recovers to a retryable control`, async () => {
    const harness = createHarness(); await harness.requireReauthentication();
    harness.setSend(async () => { if (failure === "throw") throw new Error("network"); return { error: { message: "provider" } }; });
    await harness.send();
    assert.equal(harness.button("보안 확인 이메일 받기").props.disabled, false);
    assert.match(harness.content(harness.render()), /보내지 못했습니다/);
    harness.setSend(async () => ({ error: null })); await harness.send(); assert.ok(harness.input());
  });
  test(`failed resend ${failure} keeps the old code-entry attempt`, async () => {
    const harness = createHarness(); await harness.requireReauthentication(); await harness.send();
    harness.setCode("123456"); harness.advance(60_000);
    harness.setSend(async () => { if (failure === "throw") throw new Error("network"); return { error: { message: "provider" } }; });
    await harness.send();
    assert.equal(harness.input().props.value, "123456");
    assert.equal(harness.button("보안 코드 확인").props.disabled, false);
  });
}

test("changed current account blocks sending before any email request", async () => {
  const harness = createHarness(); await harness.requireReauthentication();
  harness.setUser({ id: "account-b", email: "b@example.test" }); await harness.send();
  assert.equal(harness.calls.sends.length, 0);
  assert.match(harness.content(harness.render()), /계정이 바뀌어/);
});

test("sign-out while getUser is pending blocks the following send", async () => {
  const harness = createHarness(); const pending = deferred(); await harness.requireReauthentication();
  harness.setGetUser(() => pending.promise); await harness.send();
  harness.setUser(null, "SIGNED_OUT");
  pending.resolve({ data: { user: { id: "account-a", email: "a@example.test" } }, error: null });
  await harness.flush(); assert.equal(harness.calls.sends.length, 0);
});

for (const changedUser of [{ id: "account-b", email: "a@example.test" }, { id: "account-a", email: "changed@example.test" }]) {
  test(`changed account/email ${changedUser.id} blocks verification before verifyOtp`, async () => {
    const harness = createHarness(); await harness.requireReauthentication(); await harness.send();
    harness.setCode("123456"); harness.setUser(changedUser); await harness.verify();
    assert.equal(harness.calls.verifications.length, 0); assert.equal(harness.calls.refreshes, 0);
    assert.match(harness.content(harness.render()), /계정이 바뀌어/);
  });
}

test("invalid code length or non-numeric input never calls verifyOtp", async () => {
  const harness = createHarness(); await harness.requireReauthentication(); await harness.send();
  for (const code of ["12345", "abcdef", ""]) { harness.setCode(code); await harness.verify(); }
  assert.equal(harness.calls.verifications.length, 0);
});

for (const otpLength of [6, 8, 10]) {
  test(`${otpLength}-digit mode preserves long and invalid pasted codes without calling verifyOtp`, async () => {
    const harness = createHarness({ otpLength }); await harness.requireReauthentication(); await harness.send();
    for (const code of ["1".repeat(otpLength + 1), `${"1".repeat(otpLength)}x`, "a".repeat(otpLength), "１２３４５６"]) {
      harness.setCode(code);
      assert.equal(harness.input().props.value, code, "Invalid pasted input must remain visible, not become a valid prefix");
      assert.equal(harness.input().props["aria-invalid"], true);
      assert.equal(harness.button("보안 코드 확인").props.disabled, true);
      assert.match(harness.content(harness.render()), new RegExp(`${otpLength}자리 숫자 코드를 정확히 입력`));
      await harness.verify();
      assert.equal(harness.calls.verifications.length, 0);
    }
  });
}

test("pasted code strips whitespace only and verifies the complete numeric value", async () => {
  const harness = createHarness(); await harness.requireReauthentication(); await harness.send();
  harness.setCode(" 12 34\n56\t ");
  assert.equal(harness.input().props.value, "123456");
  assert.equal(harness.input().props["aria-invalid"], undefined);
  await harness.verify();
  assert.deepEqual(harness.calls.verifications, [{ email: "a@example.test", token: "123456", type: "email" }]);
});

for (const failure of ["error", "throw", "wrong-user", "missing-session"]) {
  test(`verification ${failure} cannot refresh or trigger an account mutation`, async () => {
    const harness = createHarness(); await harness.requireReauthentication(); await harness.send(); harness.setCode("123456");
    harness.setVerify(async () => {
      if (failure === "throw") throw new Error("network");
      if (failure === "error") return { data: { user: null, session: null }, error: { message: "expired" } };
      const user = { id: failure === "wrong-user" ? "account-b" : "account-a" };
      return { data: { user, session: failure === "missing-session" ? null : { user } }, error: null };
    });
    await harness.verify(); assert.equal(harness.calls.refreshes, 0);
    assert.deepEqual(harness.calls.fetches, ["/api/account/export"]);
    if (failure === "error" || failure === "throw") assert.equal(harness.input().props.value, "123456");
  });
}

test("duplicate verification remains single-flight", async () => {
  const harness = createHarness(); const pending = deferred();
  await harness.requireReauthentication(); await harness.send(); harness.setCode("123456");
  harness.setVerify(() => pending.promise); await harness.verify(); await harness.verify();
  assert.equal(harness.calls.verifications.length, 1);
  const user = { id: "account-a" }; pending.resolve({ data: { user, session: { user } }, error: null });
  await harness.flush(); assert.equal(harness.calls.refreshes, 1);
});

test("account change during verification suppresses stale completion", async () => {
  const harness = createHarness(); const pending = deferred();
  await harness.requireReauthentication(); await harness.send(); harness.setCode("123456");
  harness.setVerify(() => pending.promise); await harness.verify();
  harness.setUser({ id: "account-b", email: "b@example.test" }, "SIGNED_IN");
  const user = { id: "account-a" }; pending.resolve({ data: { user, session: { user } }, error: null });
  await harness.flush(); assert.equal(harness.calls.refreshes, 0); assert.equal(harness.input(), undefined);
});

test("unmounted reauthentication ignores an in-flight completion", async () => {
  const harness = createHarness(); const pending = deferred();
  await harness.requireReauthentication(); harness.setSend(() => pending.promise); await harness.send();
  harness.unmount(); pending.resolve({ error: null }); await harness.flush();
  assert.equal(harness.calls.stateAfterUnmount, 0); assert.equal(harness.calls.refreshes, 0);
});

test("missing auth configuration fails closed without sending", async () => {
  const harness = createHarness({ configured: false }); await harness.requireReauthentication(); await harness.send();
  assert.equal(harness.calls.sends.length, 0); assert.match(harness.content(harness.render()), /서비스를 불러오지 못했습니다/);
});
