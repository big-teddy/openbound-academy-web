"use client";

import {
  LOCAL_PENDING_LEARNING_WRITES_KEY_PREFIX,
  getPendingLearningAccountKeyPrefix,
} from "./local-learner-data.ts";
import { MAX_LEARNING_NOTE_LENGTH } from "./local-note-schema.ts";

export type PendingLearningWriteScope = {
  viewerId: string;
  courseId: string;
  lessonId: string;
  courseRevisionId: number;
};
export type PendingLearningWritePayload =
  | { kind: "note-create"; body: string; timestampSeconds: number | null; draftBody?: string | null }
  | { kind: "note-edit"; noteId: number; baseVersion: number; body: string; baseBody: string }
  | { kind: "note-delete"; noteId: number; baseVersion: number }
  | { kind: "position"; positionSeconds: number; youtubeVideoId?: string }
  | { kind: "completion"; completed: boolean; baseVersion: number | null | "unprepared" };
export type PendingLearningWrite = PendingLearningWriteScope & PendingLearningWritePayload & {
  version: 1;
  id: string;
  createdAt: string;
};

export const PENDING_LEARNING_WRITES_KEY_PREFIX = LOCAL_PENDING_LEARNING_WRITES_KEY_PREFIX;
// The v1 reader rejects video identity fields. Keep those position intents
// outside its enumeration while retaining the existing per-account key shape.
export const PENDING_VIDEO_POSITION_WRITES_KEY_PREFIX = "openbound.pending-learning-writes:v2:";
const commonKeys = ["version", "id", "viewerId", "courseId", "lessonId", "courseRevisionId", "createdAt"];
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const isRecord = (value: unknown): value is Record<string, unknown> => Boolean(value && typeof value === "object" && !Array.isArray(value));
const positiveInteger = (value: unknown): value is number => Number.isSafeInteger(value) && Number(value) > 0;
const text = (value: unknown): value is string => typeof value === "string" && value.length > 0 && value.length <= 500;
const noteBody = (value: unknown): value is string => typeof value === "string" && value.length <= MAX_LEARNING_NOTE_LENGTH && Boolean(value.trim());
const knownKeys = (value: Record<string, unknown>, keys: string[]) => Object.keys(value).every((key) => keys.includes(key));

function isScope(value: PendingLearningWriteScope) {
  return value && text(value.viewerId) && text(value.courseId) && text(value.lessonId) && positiveInteger(value.courseRevisionId);
}

function payload(value: unknown): PendingLearningWritePayload | null {
  if (!isRecord(value)) return null;
  if (value.kind === "note-create" && knownKeys(value, ["kind", "body", "timestampSeconds", "draftBody"]) && noteBody(value.body) &&
    (value.timestampSeconds === null || (Number.isSafeInteger(value.timestampSeconds) && Number(value.timestampSeconds) >= 0)) &&
    (value.draftBody === undefined || value.draftBody === null || (typeof value.draftBody === "string" && value.draftBody.length <= MAX_LEARNING_NOTE_LENGTH))) {
    return { kind: "note-create", body: value.body, timestampSeconds: value.timestampSeconds as number | null,
      ...(value.draftBody !== undefined ? { draftBody: value.draftBody as string | null } : {}) };
  }
  if (value.kind === "note-edit" && knownKeys(value, ["kind", "noteId", "baseVersion", "body", "baseBody"]) &&
    positiveInteger(value.noteId) && positiveInteger(value.baseVersion) && noteBody(value.body) && typeof value.baseBody === "string" && value.baseBody.length <= MAX_LEARNING_NOTE_LENGTH) {
    return { kind: "note-edit", noteId: value.noteId, baseVersion: value.baseVersion, body: value.body, baseBody: value.baseBody };
  }
  if (value.kind === "note-delete" && knownKeys(value, ["kind", "noteId", "baseVersion"]) && positiveInteger(value.noteId) && positiveInteger(value.baseVersion)) {
    return { kind: "note-delete", noteId: value.noteId, baseVersion: value.baseVersion };
  }
  if (value.kind === "position" && knownKeys(value, ["kind", "positionSeconds", "youtubeVideoId"]) &&
    (value.youtubeVideoId === undefined || (typeof value.youtubeVideoId === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(value.youtubeVideoId))) &&
    Number.isSafeInteger(value.positionSeconds) && Number(value.positionSeconds) >= 0 && Number(value.positionSeconds) <= 1_209_600) {
    return { kind: "position", positionSeconds: Number(value.positionSeconds),
      ...(typeof value.youtubeVideoId === "string" ? { youtubeVideoId: value.youtubeVideoId } : {}) };
  }
  if (value.kind === "completion" && knownKeys(value, ["kind", "completed", "baseVersion"]) && typeof value.completed === "boolean" &&
    (value.baseVersion === null || value.baseVersion === "unprepared" || positiveInteger(value.baseVersion))) {
    return { kind: "completion", completed: value.completed, baseVersion: value.baseVersion };
  }
  return null;
}

function operation(value: unknown, scope: PendingLearningWriteScope): PendingLearningWrite | null {
  if (!isRecord(value) || value.version !== 1 || typeof value.id !== "string" || !uuid.test(value.id) ||
    typeof value.createdAt !== "string" || !Number.isFinite(Date.parse(value.createdAt)) || new Date(value.createdAt).toISOString() !== value.createdAt ||
    value.viewerId !== scope.viewerId || value.courseId !== scope.courseId || value.lessonId !== scope.lessonId || value.courseRevisionId !== scope.courseRevisionId) return null;
  const rawPayload = Object.fromEntries(Object.entries(value).filter(([key]) => !commonKeys.includes(key)));
  const parsed = payload(rawPayload);
  if (!parsed) return null;
  return { version: 1, id: value.id, viewerId: scope.viewerId, courseId: scope.courseId, lessonId: scope.lessonId,
    courseRevisionId: scope.courseRevisionId, createdAt: value.createdAt, ...parsed };
}

export function getPendingLearningWritesKey(scope: PendingLearningWriteScope) {
  return `${getPendingLearningAccountKeyPrefix(scope.viewerId)}${encodeURIComponent(JSON.stringify([scope.courseId, scope.lessonId, scope.courseRevisionId]))}:`;
}

export function getPendingVideoPositionWritesKey(scope: PendingLearningWriteScope) {
  return `${PENDING_VIDEO_POSITION_WRITES_KEY_PREFIX}${encodeURIComponent(scope.viewerId)}:${encodeURIComponent(JSON.stringify([scope.courseId, scope.lessonId, scope.courseRevisionId]))}:`;
}

function isVideoPosition(value: PendingLearningWritePayload) {
  return value.kind === "position" && value.youtubeVideoId !== undefined;
}

function operationKey(value: PendingLearningWrite) {
  const prefix = isVideoPosition(value) ? getPendingVideoPositionWritesKey(value) : getPendingLearningWritesKey(value);
  return `${prefix}${value.id}`;
}

type StoredOperation = { key: string; raw: string; operation: PendingLearningWrite };
type Collection = { records: StoredOperation[]; operations: PendingLearningWrite[] };

function scopeKeys(storage: Storage, prefix: string) {
  const keys: string[] = [];
  for (let index = 0; index < storage.length; index += 1) {
    const key = storage.key(index);
    if (key?.startsWith(prefix)) keys.push(key);
  }
  return keys;
}

function collection(scope: PendingLearningWriteScope): Collection | null {
  if (typeof window === "undefined" || !isScope(scope)) return null;
  let legacyPrefix: string, videoPrefix: string;
  try {
    legacyPrefix = getPendingLearningWritesKey(scope);
    videoPrefix = getPendingVideoPositionWritesKey(scope);
  } catch { return null; }
  try {
    // No session-only fallback: an acknowledged network write must have a
    // recovery intent that survives closing every tab. A pre-existing session
    // copy is ambiguous and is preserved rather than promoted or overwritten.
    const prefixes = [legacyPrefix, videoPrefix];
    if (prefixes.some((prefix) => scopeKeys(window.sessionStorage, prefix).length ||
      window.sessionStorage.getItem(prefix.slice(0, -1)) !== null ||
      (prefix === legacyPrefix ? window.localStorage.getItem(prefix.slice(0, -1)) !== null
        : scopeKeys(window.localStorage, prefix.slice(0, -1)).includes(prefix.slice(0, -1))))) return null;
    const records: StoredOperation[] = [];
    const byId = new Map<string, StoredOperation>();
    for (const prefix of prefixes) {
      for (const key of scopeKeys(window.localStorage, prefix)) {
        const raw = window.localStorage.getItem(key);
        if (raw === null) continue;
        const parsed = operation(JSON.parse(raw), scope);
        if (!parsed || key !== `${prefix}${parsed.id}` || (prefix === videoPrefix && !isVideoPosition(parsed))) return null;
        const previous = byId.get(parsed.id);
        if (previous && previous.raw !== raw) return null;
        const record = { key, raw, operation: parsed };
        records.push(record);
        byId.set(parsed.id, record);
      }
    }

    // Intermediate clients wrote tagged positions under v1. Copy the exact
    // original bytes/UUID before conditionally retiring that source. A failed
    // copy or delete leaves recoverable bytes; identical interrupted copies
    // settle on the next read, while differing copies remain fail-closed.
    for (const record of records) {
      if (!record.key.startsWith(legacyPrefix) || !isVideoPosition(record.operation)) continue;
      const targetKey = `${videoPrefix}${record.operation.id}`;
      if (window.localStorage.getItem(record.key) !== record.raw || window.sessionStorage.getItem(record.key) !== null) return null;
      const targetRaw = window.localStorage.getItem(targetKey);
      if (targetRaw !== record.raw && (targetRaw !== null || !storeRaw(targetKey, null, record.raw))) return null;
      if (window.localStorage.getItem(targetKey) !== record.raw || window.sessionStorage.getItem(targetKey) !== null ||
        !storeRaw(record.key, record.raw, null) || window.localStorage.getItem(targetKey) !== record.raw) return null;
      byId.set(record.operation.id, { ...record, key: targetKey });
    }
    const merged = [...byId.values()].sort((left, right) => left.operation.createdAt.localeCompare(right.operation.createdAt));
    return { records: merged, operations: merged.map(({ operation }) => operation) };
  } catch { return null; }
}

function storeRaw(key: string, expectedRaw: string | null, raw: string | null) {
  try {
    if (window.localStorage.getItem(key) !== expectedRaw || window.sessionStorage.getItem(key) !== null) return false;
    // Each intent owns a unique key. Two tabs appending to the same lesson can
    // never replace a stale copy of a shared collection and lose either write.
    if (raw === null) window.localStorage.removeItem(key);
    else window.localStorage.setItem(key, raw);
    return window.localStorage.getItem(key) === raw && window.sessionStorage.getItem(key) === null;
  } catch { return false; }
}

function store(key: string, expectedRaw: string | null, next: PendingLearningWrite | null) {
  return storeRaw(key, expectedRaw, next === null ? null : JSON.stringify(next));
}

export function readPendingLearningWrites(scope: PendingLearningWriteScope): { operations: PendingLearningWrite[]; blocked: boolean } {
  const source = collection(scope);
  return source ? { operations: source.operations, blocked: false } : { operations: [], blocked: true };
}

export function beginPendingLearningWrite(scope: PendingLearningWriteScope, nextPayload: PendingLearningWritePayload): PendingLearningWrite {
  const fail = () => { throw new Error("learning_recovery_storage_unavailable"); };
  const parsed = payload(nextPayload);
  const source = parsed ? collection(scope) : null;
  if (!source || !parsed) return fail();
  let id: string;
  try { id = crypto.randomUUID(); } catch { return fail(); }
  const next: PendingLearningWrite = { version: 1, id, viewerId: scope.viewerId, courseId: scope.courseId,
    lessonId: scope.lessonId, courseRevisionId: scope.courseRevisionId, createdAt: new Date().toISOString(), ...parsed };
  if (!store(operationKey(next), null, next)) return fail();
  return next;
}

function expectedCollection(expected: PendingLearningWrite) {
  if (!isScope(expected)) return null;
  const valid = operation(expected, expected);
  const source = valid ? collection(expected) : null;
  return source?.records.find(({ operation }) => operation.id === expected.id && JSON.stringify(operation) === JSON.stringify(valid)) ?? null;
}

export function replacePendingLearningWrite(expected: PendingLearningWrite, nextPayload: PendingLearningWritePayload): PendingLearningWrite | null {
  if (!isScope(expected)) return null;
  const parsed = payload(nextPayload);
  const current = parsed && parsed.kind === expected.kind ? expectedCollection(expected) : null;
  if (!current || !parsed) return null;
  const next: PendingLearningWrite = { version: 1, id: expected.id, viewerId: expected.viewerId, courseId: expected.courseId,
    lessonId: expected.lessonId, courseRevisionId: expected.courseRevisionId, createdAt: expected.createdAt, ...parsed };
  // A replacement updates an existing intent; it must not strip or invent its
  // media binding by moving it into a different reader's namespace.
  if (operationKey(next) !== current.key) return null;
  return store(current.key, current.raw, next) ? next : null;
}

export function clearPendingLearningWrite(expected: PendingLearningWrite): boolean {
  const current = expectedCollection(expected);
  if (!current) return false;
  return store(current.key, current.raw, null);
}
