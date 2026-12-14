import type { Course, Lesson } from "@/data/catalog";

export type DevicePlaybackCheckpoints = {
  positionSecondsByLesson?: Readonly<Record<string, number>>;
  youtubePositionsByLesson?: Readonly<Record<string, Readonly<Record<string, number>>>>;
};

type PlaybackLesson = Pick<Lesson, "id"> & Partial<Pick<Lesson, "playback" | "catalogBinding">>;

export function formatPlaybackPosition(seconds: number) {
  const safeSeconds = Math.max(0, Math.floor(seconds));
  const minutes = Math.floor(safeSeconds / 60);
  const remainder = String(safeSeconds % 60).padStart(2, "0");
  return `${minutes}:${remainder}`;
}

/** A card may outlive its catalog snapshot. Only promise an in-player seek
 * when the current embedded media still matches that projection. */
export function getPlayableResumePosition(current: Lesson | undefined, projected: Lesson | undefined, seconds: number) {
  if (current?.availability !== "official-source" || !Number.isFinite(seconds) || seconds < 5) return null;
  const playback = current.playback;
  const priorPlayback = projected?.playback;
  const matches = playback.kind === "youtube" && priorPlayback?.kind === "youtube"
    ? playback.videoId === priorPlayback.videoId
    : playback.kind === "video" && priorPlayback?.kind === "video" && playback.mediaUrl === priorPlayback.mediaUrl;
  return matches ? seconds : null;
}

export function getYouTubePlaybackId(lesson: PlaybackLesson | undefined) {
  return lesson?.playback?.kind === "youtube" ? lesson.playback.videoId : undefined;
}

export function getDevicePlaybackPosition(lesson: PlaybackLesson, progress: DevicePlaybackCheckpoints | null | undefined) {
  const videoId = getYouTubePlaybackId(lesson);
  const timelinesByLesson = progress?.youtubePositionsByLesson;
  const timelines = timelinesByLesson && Object.hasOwn(timelinesByLesson, lesson.id) ? timelinesByLesson[lesson.id] : undefined;
  if (videoId && timelines) return Object.hasOwn(timelines, videoId) ? timelines[videoId] : undefined;
  // Older records have no media identity; do not erase them or silently bind
  // them to whatever video happens to be published when they are read.
  const legacy = progress?.positionSecondsByLesson;
  return legacy && Object.hasOwn(legacy, lesson.id) ? legacy[lesson.id] : undefined;
}

export function getDevicePlaybackPositions(course: Course, progress: DevicePlaybackCheckpoints | null | undefined) {
  return Object.fromEntries(course.syllabus.flatMap((lesson) => {
    const seconds = getDevicePlaybackPosition(lesson, progress);
    return seconds === undefined ? [] : [[lesson.id, seconds] as const];
  }));
}

const youtubeCheckpointPrefix = "youtube:v1:";

export function getPlaybackCheckpointSource(lesson: PlaybackLesson) {
  const videoId = getYouTubePlaybackId(lesson);
  return videoId ? `${youtubeCheckpointPrefix}${videoId}` : lesson.catalogBinding?.sourceItemId;
}

export function isPlaybackCheckpointCompatible(lesson: PlaybackLesson, savedSource: string | null | undefined) {
  // Historical rows stored the lecture slug rather than the media identity.
  return !isVideoScopedCheckpointSource(savedSource) || savedSource === getPlaybackCheckpointSource(lesson);
}

export function isVideoScopedCheckpointSource(source: string | null | undefined): source is string {
  return typeof source === "string" && source.startsWith(youtubeCheckpointPrefix);
}

/**
 * Completion is defined by the published revision's required lectures. The
 * fixture model leaves `optional` undefined for required lessons, so only an
 * explicit `true` removes a lesson from the denominator. If a malformed
 * revision marks every lesson optional, fall back to the visible syllabus
 * instead of presenting an impossible 0/0 learning path.
 */
export function getCourseProgressLessons(course: Course): Lesson[] {
  const required = course.syllabus.filter((lesson) => !lesson.optional);
  return required.length ? required : course.syllabus;
}

/** Keep unfinished playback in place, but do not send a returning learner
 * back into the completed lecture. Prefer the next required gap, then wrap. */
export function getCourseResumeLesson(
  course: Course,
  lastLessonId: string | null | undefined,
  completedLessonIds: ReadonlySet<string>,
): Lesson {
  const lastIndex = course.syllabus.findIndex((lesson) => lesson.id === lastLessonId);
  // A selected supplement remains a valid resume target. Only a fresh or
  // missing anchor defaults to the first required lesson, even if unavailable.
  const current = lastIndex < 0 ? getCourseProgressLessons(course)[0] : course.syllabus[lastIndex];
  if (!completedLessonIds.has(current.id)) return current;
  const remaining = getCourseProgressLessons(course)
    .filter((lesson) => !completedLessonIds.has(lesson.id));
  return remaining.find((lesson) => course.syllabus.indexOf(lesson) > lastIndex)
    ?? remaining[0] ?? current;
}

/** Project existing device history without repairing or rewriting it. */
export function getDeviceCourseResume(
  course: Course,
  progress: DevicePlaybackCheckpoints & { lessonId: string },
  completedLessonIds: ReadonlySet<string>,
) {
  const hasSelectedLesson = course.syllabus.some((lesson) => lesson.id === progress.lessonId);
  // After a syllabus change, only use surviving unfinished checkpoints. There
  // is no per-lecture recency on the device, so use the published syllabus order.
  const checkpoint = !hasSelectedLesson && getCourseProgressLessons(course).some((lesson) => !completedLessonIds.has(lesson.id))
    ? course.syllabus.find((lesson) => {
        const seconds = getDevicePlaybackPosition(lesson, progress) ?? 0;
        return !completedLessonIds.has(lesson.id) && Number.isFinite(seconds) && seconds > 0;
      })
    : undefined;
  return {
    lesson: checkpoint ?? getCourseResumeLesson(course, progress.lessonId, completedLessonIds),
    hasCurrentProgress: hasSelectedLesson || Boolean(checkpoint) ||
      course.syllabus.some((lesson) => completedLessonIds.has(lesson.id)),
  };
}

export function summarizeCourseCompletion(
  course: Course,
  completedLessonIds: ReadonlySet<string>,
) {
  const progressLessons = getCourseProgressLessons(course);
  const completedCount = progressLessons.filter((lesson) =>
    completedLessonIds.has(lesson.id)
  ).length;
  const requiredCount = progressLessons.length;
  const complete = requiredCount > 0 && completedCount === requiredCount;
  const roundedPercent = requiredCount
    ? Math.round((completedCount / requiredCount) * 100)
    : 0;

  return {
    completedCount,
    requiredCount,
    complete,
    // Reserve a full progress bar for actual completion, not rounding.
    progressPercent: complete ? 100 : Math.min(99, roundedPercent),
  };
}
