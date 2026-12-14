import assert from "node:assert/strict";
import test from "node:test";
import {
  createSourcePersistenceRpc,
  persistYoutubeInventoryPlan,
  SourcePersistenceError,
} from "./persist-inventory.mjs";

function eligiblePlan() {
  return {
    persistenceEligible: true,
    payloads: [
      {
        schemaVersion: 1, collectionExternalId: "synthetic", providerCollectionId: "PL-TEST",
        sourceConnectorKey: "youtube:test", sourcePolicyKey: "test",
        inventoryScope: "api_visible_public_exact_playlist",
        observedAt: "2026-10-01T00:00:00Z", refreshDueAt: "2026-10-31T00:00:00Z",
        membershipCount: 0,
        persistenceEligible: true,
        activationEligible: false,
        publicationImpact: "none",
        homeImpact: "none",
        memberships: [],
        candidates: [
          {
            classification: { reasons: [] }, reviewState: "pending",
            publicationEligible: false,
          },
        ],
      },
    ],
  };
}

test("persists eligible collections only through the held-inventory RPC", async () => {
  const calls = [];
  const result = await persistYoutubeInventoryPlan({
    plan: eligiblePlan(),
    rpc: async (...args) => {
      calls.push(args);
      return {
        data: {
          runId: 1,
          snapshotId: 2,
          createdNewSnapshot: true,
          candidateCount: 1,
          activationChanged: false,
          publicationChanged: false,
          homeChanged: false,
        },
        error: null,
      };
    },
  });

  assert.equal(calls.length, 1);
  assert.equal(calls[0][0], "persist_source_collection_inventory");
  assert.equal(calls[0][1].request_payload.publicationImpact, "none");
  assert.equal(result.createdSnapshots, 1);
  assert.equal(result.candidatesHeld, 1);
  assert.equal(result.publicationChanged, false);
});

function batch() {
  const plan = eligiblePlan();
  for (const id of ["two", "three"]) plan.payloads.push({ ...structuredClone(plan.payloads[0]),
    collectionExternalId: id, providerCollectionId: "PL-" + id });
  return plan;
}
const receipt = (runId) => ({
  runId, snapshotId: 7, createdNewSnapshot: true, candidateCount: 1,
  activationChanged: false, publicationChanged: false, homeChanged: false,
});
test("an invalid later payload or duplicate playlist stops the whole batch before dispatch", async () => {
  for (const patch of [{ activationEligible: true }, { candidates: [] }, { membershipCount: 5 },
    { refreshDueAt: "2027-01-01T00:00:00Z" }, { providerCollectionId: "PL-TEST" }]) {
    const plan = batch();
    Object.assign(plan.payloads[2], patch);
    let calls = 0;
    await assert.rejects(persistYoutubeInventoryPlan({ plan, rpc: async () => { calls++; } }), SourcePersistenceError);
    assert.equal(calls, 0);
  }
});
test("a lost or inconsistent second receipt reports only confirmed run IDs and stops there", async () => {
  for (const failure of [null, receipt(1), { ...receipt(2), candidateCount: 7 }, { ...receipt(2), snapshotId: -1 }]) {
    let calls = 0;
    await assert.rejects(persistYoutubeInventoryPlan({ plan: batch(), rpc: async () => {
      if (++calls === 1) return { data: { ...receipt(1), raw: "private" } };
      if (!failure) throw Error("private");
      return { data: failure };
    } }), (error) => {
      assert.deepEqual(error.progress, { confirmedRunIds: [1], unconfirmedItem: 2, notAttempted: 1 });
      assert.doesNotMatch(JSON.stringify(error), /private/);
      return true;
    });
    assert.equal(calls, 2);
  }
});
test("refuses incomplete plans without invoking persistence", async () => {
  let called = false;

  await assert.rejects(
    persistYoutubeInventoryPlan({
      plan: { persistenceEligible: false, payloads: [] },
      rpc: async () => {
        called = true;
      },
    }),
    (error) =>
      error instanceof SourcePersistenceError &&
      error.safeCode === "source_persistence_plan_not_eligible",
  );
  assert.equal(called, false);
});

test("provider errors are reduced to safe codes", async () => {
  await assert.rejects(
    persistYoutubeInventoryPlan({
      plan: eligiblePlan(),
      rpc: async () => ({
        data: null,
        error: {
          code: "40001",
          message: "sensitive database detail",
        },
      }),
    }),
    (error) =>
      error instanceof SourcePersistenceError &&
      error.safeCode === "source_persistence_rpc_40001" &&
      !error.message.includes("sensitive"),
  );
});

test("modern secret keys use only the apikey header", async () => {
  let request;
  const rpc = createSourcePersistenceRpc({
    supabaseUrl: "https://project.supabase.co/",
    secretKey: "sb_secret_example",
    fetchImpl: async (...args) => {
      request = args;
      return new Response(
        JSON.stringify({
          runId: 1,
          snapshotId: 2,
          createdNewSnapshot: true,
          candidateCount: 1,
          activationChanged: false,
          publicationChanged: false,
          homeChanged: false,
        }),
        { status: 200 },
      );
    },
  });

  const result = await rpc("persist_source_collection_inventory", {
    request_payload: { persistenceEligible: true },
  });

  assert.equal(
    request[0],
    "https://project.supabase.co/rest/v1/rpc/persist_source_collection_inventory",
  );
  assert.equal(request[1].headers.apikey, "sb_secret_example");
  assert.equal("Authorization" in request[1].headers, false);
  assert.equal(result.error, null);
});

test("legacy service-role keys retain bearer authentication", async () => {
  let headers;
  const rpc = createSourcePersistenceRpc({
    supabaseUrl: "https://project.supabase.co",
    secretKey: "legacy-service-role-jwt",
    fetchImpl: async (_url, options) => {
      headers = options.headers;
      return new Response("{}", { status: 200 });
    },
  });

  await rpc("persist_source_collection_inventory", {});

  assert.equal(headers.apikey, "legacy-service-role-jwt");
  assert.equal(headers.Authorization, "Bearer legacy-service-role-jwt");
});

test("transport errors expose only safe provider codes", async () => {
  const rpc = createSourcePersistenceRpc({
    supabaseUrl: "https://project.supabase.co",
    secretKey: "sb_secret_example",
    fetchImpl: async () =>
      new Response(
        JSON.stringify({ code: "42501", message: "private database detail" }),
        { status: 403 },
      ),
  });

  const result = await rpc("persist_source_collection_inventory", {});

  assert.deepEqual(result, { data: null, error: { code: "42501" } });
});

test("legacy receipts do not invent a held count; malformed new receipts are unconfirmed", async () => {
  const submit = (fields) => persistYoutubeInventoryPlan({
    plan: eligiblePlan(),
    rpc: async () => ({ data: { ...receipt(1), ...fields } }),
  });
  const old = await submit({});
  assert.equal(old.observations, null);
  assert.equal(old.membershipOnly, null);
  assert.equal(old.replayedCollections, null);
  assert.equal(old.recordedHolds, null);
  const full = { relatedOnly: 0, replayed: false, heldAtReceipt: 0, changedCandidates: 0 };
  const current = await submit(full);
  assert.equal(current.membershipOnly, 0);
  assert.equal(current.recordedHolds, 0);
  assert.equal(current.replayedCollections, 0);
  for (const invalid of [
    { replayed: false }, { ...full, replayed: true }, { ...full, changedCandidates: 2 },
    { ...full, relatedOnly: 1 }, { ...full, heldAtReceipt: -1 }, { ...full, relatedOnly: 0.1 },
  ]) {
    await assert.rejects(() => submit(invalid),
      (err) => err.safeCode === "source_persistence_receipt_invalid" && err.progress?.unconfirmedItem === 1);
  }
});
