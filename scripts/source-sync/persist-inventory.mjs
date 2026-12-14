import { summarizeInventoryCandidates } from "./inventory-summary.mjs";
// Do not forward server messages verbatim. Expose only fixed operator actions.
const inventoryReasons = new Set([
  "source_persistence_schema_version_unsupported", "source_observation_invalid", "source_observation_ambiguous", "source_observation_stale",
  "source_connector_not_approved", "source_connector_policy_mismatch",
  "source_snapshot_mismatch", "source_collection_binding_changed",
  "source_candidate_evidence_conflict", "source_inventory_mismatch", "source_inventory_busy",
  "source_collection_retention_window_invalid", "source_candidate_review_hold_required",
]);
const reviewReasons = new Set([
  "catalog_change_review_observation_changed", "catalog_change_review_inventory_busy",
  "catalog_change_review_membership_stale", "catalog_change_review_lecture_source_mismatch",
  "catalog_change_review_revision_changed", "catalog_change_review_schema_version_unsupported",
  "catalog_change_review_candidate_version_changed", "catalog_change_review_reviewer_not_authorized",
  "catalog_change_review_target_authority_mismatch", "catalog_change_review_idempotency_conflict",
]);

export class SourcePersistenceError extends Error {
  constructor(safeCode) {
    super(safeCode);
    this.name = "SourcePersistenceError";
    this.safeCode = safeCode;
  }
}

export function createSourcePersistenceRpc({
  supabaseUrl,
  secretKey,
  fetchImpl = globalThis.fetch,
}) {
  const baseUrl = normalizeSupabaseUrl(supabaseUrl);
  const normalizedSecretKey = secretKey?.trim();

  if (!baseUrl || !normalizedSecretKey || typeof fetchImpl !== "function") {
    throw new SourcePersistenceError("source_persistence_rpc_unavailable");
  }

  return async (functionName, parameters) => {
    if (!/^[a-z][a-z0-9_]*$/.test(functionName)) {
      return {
        data: null,
        error: { code: "source_persistence_rpc_name_invalid" },
      };
    }

    const headers = {
      apikey: normalizedSecretKey,
      "Content-Type": "application/json",
    };

    // Supabase's modern sb_secret_ keys must be sent through `apikey` only.
    // Legacy JWT service-role keys still require the bearer header.
    if (!normalizedSecretKey.startsWith("sb_secret_")) {
      headers.Authorization = `Bearer ${normalizedSecretKey}`;
    }

    try {
      const response = await fetchImpl(
        `${baseUrl}/rest/v1/rpc/${functionName}`,
        {
          method: "POST",
          redirect: "error",
          signal: AbortSignal.timeout(30_000),
          headers,
          body: JSON.stringify(parameters),
        },
      );
      const payload = await readJsonResponse(response);

      if (!response.ok) {
        const reason = payload?.message;
        const recognized = functionName === "publish_reviewed_catalog_change"
          ? reviewReasons.has(reason)
          : functionName === "persist_source_collection_inventory" && inventoryReasons.has(reason);
        return {
          data: null,
          error: {
            code: typeof payload?.code === "string" && /^[A-Z0-9]{5}$/.test(payload.code)
              ? payload.code : String(response.status),
            ...(recognized ? { message: reason } : {}),
          },
        };
      }

      return { data: payload, error: null };
    } catch {
      return {
        data: null,
        error: { code: "source_persistence_network_failed" },
      };
    }
  };
}

export async function persistYoutubeInventoryPlan({ plan, rpc }) {
  if (
    plan?.persistenceEligible !== true ||
    !Array.isArray(plan.payloads) ||
    plan.payloads.length === 0
  ) {
    throw new SourcePersistenceError("source_persistence_plan_not_eligible");
  }
  if (typeof rpc !== "function") {
    throw new SourcePersistenceError("source_persistence_rpc_unavailable");
  }

  // Validate the entire batch before the first request. A provider may have
  // committed before losing its response: never retry or infer a rollback here.
  const payloads = structuredClone(plan.payloads);
  const collections = new Set();
  const playlists = new Set();
  for (const payload of payloads) {
    assertFailClosedPayload(payload);
    if (collections.has(payload.collectionExternalId) || playlists.has(payload.providerCollectionId)) {
      throw new SourcePersistenceError("source_persistence_duplicate_collection");
    }
    collections.add(payload.collectionExternalId);
    playlists.add(payload.providerCollectionId);
  }
  const results = [];
  const runIds = new Set();
  for (const request of payloads) {
    const expected = request.candidates.length;
    let failure = "source_persistence_rpc_failed";
    let response;
    try {
      response = await rpc("persist_source_collection_inventory", { request_payload: request });
    } catch {
      // Never log a thrown transport object; it can contain headers or a body.
    }
    if (response?.error) failure = inventoryReasons.has(response.error.message)
      ? response.error.message : normalizeRpcErrorCode(response.error.code);
    else if (response) {
      const receipt = response.data;
      if (isPersistenceReceipt(receipt, expected, request.schemaVersion) && !runIds.has(receipt.runId)) {
        runIds.add(receipt.runId);
        results.push({
          runId: receipt.runId, snapshotId: receipt.snapshotId,
          createdNewSnapshot: receipt.createdNewSnapshot, candidateCount: receipt.candidateCount,
          replayed: receipt.replayed ?? null, relatedOnly: receipt.relatedOnly ?? null,
          heldAtReceipt: receipt.heldAtReceipt ?? null, changedCandidates: receipt.changedCandidates ?? null,
          activationChanged: false, publicationChanged: false, homeChanged: false,
        });
        continue;
      }
      failure = "source_persistence_receipt_invalid";
    }
    const problem = new SourcePersistenceError(failure);
    problem.progress = {
      confirmedRunIds: results.map((row) => row.runId),
      unconfirmedItem: results.length + 1, // 1-based in the input plan.
      notAttempted: payloads.length - results.length - 1,
    };
    throw problem;
  }

  return {
    persistedCollections: results.length,
    createdSnapshots: results.filter((result) => result.createdNewSnapshot)
      .length,
    // Compatibility: old servers count submissions, not the current queue.
    // The CLI uses the explicit figures below instead of this legacy total.
    candidatesHeld: results.reduce((n, row) => n + (row.heldAtReceipt ?? row.candidateCount), 0),
    observations: summarizeInventoryCandidates(payloads),
    replayedCollections: results.every((r) => r.replayed !== null)
      ? results.filter((r) => r.replayed).length : null,
    recordedHolds: results.every((r) => r.heldAtReceipt !== null)
      ? results.reduce((n, row) => n + row.heldAtReceipt, 0) : null,
    membershipOnly: results.every((r) => r.relatedOnly !== null)
      ? results.reduce((n, row) => n + row.relatedOnly, 0) : null,
    activationChanged: false,
    publicationChanged: false,
    homeChanged: false,
    receipts: results,
  };
}

function assertFailClosedPayload(payload) {
  const from = Date.parse(payload?.observedAt);
  const due = Date.parse(payload?.refreshDueAt);
  if (
    ![1, 2].includes(payload?.schemaVersion) || payload.persistenceEligible !== true ||
    payload.activationEligible !== false || payload.publicationImpact !== "none" || payload.homeImpact !== "none" ||
    ![payload.collectionExternalId, payload.providerCollectionId, payload.sourceConnectorKey, payload.sourcePolicyKey]
      .every((id) => typeof id === "string" && id.trim()) ||
    payload.inventoryScope !== "api_visible_public_exact_playlist" ||
    !Number.isFinite(from) || !Number.isFinite(due) || due <= from || due - from > 30 * 86_400_000 ||
    !Array.isArray(payload.memberships) || payload.memberships.length !== payload.membershipCount ||
    !Array.isArray(payload.candidates) || !payload.candidates.length ||
    payload.candidates.some((candidate) =>
      candidate?.reviewState !== "pending" || candidate.publicationEligible !== false ||
      !Array.isArray(candidate.classification?.reasons))
  ) {
    throw new SourcePersistenceError("source_persistence_payload_not_fail_closed");
  }
}

function isPersistenceReceipt(value, expected, schemaVersion) {
  return (
    value &&
    typeof value === "object" &&
    Number.isSafeInteger(value.runId) && value.runId > 0 &&
    Number.isSafeInteger(value.snapshotId) && value.snapshotId > 0 &&
    typeof value.createdNewSnapshot === "boolean" &&
    value.candidateCount === expected &&
    ((schemaVersion === 1 && ["relatedOnly", "replayed", "heldAtReceipt", "changedCandidates"].every((key) => !Object.hasOwn(value, key))) ||
      (typeof value.replayed === "boolean" && (!value.replayed || !value.createdNewSnapshot) &&
        Number.isSafeInteger(value.relatedOnly) && value.relatedOnly >= 0 && value.relatedOnly < expected &&
        [value.heldAtReceipt, value.changedCandidates].every((n) =>
          Number.isSafeInteger(n) && n >= 0 && n <= expected - value.relatedOnly))) &&
    value.activationChanged === false &&
    value.publicationChanged === false &&
    value.homeChanged === false
  );
}

function normalizeRpcErrorCode(value) {
  return typeof value === "string" && /^[A-Z0-9]{5}$/.test(value)
    ? `source_persistence_rpc_${value.toLowerCase()}`
    : "source_persistence_rpc_failed";
}

function normalizeSupabaseUrl(value) {
  if (typeof value !== "string" || value.trim() === "") return null;

  try {
    const parsed = new URL(value.trim());
    if (parsed.protocol !== "https:" || parsed.username || parsed.password ||
        parsed.pathname !== "/" || parsed.search || parsed.hash) return null;
    return parsed.origin;
  } catch {
    return null;
  }
}

async function readJsonResponse(response) {
  const body = await response.text();
  if (!body) return null;

  try {
    return JSON.parse(body);
  } catch {
    return null;
  }
}
