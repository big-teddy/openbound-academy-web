import type { HomeCatalog } from "@/data/catalog";
import {
  AdminOperationsError, createAdminOperationsSnapshot, executeAdminMetadataCommand,
  parseAdminOperationsSnapshot, validateAdminMetadataCommand,
  type AdminMetadataCommand, type AdminOperationsSnapshot,
} from "@/data/admin-operations";

export const ADMIN_PREVIEW_OPERATIONS_KEY = "openbound:admin-operations-preview:v1";
export const ADMIN_PREVIEW_ACTOR = { id: "local-preview-operator", role: "lead_curator" } as const;
const MAX_BYTES = 600_000;
type StorageLike = Pick<Storage, "getItem" | "setItem">;
type Receipt = { requestId: string; fingerprint: string };
type Envelope = { schemaVersion: 1; snapshot: AdminOperationsSnapshot; receipts: Receipt[] };
export type PreviewOperationsLoad = {
  snapshot: AdminOperationsSnapshot; status: "ready" | "unavailable" | "corrupt"; message: string | null;
};

function initial(): Envelope { return { schemaVersion: 1, snapshot: createAdminOperationsSnapshot(ADMIN_PREVIEW_ACTOR), receipts: [] }; }
function getStorage(): StorageLike | null { try { return typeof window === "undefined" ? null : window.localStorage; } catch { return null; } }

function readEnvelope(storage: StorageLike | null): Envelope {
  if (!storage) throw new AdminOperationsError("storage_unavailable", "브라우저 저장소를 사용할 수 없어 미리보기 변경을 저장할 수 없습니다.");
  let raw: string | null;
  try { raw = storage.getItem(ADMIN_PREVIEW_OPERATIONS_KEY); }
  catch { throw new AdminOperationsError("storage_unavailable", "브라우저 저장소를 읽을 수 없습니다. 변경은 저장하지 않았습니다."); }
  if (raw === null) return initial();
  try {
    if (raw.length > MAX_BYTES) throw new Error("oversized");
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("invalid envelope");
    const envelope = parsed as Record<string, unknown>;
    const snapshot = parseAdminOperationsSnapshot(envelope.snapshot);
    if (envelope.schemaVersion !== 1 || !snapshot.ok || !Array.isArray(envelope.receipts) || envelope.receipts.length > 2000) throw new Error("invalid schema");
    if (snapshot.value.actor.id !== ADMIN_PREVIEW_ACTOR.id || snapshot.value.actor.role !== ADMIN_PREVIEW_ACTOR.role) throw new Error("invalid preview actor");
    const receipts = envelope.receipts.map((value: unknown) => {
      if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("invalid receipt");
      const receipt = value as Record<string, unknown>;
      if (typeof receipt.requestId !== "string" || typeof receipt.fingerprint !== "string" || receipt.fingerprint.length > 12_000) throw new Error("invalid receipt");
      return { requestId: receipt.requestId, fingerprint: receipt.fingerprint };
    });
    if (new Set(receipts.map((row) => row.requestId)).size !== receipts.length) throw new Error("duplicate receipt");
    if (snapshot.value.audit.some((event) => !receipts.some((receipt) => receipt.requestId === event.id))) throw new Error("missing receipt");
    return { schemaVersion: 1, snapshot: snapshot.value, receipts };
  } catch {
    throw new AdminOperationsError("storage_corrupt", "저장된 미리보기 작업 데이터가 올바르지 않아 저장을 중지했습니다. 기존 데이터를 덮어쓰지는 않았습니다.");
  }
}

export function readPreviewOperations(storage: StorageLike | null = getStorage()): PreviewOperationsLoad {
  try { return { snapshot: readEnvelope(storage).snapshot, status: "ready", message: null }; }
  catch (error) { return { snapshot: initial().snapshot, status: error instanceof AdminOperationsError && error.code === "storage_corrupt" ? "corrupt" : "unavailable", message: error instanceof Error ? error.message : "미리보기 저장소를 확인할 수 없습니다." }; }
}

function applyPreviewCommand(catalog: HomeCatalog, input: AdminMetadataCommand, storage: StorageLike | null, now: string) {
  const validation = validateAdminMetadataCommand(input);
  if (!validation.ok) throw new AdminOperationsError(validation.code, validation.message);
  const command = validation.value;
  const envelope = readEnvelope(storage);
  const fingerprint = JSON.stringify(command);
  const receipt = envelope.receipts.find((row) => row.requestId === command.requestId);
  if (receipt) {
    if (receipt.fingerprint !== fingerprint) throw new AdminOperationsError("request_conflict", "같은 요청 번호로 다른 변경을 보낼 수 없습니다.");
    return envelope.snapshot;
  }
  const snapshot = executeAdminMetadataCommand(catalog, envelope.snapshot, command, now);
  const next: Envelope = { schemaVersion: 1, snapshot, receipts: [...envelope.receipts, { requestId: command.requestId, fingerprint }] };
  const verified = parseAdminOperationsSnapshot(snapshot);
  if (!verified.ok || next.receipts.length > 2000) throw new AdminOperationsError("storage_unavailable", "미리보기 작업 보관 한도에 도달해 저장하지 않았습니다.");
  const raw = JSON.stringify(next);
  if (raw.length > MAX_BYTES) throw new AdminOperationsError("storage_unavailable", "미리보기 저장 공간이 가득 차 변경을 저장하지 않았습니다.");
  try { storage!.setItem(ADMIN_PREVIEW_OPERATIONS_KEY, raw); }
  catch { throw new AdminOperationsError("storage_unavailable", "브라우저 저장 공간에 기록하지 못했습니다. 변경은 저장되지 않았습니다."); }
  return snapshot;
}

/** The lock covers the fresh read, version checks, transition and storage write. */
export async function savePreviewOperationsCommand(
  catalog: HomeCatalog, command: AdminMetadataCommand, storage: StorageLike | null = getStorage(),
  now = new Date().toISOString(),
): Promise<AdminOperationsSnapshot> {
  const run = () => applyPreviewCommand(catalog, command, storage, now);
  if (typeof navigator !== "undefined" && navigator.locks) return navigator.locks.request(ADMIN_PREVIEW_OPERATIONS_KEY, run);
  // The fallback remains a synchronous local-only transaction. Live operations
  // always use the server's atomic revision check and never call this driver.
  return run();
}
