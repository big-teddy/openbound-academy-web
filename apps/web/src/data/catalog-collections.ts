import type { Course, HomeCatalog } from "./catalog.ts";
import { isAcademicEvent, isCompleteCourse } from "./catalog-navigation.ts";
import { getNewContentEntries } from "./new-content.ts";
import { getCourseStudyFacts } from "./course-study-facts.ts";
import { hasPlatformRecordingLink, hasStudyRecording, isReviewedCourseIntroduction } from "./course-coverage.ts";

type CollectionSection = { id: string; title: string; courses: Course[] };

/** Each course has one home within a scoped collection; a feature is not repeated. */
export function getCollectionSections(
  courses: Course[],
  mode: "subject" | "university",
  featuredId?: string,
): CollectionSection[] {
  const definitions = mode === "subject"
    ? [
        ["introductory", "기초부터 시작하기"],
        ["intermediate", "중급으로 이어가기"],
        ["advanced", "심화 강의"],
        ["mixed", "여러 수준을 다루는 강의"],
        ["unknown", "난이도 미확인 강의"],
      ]
    : [
        ["undergraduate", "학부 강의"],
        ["graduate", "대학원 강의"],
        ["professional", "전문·실무 강의"],
        ["public", "일반 공개 강의"],
        ["unknown", "학사 단계 미분류 강의"],
      ];
  const sections: CollectionSection[] = [...definitions, ["events", "세미나와 공개 강연"]]
    .map(([id, title]) => ({ id, title, courses: [] }));
  const byId = new Map(sections.map((section) => [section.id, section]));
  const seen = new Set(featuredId ? [featuredId] : []);

  for (const course of courses) {
    if (seen.has(course.id)) continue;
    seen.add(course.id);
    const key = isAcademicEvent(course)
      ? "events"
      : mode === "subject" ? course.normalizedLevel : course.academicStage;
    byId.get(key)?.courses.push(course);
  }
  return sections.filter((section) => section.courses.length > 0);
}

function firstLearnRank(course: Course, first = course.syllabus.find(({ optional }) => optional !== true)) {
  if (!first || !hasPlatformRecordingLink(first)) return 5;
  if (course.normalizedLevel !== "introductory") return 4;
  const study = getCourseStudyFacts(course);
  if (isReviewedCourseIntroduction(first)) return 3;
  if (study.isFullyLinked) return 0;
  return study.prerequisite === "없음" ? 1 : 2;
}

/** Keep every course, but put a real first lecture ahead of introductions
 * and unlinked syllabi when choosing something to study on the degree tab. */
export function orderUndergraduateChoices<T extends Course>(courses: readonly T[]): T[] {
  return courses.map((course) => {
    const first = course.syllabus.find(({ optional }) => optional !== true);
    const rank = !first || !hasPlatformRecordingLink(first) ? 6
      : isReviewedCourseIntroduction(first) ? 5 : firstLearnRank(course, first);
    return { course, rank };
  }).toSorted((a, b) => a.rank - b.rank).map(({ course }) => course);
}

/** Home is a selection, not the same inventory repeated under every taxonomy. */
export function getHomeCourseCollections(
  catalog: Pick<HomeCatalog, "courses" | "changeEvents">,
  reserved: ReadonlySet<string> = new Set(),
) {
  const available = catalog.courses.filter((course) => !reserved.has(course.id) && hasStudyRecording(course));
  const ranked = available.toSorted((a, b) =>
    Number(isCompleteCourse(b)) - Number(isCompleteCourse(a))
    || Number(b.normalizedLevel === "introductory") - Number(a.normalizedLevel === "introductory")
    || a.title.localeCompare(b.title, "en"),
  );
  const placed = new Set<string>();
  const take = (candidates: Course[], limit: number) => {
    const result: Course[] = [];
    for (const course of candidates) {
      if (placed.has(course.id)) continue;
      placed.add(course.id);
      result.push(course);
      if (result.length === limit) break;
    }
    return result;
  };
  // A publication batch must not consume an entire academic destination.
  // Reserve up to two courses per degree stage before filling the new rail.
  const stageRemaining = new Map<string, number>();
  for (const course of ranked) {
    if (!isAcademicEvent(course)) {
      stageRemaining.set(course.academicStage, (stageRemaining.get(course.academicStage) ?? 0) + 1);
    }
  }
  const newlyChangedCourses: Course[] = [];
  for (const { course } of getNewContentEntries({ ...catalog, courses: available })) {
    if (placed.has(course.id)) continue;
    const protectedStage = !isAcademicEvent(course)
      && (course.academicStage === "undergraduate" || course.academicStage === "graduate");
    const remaining = stageRemaining.get(course.academicStage) ?? 0;
    if (protectedStage && remaining <= 2) continue;
    placed.add(course.id);
    newlyChangedCourses.push(course);
    if (protectedStage) stageRemaining.set(course.academicStage, remaining - 1);
    if (newlyChangedCourses.length === 4) break;
  }
  const firstLearnOrder = ranked
    .filter((course) => course.academicStage === "undergraduate" && !isAcademicEvent(course))
    .map((course) => ({ course, rank: firstLearnRank(course) }))
    .toSorted((a, b) => a.rank - b.rank)
    .map(({ course }) => course);
  const undergraduateCourses = take(firstLearnOrder, 6);
  const graduateCourses = take(ranked.filter((course) =>
    course.academicStage === "graduate" && !isAcademicEvent(course),
  ), 6);
  const seminarCourses = take(ranked.filter(isAcademicEvent), 6);
  return { newlyChangedCourses, undergraduateCourses, graduateCourses, seminarCourses };
}
