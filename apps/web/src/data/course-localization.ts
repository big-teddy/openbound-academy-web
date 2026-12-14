import type { Course } from "./catalog.ts";

export type CourseTitleLocale = "ko" | "en";
type CourseTitleSource = Pick<Course, "id" | "title" | "publishedPresentation" | "reviewedFixtureTitle">;

export type CourseTitlePresentation = {
  title: string;
  originalTitle: string;
  translated: boolean;
  translationLabel: "Openbound 한국어 번역" | null;
};

// Presentation-only translations reviewed by Openbound. The provider's
// canonical title remains unchanged. Match both identity and original title so
// a source rename cannot silently inherit an out-of-date translation.
const reviewedKoreanTitles = new Map<string, {
  originalTitle: string;
  koreanTitle: string;
}>([
  ["mit-8-01sc", { originalTitle: "Classical Mechanics", koreanTitle: "고전역학" }],
  ["mit-6-006", { originalTitle: "Introduction to Algorithms", koreanTitle: "알고리즘 입문" }],
  ["yale-psyc-110", { originalTitle: "Introduction to Psychology", koreanTitle: "심리학 입문" }],
  ["oxford-general-philosophy", { originalTitle: "General Philosophy", koreanTitle: "철학 개론" }],
  ["mit-18-06", { originalTitle: "Linear Algebra", koreanTitle: "선형대수학" }],
  ["yale-econ-252", { originalTitle: "Financial Markets", koreanTitle: "금융시장" }],
  ["stanford-cs229", { originalTitle: "Machine Learning", koreanTitle: "머신러닝" }],
  ["mit-14-310x", { originalTitle: "Data Analysis for Social Scientists", koreanTitle: "사회과학자를 위한 데이터 분석" }],
  ["mit-6-s897", { originalTitle: "Machine Learning for Healthcare", koreanTitle: "의료 분야의 머신러닝" }],
  ["mit-8-701", { originalTitle: "Introduction to Nuclear and Particle Physics", koreanTitle: "핵·입자물리학 입문" }],
  ["yale-phys-200", { originalTitle: "Fundamentals of Physics I", koreanTitle: "기초물리학 I" }],
  ["stanford-gsb-leadership-divisive-times-2026", { originalTitle: "Leadership for Society: Leading in Divisive Times", koreanTitle: "사회를 위한 리더십: 분열의 시대 이끌기" }],
  ["cambridge-sfx-symposium-2025", { originalTitle: "Cambridge Symposium on Foreign Exchange Markets 2025", koreanTitle: "2025 케임브리지 외환시장 심포지엄" }],
  ["harvard-gsd-public-programs-spring-2026", { originalTitle: "Harvard GSD Public Programs: Spring 2026", koreanTitle: "하버드 디자인대학원 공개 프로그램: 2026년 봄" }],
  ["berkeley-cultural-analytics-workshop-week-2026", { originalTitle: "Cultural Analytics Workshop Week", koreanTitle: "문화 분석 워크숍 주간" }],
]);

function normalizeOriginalTitle(title: string) {
  return title.normalize("NFKC").trim().replace(/\s+/gu, " ").toLocaleLowerCase("en");
}

export function getCourseOriginalTitle(course: CourseTitleSource) {
  return course.title;
}

export function getCourseKoreanTitle(course: CourseTitleSource): string | null {
  const published = course.publishedPresentation;
  if (published && published.canonicalTitleAtReview === course.title
    && Number.isSafeInteger(published.revision) && published.revision > 0
    && published.koreanTitle.trim().length > 0 && published.koreanTitle.length <= 160) {
    return published.koreanTitle;
  }
  const fixture = course.reviewedFixtureTitle;
  const reviewed = reviewedKoreanTitles.get(course.id) ??
    (fixture?.courseId === course.id ? fixture : undefined);
  return reviewed && normalizeOriginalTitle(reviewed.originalTitle) === normalizeOriginalTitle(course.title)
    ? reviewed.koreanTitle
    : null;
}

export function getCourseTitlePresentation(
  course: CourseTitleSource,
  locale: CourseTitleLocale = "ko",
): CourseTitlePresentation {
  const originalTitle = getCourseOriginalTitle(course);
  const koreanTitle = locale === "ko" ? getCourseKoreanTitle(course) : null;
  return {
    title: koreanTitle ?? originalTitle,
    originalTitle,
    translated: koreanTitle !== null,
    translationLabel: koreanTitle !== null ? "Openbound 한국어 번역" : null,
  };
}

export function getCourseTitle(
  course: CourseTitleSource,
  locale: CourseTitleLocale = "ko",
) {
  return getCourseTitlePresentation(course, locale).title;
}

/** Both reviewed presentation and canonical titles participate in discovery. */
export function getCourseSearchTitles(course: CourseTitleSource): readonly string[] {
  const koreanTitle = getCourseKoreanTitle(course);
  return koreanTitle !== null ? [course.title, koreanTitle] : [course.title];
}
