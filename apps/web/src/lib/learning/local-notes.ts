"use client";

import {
  canAccessLocalLearnerData,
  captureLearnerDeviceValue,
  claimLocalLearnerData,
  inspectLearnerDeviceSnapshotValue,
  isLearnerDeviceSnapshotAccessible,
  readLearnerDeviceValue,
  replaceLearnerDeviceSnapshot,
  removeLearnerDeviceValue,
} from "@/lib/learning/local-learner-data";
import {
  getLocalNotesKey,
  inspectLocalNotes,
  parseLocalNotes,
  type LocalLearningNote,
} from "@/lib/learning/local-note-schema";

export {
  getLocalNotesKey,
  MAX_LEARNING_NOTE_LENGTH,
  parseLocalNotes,
  type LocalLearningNote,
} from "@/lib/learning/local-note-schema";

export function readLocalNotes(
  courseId: string,
  lessonId: string,
  viewerId: string | null = null,
) {
  if (typeof window === "undefined") return [];
  if (!canAccessLocalLearnerData(viewerId)) return [];
  const key = getLocalNotesKey(courseId, lessonId);
  return parseLocalNotes(readLearnerDeviceValue(key, { promoteSession: false }));
}

/** Never save a normalized subset over an uncertain original collection. */
export function writeLocalNotes(
  courseId: string,
  lessonId: string,
  notes: LocalLearningNote[],
  viewerId: string | null = null,
  expectedNotes?: LocalLearningNote[],
) {
  if (typeof window === "undefined" || !canAccessLocalLearnerData(viewerId)) return false;
  const snapshot = captureLearnerDeviceValue(getLocalNotesKey(courseId, lessonId));
  if (!snapshot || !isLearnerDeviceSnapshotAccessible(snapshot, viewerId)) return false;
  const value = inspectLearnerDeviceSnapshotValue(snapshot);
  if (value.kind !== "available") return false;
  const original = inspectLocalNotes(value.value);
  if (original.kind !== "valid" && original.kind !== "missing") return false;
  const canonicalNotes = (items: LocalLearningNote[]) => JSON.stringify(items.map(
    ({ id, body, timestampSeconds }) => ({ id, body, timestampSeconds }),
  ));
  // Snapshot comparison must include the collection that the editor saw,
  // not just the storage value captured immediately before this write.
  if (expectedNotes && canonicalNotes(original.notes) !== canonicalNotes(expectedNotes)) return false;
  const nextValue = JSON.stringify(notes.map(({ id, body, timestampSeconds, createdAt, updatedAt }) => ({
    id, body, timestampSeconds, createdAt, updatedAt,
  })));
  if (inspectLocalNotes(nextValue).kind !== "valid") return false;
  const stored = replaceLearnerDeviceSnapshot(snapshot, nextValue);
  if (stored && viewerId) claimLocalLearnerData(viewerId);
  return stored;
}

export function removeLocalNotes(
  courseId: string,
  lessonId: string,
  viewerId: string | null = null,
) {
  if (typeof window === "undefined") return false;
  if (!canAccessLocalLearnerData(viewerId)) return false;
  const key = getLocalNotesKey(courseId, lessonId);
  return removeLearnerDeviceValue(key);
}
