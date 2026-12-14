import type { Course } from "./catalog.ts";

type TimingSource = { label: string; href: string };

export type CourseStudyTiming = {
  courseGuidance?: {
    kind: "intended-year" | "typical-timing" | "program-timing";
    value: string;
    source: TimingSource;
  };
  roadmapExamples?: readonly { value: string; source: TimingSource }[];
};

type ReviewedTiming = CourseStudyTiming & Pick<Course, "university" | "courseCode" | "edition">;

// Reviewed education sources, not a university allowlist or numbering rule.
// For new sources and evidence, see docs/catalog-study-timing-review.md.
const reviewedBySource = new Map<string, ReviewedTiming>([
  ["https://ocw.mit.edu/courses/8-01sc-classical-mechanics-fall-2016", {
    university: "MIT",
    courseCode: "8.01SC",
    edition: "Fall 2016",
    courseGuidance: {
      kind: "intended-year",
      value: "학부 1학년",
      source: {
        label: "MIT OCW 교수진 소개 대본 (PDF)",
        href: "https://ocw.mit.edu/courses/8-01sc-classical-mechanics-fall-2016/637ca1c7a1cac1f493c781ec6a3f5422_F3N5EkMX_ks.pdf",
      },
    },
  }],
  ["https://ocw.mit.edu/courses/6-006-introduction-to-algorithms-fall-2011", {
    university: "MIT",
    courseCode: "6.006",
    edition: "Fall 2011",
    roadmapExamples: [
      {
        value: "경영학·컴퓨터과학 복수전공: 2학년 봄",
        source: {
          label: "MIT Sloan 15-1·6-3 로드맵 (2017, PDF)",
          href: "https://mitsloan.mit.edu/sites/default/files/inline-files/15-1and6-3.pdf",
        },
      },
      {
        value: "컴퓨터과학·경제학·데이터과학 전공: 3학년 가을",
        source: {
          label: "MIT EECS 6-14 로드맵 (2022, PDF)",
          href: "https://www.eecs.mit.edu/wp-content/uploads/dlm_uploads/2021/08/6-14_Comp_Science_Econ_Data_Roadmap-Revised-20221001.pdf",
        },
      },
    ],
  }],
  ["https://ocw.mit.edu/courses/18-06-linear-algebra-spring-2010", {
    university: "MIT",
    courseCode: "18.06",
    edition: "Spring 2010 · video recorded Fall 1999",
    roadmapExamples: [
      {
        value: "비즈니스 분석·수학 및 컴퓨터과학 복수전공: 2학년 봄 선택지",
        source: {
          label: "MIT Sloan 15-2·18C 로드맵 (2023, PDF)",
          href: "https://mitsloan.mit.edu/sites/default/files/2025-09/15-2%20%2B%2018C.pdf",
        },
      },
    ],
  }],
  ["https://podcasts.ox.ac.uk/index.php/series/general-philosophy-2018", {
    university: "Oxford",
    courseCode: "General Philosophy 2018",
    edition: "Michaelmas 2018",
    courseGuidance: {
      kind: "intended-year",
      value: "학부 1학년",
      source: {
        label: "옥스퍼드 공식 강의 시리즈 소개",
        href: "https://podcasts.ox.ac.uk/index.php/series/general-philosophy-2018",
      },
    },
  }],
  ["https://oyc.yale.edu/physics/phys-200", {
    university: "Yale",
    courseCode: "PHYS 200",
    edition: "Fall 2006",
    courseGuidance: {
      kind: "program-timing",
      value: "응용물리 전공: 수학·물리 준비가 충분하면 1학년 권장, 수학 보강 후 2학년 수강도 가능",
      source: {
        label: "예일 응용물리 전공 안내 (2006–07, PDF)",
        href: "https://bulletin.yale.edu/sites/default/files/ycps-2006-2007.pdf#page=136",
      },
    },
  }],
  ["https://see.stanford.edu/Course/CS229", {
    university: "Stanford",
    courseCode: "CS229",
    edition: "Edition date not listed",
    // The archival SEE recording carries no verified academic year. This
    // separate, dated plan describes an example for current AI track students.
    roadmapExamples: [{
      value: "컴퓨터과학 AI 트랙: 학부 4학년 가을",
      source: {
        label: "스탠퍼드 4년 수강 계획표 (2026–27)",
        href: "https://docs.google.com/spreadsheets/d/1aDHhdUtj4Hdz45oz6wZNFrq-VBeXJDxg/edit",
      },
    }],
  }],
]);

type TimingCourse = Pick<Course, "university" | "courseCode" | "sourceUrl" | "edition" | "catalogFormat" | "lectureSeriesContext">;

export function getCourseStudyTiming(course: TimingCourse): CourseStudyTiming | undefined {
  if (course.catalogFormat !== "course" &&
      !(course.catalogFormat === "lecture_series" && course.lectureSeriesContext === "academic-course")) return;
  let sourceUrl: URL;
  try { sourceUrl = new URL(course.sourceUrl); } catch { return; }
  if (sourceUrl.protocol !== "https:" || sourceUrl.username || sourceUrl.password || sourceUrl.search || sourceUrl.hash) return;

  // Keep the known OCW mirror equivalent, but don't strip hosts from matches.
  const origin = sourceUrl.origin === "https://www.ocw.mit.edu" ? "https://ocw.mit.edu" : sourceUrl.origin;
  const entry = reviewedBySource.get(`${origin}${sourceUrl.pathname.replace(/\/$/u, "")}`);
  // A matching course page is insufficient if the catalog describes a
  // different recording, even when the nominal term has not changed.
  if (!entry || entry.university !== course.university || entry.courseCode !== course.courseCode.trim() ||
      entry.edition !== course.edition.trim()) return;

  const { courseGuidance, roadmapExamples } = entry;
  return { ...(courseGuidance ? { courseGuidance } : {}), ...(roadmapExamples?.length ? { roadmapExamples } : {}) };
}
