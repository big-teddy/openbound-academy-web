import { createHash } from "node:crypto";
import type { Course, Lesson } from "./catalog.ts";
import { getFullCourseRecordings } from "./course-coverage.ts";

// Open Yale Courses, PHYS 200, Fall 2006. Checked 2026-12-14 against the
// Sessions page AND each numbered page's embedded YaleCourses recording.
// Old inventory snapshots omit 7 and 19. The two exam pages are not classes.
const source = "https://oyc.yale.edu/physics/phys-200";
const lectures: readonly [number, string, string][] = [
  [1, "KOKnWaLiL8w", "강의 소개와 뉴턴 역학"],
  [2, "Hy7ou5R_vjE", "여러 차원에서의 벡터"],
  [3, "Ns6GB4Dph9U", "뉴턴의 운동 법칙"],
  [4, "9vLSx1Iv06U", "운동 법칙의 응용과 빗면"],
  [5, "NlDReZhKEro", "일과 에너지 정리, 에너지 보존"],
  [6, "R74EhX8O0Nw", "여러 차원에서의 에너지 보존"],
  [7, "KTaIPz6oC9U", "케플러의 법칙"],
  [8, "abF2zesdlVk", "다체계의 운동과 운동량 보존"],
  [9, "mx2P1_M-7UA", "회전 운동 1: 강체의 역학"],
  [10, "UzrZxpup3rc", "회전 운동 2: 평행축 정리"],
  [11, "NDdBTyVBTgY", "돌림힘"],
  [12, "pHfFSQ6pLGU", "상대성이론 입문"],
  [13, "202fU9qIVK4", "로런츠 변환"],
  [14, "URC7QU1XCRw", "4차원 벡터의 기초"],
  [15, "fYSiTa3xyZc", "상대성이론의 4차원 벡터"],
  [16, "KzrdZD4EPXY", "테일러 급수와 물리학의 수학 도구"],
  [17, "Zz-9UVpYcJI", "단순 조화 운동"],
  [18, "v_iNt0FPpwU", "단순 조화 운동에서 파동으로"],
  [19, "BulqGSY_FlE", "파동"],
  [20, "lfXDJKKPGfY", "유체의 운동과 평형, 베르누이 방정식"],
  [21, "mb8LqNlHeLY", "열역학의 기초"],
  [22, "YxGHbnwqd14", "볼츠만 상수와 열역학 제1법칙"],
  [23, "DeNBWsZHXTE", "열역학 제2법칙과 카르노 기관"],
  [24, "ouSLRgkPzbI", "열역학 제2법칙과 엔트로피"],
];
const pin = "d7852265087e05c5282e0bf3d0de442a380096b7f712fc8c4983bbbb3788077e";

export function withPhysicsStudy<T extends Course>(course: T): T {
  if (course.id !== "yale-phys-200") return course;
  const identity = [course.id, course.edition, course.sourceUrl,
    lectures.map(([n, videoId]) => ["lecture-" + n, videoId])];
  const matching = course.sourceUrl === source && course.courseCode === "PHYS 200" &&
    course.university === "Yale" && course.source === "Open Yale Courses" && course.catalogFormat === "course" &&
    !course.catalogBinding && !course.releaseStatus && course.completenessStatus === "partial" &&
    course.lessons === 24 && course.syllabus.length === 6 && lectures.length === course.lessons &&
    createHash("sha256").update(JSON.stringify(identity)).digest("hex") === pin;
  if (!matching) return course;
  const syllabus: Lesson[] = [];
  for (const [number, videoId, title] of lectures) {
    const id = "lecture-" + number;
    const sourceUrl = source + "/" + id;
    const existing = course.syllabus[number - 1];
    if (existing && (existing.id !== id || existing.sourceLabel !== "Lecture " + number ||
        existing.catalogBinding || existing.optional || existing.availability !== "official-source" ||
        existing.playback.kind !== "youtube" || existing.playback.videoId !== videoId ||
        existing.playback.sourceUrl !== sourceUrl)) return course;
    syllabus.push({
      ...existing, id, sourceLabel: "Lecture " + number, title, kind: "강의",
      duration: null, availability: "official-source",
      playback: { kind: "youtube", videoId, sourceUrl, providerLabel: "YouTube",
        watchUrl: "https://www.youtube.com/watch?v=" + videoId, verifiedAt: "2026-12-14" },
    });
  }
  const proposal = { ...course, syllabus, completenessStatus: "complete" as const };
  return getFullCourseRecordings(proposal)?.length === 24 ? proposal : course;
}
