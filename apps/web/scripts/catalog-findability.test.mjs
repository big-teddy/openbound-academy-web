import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";
import { getLocalHomeCatalog, withCourseUniversityNames } from "../src/data/catalog.ts";
import * as catalogData from "../src/data/catalog.ts";
import * as courseLocalization from "../src/data/course-localization.ts";
import * as catalogNavigation from "../src/data/catalog-navigation.ts";
import * as courseEntryContext from "../src/data/course-entry-context.ts";
import {
  courseMatchesQuery,
  getUniversitySearchText,
  scoreCourseForQuery,
  universityMatchesQuery,
} from "../src/data/catalog-navigation.ts";

const catalog = withCourseUniversityNames(getLocalHomeCatalog());
const course = (id) => {
  const found = catalog.courses.find((item) => item.id === id);
  assert.ok(found, `Fixture must include ${id}`);
  return found;
};
const results = (query) => catalog.courses
  .filter((item) => courseMatchesQuery(item, query)).map((item) => item.id);

test("course search accepts a university and an exact code in either order without dropping qualifiers", () => {
  for (const q of ["예일대 PSYC110", "PSYC110 예일", "Yale University PSYC 110", "Ｙａｌｅ  ＰＳＹＣ１１０"]) {
    assert.deepEqual(results(q), ["yale-psyc-110"], q);
  }
  assert.deepEqual(results("예일 ECON252 금융시장"), ["yale-econ-252"]);
  assert.deepEqual(results("Stanford University CS229"), ["stanford-cs229"]);
  assert.deepEqual(results("University of California Berkeley cultural analytics"), ["berkeley-cultural-analytics-workshop-week-2026"]);
  for (const q of ["MIT PSYC110", "Yale CS229", "Stanford GSB CS229", "예일 PSYC999", "예일 PSYC-110", "MIT 6006"]) {
    assert.deepEqual(results(q), [], q);
  }
});

test("qualified code ranks ahead of a prefix or incidental reference, without breaking dotted codes", () => {
  const exact = course("yale-psyc-110");
  const near = { ...exact, courseCode: "PSYC 110A", description: "Reading for PSYC110 students" };
  const mention = { ...near, courseCode: "HIST 211" };
  for (const q of ["예일 PSYC110", "PSYC  110 Yale"]) {
    assert.ok(scoreCourseForQuery(exact, q) > scoreCourseForQuery(near, q), q);
    assert.ok(scoreCourseForQuery(exact, q) > scoreCourseForQuery(mention, q), q);
  }
  assert.equal(scoreCourseForQuery(exact, "PSYC   110"), 100);
  assert.ok(scoreCourseForQuery(exact, "예일 PSYC110") < 100);
  assert.deepEqual(results("MIT 6.006"), ["mit-6-006"]);
  assert.equal(scoreCourseForQuery(exact, "다른학교 PSYC110"), 0);
});

test("search reads the current directory name for each university, not its siblings' programs or stale name", () => {
  const item = { ...course("yale-psyc-110"), university: "EC", universityOfficialName: "Former Institution", source: "Recorded courses" };
  const directory = { ...catalog.universities[0], shortName: "EC", name: "Example College", source: "Example music conservatory" };
  const enriched = withCourseUniversityNames({ ...catalog, courses: [item], universities: [directory] });
  assert.equal(withCourseUniversityNames(enriched), enriched, "an already current cache entry is reused");
  const listed = enriched.courses[0];
  assert.ok(courseMatchesQuery(listed, "Example College PSYC110"));
  for (const q of ["Former PSYC110", "conservatory PSYC110", "예일 PSYC110"]) assert.equal(courseMatchesQuery(listed, q), false, q);
  const unlisted = withCourseUniversityNames({ ...catalog, courses: [item], universities: [] }).courses[0];
  assert.equal(courseMatchesQuery(unlisted, "Former PSYC110"), false);
  assert.equal(item.universityOfficialName, "Former Institution", "do not mutate shared course metadata");
});

test("an exact unspaced Korean title is searchable without joining words from other fields", () => {
  assert.deepEqual(results("예일 심리학입문"), ["yale-psyc-110"]);
  assert.deepEqual(results("알고리즘입문 MIT"), ["mit-6-006"]);
  assert.deepEqual(results("MIT 사회과학자를위한데이터분석"), ["mit-14-310x"]);
  assert.equal(scoreCourseForQuery(course("yale-psyc-110"), "심리학입문"), scoreCourseForQuery(course("yale-psyc-110"), "심리학 입문"));
  for (const q of ["MIT 심리학입문", "예일 심입문", "심리학입문교재"]) assert.deepEqual(results(q), [], q);
  const split = { ...course("mit-18-06"), id: "test-only", title: "기록", description: "보관" };
  assert.equal(courseMatchesQuery(split, "기록보관", ["기록", "보관"]), false);
});

test("Korean institution aliases find existing courses without requiring English school names", () => {
  assert.deepEqual(results("옥스퍼드 철학"), ["oxford-general-philosophy"]);
  for (const query of ["스탠퍼드 머신러닝", "스탠포드 머신러닝", "스탠퍼드대학교 CS229"]) {
    assert.deepEqual(results(query), ["stanford-cs229"], query);
  }
  assert.deepEqual(results("매사추세츠 공대 선형대수"), ["mit-18-06"]);
  assert.deepEqual(results("매사추세츠공과대학교 선형대수"), ["mit-18-06"]);
  assert.deepEqual(results("Massachusetts Institute of Technology Linear Algebra"), ["mit-18-06"]);
  assert.ok(results("예일").length > 0);
  assert.ok(results("예일").every((id) => course(id).university === "Yale"));
});

test("institution identity matching and course matching share reviewed alias vocabulary", () => {
  const aliases = [
    ["MIT", "매사추세츠공과대학교"],
    ["Yale", "예일"],
    ["Stanford", "스탠퍼드"],
    ["Stanford", "스탠포드"],
    ["Oxford", "옥스퍼드"],
    ["Harvard", "하버드"],
    ["Cambridge", "케임브리지"],
    ["Cambridge", "캠브리지"],
    ["UC Berkeley", "버클리"],
  ];
  for (const [shortName, alias] of aliases) {
    const university = catalog.universities.find((item) => item.shortName === shortName)
      ?? { shortName, name: shortName, source: "Official university program" };
    assert.ok(getUniversitySearchText(university).includes(alias));
    assert.equal(universityMatchesQuery(university, alias), true);
    assert.equal(courseMatchesQuery({ ...course("mit-18-06"), university: shortName }, alias), true);
  }
});

test("aliases do not weaken AND semantics or manufacture a different official program", () => {
  assert.deepEqual(results("옥스퍼드 예일 철학"), []);
  assert.deepEqual(results("스탠퍼드 MIT 머신러닝"), []);
  assert.equal(courseMatchesQuery(course("stanford-cs229"), "스탠퍼드 GSB"), false);
  assert.equal(courseMatchesQuery(course("stanford-cs229"), "스탠퍼드 Engineering Everywhere"), true);
  const unknownSchool = { shortName: "Oxford Brookes", name: "Oxford Brookes University", source: "Official program" };
  assert.equal(universityMatchesQuery(unknownSchool, "옥스퍼드"), false);
  assert.equal(courseMatchesQuery({ ...course("mit-18-06"), university: "Oxford Brookes" }, "옥스퍼드"), false);
});

test("additional lesson fields participate in the same normalized compound query", () => {
  const algebra = course("mit-18-06");
  assert.equal(courseMatchesQuery(algebra, "ＭＩＴ  선형대수  geometry", ["The Geometry of Linear Equations"]), true);
  assert.equal(courseMatchesQuery(algebra, "Yale geometry", ["The Geometry of Linear Equations"]), false);
  assert.equal(courseMatchesQuery(algebra, "MIT geometry missingword", ["The Geometry of Linear Equations"]), false);
  assert.equal(courseMatchesQuery(algebra, "geometry"), false);
  assert.equal(courseMatchesQuery(algebra, "   ", ["The Geometry of Linear Equations"]), true);
});

// Render the actual component with deterministic hook values. This checks its
// filtering integration without pretending to replace browser or user testing.
const jsx = (type, props, key) => ({ type, props, key });
const placeholder = (name) => ({ [name]: () => null })[name];
let learningQuery = "";
let learningSnapshot = { inProgress: [], saved: [], completed: [] };
const learningModule = { exports: {} };
vm.runInNewContext(ts.transpileModule(readFileSync(new URL(
  "../src/components/learning/my-learning-experience.tsx", import.meta.url,
), "utf8"), {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX },
}).outputText, {
  module: learningModule, exports: learningModule.exports, URLSearchParams,
  require: (name) => {
    if (name === "react/jsx-runtime") return { jsx, jsxs: jsx };
    if (name === "react") return {
      useEffect() {}, useRef: (current) => ({ current }),
      useState: (initial) => [typeof initial === "function" ? initial() : initial, () => undefined],
    };
    if (name === "next/link") return { __esModule: true, default: placeholder("Link") };
    if (name === "next/navigation") return {
      usePathname: () => "/my-learning", useRouter: () => ({ replace() {} }),
      useSearchParams: () => new URLSearchParams(learningQuery),
    };
    if (name === "@/data/catalog-navigation") return catalogNavigation;
    if (name === "@/data/catalog") return catalogData;
    if (name === "@/data/course-localization") return courseLocalization;
    if (name === "@/data/course-entry-context") return courseEntryContext;
    if (name === "@/lib/learning/use-my-learning") return {
      useMyLearning: () => ({ snapshot: learningSnapshot, status: "ready", retry() {}, removeSaved() {}, restoreSaved() {} }),
    };
    if (name === "@/components/navigation/use-course-return-focus") return { useCourseReturnFocus() {} };
    return new Proxy({}, { get: (_, key) => placeholder(String(key)) });
  },
});

function findElements(tree, predicate) {
  if (!tree || typeof tree !== "object") return [];
  return [
    ...(predicate(tree) ? [tree] : []),
    ...[tree.props?.children].flat(Infinity).flatMap((child) => findElements(child, predicate)),
  ];
}

const learningItem = (courseId, state, activityAt) => ({
  course: course(courseId), state, activityAt, lessonId: "lesson-1",
  lessonTitle: "The Geometry of Linear Equations", completedCount: 0,
  progressPercent: 0, positionSeconds: 0, notesCount: 0, storageScope: "device",
});

function renderLearning(params, snapshot) {
  learningQuery = new URLSearchParams(params).toString();
  learningSnapshot = snapshot;
  return learningModule.exports.MyLearningExperience({ catalog, viewer: { configured: false, user: null } });
}

function visibleCourseIds(tree) {
  return findElements(tree, (element) => element.type?.name === "LearningCard")
    .map((element) => element.props.item.course.id);
}

test("actual saved-learning component finds the same Korean topic and compound query as discovery", () => {
  const algebra = learningItem("mit-18-06", "saved", "2026-10-12T01:00:00Z");
  for (const query of ["선형대수", "MIT 선형대수", "ＭＩＴ 선형대수", "MIT 선형대수 geometry"]) {
    const tree = renderLearning({ tab: "saved", query }, { inProgress: [], saved: [algebra], completed: [] });
    assert.deepEqual(visibleCourseIds(tree), ["mit-18-06"], query);
  }
});

test("actual learning component preserves active tab and university/subject filters", () => {
  const algebra = learningItem("mit-18-06", "saved", "2026-10-12T01:00:00Z");
  const philosophy = learningItem("oxford-general-philosophy", "saved", "2026-10-12T02:00:00Z");
  const snapshot = { inProgress: [], saved: [algebra, philosophy], completed: [] };
  assert.deepEqual(visibleCourseIds(renderLearning({ tab: "saved", query: "선형대수", university: "Yale" }, snapshot)), []);
  assert.deepEqual(visibleCourseIds(renderLearning({ tab: "saved", query: "선형대수", subject: "철학" }, snapshot)), []);
  assert.deepEqual(visibleCourseIds(renderLearning({ tab: "saved", query: "선형대수", university: "MIT", subject: "수학" }, snapshot)), ["mit-18-06"]);
  assert.deepEqual(visibleCourseIds(renderLearning({ tab: "in-progress", query: "선형대수" }, snapshot)), []);
  assert.deepEqual(visibleCourseIds(renderLearning({ tab: "saved", query: "옥스퍼드 철학" }, snapshot)), ["oxford-general-philosophy"]);
});

test("actual learning component retains recent activity and sorts Korean display titles", () => {
  const algebra = learningItem("mit-18-06", "saved", "2026-10-12T03:00:00Z");
  const philosophy = learningItem("oxford-general-philosophy", "saved", "2026-10-12T02:00:00Z");
  const snapshot = { inProgress: [], saved: [philosophy, algebra], completed: [] };
  assert.deepEqual(visibleCourseIds(renderLearning({ tab: "saved" }, snapshot)), ["mit-18-06", "oxford-general-philosophy"]);
  assert.deepEqual(visibleCourseIds(renderLearning({ tab: "saved", sort: "title" }, snapshot)), ["mit-18-06", "oxford-general-philosophy"]);
});
