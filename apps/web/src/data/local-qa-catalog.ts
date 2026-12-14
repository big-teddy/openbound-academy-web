import { getLocalHomeCatalog, type Course } from "./catalog.ts";
import type { LocalQaCatalog, LocalRollingSnapshot } from "./catalog-qa-entry.ts";
import { getOutlineComparisonBase, withLocalOutlineReview } from "./local-outline-review.ts";
import { withStudyTimes } from "./local-study-runtimes.ts";
import { withPhysicsStudy } from "./local-yale-physics.ts";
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
  const original = getLocalHomeCatalog();
  const localOnly = process.env.NODE_ENV === "development" &&
    !process.env.VERCEL && !process.env.VERCEL_ENV && !process.env.NEXT_PUBLIC_SUPABASE_URL;
  // This rehearsal must not silently combine editions, a release simulation,
  // the starter pilot or a configured server catalog.
  if (!snapshot && process.env.OPENBOUND_LOCAL_OUTLINE_REVIEW === "1" &&
      process.env.OPENBOUND_LOCAL_CATALOG_PILOT === "1" && localOnly) {
    const reviewed = withLocalOutlineReview(original);
    return view === "admin-comparison"
      ? { ...reviewed, comparisonBase: getOutlineComparisonBase(original) }
      : reviewed;
  }
  // The learner demo explicitly requests whole, pinned editions. Keep the
  // legacy sample and the administrator's before/after rehearsal reproducible.
  const study = localOnly && !view && !snapshot && process.env.OPENBOUND_LOCAL_CATALOG_PILOT === "study" &&
    !process.env.OPENBOUND_LOCAL_OUTLINE_REVIEW && !process.env.OPENBOUND_LOCAL_ROLLING_SNAPSHOT;
  const baseline = study ? withLocalOutlineReview(original) : original;
  const present = <T extends Course>(course: T) => withLocalPsychologyPilot(study ? withStudyTimes(withPhysicsStudy(course)) : course);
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
    courses: [...baseline.courses.map(present), ...localStarterCourses, ...rollingCourses],
    changeEvents: [...localStarterChangeEvents, ...rollingEvents, ...baseline.changeEvents],
    spotlights: baseline.spotlights.map(present),
  };
}
