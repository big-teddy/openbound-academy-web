import { getLocalHomeCatalog, type Course } from "./catalog.ts";
import type { LocalQaCatalog, LocalRollingSnapshot } from "./catalog-qa-entry.ts";
import { getOutlineComparisonBase, withLocalOutlineReview } from "./local-outline-review.ts";
import {
  localPsychologyAdditionalLessons,
  localStarterChangeEvents,
  localStarterCourses,
} from "./local-starter-content.ts";
import {
  localRollingAddedEvent,
  localRollingCourse,
  localRollingLatestRelease,
  localRollingSessionEvent,
} from "./local-rolling-content.ts";
import { reconcileRollingCourseSyllabus } from "./rolling-course-syllabus.ts";

function withLocalPsychologyPilot<T extends Course>(course: T): T {
  if (course.id !== "yale-psyc-110") return course;
  return {
    ...course,
    completeness: "공식 목차 20강 · 내장 영상 19강 연결",
    syllabus: [...course.syllabus, ...localPsychologyAdditionalLessons],
    lastVerified: "2026-11-23",
    playbackCapability: "mixed",
  };
}

export function getLocalQaCatalog(snapshot?: LocalRollingSnapshot, view?: "admin-comparison"): LocalQaCatalog {
  const baseline = getLocalHomeCatalog();
  // This rehearsal must not silently combine editions, a release simulation,
  // the starter pilot or a configured server catalog.
  if (!snapshot && process.env.OPENBOUND_LOCAL_OUTLINE_REVIEW === "1" &&
      process.env.OPENBOUND_LOCAL_CATALOG_PILOT === "1" && process.env.NODE_ENV === "development" &&
      !process.env.VERCEL && !process.env.VERCEL_ENV && !process.env.NEXT_PUBLIC_SUPABASE_URL) {
    const reviewed = withLocalOutlineReview(baseline);
    return view === "admin-comparison"
      ? { ...reviewed, comparisonBase: getOutlineComparisonBase(baseline) }
      : reviewed;
  }
  const rolling = snapshot ? reconcileRollingCourseSyllabus(
    localRollingCourse.syllabus,
    snapshot === "current" ? [localRollingLatestRelease] : [],
  ) : null;
  const rollingCourses: Course[] = rolling ? [{
    ...localRollingCourse,
    releaseStatus: "ongoing",
    syllabus: rolling.syllabus,
    lessons: rolling.syllabus.length,
  }] : [];
  const rollingEvents = rolling
    ? [localRollingAddedEvent, ...(rolling.added.length ? [localRollingSessionEvent] : [])]
    : [];
  return {
    ...baseline,
    localPreview: true,
    courses: [...baseline.courses.map(withLocalPsychologyPilot), ...localStarterCourses, ...rollingCourses],
    changeEvents: [...localStarterChangeEvents, ...rollingEvents, ...baseline.changeEvents],
    spotlights: baseline.spotlights.map(withLocalPsychologyPilot),
  };
}
