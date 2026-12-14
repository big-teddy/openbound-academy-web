"use client";

import type { Course, Lesson } from "@/data/catalog";
import {
  inspectLearningProgress,
  LEARNING_PROGRESS_KEY,
  removeCourseProgress,
} from "@/lib/learning/local-progress";
import {
  getLocalNotesKey,
} from "@/lib/learning/local-notes";
import { inspectLocalNotes, MAX_LEARNING_NOTE_LENGTH } from "@/lib/learning/local-note-schema";
import { mergeDeviceCourseProgress } from "@/lib/learning/device-progress-migration";
import {
  canMigrateLocalLearnerDataSafely,
  canAccessLocalLearnerData,
  captureLearnerDeviceValue,
  inspectLearnerDeviceSnapshotValue,
  isLearnerDeviceSnapshotAccessible,
  replaceLearnerDeviceSnapshot,
  releaseLocalLearnerClaimIfSettled,
  withLocalLearnerMigrationLock,
} from "@/lib/learning/local-learner-data";
import { createClient } from "@/lib/supabase/client";
import { queueCourseActivity } from "./course-activity-queue.ts";
import { localNoteRequestId } from "./local-note-request-id.ts";
import { getPlaybackCheckpointSource, getYouTubePlaybackId, isPlaybackCheckpointCompatible, isVideoScopedCheckpointSource } from "./learning-progress-model.ts";

export type RemoteCourseProgress = {
  completedLessonIds: string[];
  lastLessonId: string | null;
  positionSecondsByLesson: Record<string, number>;
  videoSourcesByLesson?: Record<string, string>;
};

function requireCourseBinding(course: Course) {
  if (!course.catalogBinding) {
    throw new Error("Remote course binding is unavailable.");
  }
  return course.catalogBinding;
}

function requireLessonBinding(lesson: Lesson) {
  if (!lesson.catalogBinding) {
    throw new Error("Remote lesson binding is unavailable.");
  }
  return lesson.catalogBinding;
}

function requireClient() {
  const supabase = createClient();
  if (!supabase) throw new Error("Supabase is not configured.");
  return supabase;
}

export function hasRemoteLearningBindings(course: Course) {
  return Boolean(
    course.catalogBinding &&
      course.syllabus.length &&
      course.syllabus.every((lesson) => lesson.catalogBinding),
  );
}

export async function loadRemoteCourseProgress(
  userId: string,
  course: Course,
  options: { enrollmentScope?: "edition" | "revision" } = {},
): Promise<RemoteCourseProgress> {
  const supabase = requireClient();
  const binding = requireCourseBinding(course);
  const enrollmentQuery = supabase
    .from("course_enrollments")
    .select("last_lecture_id")
    .eq("user_id", userId)
    .eq("course_edition_id", binding.courseEditionId);
  // Course detail represents the published revision. Device migration still
  // uses the existing edition-level anchor for its merge decisions.
  const scopedEnrollmentQuery = options.enrollmentScope === "revision"
    ? enrollmentQuery.eq("course_revision_id", binding.courseRevisionId)
    : enrollmentQuery;

  const [enrollmentResult, progressResult] = await Promise.all([
    scopedEnrollmentQuery.maybeSingle(),
    supabase
      .from("lecture_progress")
      .select("lecture_id, completion_status, position_seconds, source_item_id_at_last_progress")
      .eq("user_id", userId)
      .eq("course_revision_id", binding.courseRevisionId),
  ]);

  if (enrollmentResult.error) throw enrollmentResult.error;
  if (progressResult.error) throw progressResult.error;

  const lessonByLectureId = new Map(
    course.syllabus.flatMap((lesson) =>
      lesson.catalogBinding
        ? [[lesson.catalogBinding.lectureId, lesson] as const]
        : [],
    ),
  );

  const videoSourcesByLesson = Object.fromEntries((progressResult.data ?? []).flatMap((progress) => {
    const lesson = lessonByLectureId.get(progress.lecture_id);
    const source = progress.source_item_id_at_last_progress;
    return lesson && isVideoScopedCheckpointSource(source) ? [[lesson.id, source] as const] : [];
  }));

  return {
    ...(Object.keys(videoSourcesByLesson).length ? { videoSourcesByLesson } : {}),
    completedLessonIds: (progressResult.data ?? []).flatMap((progress) => {
      const lessonId = lessonByLectureId.get(progress.lecture_id)?.id;
      return progress.completion_status === "completed" && lessonId
        ? [lessonId]
        : [];
    }),
    lastLessonId:
      lessonByLectureId.get(
        enrollmentResult.data?.last_lecture_id ?? Number.NaN,
      )?.id ?? null,
    positionSecondsByLesson: Object.fromEntries(
      (progressResult.data ?? []).flatMap((progress) => {
        const lesson = lessonByLectureId.get(progress.lecture_id);
        return lesson && progress.position_seconds > 0 && isPlaybackCheckpointCompatible(lesson, progress.source_item_id_at_last_progress)
          ? [[lesson.id, progress.position_seconds] as const]
          : [];
      }),
    ),
  };
}

export async function saveRemoteLastLesson(
  userId: string,
  course: Course,
  lesson: Lesson,
) {
  const supabase = requireClient();
  const courseBinding = requireCourseBinding(course);
  const lessonBinding = requireLessonBinding(lesson);

  return queueCourseActivity(JSON.stringify([userId, courseBinding.courseEditionId]), async () => {
    const { data: existing, error: readError } = await supabase.from("course_enrollments")
      .select("activity_version")
      .eq("user_id", userId).eq("course_edition_id", courseBinding.courseEditionId).maybeSingle();
    if (readError) throw readError;
    const { error } = await supabase.rpc("record_course_activity", {
      requested_user_id: userId,
      requested_course_edition_id: courseBinding.courseEditionId,
      requested_course_revision_id: courseBinding.courseRevisionId,
      requested_learning_object_id: courseBinding.learningObjectId,
      requested_lecture_id: lessonBinding.lectureId,
      expected_activity_version: existing?.activity_version ?? null,
    });
    if (error) throw error;
  });
}

export async function setRemoteLessonCompletion(
  userId: string,
  course: Course,
  lesson: Lesson,
  completed: boolean,
  isCurrent: () => boolean = () => true,
  options: { expectedVersion?: number | null; beforeWrite?: (baseVersion: number | null) => void } = {},
) {
  if (!isCurrent()) throw new Error("learning_session_changed");
  const supabase = requireClient();
  const courseBinding = requireCourseBinding(course);
  const lessonBinding = requireLessonBinding(lesson);

  const { data: existing, error: readError } = await supabase
    .from("lecture_progress")
    .select("sync_version, completion_status")
    .eq("user_id", userId)
    .eq("course_revision_id", courseBinding.courseRevisionId)
    .eq("lecture_id", lessonBinding.lectureId)
    .maybeSingle();

  if (readError) throw readError;

  if (!isCurrent()) throw new Error("learning_session_changed");
  if (Boolean(existing?.completion_status === "completed") === completed) return;
  const baseVersion = existing?.sync_version ?? null;
  if ("expectedVersion" in options && options.expectedVersion !== baseVersion) throw new Error("learning_progress_conflict");
  options.beforeWrite?.(baseVersion);
  if (!isCurrent()) throw new Error("learning_session_changed");
  const { error } = await supabase.rpc("set_lecture_completion", {
    requested_user_id: userId,
    requested_course_edition_id: courseBinding.courseEditionId,
    requested_course_revision_id: courseBinding.courseRevisionId,
    requested_learning_object_id: courseBinding.learningObjectId,
    requested_lecture_id: lessonBinding.lectureId,
    requested_source_item_id: lessonBinding.sourceItemId,
    requested_completed: completed,
    expected_sync_version: "expectedVersion" in options ? options.expectedVersion : baseVersion,
  });

  if (error) {
    if (
      error.code === "40001" ||
      error.code === "23505" ||
      error.message.includes("learning_progress_conflict")
    ) {
      throw new Error("learning_progress_conflict");
    }
    throw error;
  }
}

export async function saveRemotePlaybackPosition(
  userId: string,
  course: Course,
  lesson: Lesson,
  positionSeconds: number,
  options: { preserveFurthest?: boolean; isCurrent?: () => boolean; signal?: AbortSignal; unboundCheckpoint?: boolean } = {},
) {
  if (options.isCurrent && !options.isCurrent()) throw new Error("learning_session_changed");
  if (!Number.isFinite(positionSeconds)) {
    throw new Error("invalid_playback_position");
  }

  const supabase = requireClient();
  const courseBinding = requireCourseBinding(course);
  const lessonBinding = requireLessonBinding(lesson);
  const checkpointSource = (!options.unboundCheckpoint && getPlaybackCheckpointSource(lesson)) || lessonBinding.sourceItemId;
  const requestedPosition = Math.min(
    1_209_600,
    Math.max(0, Math.floor(positionSeconds)),
  );

  const readQuery = supabase
    .from("lecture_progress")
    .select("sync_version, duration_seconds, position_seconds, completion_status, source_item_id_at_last_progress")
    .eq("user_id", userId)
    .eq("course_revision_id", courseBinding.courseRevisionId)
    .eq("lecture_id", lessonBinding.lectureId);
  const { data: existing, error: readError } = await (options.signal ? readQuery.abortSignal(options.signal) : readQuery).maybeSingle();

  if (readError) throw readError;

  if (options.isCurrent && !options.isCurrent()) throw new Error("learning_session_changed");
  const existingSource = existing?.source_item_id_at_last_progress;
  const sameTimeline = existingSource === checkpointSource || (!existingSource && checkpointSource === lessonBinding.sourceItemId);
  if (options.preserveFurthest && isVideoScopedCheckpointSource(existingSource) && !sameTimeline) {
    // Import/retry cannot retire its source after replacing a different archived
    // timeline. Only a new live playback checkpoint can replace the account row.
    throw new Error("learning_playback_timeline_conflict");
  }
  if (options.preserveFurthest && existing && (existing.completion_status === "completed" ||
    (sameTimeline && existing.position_seconds >= requestedPosition))) {
    return;
  }

  if (!existing) {
    const insertQuery = supabase
      .from("lecture_progress")
      .insert({
        user_id: userId,
        course_edition_id: courseBinding.courseEditionId,
        course_revision_id: courseBinding.courseRevisionId,
        lecture_id: lessonBinding.lectureId,
        position_seconds: requestedPosition,
        completion_status: requestedPosition > 0 ? "in_progress" : "not_started",
        source_item_id_at_last_progress: checkpointSource,
      });
    const { error: insertError } = await (options.signal ? insertQuery.abortSignal(options.signal) : insertQuery);
    if (insertError) {
      if (insertError.code === "23505") {
        throw new Error("learning_progress_conflict");
      }
      throw insertError;
    }
    return;
  }

  const position = !sameTimeline || existing.duration_seconds === null
    ? requestedPosition
    : Math.min(requestedPosition, existing.duration_seconds + 30);
  const updateQuery = supabase
    .from("lecture_progress")
    .update({
      position_seconds: position,
      source_item_id_at_last_progress: checkpointSource,
      sync_version: existing.sync_version + 1,
      last_played_at: new Date().toISOString(),
    })
    .eq("user_id", userId)
    .eq("course_revision_id", courseBinding.courseRevisionId)
    .eq("lecture_id", lessonBinding.lectureId)
    .eq("sync_version", existing.sync_version)
    .select("sync_version");
  const { data: updated, error: updateError } = await (options.signal ? updateQuery.abortSignal(options.signal) : updateQuery).maybeSingle();

  if (updateError) throw updateError;
  if (!updated) throw new Error("learning_progress_conflict");
}

/**
 * Merge anonymous device progress into an authenticated account the first time
 * a bound course is loaded. Existing remote completion always wins; positions
 * keep the furthest point, and the account's last lesson stays authoritative.
 * Local state is removed only after every required remote mutation succeeds.
 */
export async function migrateLocalCourseProgress(
  userId: string,
  course: Course,
  isCurrent: () => boolean = () => true,
  options: { positionsOnly?: boolean } = {},
) {
  return withLocalLearnerMigrationLock(async () => {
    const ensureCurrent = () => {
      if (!isCurrent()) throw new Error("learning_session_changed");
    };
    ensureCurrent();
    if (!await canMigrateLocalLearnerDataSafely(userId, isCurrent)) return false;
    ensureCurrent();
    const snapshot = captureLearnerDeviceValue(LEARNING_PROGRESS_KEY);
    if (!snapshot || !canAccessLocalLearnerData(userId) ||
      !isLearnerDeviceSnapshotAccessible(snapshot, userId, true)) return false;
    const value = inspectLearnerDeviceSnapshotValue(snapshot);
    if (value.kind !== "available") return false;
    const inspected = inspectLearningProgress(value.value, userId, true);
    if (inspected.kind !== "valid") return false;
    const local = inspected.progress[course.id];
    if (!local || !hasRemoteLearningBindings(course)) return false;

    // Only merge the current timeline. Keep the original device record if it
    // contains any history the account's single position row cannot represent.
    const positions = { ...local.positionSecondsByLesson };
    const matchingTaggedLessons = new Set<string>();
    let keepDeviceCopy = false;
    for (const [id, timelines] of Object.entries(local.youtubePositionsByLesson ?? {})) {
      const videoId = getYouTubePlaybackId(course.syllabus.find((lesson) => lesson.id === id));
      if (Object.hasOwn(positions, id)) keepDeviceCopy = true;
      delete positions[id];
      if (videoId && Object.hasOwn(timelines, videoId)) {
        positions[id] = timelines[videoId];
        matchingTaggedLessons.add(id);
      }
      if (Object.keys(timelines).some((id) => id !== videoId)) keepDeviceCopy = true;
    }
    const remote = await loadRemoteCourseProgress(userId, course);
    ensureCurrent();
    const remotelyComparablePositions = { ...remote.positionSecondsByLesson };
    for (const id of Object.keys(remote.videoSourcesByLesson ?? {})) {
      if (!matchingTaggedLessons.has(id) && Object.hasOwn(positions, id)) {
        // Legacy device seconds are not comparable with a tagged account row.
        delete positions[id];
        keepDeviceCopy = true;
      }
    }
    for (const id of matchingTaggedLessons) {
      // Only the write's CAS read has the persisted source marker. A legacy
      // account number alone must not cause us to retire tagged device data.
      delete remotelyComparablePositions[id];
      if (remote.completedLessonIds.includes(id) || local.completedLessonIds.includes(id)) keepDeviceCopy = true;
    }
    if (options.positionsOnly) {
      // A conflicting completion must not block safe resume checkpoints. Keep
      // its original flags/device copy until the learner reviews the conflict.
      for (const [lessonId, seconds] of Object.entries(positions)) {
        const lesson = course.syllabus.find((item) => item.id === lessonId);
        if (!lesson) continue;
        ensureCurrent();
        await saveRemotePlaybackPosition(userId, course, lesson, seconds, { preserveFurthest: true, isCurrent, unboundCheckpoint: !matchingTaggedLessons.has(lesson.id) });
      }
      return false;
    }
    const removed = await mergeDeviceCourseProgress({ ...local, positionSecondsByLesson: positions },
      { ...remote, positionSecondsByLesson: remotelyComparablePositions }, course.syllabus, {
      completeLesson: (lesson) => {
        ensureCurrent();
        return setRemoteLessonCompletion(userId, course, lesson, true, isCurrent);
      },
      savePosition: (lesson, seconds) => {
        ensureCurrent();
        return saveRemotePlaybackPosition(userId, course, lesson, seconds, { preserveFurthest: true, isCurrent, unboundCheckpoint: !matchingTaggedLessons.has(lesson.id) });
      },
      saveLastLesson: (lesson) => {
        ensureCurrent();
        return saveRemoteLastLesson(userId, course, lesson);
      },
      retireDeviceCopy: () => {
        ensureCurrent();
        return !keepDeviceCopy && removeCourseProgress(course.id, userId, snapshot);
      },
    });
    if (removed) releaseLocalLearnerClaimIfSettled(userId);
    return removed;
  });
}

export type RemoteLearningNote = {
  id: number;
  body: string;
  timestampSeconds: number | null;
  createdAt: string;
  updatedAt: string;
  syncVersion: number;
  deletedAt?: string | null;
};

function mapRemoteNote(note: {
  id: number;
  body: string;
  timestamp_seconds: number | null;
  created_at: string;
  updated_at: string;
  sync_version: number;
  deleted_at?: string | null;
}): RemoteLearningNote {
  return {
    id: note.id,
    body: note.body,
    timestampSeconds: note.timestamp_seconds,
    createdAt: note.created_at,
    updatedAt: note.updated_at,
    syncVersion: note.sync_version,
    ...(note.deleted_at !== undefined ? { deletedAt: note.deleted_at } : {}),
  };
}

export async function loadRemoteNotes(
  userId: string,
  course: Course,
  lesson: Lesson,
  signal?: AbortSignal,
) {
  const supabase = requireClient();
  const courseBinding = requireCourseBinding(course);
  const lessonBinding = requireLessonBinding(lesson);

  const query = supabase
    .from("notes")
    .select(
      "id, body, timestamp_seconds, created_at, updated_at, sync_version",
    )
    .eq("user_id", userId)
    .eq("learning_object_id", courseBinding.learningObjectId)
    .eq("course_revision_id", courseBinding.courseRevisionId)
    .eq("lecture_id", lessonBinding.lectureId)
    .is("deleted_at", null)
    .order("timestamp_seconds", { ascending: true, nullsFirst: false })
    .order("created_at", { ascending: true });

  const { data, error } = await (signal ? query.abortSignal(signal) : query);
  if (error) throw error;
  return (data ?? []).map(mapRemoteNote);
}

export async function createRemoteNote(
  userId: string,
  course: Course,
  lesson: Lesson,
  body: string,
  timestampSeconds: number | null,
  requestId: string = crypto.randomUUID(),
) {
  const supabase = requireClient();
  const courseBinding = requireCourseBinding(course);
  const lessonBinding = requireLessonBinding(lesson);
  const normalizedBody = body.trim();

  if (
    !normalizedBody ||
    normalizedBody.length > MAX_LEARNING_NOTE_LENGTH
  ) {
    throw new Error("A note body between 1 and 10000 characters is required.");
  }
  if (
    timestampSeconds !== null &&
    (!Number.isFinite(timestampSeconds) || timestampSeconds < 0)
  ) {
    throw new Error("A note timestamp must be a finite nonnegative number.");
  }

  const { data, error } = await supabase.rpc("create_learning_note", {
    requested_user_id: userId, requested_request_id: requestId,
    requested_course_edition_id: courseBinding.courseEditionId,
    requested_course_revision_id: courseBinding.courseRevisionId,
    requested_learning_object_id: courseBinding.learningObjectId,
    requested_lecture_id: lessonBinding.lectureId,
    requested_source_item_id: lessonBinding.sourceItemId,
    requested_timestamp_seconds: timestampSeconds, requested_body: normalizedBody,
  }).single();

  if (error) throw error;
  return mapRemoteNote(data);
}

async function verifyRecoveryOwner(userId: string) {
  const { data, error } = await requireClient().auth.getUser();
  if (error) throw error;
  if (data.user?.id !== userId) throw new Error("learning_session_changed");
}

export async function readRemoteNoteForRecovery(userId: string, course: Course, lesson: Lesson, noteId: number) {
  await verifyRecoveryOwner(userId);
  const binding = requireCourseBinding(course), lecture = requireLessonBinding(lesson);
  const { data, error } = await requireClient().from("notes")
    .select("id, body, timestamp_seconds, created_at, updated_at, sync_version, deleted_at")
    .eq("user_id", userId).eq("id", noteId).eq("learning_object_id", binding.learningObjectId)
    .eq("course_revision_id", binding.courseRevisionId).eq("lecture_id", lecture.lectureId).maybeSingle();
  if (error) throw error;
  await verifyRecoveryOwner(userId);
  return data ? { ...mapRemoteNote(data), deletedAt: data.deleted_at } : null;
}

export async function readRemoteCompletionVersion(userId: string, course: Course, lesson: Lesson) {
  await verifyRecoveryOwner(userId);
  const binding = requireCourseBinding(course), lecture = requireLessonBinding(lesson);
  const { data, error } = await requireClient().from("lecture_progress").select("sync_version, completion_status")
    .eq("user_id", userId).eq("course_revision_id", binding.courseRevisionId).eq("lecture_id", lecture.lectureId).maybeSingle();
  if (error) throw error;
  await verifyRecoveryOwner(userId);
  return { version: data?.sync_version ?? null, completed: data?.completion_status === "completed" };
}

function noteMigrationSignature(
  body: string,
  timestampSeconds: number | null,
) {
  return `${timestampSeconds ?? "none"}\u0000${body.trim()}`;
}

/**
 * Merge anonymous lesson notes into the signed-in account. A multiset match
 * makes retries idempotent without collapsing intentional duplicate notes.
 * Device notes are removed only after every missing note is stored remotely.
 */
export async function migrateLocalNotes(
  userId: string,
  course: Course,
  lesson: Lesson,
  isCurrent: () => boolean = () => true,
) {
  return withLocalLearnerMigrationLock(async () => {
    const ensureCurrent = () => {
      if (!isCurrent()) throw new Error("learning_session_changed");
    };
    ensureCurrent();
    const canMigrate = await canMigrateLocalLearnerDataSafely(userId, isCurrent);
    ensureCurrent();
    const snapshot = canMigrate
      ? captureLearnerDeviceValue(getLocalNotesKey(course.id, lesson.id))
      : null;
    const value = snapshot ? inspectLearnerDeviceSnapshotValue(snapshot) : null;
    const inspected = value?.kind === "available" ? inspectLocalNotes(value.value) : null;
    if (canMigrate && (!canAccessLocalLearnerData(userId) || !inspected ||
      (inspected.kind !== "valid" && inspected.kind !== "missing") ||
      !snapshot || !isLearnerDeviceSnapshotAccessible(snapshot, userId, inspected.notes.length > 0))) {
      // The existing caller's device/error state must not announce this as synced.
      throw new Error("unverified_device_notes");
    }
    const localNotes = inspected?.notes ?? [];
    const remoteNotes = await loadRemoteNotes(userId, course, lesson);
    ensureCurrent();
    if (!localNotes.length) {
      if (
        snapshot && replaceLearnerDeviceSnapshot(snapshot, null)
      ) {
        releaseLocalLearnerClaimIfSettled(userId);
      }
      return remoteNotes;
    }

    const remainingRemoteMatches = new Map<string, number>();
    for (const note of remoteNotes) {
      const signature = noteMigrationSignature(note.body, note.timestampSeconds);
      remainingRemoteMatches.set(
        signature,
        (remainingRemoteMatches.get(signature) ?? 0) + 1,
      );
    }

    const created: RemoteLearningNote[] = [];
    for (const note of localNotes) {
      ensureCurrent();
      const signature = noteMigrationSignature(note.body, note.timestampSeconds);
      const existingCount = remainingRemoteMatches.get(signature) ?? 0;
      if (existingCount > 0) {
        remainingRemoteMatches.set(signature, existingCount - 1);
        continue;
      }
      const requestId = await localNoteRequestId(userId, requireCourseBinding(course).courseRevisionId, lesson.id, note);
      ensureCurrent();
      created.push(
        await createRemoteNote(
          userId,
          course,
          lesson,
          note.body,
          note.timestampSeconds,
          requestId,
        ),
      );
    }

    ensureCurrent();
    if (
      snapshot && replaceLearnerDeviceSnapshot(snapshot, null)
    ) {
      releaseLocalLearnerClaimIfSettled(userId);
    }
    return [...remoteNotes, ...created].toSorted((left, right) => {
      const leftTimestamp = left.timestampSeconds ?? Number.MAX_SAFE_INTEGER;
      const rightTimestamp = right.timestampSeconds ?? Number.MAX_SAFE_INTEGER;
      return leftTimestamp - rightTimestamp ||
        Date.parse(left.createdAt) - Date.parse(right.createdAt);
    });
  });
}

export async function updateRemoteNote(
  userId: string,
  note: RemoteLearningNote,
  body: string,
) {
  const supabase = requireClient();
  const normalizedBody = body.trim();
  if (
    !normalizedBody ||
    normalizedBody.length > MAX_LEARNING_NOTE_LENGTH
  ) {
    throw new Error("A note body between 1 and 10000 characters is required.");
  }

  const { data, error } = await supabase
    .from("notes")
    .update({
      body: normalizedBody,
      sync_version: note.syncVersion + 1,
    })
    .eq("id", note.id)
    .eq("user_id", userId)
    .eq("sync_version", note.syncVersion)
    .is("deleted_at", null)
    .select(
      "id, body, timestamp_seconds, created_at, updated_at, sync_version",
    )
    .maybeSingle();

  if (error) throw error;
  if (!data) throw new Error("learning_note_conflict");
  return mapRemoteNote(data);
}

export async function deleteRemoteNote(
  userId: string,
  note: RemoteLearningNote,
) {
  const supabase = requireClient();
  const { data, error } = await supabase
    .from("notes")
    .update({
      deleted_at: new Date().toISOString(),
      sync_version: note.syncVersion + 1,
    })
    .eq("id", note.id)
    .eq("user_id", userId)
    .eq("sync_version", note.syncVersion)
    .is("deleted_at", null)
    .select("id")
    .maybeSingle();

  if (error) throw error;
  if (!data) throw new Error("learning_note_conflict");
}
