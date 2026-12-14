import type { AcademicStage, Course, HomeCatalog, NormalizedCourseLevel, Spotlight } from "./catalog.ts";
import { buildCourseDetailHref, withPlacementReturnAnchor } from "./course-entry-context.ts";
import { getCourseStudyFacts, isRegularStudyCourse } from "./course-study-facts.ts";
import { getAcademicStageLabel, getNormalizedLevelLabel } from "./catalog-navigation.ts";
import { getFullCourseRecordings, hasStudyRecording } from "./course-coverage.ts";
import { readOutlineNumber } from "./course-outline.ts";
import { readDatedEventStamp } from "./catalog-change-evidence.ts";

const stageOrder: Record<AcademicStage, number> = {
  undergraduate: 0, graduate: 1, professional: 2, public: 3, unknown: 4,
};
const difficultyOrder: Record<NormalizedCourseLevel, number> = {
  introductory: 0, intermediate: 1, advanced: 2, mixed: 3, unknown: 4,
};
const MAX_SPOTLIGHTS = 5;

/** Catalog evidence only. A verified link is not a live playback result. */
export function canLeadHomeWithFullCourse(course: Course) {
  if (!isRegularStudyCourse(course)) return false;
  const first = getFullCourseRecordings(course)?.[0];
  return Boolean(first && readOutlineNumber(first.sourceLabel)?.number === "1" &&
    readDatedEventStamp(first.playback.verifiedAt) !== null);
}

export function canStartWithoutPrerequisites(course: Course) {
  return course.catalogFormat === "course" && course.academicStage === "undergraduate" &&
    course.normalizedLevel === "introductory" && canLeadHomeWithFullCourse(course) &&
    getCourseStudyFacts(course).prerequisiteSource !== null;
}

/** Full regular courses come from the same visible catalog as course detail.
 * An editorial row supplies copy, never playback or coverage claims. */
export function getHomeSpotlightDeck(
  catalog: Pick<HomeCatalog, "courses" | "spotlights">, requestedId?: string,
  inProgress: ReadonlySet<string> = new Set(),
): Spotlight[] {
  const courses = new Map(catalog.courses.filter((course) =>
    !inProgress.has(course.id) && hasStudyRecording(course)).map((course) => [course.id, course]));
  const editorial = new Map(catalog.spotlights.flatMap((item, index) => {
    const current = courses.get(item.id);
    if (!current || current.edition !== item.edition || current.sourceUrl !== item.sourceUrl ||
        current.catalogBinding?.courseRevisionId !== item.catalogBinding?.courseRevisionId) return [];
    return [[item.id, { item, index }] as const];
  }));
  const promoted = [...courses.values()].filter(canLeadHomeWithFullCourse).map((course) => {
    const copy = editorial.get(course.id);
    return { course, priority: copy?.item.editorialSelection ? copy.index : Infinity,
      starter: canStartWithoutPrerequisites(course) };
  }).toSorted((a, b) =>
    a.priority - b.priority || Number(b.starter) - Number(a.starter) ||
    stageOrder[a.course.academicStage] - stageOrder[b.course.academicStage] ||
    difficultyOrder[a.course.normalizedLevel] - difficultyOrder[b.course.normalizedLevel] ||
    a.course.id.localeCompare(b.course.id, "en"),
  ).map(({ course }) => course);
  const compose = (course: Course): Spotlight => {
    const copy = editorial.get(course.id)?.item;
    return {
      ...course,
      level: copy ? course.level : `${getAcademicStageLabel(course.academicStage)} · ${getNormalizedLevelLabel(course.normalizedLevel)}`,
      eyebrow: copy?.eyebrow ?? "",
      headline: copy?.headline ?? course.title,
      shortDescription: copy?.shortDescription ?? course.description,
    };
  };
  // Keep two choices available below the feature whenever inventory allows.
  const limit = Math.min(MAX_SPOTLIGHTS, Math.max(1, courses.size - 2));
  const deck = promoted.slice(0, limit);
  const requested = promoted.find((course) => course.id === requestedId);
  if (requested && !deck.some((course) => course.id === requested.id)) {
    deck.pop();
    deck.push(requested);
  }
  return deck.map(compose);
}

export function getHomeSpotlightIndex(courses: readonly { id: string }[], requestedId?: string) {
  const index = courses.findIndex((course) => course.id === requestedId);
  return Math.max(0, index);
}

export function getHomeSpotlightHref(courseId: string) {
  const query = new URLSearchParams({ featured: courseId });
  return buildCourseDetailHref(courseId, withPlacementReturnAnchor({
    kind: "home",
    label: "홈 추천",
    href: `/?${query}`,
  }, "featured-home"));
}
