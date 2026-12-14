import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { checkedWriteRpc } from "./write-preflight.mjs";

const expectedProject = "q".repeat(20);
const url = "https://" + expectedProject + ".supabase.co";
const config = {
  OPENBOUND_SOURCE_PERSISTENCE_ACK: "development-private-review-only",
  SUPABASE_URL: url,
  SUPABASE_SECRET_KEY: "fixture-only",
};

test("write preflight requires an independent expected project, consistent URLs and operation-specific approval", () => {
  const checked = (env, ref = expectedProject, action = "inventory") =>
    checkedWriteRpc({ env, expectedProject: ref, action, fetchImpl: () => assert.fail() });
  assert.equal(typeof checked(config), "function");
  assert.throws(() => checked(config, expectedProject, "announcement"), /write_ack_missing/);
  assert.throws(() => checked(config, ""), /expected_project_required/);
  assert.throws(() => checked(config, "a".repeat(20)), /project_mismatch/);
  for (const extra of [
    { SUPABASE_URL: url + "/other" }, { SUPABASE_URL: url + "?query" },
    { NEXT_PUBLIC_SUPABASE_URL: url + ".example.invalid" }, { SUPABASE_URL: url.replace("https", "http") },
  ]) assert.throws(() => checked({ ...config, ...extra }), /project_mismatch/);
});

test("CLI rejects an unapproved or mismatched inventory run before the first provider request", () => {
  // The test child has no inherited credentials and all HTTP is replaced at startup.
  const block = "globalThis.fetch = () => { process.exit(72); };";
  const script = fileURLToPath(new URL("./run-youtube-persistence.mjs", import.meta.url));
  for (const [settings, error] of [
    [{}, "write_ack_missing"],
    [{ ...config, SUPABASE_URL: url + ".example.invalid" }, "project_mismatch"],
  ]) {
    const result = spawnSync(process.execPath, [
      "--import", "data:text/javascript," + encodeURIComponent(block),
      script, "--summary", "--commit", "--expect-project", expectedProject,
    ], { env: { ...settings, YOUTUBE_API_KEY: "fixture-only" }, timeout: 5000, encoding: "utf8" });
    assert.equal(result.status, 1);
    assert.ok(result.stderr.includes(error));
    assert.doesNotMatch(result.stdout + result.stderr, /fixture-only/);
  }
});

test("HTTP failures return only an exact allowlisted reason for this operation", async () => {
  for (const [message, pass] of [
    ["catalog_change_review_membership_stale", true],
    ["catalog_change_review_membership_stale: untrusted suffix", false],
    ["source_inventory_busy", false],
  ]) {
    const send = checkedWriteRpc({
      action: "announcement", expectedProject,
      env: { ...config, OPENBOUND_CATALOG_PUBLICATION_ACK: "reviewed-catalog-change" },
      fetchImpl: async () => new Response(JSON.stringify({ code: "P0001", message, hint: "private" }), { status: 400 }),
    });
    assert.throws(() => send("publish_reviewed_catalog_change", {}), /guarded_request_required/);
    const data = { request_payload: { schemaVersion: 2 } };
    assert.throws(() => send("persist_source_collection_inventory", data), /guarded_request_required/);
    const response = await send("publish_reviewed_catalog_change", data);
    assert.deepEqual(response, { data: null, error: pass ? { code: "P0001", message } : { code: "P0001" } });
  }
});
