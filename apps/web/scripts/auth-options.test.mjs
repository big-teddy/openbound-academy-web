import assert from "node:assert/strict";
import test from "node:test";
import { createClient } from "@supabase/supabase-js";
import {
  createGoogleSignInAvailabilityReader,
  getEmailAuthOptions,
  getGoogleSignInAvailability,
  validateGoogleAuthorizationUrl,
} from "../src/lib/auth/auth-options.ts";

const config = { url: "https://openbound-test.supabase.co", publishableKey: "sb_publishable_test" };
const callback = "https://openbound.test/auth/callback?next=%2Fsearch%3Flevel%3Dintermediate%252Cadvanced";
const response = (google) => ({ ok: true, json: async () => ({ external: { google } }) });
const authorize = (extra = {}) => {
  const url = new URL("/auth/v1/authorize", config.url);
  url.search = new URLSearchParams({ provider: "google", redirect_to: callback, ...extra });
  return url.toString();
};

function restoreEnv(name, value) {
  if (value === undefined) delete process.env[name];
  else process.env[name] = value;
}

test("email auth is magic-link by default and OTP is enabled only by the exact opt-in", () => {
  const previousMode = process.env.NEXT_PUBLIC_OPENBOUND_EMAIL_AUTH_MODE;
  const previousLength = process.env.NEXT_PUBLIC_OPENBOUND_EMAIL_OTP_LENGTH;
  try {
    for (const mode of [undefined, "", "OTP", " otp", "otp ", "magic_link", "unknown"]) {
      restoreEnv("NEXT_PUBLIC_OPENBOUND_EMAIL_AUTH_MODE", mode);
      delete process.env.NEXT_PUBLIC_OPENBOUND_EMAIL_OTP_LENGTH;
      assert.deepEqual(getEmailAuthOptions(), { mode: "magic_link", otpLength: 6 });
    }
    process.env.NEXT_PUBLIC_OPENBOUND_EMAIL_AUTH_MODE = "otp";
    for (const length of ["6", "7", "8", "9", "10"]) {
      process.env.NEXT_PUBLIC_OPENBOUND_EMAIL_OTP_LENGTH = length;
      assert.deepEqual(getEmailAuthOptions(), { mode: "otp", otpLength: Number(length) });
    }
    for (const length of [undefined, "", "5", "11", "6.5", "8.0", "8e0", " 8 ", "NaN", "Infinity", "-8"]) {
      restoreEnv("NEXT_PUBLIC_OPENBOUND_EMAIL_OTP_LENGTH", length);
      assert.equal(getEmailAuthOptions().otpLength, 6);
    }
  } finally {
    restoreEnv("NEXT_PUBLIC_OPENBOUND_EMAIL_AUTH_MODE", previousMode);
    restoreEnv("NEXT_PUBLIC_OPENBOUND_EMAIL_OTP_LENGTH", previousLength);
  }
});

test("missing or unsafe config never fetches auth settings", async () => {
  for (const invalid of [null, { ...config, publishableKey: "" },
    { ...config, url: "not-a-url" }, { ...config, url: "http://remote.test" },
    { ...config, url: "https://name:password@remote.test" },
    { ...config, url: "https://remote.test/nested" },
    { ...config, url: "https://remote.test?redirect=elsewhere" },
  ]) {
    const read = createGoogleSignInAvailabilityReader({ getConfig: () => invalid, fetcher: assert.fail });
    assert.equal(await read(), null);
  }
});

test("public settings request uses only the configured API key and exact Google boolean", async () => {
  for (const google of [true, false, "true", 1, null]) {
    const read = createGoogleSignInAvailabilityReader({
      getConfig: () => config,
      fetcher: async (url, options) => {
        assert.equal(String(url), `${config.url}/auth/v1/settings`);
        assert.equal(options.method, "GET");
        assert.deepEqual(options.headers, { apikey: config.publishableKey });
        assert.equal(options.credentials, "omit");
        assert.equal(options.cache, "no-store");
        assert.equal(options.redirect, "error");
        assert.equal(options.signal.aborted, false);
        return response(google);
      },
    });
    assert.equal(await read(), google === true);
  }
});

test("malformed, HTTP and network failures are unknown and never cached", async () => {
  for (const first of [
    async () => { throw new Error("offline"); },
    async () => ({ ok: false, json: assert.fail }),
    async () => ({ ok: true, json: async () => { throw new Error("bad json"); } }),
    async () => ({ ok: true, json: async () => null }),
    async () => ({ ok: true, json: async () => ({}) }),
    async () => ({ ok: true, json: async () => ({ external: true }) }),
    async () => ({ ok: true, json: async () => ({ external: {} }) }),
  ]) {
    let calls = 0;
    const read = createGoogleSignInAvailabilityReader({
      getConfig: () => config,
      fetcher: (...args) => ++calls === 1 ? first(...args) : Promise.resolve(response(true)),
    });
    assert.equal(await read(), null);
    assert.equal(await read(), true);
    assert.equal(calls, 2);
  }
});

test("successful true and false settings cache for five minutes, scoped to URL and API key", async () => {
  for (const available of [true, false]) {
    let clock = 100, calls = 0, currentConfig = config;
    const read = createGoogleSignInAvailabilityReader({
      getConfig: () => currentConfig, now: () => clock,
      fetcher: async () => { calls += 1; return response(available); },
    });
    assert.equal(await read(), available);
    clock += 299_999;
    assert.equal(await read(), available);
    assert.equal(calls, 1);
    clock += 1;
    assert.equal(await read(), available);
    assert.equal(calls, 2);
    currentConfig = { ...config, publishableKey: "new-public-key" };
    assert.equal(await read(), available);
    currentConfig = { ...config, url: "https://different.supabase.co" };
    assert.equal(await read(), available);
    assert.equal(calls, 4);
  }
});

test("settings and JSON reads both time out after eight seconds, abort and remain retryable", async () => {
  for (const hangInJson of [false, true]) {
    let timeout, signal, cleared = 0, calls = 0;
    const read = createGoogleSignInAvailabilityReader({
      getConfig: () => config,
      setTimer(callback, delay) { assert.equal(delay, 8_000); timeout = callback; return 17; },
      clearTimer(timer) { assert.equal(timer, 17); cleared += 1; },
      fetcher: async (_, options) => {
        signal = options.signal;
        calls += 1;
        if (calls > 1) return response(true);
        if (hangInJson) return { ok: true, json: () => new Promise(() => {}) };
        return new Promise(() => {});
      },
    });
    const pending = read();
    await Promise.resolve();
    timeout();
    assert.equal(await pending, null);
    assert.equal(signal.aborted, true);
    assert.equal(cleared, 1);
    assert.equal(await read(), true);
    assert.equal(calls, 2);
    assert.equal(cleared, 2);
  }
});

test("module reader uses public config and caches without real network", async () => {
  const previousUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const previousKey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  const previousFetch = globalThis.fetch;
  let calls = 0;
  try {
    process.env.NEXT_PUBLIC_SUPABASE_URL = config.url;
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = config.publishableKey;
    globalThis.fetch = async () => { calls += 1; return response(true); };
    assert.equal(await getGoogleSignInAvailability(), true);
    assert.equal(await getGoogleSignInAvailability(), true);
    assert.equal(calls, 1);
  } finally {
    globalThis.fetch = previousFetch;
    restoreEnv("NEXT_PUBLIC_SUPABASE_URL", previousUrl);
    restoreEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", previousKey);
  }
});

test("Google authorization URL permits only this provider, callback and safe SDK parameters", () => {
  const valid = authorize({ code_challenge: "A".repeat(43), code_challenge_method: "s256", prompt: "select_account", skip_http_redirect: "true" });
  assert.equal(validateGoogleAuthorizationUrl(valid, config.url, callback), valid);
  assert.equal(validateGoogleAuthorizationUrl(authorize(), config.url, callback), authorize());
  for (const invalid of [null, "", "not-a-url", `${valid}#fragment`, ` ${valid}`,
    valid.replace(config.url, "https://evil.test"),
    valid.replace("/auth/v1/authorize", "/auth/v1/authorize/"),
    valid.replace("/auth/v1/authorize", "/auth/v1/token"),
    valid.replace("https://", "http://"),
    valid.replace("https://", "https://name:secret@"),
    valid.replace("https://", "javascript://"),
    `${valid}&provider=google`, `${valid}&redirect_to=${encodeURIComponent(callback)}`,
    `${valid}&prompt=select_account`, `${valid}&code_challenge_method=s256`,
    authorize({ provider: "github" }), authorize({ redirect_to: "https://evil.test" }),
    authorize({ redirect_to: `${callback}&injected=true` }),
    authorize({ redirect_to: new URL(callback).pathname }),
    authorize({ prompt: "consent" }), authorize({ skip_http_redirect: "false" }),
    authorize({ scopes: "email profile" }), authorize({ access_type: "offline" }),
    authorize({ code_challenge: "A".repeat(43) }),
    authorize({ code_challenge_method: "s256" }),
    authorize({ code_challenge: "A".repeat(42), code_challenge_method: "s256" }),
    authorize({ code_challenge: "+".repeat(43), code_challenge_method: "s256" }),
    authorize({ code_challenge: "A".repeat(43), code_challenge_method: "plain" }),
  ]) assert.equal(validateGoogleAuthorizationUrl(invalid, config.url, callback), null, String(invalid));
});

test("authorization accepts HTTP only on explicit loopback origins", () => {
  for (const origin of ["http://localhost:54321", "http://127.0.0.1:54321", "http://[::1]:54321"]) {
    const localCallback = "http://localhost:3000/auth/callback?next=%2Fmy-learning";
    const url = `${origin}/auth/v1/authorize?${new URLSearchParams({ provider: "google", redirect_to: localCallback })}`;
    assert.equal(validateGoogleAuthorizationUrl(url, origin, localCallback), url);
  }
  assert.equal(validateGoogleAuthorizationUrl(authorize(), config.url, "http://remote.test/auth/callback"), null);
  assert.equal(validateGoogleAuthorizationUrl(authorize(), "https://name:password@openbound-test.supabase.co", callback), null);
});

test("installed Supabase SDK PKCE URL with the planned options passes the validator", async () => {
  const values = new Map();
  let requests = 0;
  const client = createClient(config.url, config.publishableKey, {
    auth: {
      flowType: "pkce", autoRefreshToken: false, detectSessionInUrl: false,
      persistSession: true, storageKey: "auth-options-offline-sdk",
      storage: {
        getItem: (key) => values.get(key) ?? null,
        setItem: (key, value) => { values.set(key, value); },
        removeItem: (key) => { values.delete(key); },
      },
    },
    global: { fetch: async () => { requests += 1; throw new Error("Unexpected network request"); } },
  });
  const { data, error } = await client.auth.signInWithOAuth({
    provider: "google", options: { redirectTo: callback, skipBrowserRedirect: true, queryParams: { prompt: "select_account" } },
  });
  assert.equal(error, null);
  assert.equal(requests, 0);
  const url = new URL(data.url);
  assert.equal(url.pathname, "/auth/v1/authorize");
  assert.equal(url.searchParams.get("provider"), "google");
  assert.equal(url.searchParams.get("redirect_to"), callback);
  assert.equal(url.searchParams.get("code_challenge_method"), "s256");
  assert.match(url.searchParams.get("code_challenge"), /^[A-Za-z0-9_-]{43}$/);
  assert.equal(url.searchParams.get("prompt"), "select_account");
  assert.equal(url.searchParams.has("skip_http_redirect"), false);
  assert.equal(validateGoogleAuthorizationUrl(data.url, config.url, callback), data.url);
});
