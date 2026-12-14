type ProgressSnapshot = {
  completedLessonIds: string[];
  positionSecondsByLesson?: Record<string, number>;
};

type DeviceProgress = ProgressSnapshot & { lessonId: string };
type AccountProgress = ProgressSnapshot & { lastLessonId: string | null };

/** Merge every known lesson before allowing the caller to retire its device copy. */
export async function mergeDeviceCourseProgress<Lesson extends { id: string }>(
  local: DeviceProgress,
  remote: AccountProgress,
  lessons: Lesson[],
  operations: {
    completeLesson: (lesson: Lesson) => Promise<void>;
    savePosition: (lesson: Lesson, seconds: number) => Promise<void>;
    saveLastLesson: (lesson: Lesson) => Promise<void>;
    retireDeviceCopy: () => boolean;
  },
) {
  const lessonById = new Map(lessons.map((lesson) => [lesson.id, lesson]));
  const positions = Object.entries(local.positionSecondsByLesson ?? {}).filter(
    ([, seconds]) => Number.isFinite(seconds) && seconds > 0,
  );
  const requiredIds = [
    local.lessonId, ...local.completedLessonIds,
    // A zero-position historical marker is still part of the original source.
    ...Object.keys(local.positionSecondsByLesson ?? {}),
  ];
  if (requiredIds.some((id) => !lessonById.has(id))) {
    // A later catalog revision may no longer expose an older lesson. Keep its
    // device copy for reconciliation instead of silently throwing it away.
    throw new Error("unmapped_device_progress");
  }

  const remoteCompleted = new Set(remote.completedLessonIds);
  for (const id of new Set(local.completedLessonIds)) {
    if (!remoteCompleted.has(id)) {
      await operations.completeLesson(lessonById.get(id)!);
    }
  }
  for (const [id, seconds] of positions) {
    // Migration reconciles progress, not a live seek: never move either copy
    // backwards, including a newer device position retained after a retry.
    if (remoteCompleted.has(id) || (remote.positionSecondsByLesson?.[id] ?? 0) >= seconds) continue;
    await operations.savePosition(lessonById.get(id)!, seconds);
  }

  const lastLesson = lessonById.get(remote.lastLessonId ?? "") ?? lessonById.get(local.lessonId)!;
  await operations.saveLastLesson(lastLesson);
  return operations.retireDeviceCopy();
}
