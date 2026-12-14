import type { CatalogChangeEvent, Course } from "@/data/catalog";

type RollingLearnerArrival = {
  lessonId: string;
  previousCompletedCount: number;
  lectureNumber: number;
};

const sourceDatePattern = /^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2}))?$/u;
const youtubeVideoIdPattern = /^[A-Za-z0-9_-]{11}$/u;

function hasSourceDate(value: string | null) {
  if (!value || !sourceDatePattern.test(value) || !Number.isFinite(Date.parse(value))) return false;
  const day = value.slice(0, 10);
  const date = new Date(`${day}T00:00:00Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === day;
}

/** Explain an already selected device resume target without changing it. */
export function getRollingLearnerArrival(
  course: Course,
  events: readonly CatalogChangeEvent[],
  selectedLessonId: string,
  completedLessonIds: ReadonlySet<string>,
  savedPositionSeconds: number,
): RollingLearnerArrival | undefined {
  if (course.releaseStatus !== "ongoing" || course.catalogBinding ||
      !Number.isFinite(savedPositionSeconds) || savedPositionSeconds < 0 || savedPositionSeconds >= 5 ||
      completedLessonIds.has(selectedLessonId)) return undefined;

  const index = course.syllabus.findIndex(({ id }) => id === selectedLessonId);
  if (index <= 0 || new Set(course.syllabus.map(({ id }) => id)).size !== course.syllabus.length) return undefined;
  const selected = course.syllabus[index];
  if (selected.optional || selected.catalogBinding || selected.availability !== "official-source" ||
      selected.playback.kind !== "youtube" || typeof selected.playback.videoId !== "string" ||
      !youtubeVideoIdPattern.test(selected.playback.videoId)) return undefined;

  const hasPublishedArrival = events.some((event) => event.eventType === "new_session" &&
    event.courseId === course.id && event.courseEditionId === null && event.lectureId === null &&
    event.targetLessonId === selectedLessonId && hasSourceDate(event.sourcePublishedAt));
  if (!hasPublishedArrival) return undefined;

  const previousRequired = course.syllabus.slice(0, index).filter(({ optional }) => !optional);
  if (!previousRequired.length || !previousRequired.every(({ id }) => completedLessonIds.has(id))) return undefined;
  return { lessonId: selectedLessonId, previousCompletedCount: previousRequired.length, lectureNumber: index + 1 };
}
