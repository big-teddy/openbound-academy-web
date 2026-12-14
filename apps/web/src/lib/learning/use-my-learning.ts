"use client";

import { NOTE_READ_PAGE_SIZE, readNotePages } from "./note-read-pages";

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { Course, HomeCatalog } from "@/data/catalog";
import { getCourseResumeLesson, getDeviceCourseResume, getDevicePlaybackPosition, isPlaybackCheckpointCompatible, summarizeCourseCompletion } from "@/lib/learning/learning-progress-model";
import { getRollingLearnerArrival } from "@/lib/learning/rolling-learner-arrival";
import { readLearningProgress } from "@/lib/learning/local-progress";
import { canAccessLocalLearnerData, getLocalLearnerOwnership } from "@/lib/learning/local-learner-data";
import { readLocalNotes } from "@/lib/learning/local-notes";
import {
  migrateLocalCourseProgress,
  migrateLocalNotes,
} from "@/lib/learning/remote-learning";
import {
  migrateLocalSavedCourses,
  readLocalSavedCourses,
  writeLocalSavedCourses,
} from "@/lib/learning/use-saved-courses";
import { createClient } from "@/lib/supabase/client";
import { subscribeToDeviceLearningChanges } from "@/lib/learning/device-learning-events";
import { subscribeToLearningSessionResume } from "@/lib/auth/learning-resume";

export type MyLearningTab =
  | "in-progress"
  | "saved"
  | "completed";

export type MyLearningNoteLesson = { lessonId: string; count: number };

export type MyLearningItem = {
  course: Course;
  state: "in-progress" | "saved" | "completed";
  lessonId: string;
  lessonTitle: string;
  completedCount: number;
  progressPercent: number;
  positionSeconds: number;
  rollingArrival?: ReturnType<typeof getRollingLearnerArrival>;
  activityAt: string;
  notesCount: number;
  noteLessons: MyLearningNoteLesson[];
  hasNotesOutsideSyllabus: boolean;
  storageScope: "account" | "device";
};

export type MyLearningSnapshot = {
  inProgress: MyLearningItem[];
  saved: MyLearningItem[];
  completed: MyLearningItem[];
};

type LoadState = "idle" | "loading" | "ready" | "degraded" | "error";

const EMPTY_SNAPSHOT: MyLearningSnapshot = {
  inProgress: [],
  saved: [],
  completed: [],
};
const EMPTY_CHANGE_EVENTS: readonly HomeCatalog["changeEvents"][number][] = [];

type EnrollmentRow = {
  course_edition_id: number;
  course_revision_id: number;
  status: string;
  completed_at: string | null;
  last_lecture_id: number | null;
  last_activity_at: string;
};

type ProgressRow = {
  course_edition_id: number;
  course_revision_id: number;
  lecture_id: number;
  position_seconds: number;
  source_item_id_at_last_progress?: string | null;
  completion_status: string;
  completed_at: string | null;
  last_played_at: string;
};

type SavedRow = {
  learning_object_id: number;
  saved_at: string;
};

type BookmarkReadChanges = {
  removed: Set<number>;
  restored: Map<number, SavedRow>;
};
type BookmarkScope = {
  viewerId: string;
  pending: Map<number, string>;
  restoring: Map<number, SavedRow>;
  readChanges: BookmarkReadChanges | null;
};

type NoteRow = {
  learning_object_id: number;
  course_revision_id: number;
  lecture_id: number;
};

function newestDate(values: Array<string | null | undefined>) {
  return values
    .filter((value): value is string => Boolean(value))
    .sort((left, right) => Date.parse(right) - Date.parse(left))[0] ??
    new Date(0).toISOString();
}

function projectCourses(
  courses: Course[],
  enrollments: EnrollmentRow[],
  progressRows: ProgressRow[],
  savedRows: SavedRow[],
  noteRows: NoteRow[],
  savedChanges: BookmarkReadChanges,
): MyLearningSnapshot {
  const enrollmentByEdition = new Map(
    enrollments.map((enrollment) => [
      enrollment.course_edition_id,
      enrollment,
    ]),
  );
  const progressByEdition = new Map<number, ProgressRow[]>();
  for (const progress of progressRows) {
    const current = progressByEdition.get(progress.course_edition_id) ?? [];
    current.push(progress);
    progressByEdition.set(progress.course_edition_id, current);
  }
  const savedByObject = new Map(
    savedRows.map((saved) => [saved.learning_object_id, saved]),
  );
  for (const objectId of savedChanges.removed) savedByObject.delete(objectId);
  for (const [objectId, row] of savedChanges.restored) savedByObject.set(objectId, row);
  const notesByObject = new Map<number, NoteRow[]>();
  for (const note of noteRows) {
    const notes = notesByObject.get(note.learning_object_id) ?? [];
    notes.push(note);
    notesByObject.set(note.learning_object_id, notes);
  }

  const snapshot: MyLearningSnapshot = {
    inProgress: [],
    saved: [],
    completed: [],
  };

  for (const course of courses) {
    const binding = course.catalogBinding;
    if (!binding || !course.syllabus.length) continue;

    const editionEnrollment = enrollmentByEdition.get(binding.courseEditionId);
    const enrollment = editionEnrollment?.course_revision_id === binding.courseRevisionId
      ? editionEnrollment
      : undefined;
    // Lecture IDs can be reused across revisions. Match the playback screen's
    // revision scope before using completion, position, or last-activity data.
    const courseProgress = (progressByEdition.get(binding.courseEditionId) ?? [])
      .filter((progress) => progress.course_revision_id === binding.courseRevisionId);
    const progressByLecture = new Map(
      courseProgress.map((progress) => [progress.lecture_id, progress]),
    );
    const completedLessonIds = new Set(
      course.syllabus.flatMap((lesson) =>
        lesson.catalogBinding &&
        progressByLecture.get(lesson.catalogBinding.lectureId)
          ?.completion_status === "completed"
          ? [lesson.id]
          : [],
      ),
    );
    const completion = summarizeCourseCompletion(course, completedLessonIds);
    const { completedCount } = completion;
    const isCompleted =
      enrollment?.status === "completed" ||
      completion.complete;
    const hasMeaningfulProgress =
      Boolean(enrollment) ||
      courseProgress.some(
        (progress) =>
          progress.position_seconds > 0 ||
          progress.completion_status !== "not_started",
      );

    const latestProgress = courseProgress
      .slice()
      .sort(
        (left, right) =>
          Date.parse(right.last_played_at) - Date.parse(left.last_played_at),
      )[0];
    const lastLectureId = enrollment?.last_lecture_id ?? latestProgress?.lecture_id;
    const lastLesson = course.syllabus.find(
        (candidate) => candidate.catalogBinding?.lectureId === lastLectureId,
      );
    const lesson = getCourseResumeLesson(course, lastLesson?.id, completedLessonIds);
    const lessonProgress = lesson.catalogBinding
      ? progressByLecture.get(lesson.catalogBinding.lectureId)
      : undefined;
    const saved = savedByObject.get(binding.learningObjectId);

    const state: MyLearningItem["state"] | null = isCompleted
      ? "completed"
      : hasMeaningfulProgress
        ? "in-progress"
        : saved
          ? "saved"
          : null;
    if (!state) continue;

    const objectNotes = notesByObject.get(binding.learningObjectId) ?? [];
    const notesByLecture = new Map<number, number>();
    for (const note of objectNotes) {
      if (note.course_revision_id !== binding.courseRevisionId) continue;
      notesByLecture.set(note.lecture_id, (notesByLecture.get(note.lecture_id) ?? 0) + 1);
    }
    const noteLessons = course.syllabus.flatMap((candidate) => {
      const lectureId = candidate.catalogBinding?.lectureId;
      const count = lectureId === undefined ? 0 : notesByLecture.get(lectureId) ?? 0;
      return count > 0 ? [{ lessonId: candidate.id, count }] : [];
    });
    const notesCount = noteLessons.reduce((count, entry) => count + entry.count, 0);
    const item: MyLearningItem = {
      course,
      state,
      lessonId: lesson.id,
      lessonTitle: lesson.title,
      completedCount,
      progressPercent: completion.progressPercent,
      positionSeconds: completedLessonIds.has(lesson.id) || !isPlaybackCheckpointCompatible(lesson, lessonProgress?.source_item_id_at_last_progress)
        ? 0 : lessonProgress?.position_seconds ?? 0,
      activityAt: newestDate([
        state === "saved" ? saved?.saved_at : null,
        state === "completed" ? enrollment?.completed_at : null,
        enrollment?.last_activity_at,
        latestProgress?.last_played_at,
      ]),
      notesCount,
      noteLessons,
      hasNotesOutsideSyllabus: objectNotes.length > notesCount,
      storageScope: "account",
    };

    if (state === "in-progress") snapshot.inProgress.push(item);
    if (state === "saved") snapshot.saved.push(item);
    if (state === "completed") snapshot.completed.push(item);
  }

  snapshot.inProgress.sort(
    (left, right) => Date.parse(right.activityAt) - Date.parse(left.activityAt),
  );
  snapshot.saved.sort(
    (left, right) => Date.parse(right.activityAt) - Date.parse(left.activityAt),
  );
  snapshot.completed.sort(
    (left, right) => Date.parse(right.activityAt) - Date.parse(left.activityAt),
  );
  return snapshot;
}

export function projectDeviceCourses(
  courses: Course[],
  viewerId: string | null = null,
  changeEvents = EMPTY_CHANGE_EVENTS,
): MyLearningSnapshot {
  if (!canAccessLocalLearnerData(viewerId)) return EMPTY_SNAPSHOT;
  const progressByCourse = readLearningProgress(viewerId);
  const savedIds = readLocalSavedCourses();
  const snapshot: MyLearningSnapshot = {
    inProgress: [],
    saved: [],
    completed: [],
  };

  for (const course of courses) {
    if (!course.syllabus.length) continue;
    const progress = progressByCourse[course.id];
    const completedIds = new Set(progress?.completedLessonIds ?? []);
    const completion = summarizeCourseCompletion(course, completedIds);
    const { completedCount } = completion;
    const state: MyLearningItem["state"] | null = progress
      ? completion.complete
        ? "completed"
        : "in-progress"
      : savedIds.has(course.id)
        ? "saved"
        : null;
    if (!state) continue;

    const lesson = progress
      ? getDeviceCourseResume(course, progress, completedIds).lesson
      : getCourseResumeLesson(course, null, completedIds);
    const positionSeconds = completedIds.has(lesson.id) ? 0 : getDevicePlaybackPosition(lesson, progress) ?? 0;
    const rollingArrival = state === "in-progress" && course.releaseStatus === "ongoing" && !viewerId
      ? getRollingLearnerArrival(course, changeEvents, lesson.id, completedIds, positionSeconds) : undefined;
    const noteLessons = course.syllabus.flatMap((candidate) => {
      const count = readLocalNotes(course.id, candidate.id, viewerId).length;
      return count > 0 ? [{ lessonId: candidate.id, count }] : [];
    });
    const item: MyLearningItem = {
      course,
      state,
      lessonId: lesson.id,
      lessonTitle: lesson.title,
      completedCount,
      progressPercent: completion.progressPercent,
      positionSeconds,
      ...(rollingArrival ? { rollingArrival } : {}),
      activityAt: progress?.updatedAt ?? new Date(0).toISOString(),
      notesCount: noteLessons.reduce((count, entry) => count + entry.count, 0),
      noteLessons,
      hasNotesOutsideSyllabus: false,
      storageScope: "device",
    };
    snapshot[state === "in-progress" ? "inProgress" : state].push(item);
  }

  for (const items of Object.values(snapshot)) {
    items.sort(
      (left, right) => Date.parse(right.activityAt) - Date.parse(left.activityAt),
    );
  }
  return snapshot;
}

function snapshotItems(snapshot: MyLearningSnapshot) {
  return [
    ...snapshot.inProgress,
    ...snapshot.saved,
    ...snapshot.completed,
  ];
}

function mergeAccountAndDeviceSnapshots(
  account: MyLearningSnapshot,
  device: MyLearningSnapshot,
): MyLearningSnapshot {
  const statePriority: Record<MyLearningItem["state"], number> = {
    saved: 1,
    "in-progress": 2,
    completed: 3,
  };
  const byCourse = new Map<string, MyLearningItem>();

  for (const item of snapshotItems(account)) {
    byCourse.set(item.course.id, item);
  }
  for (const item of snapshotItems(device)) {
    const current = byCourse.get(item.course.id);
    if (!current || statePriority[item.state] > statePriority[current.state]) {
      byCourse.set(item.course.id, item);
    }
  }

  const merged: MyLearningSnapshot = {
    inProgress: [],
    saved: [],
    completed: [],
  };
  for (const item of byCourse.values()) {
    merged[item.state === "in-progress" ? "inProgress" : item.state].push(item);
  }
  for (const items of Object.values(merged)) {
    items.sort(
      (left, right) => Date.parse(right.activityAt) - Date.parse(left.activityAt),
    );
  }
  return merged;
}

function hasSnapshotItems(snapshot: MyLearningSnapshot) {
  return snapshotItems(snapshot).length > 0;
}

export function useMyLearning(
  viewerId: string | null,
  courses: Course[],
  catalogSource?: HomeCatalog["source"],
  changeEvents = EMPTY_CHANGE_EVENTS,
) {
  const [snapshot, setSnapshot] = useState<MyLearningSnapshot>(EMPTY_SNAPSHOT);
  const [status, setStatus] = useState<LoadState>("idle");
  const [deviceRecordsProtected, setDeviceRecordsProtected] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  const [projection, setProjection] = useState<{
    source: HomeCatalog["source"] | undefined;
    accountReadFailed: boolean;
    libraryScope: object;
  }>();
  const catalogScope = useMemo(() => JSON.stringify(courses.map((course) => [
    course.id, course.catalogBinding?.learningObjectId, course.catalogBinding?.courseEditionId,
    course.catalogBinding?.courseRevisionId,
    course.syllabus.map((lesson) => [lesson.id, lesson.catalogBinding?.lectureId,
      lesson.playback?.kind === "youtube" ? lesson.playback.videoId : null]),
  ])), [courses]);
  const libraryScope = useMemo(() => ({ viewerId, catalogScope, catalogSource, changeEvents }),
    [viewerId, catalogScope, catalogSource, changeEvents]);
  const readGenerationRef = useRef<{ libraryScope: object } | null>(null);
  const accountSnapshotOwnerRef = useRef<{ viewerId: string; libraryScope: object } | null>(null);
  const bookmarkScopeRef = useRef<BookmarkScope | null>(null);
  const [removalState, setRemovalState] = useState<{ viewerId: string; courseIds: Set<string> } | null>(null);

  useLayoutEffect(() => {
    bookmarkScopeRef.current = viewerId ? { viewerId, pending: new Map(), restoring: new Map(), readChanges: null } : null;
    return () => { bookmarkScopeRef.current = null; };
  }, [viewerId]);

  useLayoutEffect(() => {
    readGenerationRef.current = { libraryScope };
    return () => { readGenerationRef.current = null; };
  }, [courses, libraryScope, reloadKey]);

  useEffect(() => {
    let active = true;
    const scope = bookmarkScopeRef.current;
    const generation = readGenerationRef.current;
    const isCurrentRead = () => active && bookmarkScopeRef.current === scope &&
      generation !== null && readGenerationRef.current === generation;
    let readChanges: BookmarkReadChanges | undefined;

    const load = async () => {
      if (!isCurrentRead()) return;
      if (!viewerId) {
        accountSnapshotOwnerRef.current = null;
        const ownership = getLocalLearnerOwnership(null);
        setDeviceRecordsProtected(ownership.kind === "owned" && !ownership.ownedByViewer);
        setSnapshot(projectDeviceCourses(courses, null, changeEvents));
        setProjection({ source: catalogSource, accountReadFailed: false, libraryScope });
        setStatus("ready");
        return;
      }

      if (scope?.viewerId !== viewerId) return;
      setDeviceRecordsProtected(false);
      const showUnavailable = () => {
        const deviceSnapshot = projectDeviceCourses(courses, viewerId);
        const prior = accountSnapshotOwnerRef.current;
        const hasAccountSnapshot = prior?.viewerId === viewerId &&
          prior.libraryScope === libraryScope;
        setSnapshot((current) => {
          if (!hasAccountSnapshot) return deviceSnapshot;
          return mergeAccountAndDeviceSnapshots(current, deviceSnapshot);
        });
        setProjection({ source: catalogSource, accountReadFailed: true, libraryScope });
        setStatus(hasAccountSnapshot || hasSnapshotItems(deviceSnapshot) ? "degraded" : "error");
      };
      const supabase = createClient();
      if (!supabase) {
        showUnavailable();
        return;
      }

      // Keep the existing library readable during foreground reconciliation.
      setStatus((current) => current === "idle" ? "loading" : current);
      // Preserve the product transition deterministically: migrate bookmarks
      // first, then let started-course progress remove the remote bookmark.
      await Promise.allSettled([migrateLocalSavedCourses(viewerId, () => active)]);
      if (!isCurrentRead()) return;
      await Promise.allSettled(
        courses.map((course) => migrateLocalCourseProgress(viewerId, course, () => active)),
      );
      if (!isCurrentRead()) return;
      const noteMigrations = courses.flatMap((course) =>
        course.catalogBinding
          ? course.syllabus.flatMap((lesson) =>
              lesson.catalogBinding &&
              readLocalNotes(course.id, lesson.id, viewerId).length
                ? [migrateLocalNotes(viewerId, course, lesson, () => active)]
                : [],
            )
          : [],
      );
      await Promise.allSettled(noteMigrations);
      if (!isCurrentRead()) return;
      const currentRevisionIds = [...new Set(courses.flatMap((course) =>
        course.catalogBinding ? [course.catalogBinding.courseRevisionId] : []
      ))];
      // Only this read batch may contain earlier bookmark membership. Keep
      // its overrides until all four reads settle, even if saved returns first.
      readChanges = { removed: new Set(), restored: new Map(scope.restoring) };
      scope.readChanges = readChanges;
      const [enrollments, progress, saved, notes] = await Promise.all([
        supabase
          .from("course_enrollments")
          .select(
            "course_edition_id, course_revision_id, status, completed_at, last_lecture_id, last_activity_at",
          )
          .eq("user_id", viewerId)
          .in("course_revision_id", currentRevisionIds),
        supabase
          .from("lecture_progress")
          .select(
            "course_edition_id, course_revision_id, lecture_id, position_seconds, completion_status, completed_at, last_played_at, source_item_id_at_last_progress",
          )
          .eq("user_id", viewerId)
          .in("course_revision_id", currentRevisionIds),
        supabase
          .from("saved_learning_objects")
          .select("learning_object_id, saved_at")
          .eq("user_id", viewerId),
        readNotePages<NoteRow & { id: number }>((after) => {
          let query = supabase.from("notes").select("id, learning_object_id, course_revision_id, lecture_id")
            .eq("user_id", viewerId).is("deleted_at", null)
            .order("id", { ascending: true }).limit(NOTE_READ_PAGE_SIZE);
          if (after !== null) query = query.gt("id", after);
          return query;
        }, isCurrentRead),
      ]);

      if (!isCurrentRead()) return;
      scope.readChanges = null;
      if (
        enrollments.error ||
        progress.error ||
        saved.error ||
        notes.error
      ) {
        showUnavailable();
        return;
      }

      const accountSnapshot = projectCourses(
        courses,
        enrollments.data ?? [],
        progress.data ?? [],
        saved.data ?? [],
        notes.data ?? [],
        readChanges,
      );
      const deviceSnapshot = projectDeviceCourses(courses, viewerId);
      // Fixture courses have no account bindings; their projection cannot
      // serve as a verified account snapshot on a later failed read.
      accountSnapshotOwnerRef.current = catalogSource === "local-fixture" ? null : { viewerId, libraryScope };
      setSnapshot(
        mergeAccountAndDeviceSnapshots(accountSnapshot, deviceSnapshot),
      );
      setProjection({ source: catalogSource, accountReadFailed: false, libraryScope });
      setStatus(hasSnapshotItems(deviceSnapshot) ? "degraded" : "ready");
    };

    void load();
    return () => {
      active = false;
      if (scope && scope.readChanges === readChanges) scope.readChanges = null;
    };
  }, [catalogSource, changeEvents, courses, libraryScope, reloadKey, viewerId]);

  const retry = useCallback(() => setReloadKey((current) => current + 1), []);

  useEffect(() => {
    if (!viewerId) return;
    return subscribeToLearningSessionResume(viewerId, retry);
  }, [retry, viewerId]);

  useEffect(() => {
    if (viewerId) return;
    return subscribeToDeviceLearningChanges(() => {
      if (readGenerationRef.current?.libraryScope !== libraryScope) return;
      setSnapshot(projectDeviceCourses(courses, null, changeEvents));
    });
  }, [changeEvents, courses, libraryScope, viewerId]);

  const removeSaved = useCallback(
    async (item: MyLearningItem) => {
      const objectId = item.course.catalogBinding?.learningObjectId;
      if (!viewerId) {
        const localSaved = readLocalSavedCourses();
        localSaved.delete(item.course.id);
        if (!writeLocalSavedCourses(localSaved)) return false;
        setSnapshot((current) => ({
          ...current,
          saved: current.saved.filter(
            (candidate) => candidate.course.id !== item.course.id,
          ),
        }));
        return true;
      }
      if (!objectId) return false;

      const scope = bookmarkScopeRef.current;
      // null is an ignored action, not an unsuccessful delete to announce.
      if (!scope || scope.viewerId !== viewerId || scope.pending.has(objectId)) return null;
      scope.pending.set(objectId, item.course.id);
      const updatePending = () => setRemovalState({ viewerId, courseIds: new Set(scope.pending.values()) });
      updatePending();

      try {
        const supabase = createClient();
        const response = supabase ? await supabase
          .from("saved_learning_objects")
          .delete()
          .eq("user_id", viewerId)
          .eq("learning_object_id", objectId)
          .select("learning_object_id") : null;

        if (bookmarkScopeRef.current !== scope) return null;
        // A successful HTTP response with no matching row is not confirmation
        // of this removal. Keep the last verified card until reconciliation.
        if (!response || response.error || !response.data?.some((row) => row.learning_object_id === objectId)) {
          retry();
          return false;
        }

        scope.restoring.delete(objectId);
        scope.readChanges?.restored.delete(objectId);
        scope.readChanges?.removed.add(objectId);
        setSnapshot((current) => ({
          ...current,
          saved: current.saved.filter((candidate) => candidate.course.catalogBinding?.learningObjectId !== objectId),
        }));
        return true;
      } catch {
        if (bookmarkScopeRef.current !== scope) return null;
        retry();
        return false;
      } finally {
        scope.pending.delete(objectId);
        if (bookmarkScopeRef.current === scope) updatePending();
      }
    },
    [retry, viewerId],
  );

  const restoreSaved = useCallback(
    async (item: MyLearningItem) => {
      const binding = item.course.catalogBinding;
      if (!viewerId) {
        const localSaved = readLocalSavedCourses();
        localSaved.add(item.course.id);
        if (!writeLocalSavedCourses(localSaved)) return false;
        setSnapshot((current) => ({
          ...current,
          saved: [item, ...current.saved].filter(
            (candidate, index, items) =>
              items.findIndex(
                (entry) => entry.course.id === candidate.course.id,
              ) === index,
          ),
        }));
        return true;
      }
      if (!binding) return false;
      const scope = bookmarkScopeRef.current;
      const objectId = binding.learningObjectId;
      if (!scope || scope.viewerId !== viewerId || scope.pending.has(objectId) || scope.restoring.has(objectId)) return null;

      const restoredItem = {
        ...item,
        activityAt: new Date().toISOString(),
      };
      const restoredRow = { learning_object_id: objectId, saved_at: restoredItem.activityAt };
      // Preserve existing optimistic Undo while a read started before it (or
      // before its receipt) settles. A confirmed later removal supersedes it.
      scope.restoring.set(objectId, restoredRow);
      scope.readChanges?.restored.set(objectId, restoredRow);
      setSnapshot((current) => ({
        ...current,
        saved: [restoredItem, ...current.saved].filter(
          (candidate, index, items) =>
            items.findIndex(
              (entry) => entry.course.id === candidate.course.id,
            ) === index,
        ),
      }));

      let restored = false;
      try {
        const supabase = createClient();
        if (supabase) {
          const { error } = await supabase.from("saved_learning_objects").upsert(
            { user_id: viewerId, learning_object_id: objectId, course_edition_id: null },
            { onConflict: "user_id,learning_object_id,course_edition_id", ignoreDuplicates: true },
          );
          restored = !error;
        }
      } catch {
        // No receipt: use the existing reconciliation path, not another write.
      }
      if (bookmarkScopeRef.current !== scope || scope.restoring.get(objectId) !== restoredRow) return null;
      scope.restoring.delete(objectId);
      if (!restored) {
        // Dropping an unconfirmed restore must not discard the earlier
        // confirmed removal for the same overlapping read.
        if (scope.readChanges?.restored.get(objectId) === restoredRow) scope.readChanges.restored.delete(objectId);
        retry();
      }
      return restored;
    },
    [retry, viewerId],
  );

  const waitingForCurrentLibrary = projection?.libraryScope !== libraryScope;
  return {
    snapshot: waitingForCurrentLibrary ? EMPTY_SNAPSHOT : snapshot,
    status: waitingForCurrentLibrary ? "loading" as const : status,
    deviceRecordsProtected: !waitingForCurrentLibrary && deviceRecordsProtected, retry, removeSaved, restoreSaved,
    libraryScope,
    removingSavedIds: removalState?.viewerId === viewerId ? removalState?.courseIds : undefined,
    // A refreshed URL can recreate the same-source catalog array. Only a
    // change of source invalidates the empty-state verdict during recovery.
    catalogSourceProjected: !waitingForCurrentLibrary && projection?.source === catalogSource,
    accountReadFailed: !waitingForCurrentLibrary && projection?.accountReadFailed === true,
  };
}
