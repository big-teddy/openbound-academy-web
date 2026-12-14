import type { Course, Lesson } from "./catalog.ts";
import { getReviewedNativeRecording } from "./reviewed-native-recordings.ts";

const youtubeVideoId = /^[A-Za-z0-9_-]{11}$/u;
const youtubeIntroductionIds = new Set(["i4u7SZjoAs4", "yLb_a1EE888", "dlJtUvRaGdE", "0mGd0JUmgm8"]);

function recordingIdentity({ availability, playback }: Lesson) {
  if (availability !== "official-source") return null;
  if (playback?.kind === "youtube" && playback.providerLabel === "YouTube" &&
      typeof playback.videoId === "string" && youtubeVideoId.test(playback.videoId)) {
    return `youtube:${playback.videoId}`;
  }
  if (playback?.kind === "video" && getReviewedNativeRecording(playback)) {
    return `video:${playback.mediaUrl}`;
  }
  return null;
}

/** Counts links, not a live playback check. An external recovery link is only a syllabus row. */
export function hasPlatformRecordingLink(lesson: Lesson) {
  return recordingIdentity(lesson) !== null;
}

export function isReviewedCourseIntroduction({ playback }: Lesson) {
  if (playback?.kind === "youtube") return youtubeIntroductionIds.has(playback.videoId);
  return playback?.kind === "video" && getReviewedNativeRecording(playback)?.introduction === true;
}

/** A link to an optional resource or a reviewed introduction is not a class. */
export function hasStudyRecording(course: Course) {
  return course.syllabus.some((lesson) =>
    !lesson.optional && hasPlatformRecordingLink(lesson) && !isReviewedCourseIntroduction(lesson));
}

/** A complete official lecture inventory must match the required syllabus
 * one-for-one. Optional material cannot stand in for any required recording. */
export function getFullCourseRecordings(course: Course): Lesson[] | null {
  if (course.catalogBinding?.unreviewedRequiredOrder) return null;
  if (course.releaseStatus !== undefined || course.completenessStatus !== "complete" ||
      (course.sourceCountUnit !== undefined && course.sourceCountUnit !== "lecture") ||
      !Number.isSafeInteger(course.lessons) || course.lessons < 1 || course.syllabus.length < course.lessons) {
    return null;
  }
  const lessonIds = new Set<string>();
  const lectureIds = new Set<number>();
  const recordings = new Set<string>();
  const required: Lesson[] = [];
  for (const lesson of course.syllabus) {
    if (!lesson || typeof lesson.id !== "string" || !lesson.id.trim() || lessonIds.has(lesson.id)) return null;
    lessonIds.add(lesson.id);
    if (lesson.optional === true) continue;
    if (lesson.optional !== undefined && lesson.optional !== false) return null;
    const boundId = lesson.catalogBinding?.lectureId;
    if (boundId !== undefined) {
      if (!Number.isSafeInteger(boundId) || boundId < 1 || lectureIds.has(boundId)) return null;
      lectureIds.add(boundId);
    }
    const identity = recordingIdentity(lesson);
    if (!identity || recordings.has(identity) || isReviewedCourseIntroduction(lesson)) return null;
    recordings.add(identity);
    required.push(lesson);
  }
  return required.length === course.lessons ? required : null;
}

export function getOngoingCourseLabel(course: Course, playableCount?: number) {
  if (course.releaseStatus !== "ongoing") return null;
  const count = playableCount ?? course.syllabus.filter(hasPlatformRecordingLink).length;
  return `공개 진행 중 · 현재 ${count}강`;
}

/** Source inventory and linked lesson counts describe different things. A
 * mixed inventory can include resources such as exams, so it is never the
 * denominator of a lecture count or a learner's completion calculation. */
export function getCourseCoverage(course: Course) {
  const availableLessonCount = course.syllabus.length;
  const recordingLinkCount = course.syllabus.filter(hasPlatformRecordingLink).length;
  const sourceCountUnit = course.sourceCountUnit ?? "lecture";
  const sourceCount = sourceCountUnit === "item"
    ? course.lessons : Math.max(course.lessons, availableLessonCount);

  return {
    availableLessonCount,
    recordingLinkCount,
    sourceCount,
    sourceCountUnit,
    sourceCountLabel: `${sourceCount}개${sourceCountUnit === "item" ? " 항목" : ""}`,
    isFullyConnected: getFullCourseRecordings(course) !== null,
  };
}

export function getCourseCoverageLabel(course: Course) {
  const ongoing = getOngoingCourseLabel(course);
  if (ongoing) return ongoing;
  const coverage = getCourseCoverage(course);
  if (coverage.sourceCountUnit === "item") {
    return `${coverage.recordingLinkCount}개 연결 · 원본 ${coverage.sourceCountLabel}`;
  }
  if (coverage.isFullyConnected) return `${course.lessons}개 강의`;
  if (coverage.recordingLinkCount !== coverage.availableLessonCount) {
    return `목차 ${coverage.availableLessonCount}강 · 영상 연결 ${coverage.recordingLinkCount}강`;
  }
  return `${coverage.availableLessonCount}개 학습 가능 · 원본 ${coverage.sourceCountLabel}`;
}
