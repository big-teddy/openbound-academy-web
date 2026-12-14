import { lectureReviewSignals } from "../lib/lecture-review.mjs";
import type { Course, Lesson } from "./catalog.ts";
import { parseMediaDurationSeconds } from "./media-duration.ts";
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

/** A short clip is a review signal, not evidence that the university's
 * own split recording is incomplete. Never reuse a review after a swap. */
export function isReviewedSegment(course: Course, lesson: Lesson) {
  const review = course.segmentReview;
  if (!review?.byLesson || review.courseId !== course.id || review.edition !== course.edition ||
      review.sourceUrl !== course.sourceUrl || lesson.playback?.kind !== "youtube" ||
      !Object.hasOwn(review.byLesson, lesson.id)) return false;
  const row = review.byLesson[lesson.id];
  return row.videoId === lesson.playback.videoId && row.sourceUrl === lesson.playback.sourceUrl &&
    row.sourceLabel === lesson.sourceLabel;
}

export function needsLectureReview(course: Course, lesson: Lesson) {
  if (lesson.optional || !hasPlatformRecordingLink(lesson) || isReviewedCourseIntroduction(lesson) ||
      !(course.catalogFormat === "course" || (course.catalogFormat === "lecture_series" &&
        course.lectureSeriesContext === "academic-course"))) return false;

  const evidence = lesson.videoRuntimeEvidence;
  if (evidence && (lesson.playback.kind !== "youtube" || evidence.videoId !== lesson.playback.videoId ||
      !Number.isSafeInteger(evidence.seconds) || evidence.seconds <= 0)) return true;

  const seconds = evidence?.seconds ?? parseMediaDurationSeconds(lesson.duration);
  const signals = lectureReviewSignals(lesson.title, seconds);
  if (signals.includes("preview-marker") || signals.includes("orientation-marker")) return true;
  if (course.segmentReview) return !isReviewedSegment(course, lesson);
  // Existing linked outlines may lack timing. They still show an unknown
  // runtime. New imports must resolve this signal before classification.
  return signals.includes("short-recording");
}

export function isStudyRecording(course: Course, lesson: Lesson) {
  return !lesson.optional && hasPlatformRecordingLink(lesson) &&
    !isReviewedCourseIntroduction(lesson) && !needsLectureReview(course, lesson);
}

export function hasStudyRecording(course: Course) {
  return course.syllabus.some(lesson => isStudyRecording(course, lesson));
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
    if (!identity || recordings.has(identity) || isReviewedCourseIntroduction(lesson) ||
        needsLectureReview(course, lesson)) return null;
    // Count only required steps. Moving an optional welcome must not shift a class.
    if (course.segmentReview && course.segmentReview.byLesson?.[lesson.id]?.position !== required.length) return null;
    recordings.add(identity);
    required.push(lesson);
  }
  if (course.segmentReview && Object.keys(course.segmentReview.byLesson ?? {}).length !== required.length) return null;
  return required.length === course.lessons ? required : null;
}

export function getOngoingCourseLabel(course: Course) {
  if (course.releaseStatus !== "ongoing") return null;
  const count = course.syllabus.filter(lesson => isStudyRecording(course, lesson)).length;
  if (!count) return "공개 진행 중 · 본강 확인 중";
  return `공개 진행 중 · 현재 ${count}강`;
}

/** Source inventory and linked lesson counts describe different things. A
 * mixed inventory can include resources such as exams, so it is never the
 * denominator of a lecture count or a learner's completion calculation. */
export function getCourseCoverage(course: Course) {
  const availableLessonCount = course.syllabus.length;
  const recordingLinkCount = course.syllabus.filter(hasPlatformRecordingLink).length;
  const studyRecordingCount = course.syllabus.filter(lesson => isStudyRecording(course, lesson)).length;
  const sourceCountUnit = course.sourceCountUnit ?? "lecture";
  const sourceCount = sourceCountUnit === "item"
    ? course.lessons : Math.max(course.lessons, course.syllabus.filter(item => !item.optional).length);

  return {
    availableLessonCount,
    recordingLinkCount,
    studyRecordingCount,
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
  if (coverage.recordingLinkCount && !coverage.studyRecordingCount) {
    return course.syllabus.every(isReviewedCourseIntroduction) ? "소개 영상만 연결 · 본강 미연결" : "본강 확인 필요";
  }
  if (course.segmentReview) return coverage.isFullyConnected
    ? `분할 영상 ${coverage.studyRecordingCount}편 전체` : "분할 강의 목차 확인 필요";
  if (coverage.sourceCountUnit === "item") {
    return `${coverage.recordingLinkCount}개 연결 · 원본 ${coverage.sourceCountLabel}`;
  }
  if (coverage.isFullyConnected) return `${course.lessons}개 강의`;
  if (coverage.studyRecordingCount !== coverage.availableLessonCount) {
    return `목차 ${coverage.availableLessonCount}강 · 영상 연결 ${coverage.studyRecordingCount}강`;
  }
  return `${coverage.availableLessonCount}개 학습 가능 · 원본 ${coverage.sourceCountLabel}`;
}
