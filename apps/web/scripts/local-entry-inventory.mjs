// Offline release review only. Never import the server loader, read env, or infer publication here.
import { pathToFileURL } from "node:url";
import { getLocalHomeCatalog } from "../src/data/catalog.ts";
import { getCourseStudyFacts, isRegularStudyCourse } from "../src/data/course-study-facts.ts";
import { localStarterCourses } from "../src/data/local-starter-content.ts";

function describe(courses) {
  const introductions = courses.filter(course => course.academicStage === "undergraduate" &&
    course.normalizedLevel === "introductory" && isRegularStudyCourse(course));
  const entries = introductions.map(course => {
    const facts = getCourseStudyFacts(course);
    return {
      code: course.courseCode,
      edition: course.edition,
      coverage: facts.coverageLabel,
      prerequisite: facts.prerequisite,
      prerequisiteSource: facts.prerequisiteSource?.href ?? null,
      // A reassuring free-text label on its own is not a reviewed edition citation.
      meetsEntryCriteria: facts.isFullyLinked && facts.prerequisiteSource !== null && facts.prerequisite === "없음",
    };
  });
  return {
    total: courses.length, introductory: entries.length,
    fullyLinkedWithConfirmedNoPrerequisites: entries.filter(entry => entry.meetsEntryCriteria).length,
    entries,
  };
}

export function buildLocalEntryInventory(baseline, pilotOnly) {
  // The public-facing route is keyed by course ID. Do not count a fixture twice
  // or silently subtract genuine overlap when the source boundary has drifted.
  const seen = new Set();
  for (const course of [...baseline, ...pilotOnly]) {
    if (!course.id || seen.has(course.id)) throw new Error("중복되거나 비어 있는 과정 ID: 기본 목록·검증 후보의 경계를 확인하세요.");
    seen.add(course.id);
  }
  return {
    localReviewCatalog: describe(baseline),
    localStarterPilotsOnly: describe(pilotOnly),
    publishedCatalog: { status: "not-queried", total: null },
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.argv.length !== 2) {
    console.error("이 명령에는 인수·운영 조회·게시 모드가 없습니다.");
    process.exitCode = 2;
  } else {
    console.log(JSON.stringify(buildLocalEntryInventory(getLocalHomeCatalog().courses, localStarterCourses), null, 2));
  }
}
