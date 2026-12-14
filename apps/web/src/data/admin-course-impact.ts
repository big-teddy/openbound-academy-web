import type { Course, Lesson } from "./catalog.ts";
import { getCourseCoverage, hasPlatformRecordingLink, hasStudyRecording, isReviewedCourseIntroduction, needsLectureReview } from "./course-coverage.ts";
import { getCourseTitle } from "./course-localization.ts";
import { getCourseStudyFacts } from "./course-study-facts.ts";
import { canLeadHomeWithFullCourse, canStartWithoutPrerequisites } from "./home-spotlight.ts";

export function getAdminLessonIssue(lesson: Lesson, course?: Course) {
  if (lesson.availability === "temporarily-unavailable") return "일시 이용 불가";
  if (lesson.playback.kind === "external") {
    if (lesson.playback.reason === "age-restricted") return "연령 제한";
    if (lesson.playback.reason === "embed-disabled") return "내장 재생 제한";
    return "영상 연결 확인 필요";
  }
  if (!hasPlatformRecordingLink(lesson)) return "영상 연결 확인 필요";
  if (isReviewedCourseIntroduction(lesson)) return "소개 영상";
  return course && needsLectureReview(course, lesson) ? "본강 여부 확인 필요" : null;
}

export function getAdminSourceLink(value: string) {
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password ? url.href : null;
  } catch {
    return null;
  }
}

function recordingKey(lesson: Lesson) {
  const playback = lesson.playback;
  return JSON.stringify([playback.kind, playback.sourceUrl, playback.kind === "youtube"
    ? playback.videoId : playback.kind === "video" ? playback.mediaUrl : playback.reason]);
}

// Compare only the two reads in this operator's workspace, never a historical
// approval. The source version also covers internal revision IDs not shown here.
export function describeAdminSourceChange(before: Course, after: Course) {
  if (before.id !== after.id) return null;
  const facts: string[] = [];
  if (before.title !== after.title) facts.push("공식 원제 변경");
  if (before.edition !== after.edition) facts.push(`개설 정보: ${before.edition} → ${after.edition}`);
  if (before.sourceUrl !== after.sourceUrl) facts.push("공식 출처 변경");
  if (before.source !== after.source || before.university !== after.university) facts.push("제공 기관 변경");
  if (before.description !== after.description) facts.push("강의 설명 변경");
  if (before.subject !== after.subject || before.catalogFormat !== after.catalogFormat ||
      before.academicStage !== after.academicStage || before.normalizedLevel !== after.normalizedLevel) {
    facts.push("분류 변경");
  }
  if (before.completenessStatus !== after.completenessStatus) facts.push("전편 여부 변경");
  if (before.lessons !== after.lessons) facts.push("원본 회차 수 변경");
  const previous = new Map(before.syllabus.map((lesson) => [lesson.id, lesson]));
  const entries = new Map<string, string>();
  for (const lesson of after.syllabus) {
    const old = previous.get(lesson.id);
    const reasons: string[] = [];
    if (!old) reasons.push("목차 추가");
    else {
      if (recordingKey(lesson) !== recordingKey(old)) reasons.push("영상 연결 변경");
      if (old.title !== lesson.title) reasons.push("회차 제목 변경");
      if (old.sourceLabel !== lesson.sourceLabel || old.kind !== lesson.kind) reasons.push("회차 표기 변경");
      if (old.duration !== lesson.duration) {
        reasons.push(`영상 길이: ${old.duration ?? "미확인"} → ${lesson.duration ?? "미확인"}`);
      }
      if (old.availability !== lesson.availability) reasons.push("이용 상태 변경");
      if (Boolean(old.optional) !== Boolean(lesson.optional)) reasons.push("필수 여부 변경");
      if (old.catalogBinding?.lectureId !== lesson.catalogBinding?.lectureId) reasons.push("회차 연결 변경");
    }
    if (reasons.length) entries.set(lesson.id, reasons.join(" · "));
  }
  const current = new Set(after.syllabus.map((lesson) => lesson.id));
  const kept = before.syllabus.filter((lesson) => current.has(lesson.id));
  const removed = before.syllabus.length - kept.length;
  if (removed) facts.push(`이번 목차에 없는 회차 ${removed}개`);
  if (after.syllabus.filter((lesson) => previous.has(lesson.id)).some((lesson, index) => kept[index]?.id !== lesson.id)) facts.push("순서 변경");
  if (entries.size) facts.push(`추가·변경된 회차 ${entries.size}개`);
  return { courseId: after.id, summary: facts.join(" · ") || "원본 버전 변경", entries };
}
export type AdminSourceChange = ReturnType<typeof describeAdminSourceChange>;

/** Only the supplied catalog is under review. No private draft, historical
 * approval, or observation timestamp can confirm playback or a new release. */
export function getAdminCourseImpact(course: Course) {
  const facts = getCourseStudyFacts(course);
  const coverage = getCourseCoverage(course);
  const required = course.syllabus.filter((lesson) => !lesson.optional);
  const affected = required.flatMap((lesson) => {
    const reason = getAdminLessonIssue(lesson, course);
    return reason ? [{ lesson, reason }] : [];
  });
  const first = required[0];
  const firstIssue = first && getAdminLessonIssue(first, course);
  const hasRecording = hasStudyRecording(course);
  const fullCandidate = canLeadHomeWithFullCourse(course);
  const starterCandidate = canStartWithoutPrerequisites(course);
  const official = course.releaseStatus === "ongoing" ? "공개 진행 중 · 최종 수 미확인"
    : Number.isSafeInteger(course.lessons) && course.lessons > 0
    ? `${course.lessons}${coverage.sourceCountUnit === "item" ? "개 항목" : "강"}` : "미확인";
  // A missing official row cannot be identified by subtracting row counts.
  // Report only observed labels; never assign missing official numbers.
  const priority = !first || firstIssue || !hasRecording ? 0 : affected.length ? 1 : !facts.isFullyLinked ? 2 : 3;
  const next = !first ? "공식 목차에서 첫 필수 회차를 확인하세요."
    : facts.introductionOnly ? "본강의 영상을 확인하기 전까지 학습 추천에서 제외합니다."
    : firstIssue ? "첫 필수 회차의 원본과 재생 조건을 확인하세요. 다음 회차로 대체하지 않습니다."
    : affected.length ? "표시된 회차의 원본과 재생 조건을 확인하세요."
    : !facts.isFullyLinked ? "공식 목차와 필수 회차의 영상 연결을 대조하세요."
    : "학습자 화면에서 첫 필수 회차와 실제 재생 여부를 확인하세요.";
  return {
    course, title: getCourseTitle(course), source: getAdminSourceLink(course.sourceUrl),
    priority, next, official, first, firstIssue, affected, requiredCount: required.length,
    linkedCount: coverage.recordingLinkCount, facts, hasRecording, fullCandidate, starterCandidate,
  };
}
