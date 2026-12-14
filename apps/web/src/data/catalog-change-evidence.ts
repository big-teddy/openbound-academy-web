import type { CatalogChangeEvent, Course } from "./catalog.ts";
import { hasPlatformRecordingLink, hasStudyRecording, isReviewedCourseIntroduction } from "./course-coverage.ts";

const datedEventStamp = /^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2}))?$/u;

/** Reject ambiguous local times and invalid calendar days JS would roll forward. */
export function readDatedEventStamp(value: string | null) {
  if (!value || !datedEventStamp.test(value)) return null;
  const day = value.slice(0, 10);
  const date = new Date(`${day}T00:00:00Z`);
  const stamp = Date.parse(value);
  return Number.isFinite(stamp) && Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === day
    ? stamp : null;
}

/** Feed cards and chronological sorts must agree on which edition and lesson
 * a change belongs to. Local reviewed events can have a slug alone; a supplied
 * provider binding may not silently fall back to that slug. */
export function isCurrentCatalogChange(course: Course, event: CatalogChangeEvent) {
  if (course.id !== event.courseId || !event.id.trim() ||
      readDatedEventStamp(event.occurredAt) === null || readDatedEventStamp(event.verifiedAt) === null) return false;
  if ((event.eventType === "new_edition" || event.lectureId !== null) && event.courseEditionId === null) return false;
  if (event.courseEditionId !== null && event.courseEditionId !== course.catalogBinding?.courseEditionId) return false;
  if (event.eventType === "new_session" || event.lectureId !== null || event.targetLessonId !== null) {
    return Boolean(event.targetLessonId) && course.syllabus.some((lesson) => lesson.id === event.targetLessonId &&
      !lesson.optional && hasPlatformRecordingLink(lesson) && !isReviewedCourseIntroduction(lesson) &&
      (event.lectureId === null || lesson.catalogBinding?.lectureId === event.lectureId));
  }
  return hasStudyRecording(course);
}
