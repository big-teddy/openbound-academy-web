import type { Course } from "./catalog.ts";
import { getCourseStudyFacts } from "./course-study-facts.ts";
import { hasPlatformRecordingLink, isStudyRecording } from "./course-coverage.ts";
import { buildCourseDetailHref, buildLearningHref, withCourseReturnAnchor, type CourseEntryContext } from "./course-entry-context.ts";

type SavedRow = { course: Course; state: string; lessonId: string };
export type SavedComparisonChoice = { course: Course; lessonId: string };
export const UNSTATED_COMPARISON_PREREQUISITES = "미확인 · 공식 자료에 미기재";
const unstatedPrerequisites = new Set([
  "미기재", "명시 없음", "별도 명시 없음", "공식 소개에 별도 명시 없음",
  "공식 강의계획서에 별도 선수 과목 미기재", "예일 강의계획서에 별도 선수 과목 미기재",
]);

// The saved projection can be retained while a catalog is being refreshed.
// Never present an older edition's attributes or start target as current.
function sameEdition(left: Course, right: Course) {
  const a = left.catalogBinding, b = right.catalogBinding;
  if (a || b) return Boolean(a && b && a.learningObjectId === b.learningObjectId &&
    a.courseEditionId === b.courseEditionId && a.courseRevisionId === b.courseRevisionId);
  return left.university === right.university && left.courseCode === right.courseCode &&
    left.edition === right.edition && left.sourceUrl === right.sourceUrl;
}

export function savedComparisonChoices(saved: readonly SavedRow[], catalog: readonly Course[], removing?: ReadonlySet<string>) {
  const byId = new Map(catalog.map(course => [course.id, course]));
  const options: SavedComparisonChoice[] = [];
  for (const item of saved) {
    const current = byId.get(item.course.id);
    if (item.state !== "saved" || !current || removing?.has(current.id) || !sameEdition(item.course, current)) continue;
    options.push({ course: current, lessonId: item.lessonId });
    byId.delete(current.id);
  }
  return options;
}

export function getComparisonFacts(course: Course) {
  const study = getCourseStudyFacts(course);
  const linked = course.syllabus.filter(lesson => isStudyRecording(course, lesson)).length;
  const extra = course.syllabus.filter(hasPlatformRecordingLink).length - linked;
  // A source not specifying prerequisites is not evidence of no prerequisites.
  return {
    coverage: study.coverageLabel,
    prerequisites: unstatedPrerequisites.has(study.prerequisite) ? UNSTATED_COMPARISON_PREREQUISITES : study.prerequisite,
    audio: study.audioLabel,
    captions: study.captionsLabel,
    workload: extra ? `본강 ${linked}편 · 그 외 영상 ${extra}편` : linked ? `연결 영상 ${linked}개` : "연결 영상 없음",
    runtime: study.videoRuntimeLabel ?? "총 영상 시간 미확인",
  };
}

export function getComparisonAction({ course, lessonId }: SavedComparisonChoice, entry: CourseEntryContext) {
  const context = withCourseReturnAnchor(entry, course.id, "learning");
  const lesson = course.syllabus.find(item => item.id === lessonId);
  if (lesson && isStudyRecording(course, lesson)) return {
    starts: true, label: "학습 시작",
    href: buildLearningHref(course.id, lesson.id, context),
  };
  return {
    starts: false, label: "목차에서 확인", href: buildCourseDetailHref(course.id, context) + "#syllabus",
  };
}

export function getSavedCardDecision(item: SavedRow, current: Course | undefined, entry: CourseEntryContext) {
  if (item.state !== "saved") return null;
  if (!current || current.id !== item.course.id || !sameEdition(item.course, current)) {
    const context = withCourseReturnAnchor(entry, item.course.id, "learning");
    return { coverage: "현재 강의 구성 미확인", level: null, starts: false, label: "과정 정보 보기", href: buildCourseDetailHref(item.course.id, context) };
  }
  return {
    coverage: getCourseStudyFacts(current).coverageLabel,
    level: current.level,
    ...getComparisonAction({ course: current, lessonId: item.lessonId }, entry),
  };
}
