import assert from "node:assert/strict";
import { webcrypto } from "node:crypto";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import test from "node:test";
import ts from "typescript";
import * as security from "../src/lib/account/account-action-security.ts";

const source = readFileSync(new URL("../src/app/api/account/delete/route.ts", import.meta.url), "utf8");
const compiled = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;

function createHarness(userId = "account-b") {
  const calls = [];
  const user = { id: userId, last_sign_in_at: new Date().toISOString() };
  const admin = {
    async rpc(name) { calls.push(name); return { data: "request-id", error: null }; },
    auth: { admin: { async deleteUser(id) { calls.push(`delete:${id}`); return { error: null }; } } },
  };
  const supabase = { auth: {
    async getUser() { calls.push("getUser"); return { data: { user }, error: null }; },
    async signOut({ scope }) { calls.push(`signOut:${scope}`); return { error: null }; },
  } };
  const exports = {};
  const modules = {
    "@/lib/supabase/admin": { createAdminClient() { calls.push("createAdminClient"); return admin; } },
    "@/lib/supabase/server": { async createClient() { return supabase; } },
    "@/lib/account/account-action-security": security,
    "@/lib/site": { OPENBOUND_POLICY_VERSION: "test-policy" },
    "@/lib/observability/server-events": { requestEventFields() { return {}; }, writeServerEvent() {} },
  };
  const context = vm.createContext({
    exports, crypto: webcrypto,
    require(name) { assert.ok(name in modules, `Unexpected import: ${name}`); return modules[name]; },
  });
  vm.runInContext(compiled, context);
  return { calls, POST: exports.POST };
}

function request(body) {
  return new Request("https://openbound.example/api/account/delete", {
    method: "POST",
    headers: {
      Origin: "https://openbound.example",
      "Content-Type": "application/json",
      "Idempotency-Key": "018f47a2-6d62-7bb5-9b36-7fcacaa301bf",
    },
    body: JSON.stringify(body),
  });
}

for (const expectedUserId of [undefined, null, 42, {}, "", "account-a"]) {
  test(`changed/missing expected account ${JSON.stringify(expectedUserId)} rejects before any admin operation`, async () => {
    const harness = createHarness("account-b");
    const response = await harness.POST(request({ confirmation: "계정 삭제", expectedUserId }));
    assert.equal(response.status, 409);
    assert.deepEqual(await response.json(), { ok: false, code: "account_changed" });
    assert.deepEqual(harness.calls, ["getUser"]);
  });
}

test("matching expected account returns the exact deleted identity after global sign-out", async () => {
  const harness = createHarness("account-a");
  const response = await harness.POST(request({ confirmation: "계정 삭제", expectedUserId: "account-a" }));
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { ok: true, deletedAccountId: "account-a" });
  assert.ok(harness.calls.indexOf("signOut:global") < harness.calls.indexOf("delete:account-a"));
  assert.equal(response.headers.get("cache-control"), "no-store, private");
});
