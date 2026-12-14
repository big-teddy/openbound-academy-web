import assert from "node:assert/strict";
import test from "node:test";
import { getLocalQaCatalog } from "../src/data/local-qa-catalog.ts";
import {
  getCourseKoreanTitle,
  getCourseOriginalTitle,
  getCourseSearchTitles,
  getCourseTitle,
  getCourseTitlePresentation,
} from "../src/data/course-localization.ts";
import {
  courseMatchesCatalogState,
  courseMatchesQuery,
  readCatalogQueryState,
  scoreCourseForQuery,
} from "../src/data/catalog-navigation.ts";

const reviewedTitles = [
  ["mit-8-01sc", "Classical Mechanics", "고전역학"],
  ["mit-6-006", "Introduction to Algorithms", "알고리즘 입문"],
  ["yale-psyc-110", "Introduction to Psychology", "심리학 입문"],
  ["oxford-general-philosophy", "General Philosophy", "철학 개론"],
  ["mit-18-06", "Linear Algebra", "선형대수학"],
  ["yale-econ-252", "Financial Markets", "금융시장"],
  ["stanford-cs229", "Machine Learning", "머신러닝"],
  ["mit-14-310x", "Data Analysis for Social Scientists", "사회과학자를 위한 데이터 분석"],
  ["mit-6-s897", "Machine Learning for Healthcare", "의료 분야의 머신러닝"],
  ["mit-8-701", "Introduction to Nuclear and Particle Physics", "핵·입자물리학 입문"],
  ["yale-phys-200", "Fundamentals of Physics I", "기초물리학 I"],
  ["stanford-gsb-leadership-divisive-times-2026", "Leadership for Society: Leading in Divisive Times", "사회를 위한 리더십: 분열의 시대 이끌기"],
  ["cambridge-sfx-symposium-2025", "Cambridge Symposium on Foreign Exchange Markets 2025", "2025 케임브리지 외환시장 심포지엄"],
  ["harvard-gsd-public-programs-spring-2026", "Harvard GSD Public Programs: Spring 2026", "하버드 디자인대학원 공개 프로그램: 2026년 봄"],
  ["berkeley-cultural-analytics-workshop-week-2026", "Cultural Analytics Workshop Week", "문화 분석 워크숍 주간"],
  ["mit-6-100l", "Introduction to CS and Programming using Python", "파이썬으로 배우는 컴퓨터과학 입문"],
  ["yale-evst-255", "Environmental Politics and Law", "환경정치와 법"],
];
const catalog = getLocalQaCatalog();
const findCourse = (id) => {
  const course = catalog.courses.find((candidate) => candidate.id === id);
  assert.ok(course, `Fixture must include ${id}`);
  return course;
};

test("reviewed Korean titles retain their exact course and original-title identities", () => {
  for (const [id, originalTitle, koreanTitle] of reviewedTitles) {
    const course = findCourse(id);
    assert.equal(course.title, originalTitle);
    assert.equal(getCourseOriginalTitle(course), originalTitle);
    assert.equal(getCourseKoreanTitle(course), koreanTitle);
    assert.equal(getCourseTitle(course), koreanTitle);
    assert.equal(getCourseTitle(course, "ko"), koreanTitle);
    assert.equal(getCourseTitle(course, "en"), originalTitle);
  }
  assert.deepEqual(
    catalog.courses.filter((course) => getCourseKoreanTitle(course) !== null).map((course) => course.id),
    reviewedTitles.map(([id]) => id),
  );
});

test("presentation identifies Openbound translation without relabeling the provider's original title", () => {
  const course = findCourse("mit-18-06");
  assert.deepEqual(getCourseTitlePresentation(course), {
    title: "선형대수학",
    originalTitle: "Linear Algebra",
    translated: true,
    translationLabel: "Openbound 한국어 번역",
  });
  assert.deepEqual(getCourseTitlePresentation(course, "en"), {
    title: "Linear Algebra",
    originalTitle: "Linear Algebra",
    translated: false,
    translationLabel: null,
  });
});

test("unknown courses, changed source titles, and unreviewed events fall back to the exact original", () => {
  for (const course of [
    { id: "future-math-course", title: "Linear Algebra" },
    { id: "mit-18-06", title: "Applied Linear Algebra" },
    { id: "mit-18-06", title: "Linear Algebra: a New Edition" },
    { id: "future-korean-course", title: "대학이 제공한 한국어 제목" },
    { id: "future-event", title: "Cultural Analytics Workshop Week" },
    { id: "berkeley-cultural-analytics-workshop-week-2026", title: "Cultural Analytics Workshop Week: New Program" },
    ...catalog.courses.filter((candidate) => !reviewedTitles.some(([id]) => id === candidate.id)),
  ]) {
    assert.equal(getCourseKoreanTitle(course), null, course.id);
    assert.equal(getCourseTitle(course), course.title, course.id);
    assert.deepEqual(getCourseTitlePresentation(course), {
      title: course.title,
      originalTitle: course.title,
      translated: false,
      translationLabel: null,
    });
    assert.deepEqual(getCourseSearchTitles(course), [course.title]);
  }
});

test("benign title casing, Unicode width and whitespace changes do not rewrite source metadata", () => {
  const course = { id: "mit-18-06", title: "  Ｌｉｎｅａｒ   Ａｌｇｅｂｒａ  " };
  assert.equal(getCourseTitle(course), "선형대수학");
  assert.equal(getCourseOriginalTitle(course), "  Ｌｉｎｅａｒ   Ａｌｇｅｂｒａ  ");
  const before = JSON.stringify(catalog);
  for (const item of catalog.courses) {
    getCourseTitlePresentation(item);
    getCourseSearchTitles(item);
  }
  assert.equal(JSON.stringify(catalog), before);
});

test("Korean and original titles both remain discoverable and rank as exact titles", () => {
  for (const [id, originalTitle, koreanTitle] of reviewedTitles) {
    const course = findCourse(id);
    assert.deepEqual(getCourseSearchTitles(course), [originalTitle, koreanTitle]);
    for (const query of [originalTitle, koreanTitle]) {
      assert.equal(courseMatchesQuery(course, query), true, `${id}: ${query}`);
      assert.equal(scoreCourseForQuery(course, query), 90, `${id}: ${query}`);
    }
    assert.equal(scoreCourseForQuery(course, course.courseCode), 100, id);
  }
});

test("localized titles keep university, program and degree restrictions conjunctive", () => {
  const healthcare = findCourse("mit-6-s897");
  assert.equal(courseMatchesQuery(healthcare, "MIT 의료 분야의 머신러닝"), true);
  assert.equal(courseMatchesQuery(healthcare, "Yale 의료 분야의 머신러닝"), false);
  assert.equal(courseMatchesQuery(healthcare, "MIT GSB 의료 분야의 머신러닝"), false);
  assert.equal(courseMatchesQuery(healthcare, "MIT 의료 분야의 머신러닝 unknownword"), false);
  const state = readCatalogQueryState({ q: "의료 분야의 머신러닝", stage: "graduate", format: "course" });
  assert.equal(courseMatchesCatalogState(healthcare, state), true);
  assert.equal(courseMatchesCatalogState(healthcare, { ...state, stage: "undergraduate" }), false);
  assert.equal(courseMatchesCatalogState(healthcare, { ...state, format: "special_lecture" }), false);
});

test("a stale or unreviewed source title cannot inherit Korean search terms by id or title alone", () => {
  const financial = findCourse("yale-econ-252");
  const isolated = {
    ...financial,
    description: "An unrelated course overview.",
    subject: "컴퓨터과학",
    instructors: ["Example Lecturer"],
  };
  assert.equal(courseMatchesQuery({ ...isolated, title: "Introduction to Equity Markets" }, "금융시장"), false);
  assert.equal(courseMatchesQuery({ ...isolated, id: "future-financial-course" }, "금융시장"), false);
  assert.equal(courseMatchesQuery(isolated, "금융시장"), true);
});
