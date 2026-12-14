import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";
import * as adminPolicy from "../src/lib/auth/admin-policy.ts";
import { normalizeReturnPath } from "../src/lib/auth/return-path.ts";

const user = (overrides = {}) => ({
  id: "operator-a", email: "operator@example.test", is_anonymous: false,
  app_metadata: { openbound_role: "admin" }, ...overrides,
});
const source = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
const compile = (value) => ts.transpileModule(value, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;
function load(path, modules) {
  const exports = {};
  vm.runInNewContext(compile(source(path)), {
    exports, Response, URL,
    require(name) {
      assert.ok(name in modules, `Unexpected dependency: ${name}`);
      return modules[name];
    },
  });
  return exports;
}
function client(options = {}) {
  const calls = [];
  const state = {
    user: user(), error: null, profile: { display_name: "운영자", account_status: "active" },
    profileError: null, ...options,
  };
  const supabase = {
    auth: {
      async getUser() {
        calls.push("getUser");
        if (state.throwAuth) throw new Error("Auth unavailable");
        return { data: { user: state.user }, error: state.error };
      },
      async exchangeCodeForSession(code, flow) {
        calls.push(["exchange", code, flow]);
        if (state.throwExchange) throw new Error("Exchange unavailable");
        return { error: state.exchangeError ?? null };
      },
    },
    from(table) {
      calls.push(["table", table]);
      return {
        select(fields) {
          calls.push(["select", fields]);
          return { eq(column, value) {
            calls.push(["eq", column, value]);
            return { async maybeSingle() {
              if (state.throwProfile) throw new Error("Profile unavailable");
              return { data: state.profile, error: state.profileError };
            } };
          } };
        },
      };
    },
  };
  return { supabase, calls, state };
}
function accessHarness(options = {}) {
  const context = client(options);
  let clientCreations = 0;
  const loaded = load("../src/lib/auth/admin-access.ts", {
    "server-only": {}, "./admin-policy": adminPolicy,
    "@/lib/supabase/server": { async createClient() {
      clientCreations += 1;
      if (context.state.throwCreate) throw new Error("Cookie client unavailable");
      return context.state.unconfigured ? null : context.supabase;
    } },
  });
  return { ...context, ...loaded, get clientCreations() { return clientCreations; } };
}

test("admin policy accepts only the explicit trusted application role", () => {
  assert.equal(adminPolicy.hasTrustedAdminRole(user()), true);
  for (const value of [null, [], "admin", {}, user({ id: "" }),
    user({ app_metadata: { role: "admin" } }), user({ app_metadata: { openbound_role: true } }),
    user({ app_metadata: { openbound_role: ["admin"] } }),
    user({ app_metadata: { openbound_role: "lead_curator" } }),
    user({ app_metadata: {}, user_metadata: { openbound_role: "admin" }, role: "admin" }),
    user({ app_metadata: {}, email: "admin@openbound.example", display_name: "admin" }),
  ]) assert.equal(adminPolicy.hasTrustedAdminRole(value), false);
});

test("anonymous, deleted, banned, or malformed identities never become admin", () => {
  const now = Date.parse("2026-10-26T00:00:00Z");
  for (const flags of [{ is_anonymous: true }, { deleted_at: "2026-10-25" },
    { banned_until: "2026-10-27T00:00:00Z" }, { banned_until: 1 }, { banned_until: "invalid" }]) {
    assert.equal(adminPolicy.hasTrustedAdminRole(user(flags), now), false);
  }
  assert.equal(adminPolicy.hasTrustedAdminRole(user({ banned_until: "2026-10-25T00:00:00Z" }), now), true);
});

test("the server uses getUser and an active self profile before authorizing", async () => {
  const harness = accessHarness();
  const result = await harness.getAdminAccess();
  assert.equal(result.status, "authorized");
  assert.deepEqual(JSON.parse(JSON.stringify(result.user)), {
    id: "operator-a", email: "operator@example.test", displayName: "운영자",
  });
  assert.deepEqual(harness.calls, ["getUser", ["table", "profiles"],
    ["select", "display_name, account_status"], ["eq", "user_id", "operator-a"]]);
});

test("ordinary users and revoked application roles skip the privileged page", async () => {
  const harness = accessHarness({ user: user({ app_metadata: {} }) });
  assert.equal((await harness.getAdminAccess()).status, "forbidden");
  assert.deepEqual(harness.calls, ["getUser"]);
});

test("no shared authorization cache survives role revocation", async () => {
  const harness = accessHarness();
  assert.equal((await harness.getAdminAccess()).status, "authorized");
  harness.state.user.app_metadata.openbound_role = "learner";
  assert.equal((await harness.getAdminAccess()).status, "forbidden");
  assert.equal(harness.clientCreations, 2);
  assert.equal(harness.calls.filter((call) => call === "getUser").length, 2);
});

test("inactive or unknown account status fails closed", async () => {
  for (const account_status of ["deletion_pending", "suspended", null, undefined]) {
    const harness = accessHarness({ profile: { display_name: "관리자", account_status } });
    assert.equal((await harness.getAdminAccess()).status, "forbidden");
  }
});

test("missing profile and lookup outages are unavailable, never default-active", async () => {
  for (const options of [{ profile: null }, { profileError: { message: "private database details" } },
    { throwAuth: true }, { throwProfile: true }, { throwCreate: true },
    { error: { status: 0, message: "network failed" } }, { error: { status: 429 } }]) {
    const result = await accessHarness(options).getAdminAccess();
    assert.equal(result.status, "unavailable");
    assert.equal("user" in result, false);
    assert.equal("error" in result, false);
  }
});

test("missing sessions and absent authentication configuration do not authorize", async () => {
  for (const options of [{ user: null }, { error: { name: "AuthSessionMissingError" } },
    { error: { status: 401 } }, { error: { code: "refresh_token_not_found" } }]) {
    assert.equal((await accessHarness(options).getAdminAccess()).status, "signed-out");
  }
  const unavailable = await accessHarness({ unconfigured: true }).getAdminAccess();
  assert.equal(unavailable.status, "unavailable");
  assert.equal(unavailable.configured, false);
});

test("admin return targets carry no query-provided authority or arbitrary nested endpoint", () => {
  assert.equal(normalizeReturnPath("/admin?role=admin&next=https://evil.test#private"), "/admin");
  for (const target of ["/admin/delete", "/api/auth/destination", "/administrator", "/admin/../account", "//evil.test/admin"]) {
    assert.equal(normalizeReturnPath(target), "/");
  }
  assert.equal(adminPolicy.getPostSignInPath("/learn/mit-18-06/lecture-1", "authorized"), "/admin");
  assert.equal(adminPolicy.getPostSignInPath("/search?q=physics", "forbidden"), "/search?q=physics");
  assert.equal(adminPolicy.getPostSignInPath("/admin", "forbidden"), "/my-learning");
  assert.equal(adminPolicy.getPostSignInPath("/admin", "unavailable"), "/admin");
});

test("the destination endpoint reveals only the current caller's navigation hint", async () => {
  for (const [access, status, destination] of [
    [{ status: "authorized", user: { id: "operator-a", email: "private@example.test", displayName: "private" } }, 200, "/admin"],
    [{ status: "forbidden", userId: "learner-a" }, 200, null],
    [{ status: "signed-out" }, 401, undefined],
    [{ status: "unavailable" }, 503, undefined],
  ]) {
    const loaded = load("../src/app/api/auth/destination/route.ts", {
      "@/lib/auth/admin-access": { getAdminAccess: async () => access },
    });
    const response = await loaded.GET();
    const body = await response.json();
    assert.equal(response.status, status);
    assert.equal(body.destination, destination);
    assert.equal(response.headers.get("cache-control"), "private, no-store, max-age=0");
    assert.equal(response.headers.get("vary"), "Cookie");
    assert.equal("email" in body, false);
    assert.equal("displayName" in body, false);
    assert.equal("app_metadata" in body, false);
  }
});

test("the actual callback routes verified admins and retains learner return context", async () => {
  for (const [options, next, path, auth] of [
    [{}, "/learn/mit-18-06/lecture-1?from=home", "/admin", "success"],
    [{ user: user({ app_metadata: {} }) }, "/search?q=physics", "/search", "success"],
    [{ user: user({ app_metadata: {} }) }, "/admin?role=admin", "/my-learning", "success"],
    [{ throwAuth: true }, "/admin", "/admin", "unavailable"],
    [{ exchangeError: {} }, "/my-learning", "/my-learning", "failed"],
    [{ throwExchange: true }, "/my-learning", "/my-learning", "unavailable"],
  ]) {
    const harness = accessHarness(options);
    const loaded = load("../src/app/auth/callback/route.ts", {
      "next/server": { NextResponse: { redirect: (url) => new Response(null, { status: 307, headers: { Location: url.toString() } }) } },
      "@/lib/auth/return-path": { normalizeReturnPath },
      "@/lib/auth/admin-policy": adminPolicy,
      "@/lib/auth/admin-access": { getAdminAccessForClient: harness.getAdminAccessForClient },
      "@/lib/supabase/server": { createClient: async () => harness.supabase },
    });
    const response = await loaded.GET(new Request(`https://openbound.test/auth/callback?code=pkce-code&sb_flow_id=flow-id&next=${encodeURIComponent(next)}`));
    const location = new URL(response.headers.get("location"));
    assert.equal(location.pathname, path);
    assert.equal(location.searchParams.get("auth"), auth);
    if (path === "/search") assert.equal(location.searchParams.get("q"), "physics");
    assert.deepEqual(JSON.parse(JSON.stringify(harness.calls[0])), ["exchange", "pkce-code", { flowId: "flow-id" }]);
    assert.equal(response.headers.get("cache-control"), "private, no-store, max-age=0");
    assert.equal(response.headers.get("referrer-policy"), "no-referrer");
  }
});

test("admin HTTP responses keep a private no-store policy before and after session refresh", async () => {
  for (const configured of [false, true]) {
    let supabaseCookies;
    const loaded = load("../src/proxy.ts", {
      "@/lib/supabase/config": { getSupabasePublicConfig: () => configured ? { url: "https://supabase.test", publishableKey: "public" } : null },
      "@supabase/ssr": { createServerClient(_url, _key, options) {
        supabaseCookies = options.cookies;
        return { auth: { async getClaims() { supabaseCookies.setAll([], { "x-test-refresh": "preserved" }); } } };
      } },
      "next/server": { NextResponse: { next: () => Object.assign(new Response(), { cookies: { set() {} } }) } },
    });
    for (const pathname of ["/admin", "/admin/catalog"]) {
      const response = await loaded.proxy({ nextUrl: { pathname }, cookies: { getAll: () => [], set() {} } });
      assert.equal(response.headers.get("cache-control"), "private, no-store, max-age=0");
      if (configured) assert.equal(response.headers.get("x-test-refresh"), "preserved");
    }
  }
});
