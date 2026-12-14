"use client";

import { clearVolatileLearnerDrafts } from "./volatile-note-drafts.ts";

export const LOCAL_LEARNER_OWNER_KEY = "openbound.learner-owner:v1";
export const LOCAL_SAVED_COURSES_KEY = "openbound.saved-courses:v1";
export const LOCAL_NOTES_KEY_PREFIX = "openbound.notes:v2:";
export const LOCAL_NOTE_DRAFT_KEY_PREFIX = "openbound.note-draft:v1:";
export const LOCAL_PROGRESS_KEY = "openbound.learning:v1";
export const LOCAL_VIDEO_PROGRESS_KEY = "openbound.learning:youtube:v1";
// Authenticated recovery journals have their own per-account namespace. They
// must not inherit the first learner's shared anonymous-device ownership.
export const LOCAL_PENDING_LEARNING_WRITES_KEY_PREFIX = "openbound.pending-learning-writes:v1:";
const pendingLearningWritesNamespace = "openbound.pending-learning-writes:";

export function getPendingLearningAccountKeyPrefix(viewerId: string) {
  return `${LOCAL_PENDING_LEARNING_WRITES_KEY_PREFIX}${encodeURIComponent(viewerId)}:`;
}

function pendingKeyBelongsTo(key: string, viewerId: string) {
  // Raw backups retain future versions and malformed payloads, but only when
  // the key itself identifies the exact account without reading the payload.
  const match = /^openbound\.pending-learning-writes:v\d+:([^:]+):/.exec(key);
  if (!match) return false;
  try { return decodeURIComponent(match[1]) === viewerId; } catch { return false; }
}

function hasAccountPendingLearningWrites(viewerId: string) {
  if (typeof window === "undefined") return false;
  for (const storageName of ["localStorage", "sessionStorage"] as const) {
    try {
      const storage = window[storageName];
      for (let index = 0; index < storage.length; index += 1) {
        const key = storage.key(index);
        if (key && pendingKeyBelongsTo(key, viewerId)) return true;
      }
    } catch {
      // The other readable scope can still confirm a pending request. Never
      // inspect unrelated account payloads to infer ownership.
    }
  }
  return false;
}

type StorageInspection = {
  available: boolean;
  hasLearnerData: boolean;
};

export type LocalLearnerOwnership =
  | { kind: "empty" }
  | { kind: "unclaimed" }
  | { kind: "owned"; ownerId: string; ownedByViewer: boolean }
  | { kind: "corrupt" }
  | { kind: "unavailable" };

export type LocalLearnerClaimResult =
  | "empty"
  | "claimed"
  | "owned"
  | "foreign"
  | "corrupt"
  | "cancelled"
  | "unavailable";

export type LocalLearnerMigrationOutcome =
  | "settled"
  | "pending"
  | "blocked"
  | "unknown";

type LearnerStorageName = "localStorage" | "sessionStorage";

export type OwnedLearnerDeviceSnapshot = {
  ownerId: string;
  records: Array<{ storage: LearnerStorageName; key: string; value: string }>;
  ownerMarkers: Array<{ storage: LearnerStorageName; value: string | null }>;
};

export type AccountLearnerDeviceInspection =
  | { kind: "owned"; snapshot: OwnedLearnerDeviceSnapshot }
  | { kind: "empty" | "unclaimed" | "foreign" | "corrupt" | "unavailable" };

let localMigrationTail: Promise<void> = Promise.resolve();

function collectionHasEntries(key: string, value: string | null) {
  if (value === null) return false;
  try {
    const parsed: unknown = JSON.parse(value);
    const progressKey = key === LOCAL_PROGRESS_KEY || key === LOCAL_VIDEO_PROGRESS_KEY;
    if (!progressKey && Array.isArray(parsed)) {
      return parsed.length > 0;
    }
    if (progressKey && parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return Object.keys(parsed).length > 0;
    }
    // A scalar or wrong collection shape is unknown data, not empty data.
    return true;
  } catch {
    // Unknown learner data must be protected rather than overwritten.
    return true;
  }
}

function inspectStorage(storageName: "localStorage" | "sessionStorage"):
  StorageInspection {
  try {
    const storage = window[storageName];
    let hasLearnerData = false;

    hasLearnerData =
      collectionHasEntries(LOCAL_PROGRESS_KEY, storage.getItem(LOCAL_PROGRESS_KEY)) ||
      collectionHasEntries(LOCAL_VIDEO_PROGRESS_KEY, storage.getItem(LOCAL_VIDEO_PROGRESS_KEY)) ||
      collectionHasEntries(LOCAL_SAVED_COURSES_KEY, storage.getItem(LOCAL_SAVED_COURSES_KEY));

    for (let index = 0; index < storage.length; index += 1) {
      const key = storage.key(index);
      if (
        key?.startsWith(LOCAL_NOTES_KEY_PREFIX) &&
        collectionHasEntries(key, storage.getItem(key))
      ) {
        hasLearnerData = true;
        break;
      }
      if (key?.startsWith(LOCAL_NOTE_DRAFT_KEY_PREFIX)) {
        const draft = storage.getItem(key);
        if (draft?.trim()) {
          hasLearnerData = true;
          break;
        }
      }
    }

    return { available: true, hasLearnerData };
  } catch {
    return { available: false, hasLearnerData: false };
  }
}

function readOwnerRecord():
  | { available: false; ownerId: null; corrupt: false }
  | { available: true; ownerId: string | null; corrupt: boolean } {
  let accessibleStorage = false;
  const ownerIds = new Set<string>();
  for (const storageName of ["localStorage", "sessionStorage"] as const) {
    let raw: string | null;
    try {
      raw = window[storageName].getItem(LOCAL_LEARNER_OWNER_KEY);
      accessibleStorage = true;
    } catch {
      // The other storage may still provide a safe session-scoped fallback.
      continue;
    }
    if (raw === null) continue;
    try {
      const parsed: unknown = JSON.parse(raw);
      if (
        !parsed ||
        typeof parsed !== "object" ||
        !("ownerId" in parsed) ||
        typeof parsed.ownerId !== "string" ||
        parsed.ownerId.length < 1
      ) {
        return { available: true, ownerId: null, corrupt: true };
      }
      ownerIds.add(parsed.ownerId);
    } catch {
      // A readable but malformed claim must never become anonymous data.
      return { available: true, ownerId: null, corrupt: true };
    }
  }
  if (!accessibleStorage) {
    return { available: false, ownerId: null, corrupt: false };
  }
  if (ownerIds.size > 1) {
    return { available: true, ownerId: null, corrupt: true };
  }
  return {
    available: true,
    ownerId: ownerIds.values().next().value ?? null,
    corrupt: false,
  };
}

export function getLocalLearnerOwnership(
  viewerId: string | null = null,
): LocalLearnerOwnership {
  if (typeof window === "undefined") return { kind: "empty" };

  const local = inspectStorage("localStorage");
  const session = inspectStorage("sessionStorage");
  const owner = readOwnerRecord();
  if ((!local.available && !session.available) || !owner.available) {
    return { kind: "unavailable" };
  }
  if (!local.hasLearnerData && !session.hasLearnerData) {
    return { kind: "empty" };
  }
  if (owner.corrupt) return { kind: "corrupt" };
  if (!owner.ownerId) return { kind: "unclaimed" };
  return {
    kind: "owned",
    ownerId: owner.ownerId,
    ownedByViewer: Boolean(viewerId && owner.ownerId === viewerId),
  };
}

export function getLocalLearnerMigrationOutcome(
  viewerId: string,
): LocalLearnerMigrationOutcome {
  const ownership = getLocalLearnerOwnership(viewerId);
  if (ownership.kind === "empty") return hasAccountPendingLearningWrites(viewerId) ? "pending" : "settled";
  if (ownership.kind === "unavailable") return "unknown";
  if (ownership.kind === "corrupt") return "blocked";
  if (ownership.kind === "unclaimed") return "pending";
  return ownership.ownedByViewer ? "pending" : "blocked";
}

/**
 * Assigns anonymous learner data to the first authenticated user observed in
 * this browser and verifies the marker after writing it. A different account
 * can still use the app, but must not upload or overwrite the protected device
 * records.
 */
export function claimLocalLearnerData(userId: string): LocalLearnerClaimResult {
  const ownership = getLocalLearnerOwnership(userId);
  if (ownership.kind === "empty") return "empty";
  if (ownership.kind === "unavailable") return "unavailable";
  if (ownership.kind === "corrupt") return "corrupt";
  if (ownership.kind === "owned") {
    return ownership.ownedByViewer ? "owned" : "foreign";
  }

  const serialized = JSON.stringify({
    ownerId: userId,
    claimedAt: new Date().toISOString(),
  });
  let wroteMarker = false;
  for (const storageName of ["localStorage", "sessionStorage"] as const) {
    try {
      window[storageName].setItem(LOCAL_LEARNER_OWNER_KEY, serialized);
      wroteMarker = true;
    } catch {
      // Try the remaining storage scope.
    }
  }
  const verified = getLocalLearnerOwnership(userId);
  if (
    wroteMarker &&
    verified.kind === "owned" &&
    verified.ownedByViewer
  ) {
    return "claimed";
  }
  return "unavailable";
}

export function canAccessLocalLearnerData(viewerId: string | null = null) {
  const ownership = getLocalLearnerOwnership(viewerId);
  if (ownership.kind === "empty" && !viewerId) {
    removeLearnerDeviceValue(LOCAL_LEARNER_OWNER_KEY);
  }
  return ownership.kind === "empty" ||
    ownership.kind === "unclaimed" ||
    (ownership.kind === "owned" && ownership.ownedByViewer);
}

export async function claimLocalLearnerDataSafely(
  userId: string,
  isCurrent: () => boolean = () => true,
) {
  // A queued Web Lock can outlive the account that requested it. Check inside
  // the lock, before claiming any records created by a later session.
  const claim = () => isCurrent() ? claimLocalLearnerData(userId) : "cancelled" as const;
  if (
    typeof navigator !== "undefined" &&
    "locks" in navigator &&
    navigator.locks
  ) {
    try {
      return await navigator.locks.request(
        "openbound-learner-owner",
        { mode: "exclusive" },
        claim,
      );
    } catch {
      // A restricted browser may expose the API but reject lock acquisition.
      return claim();
    }
  }
  return claim();
}

export async function canMigrateLocalLearnerDataSafely(
  userId: string,
  isCurrent: () => boolean = () => true,
) {
  const result = await claimLocalLearnerDataSafely(userId, isCurrent);
  return result === "empty" || result === "claimed" || result === "owned";
}

/** Serialize the complete local-to-account mutation, not only owner claiming. */
export async function withLocalLearnerMigrationLock<T>(
  operation: () => Promise<T>,
): Promise<T> {
  if (
    typeof navigator !== "undefined" &&
    "locks" in navigator &&
    navigator.locks
  ) {
    let operationStarted = false;
    try {
      return await navigator.locks.request(
        "openbound-learner-migration",
        { mode: "exclusive" },
        async () => {
          operationStarted = true;
          return operation();
        },
      );
    } catch (error) {
      // Never replay a network mutation when the callback itself failed.
      if (operationStarted) throw error;
    }
  }

  const previous = localMigrationTail;
  let release: () => void = () => undefined;
  localMigrationTail = new Promise<void>((resolve) => {
    release = resolve;
  });
  await previous;
  try {
    return await operation();
  } finally {
    release();
  }
}

export function hasPendingLocalLearnerData(userId: string | null = null) {
  if (userId && hasAccountPendingLearningWrites(userId)) return true;
  const ownership = getLocalLearnerOwnership(userId);
  if (
    ownership.kind === "empty" ||
    ownership.kind === "unavailable" ||
    ownership.kind === "corrupt"
  ) {
    return false;
  }
  if (ownership.kind === "owned") return ownership.ownedByViewer;
  return true;
}

/** Clear a settled claim so a later signed-out learner starts a fresh scope. */
export function releaseLocalLearnerClaimIfSettled(userId: string) {
  if (typeof window === "undefined") return false;
  const ownership = getLocalLearnerOwnership(userId);
  if (ownership.kind !== "empty") return false;

  const owner = readOwnerRecord();
  if (owner.available && owner.ownerId === userId) {
    return removeLearnerDeviceValue(LOCAL_LEARNER_OWNER_KEY);
  }
  return true;
}

export function readLearnerDeviceValue(
  key: string,
  options: { promoteSession?: boolean } = {},
) {
  if (typeof window === "undefined") return null;
  let localAccessible = false;
  try {
    const value = window.localStorage.getItem(key);
    localAccessible = true;
    if (value !== null) return value;
  } catch {
    // Session storage can preserve the current tab when persistence is denied.
  }

  try {
    const sessionValue = window.sessionStorage.getItem(key);
    if (sessionValue !== null && localAccessible && options.promoteSession !== false) {
      try {
        window.localStorage.setItem(key, sessionValue);
        window.sessionStorage.removeItem(key);
      } catch {
        // Keep the session value when promotion is rejected.
      }
    }
    return sessionValue;
  } catch {
    return null;
  }
}

export type LearnerDeviceValueSnapshot = {
  key: string;
  scopes: Array<{
    storage: LearnerStorageName;
    value: string | null;
    ownerMarker: string | null;
  }>;
};

/** Read exact bytes in both scopes, without promoting or normalizing them. */
export function captureLearnerDeviceValue(key: string): LearnerDeviceValueSnapshot | null {
  if (typeof window === "undefined") return null;
  try {
    return {
      key,
      scopes: (["localStorage", "sessionStorage"] as const).map((storage) => ({
        storage,
        value: window[storage].getItem(key),
        ownerMarker: window[storage].getItem(LOCAL_LEARNER_OWNER_KEY),
      })),
    };
  } catch {
    // An unreadable scope is not proof of an absent source record.
    return null;
  }
}

/**
 * Read every available device scope independently for display-only recovery.
 * Unlike captureLearnerDeviceValue, this snapshot is not mutation-safe: callers
 * must never use it to replace or retire storage when another scope was unreadable.
 */
export function readAvailableLearnerDeviceSnapshot(
  key: string,
): LearnerDeviceValueSnapshot | null {
  if (typeof window === "undefined") return null;
  const scopes: LearnerDeviceValueSnapshot["scopes"] = [];
  for (const storage of ["localStorage", "sessionStorage"] as const) {
    try {
      scopes.push({
        storage,
        value: window[storage].getItem(key),
        ownerMarker: window[storage].getItem(LOCAL_LEARNER_OWNER_KEY),
      });
    } catch {
      // A readable peer scope may still provide a safe display-only fallback.
    }
  }
  return scopes.length ? { key, scopes } : null;
}

export function inspectLearnerDeviceSnapshotValue(snapshot: LearnerDeviceValueSnapshot) {
  const values = snapshot.scopes.flatMap(({ value }) => value === null ? [] : [value]);
  if (values.some((value) => value !== values[0])) {
    return { kind: "conflict" } as const;
  }
  return { kind: "available", value: values[0] ?? null } as const;
}

export function isLearnerDeviceSnapshotAccessible(
  snapshot: LearnerDeviceValueSnapshot,
  viewerId: string | null,
  requireOwner = false,
) {
  let matchingOwner = false;
  for (const { ownerMarker } of snapshot.scopes) {
    if (ownerMarker === null) continue;
    try {
      const parsed: unknown = JSON.parse(ownerMarker);
      if (!viewerId || !parsed || typeof parsed !== "object" ||
        !("ownerId" in parsed) || parsed.ownerId !== viewerId) return false;
      matchingOwner = true;
    } catch {
      return false;
    }
  }
  return matchingOwner || !requireOwner;
}

/** Only fully inspected, unchanged sources may be replaced or retired. */
export function replaceLearnerDeviceSnapshot(
  snapshot: LearnerDeviceValueSnapshot,
  nextValue: string | null,
) {
  if (!isLearnerRecordKey(snapshot.key)) return false;
  const current = captureLearnerDeviceValue(snapshot.key);
  if (!current || JSON.stringify(current) !== JSON.stringify(snapshot)) return false;
  const changed: LearnerDeviceValueSnapshot["scopes"] = [];
  let settled = false;
  try {
    if (snapshot.scopes.every(({ value }) => value === null) && nextValue !== null) {
      for (const scope of snapshot.scopes) {
        const beforeWrite = captureLearnerDeviceValue(snapshot.key);
        if (!beforeWrite || JSON.stringify(beforeWrite) !== JSON.stringify(snapshot)) return false;
        try {
          window[scope.storage].setItem(snapshot.key, nextValue);
        } catch {
          // A denied local write may still allow a verified new session copy.
          continue;
        }
        changed.push(scope);
        const afterWrite = captureLearnerDeviceValue(snapshot.key);
        settled = Boolean(afterWrite && afterWrite.scopes.every(({ storage, value, ownerMarker }, index) =>
          ownerMarker === snapshot.scopes[index].ownerMarker &&
          value === (storage === scope.storage ? nextValue : null)
        ));
        return settled;
      }
      return false;
    }
    for (const { storage, value, ownerMarker } of snapshot.scopes) {
      if (window[storage].getItem(LOCAL_LEARNER_OWNER_KEY) !== ownerMarker) return false;
      if (window[storage].getItem(snapshot.key) !== value) return false;
      if (value === null) continue;
      if (nextValue === null) window[storage].removeItem(snapshot.key);
      else window[storage].setItem(snapshot.key, nextValue);
      changed.push({ storage, value, ownerMarker });
    }
    const replaced = captureLearnerDeviceValue(snapshot.key);
    settled = Boolean(replaced && replaced.scopes.every(({ value, ownerMarker }, index) =>
      ownerMarker === snapshot.scopes[index].ownerMarker &&
      (nextValue === null ? value === null : value === (snapshot.scopes[index].value === null ? null : nextValue))
    ));
    return settled;
  } catch {
    // Never report successful retirement after a partially denied operation.
    return false;
  } finally {
    if (!settled) {
      // Storage has no multi-scope transaction. Restore only our unchanged
      // mutations, never a concurrently edited value or a different owner.
      for (const { storage, value, ownerMarker } of changed.toReversed()) {
        try {
          if (window[storage].getItem(LOCAL_LEARNER_OWNER_KEY) === ownerMarker &&
            window[storage].getItem(snapshot.key) === nextValue) {
            if (value === null) window[storage].removeItem(snapshot.key);
            else window[storage].setItem(snapshot.key, value);
          }
        } catch {
          // Recovery can also be denied; the operation still reports failure.
        }
      }
    }
  }
}

export function writeLearnerDeviceValue(key: string, value: string) {
  if (typeof window === "undefined") return false;
  try {
    window.localStorage.setItem(key, value);
    try {
      window.sessionStorage.removeItem(key);
    } catch {}
    return true;
  } catch {
    try {
      window.sessionStorage.setItem(key, value);
      // A readable older durable value wins during restore. Keep both copies,
      // but do not announce success while that older value shadows this input.
      try {
        const durable = window.localStorage.getItem(key);
        if (durable !== null && durable !== value) return false;
      } catch {
        // An inaccessible durable scope still permits a session-only fallback.
      }
      return true;
    } catch {
      return false;
    }
  }
}

export function removeLearnerDeviceValue(key: string) {
  if (typeof window === "undefined") return false;
  let removedFromAvailableStorage = false;
  for (const storageName of ["localStorage", "sessionStorage"] as const) {
    try {
      window[storageName].removeItem(key);
      removedFromAvailableStorage = true;
    } catch {
      // Continue clearing the remaining storage scope.
    }
  }
  return removedFromAvailableStorage;
}

export function discardLocalLearnerDeviceData() {
  clearVolatileLearnerDrafts();
  if (typeof window === "undefined") return false;
  let cleared = false;
  for (const storageName of ["localStorage", "sessionStorage"] as const) {
    try {
      const storage = window[storageName];
      const keys = Array.from({ length: storage.length }, (_, index) =>
        storage.key(index),
      ).filter((key): key is string => Boolean(key));
      for (const key of keys) {
        if (
          key === LOCAL_LEARNER_OWNER_KEY ||
          key === LOCAL_PROGRESS_KEY ||
          key === LOCAL_VIDEO_PROGRESS_KEY ||
          key === LOCAL_SAVED_COURSES_KEY ||
          key.startsWith(LOCAL_NOTES_KEY_PREFIX) ||
          key.startsWith(LOCAL_NOTE_DRAFT_KEY_PREFIX) ||
          key.startsWith(pendingLearningWritesNamespace)
        ) {
          storage.removeItem(key);
          cleared = true;
        }
      }
    } catch {
      // A second storage scope may still be available.
    }
  }
  return cleared;
}

function isLearnerRecordKey(key: string) {
  // Include older/newer versions in the same learner-only namespaces: a raw
  // recovery backup must not omit them and then remove their owner marker.
  return [
    "openbound.learning:",
    "openbound.saved-courses:",
    "openbound.notes:",
    "openbound.note-draft:",
  ].some((prefix) => key.startsWith(prefix));
}

/**
 * Account exports must not claim anonymous, foreign or ambiguous device data.
 * Read ownership first, then archive exact strings only from known learner
 * namespaces. Raw values preserve malformed notes and unfinished drafts for
 * manual recovery instead of silently dropping them during normalization.
 */
export function inspectAccountLearnerDeviceData(
  viewerId: string,
): AccountLearnerDeviceInspection {
  if (typeof window === "undefined") return { kind: "unavailable" };
  const storageNames = ["localStorage", "sessionStorage"] as const;
  try {
    // Unlike ordinary learning's best-effort fallback, deletion/backup needs
    // both scopes readable before it may assert complete device ownership.
    const ownerMarkers = storageNames.map((storage) => ({
      storage,
      value: window[storage].getItem(LOCAL_LEARNER_OWNER_KEY),
    }));
    const owner = readOwnerRecord();
    if (!owner.available) return { kind: "unavailable" };
    if (owner.corrupt) return { kind: "corrupt" };
    const keysByStorage = storageNames.map((storage) => ({
      storage,
      keys: Array.from({ length: window[storage].length }, (_, index) =>
        window[storage].key(index),
      ).filter((key): key is string => Boolean(key && (
        pendingKeyBelongsTo(key, viewerId) || (owner.ownerId === viewerId && isLearnerRecordKey(key))
      ))),
    }));
    const hasOwnedJournals = keysByStorage.some(({ keys }) => keys.some((key) => pendingKeyBelongsTo(key, viewerId)));
    if (owner.ownerId && owner.ownerId !== viewerId && !hasOwnedJournals) return { kind: "foreign" };
    if (!owner.ownerId && !hasOwnedJournals) {
      const hasLegacyRecords = storageNames.some((storage) =>
        Array.from({ length: window[storage].length }, (_, index) => window[storage].key(index))
          .some((key) => key && isLearnerRecordKey(key))
      );
      return {
        kind: hasLegacyRecords ? "unclaimed" : "empty",
      };
    }
    const records = keysByStorage.flatMap(({ storage, keys }) =>
      keys.toSorted().flatMap((key) => {
        const value = window[storage].getItem(key);
        return value === null ? [] : [{ storage, key, value }];
      }),
    );
    if (ownerMarkers.some(({ storage, value }) =>
      window[storage].getItem(LOCAL_LEARNER_OWNER_KEY) !== value
    )) return { kind: "corrupt" };

    return { kind: "owned", snapshot: { ownerId: viewerId, records, ownerMarkers } };
  } catch {
    return { kind: "unavailable" };
  }
}

function sameDeviceSnapshot(
  first: OwnedLearnerDeviceSnapshot,
  second: OwnedLearnerDeviceSnapshot,
) {
  return JSON.stringify(first) === JSON.stringify(second);
}

export function isCurrentOwnedLearnerDeviceSnapshot(
  viewerId: string,
  snapshot: OwnedLearnerDeviceSnapshot | null,
) {
  if (!snapshot || snapshot.ownerId !== viewerId) return false;
  const current = inspectAccountLearnerDeviceData(viewerId);
  return current.kind === "owned" && sameDeviceSnapshot(snapshot, current.snapshot);
}

/**
 * The deleting account ID is captured before server sign-out. Never use the
 * current (possibly null/new) session as the cleanup owner. Any ownership,
 * storage or record change since the user's backup preserves device data.
 */
export function discardOwnedLearnerDeviceData(
  deletedAccountId: string,
  snapshot: OwnedLearnerDeviceSnapshot | null,
) {
  if (!isCurrentOwnedLearnerDeviceSnapshot(deletedAccountId, snapshot) || !snapshot) {
    return false;
  }
  const markerIsUnchanged = () => snapshot.ownerMarkers.every(({ storage, value }) =>
    window[storage].getItem(LOCAL_LEARNER_OWNER_KEY) === value
  );
  try {
    for (const { storage, key, value } of snapshot.records) {
      if (!markerIsUnchanged() || !(isLearnerRecordKey(key) || pendingKeyBelongsTo(key, deletedAccountId))) return false;
      if (window[storage].getItem(key) !== value) return false;
      window[storage].removeItem(key);
    }
    if (!markerIsUnchanged()) return false;
    for (const { storage, value } of snapshot.ownerMarkers) {
      const target = window[storage];
      for (let index = 0; index < target.length; index += 1) {
        const key = target.key(index);
        if (key && pendingKeyBelongsTo(key, deletedAccountId)) return false;
        if (key && isLearnerRecordKey(key) && value && JSON.parse(value).ownerId === deletedAccountId) return false;
      }
    }
    for (const { storage, value } of snapshot.ownerMarkers) {
      // Deleting B's journal must not release A's protected anonymous scope.
      if (value && JSON.parse(value).ownerId === deletedAccountId) window[storage].removeItem(LOCAL_LEARNER_OWNER_KEY);
    }
    return true;
  } catch {
    // Account deletion may have succeeded; uncertain local data is retained.
    return false;
  }
}
