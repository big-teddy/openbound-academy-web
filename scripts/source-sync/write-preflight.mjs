import { createSourcePersistenceRpc, SourcePersistenceError } from "./persist-inventory.mjs";

// A server credential or a checked-in example value does not select a target.
// Require the operator to name the intended hosted project for this invocation.
// The CLI has no default write target and no production/nonproduction fallback.
export function checkedWriteRpc({ env, expectedProject, action, fetchImpl }) {
  const staging = action === "inventory";
  if (!staging && action !== "announcement") {
    throw new SourcePersistenceError("source_persistence_action_invalid");
  }
  const prefix = staging ? "source_persistence" : "catalog_change_publication";
  const ack = staging ? env.OPENBOUND_SOURCE_PERSISTENCE_ACK : env.OPENBOUND_CATALOG_PUBLICATION_ACK;
  const needed = staging ? "development-private-review-only" : "reviewed-catalog-change";
  if (ack?.trim() !== needed) throw new SourcePersistenceError(prefix + "_write_ack_missing");
  if (typeof expectedProject !== "string" || !/^[a-z0-9]{20}$/.test(expectedProject)) {
    throw new SourcePersistenceError(prefix + "_expected_project_required");
  }
  const configured = [env.SUPABASE_URL, env.NEXT_PUBLIC_SUPABASE_URL]
    .map((url) => url?.trim()).filter(Boolean);
  const secretKey = (env.SUPABASE_SECRET_KEY ?? env.SUPABASE_SERVICE_ROLE_KEY)?.trim();
  if (!configured.length || !secretKey) {
    throw new SourcePersistenceError(prefix + "_server_credentials_missing");
  }
  const supabaseUrl = "https://" + expectedProject + ".supabase.co";
  if (!configured.every((url) => url === supabaseUrl || url === supabaseUrl + "/")) {
    throw new SourcePersistenceError(prefix + "_project_mismatch");
  }
  const rpc = createSourcePersistenceRpc({ supabaseUrl, secretKey, fetchImpl });
  const operation = staging ? "persist_source_collection_inventory" : "publish_reviewed_catalog_change";
  return (name, parameters) => {
    if (name !== operation || parameters?.request_payload?.schemaVersion !== 2) {
      throw new SourcePersistenceError(prefix + "_guarded_request_required");
    }
    return rpc(name, parameters);
  };
}
