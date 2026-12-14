import assert from "node:assert/strict";
import test from "node:test";
import { getLocalQaCatalog } from "../src/data/local-qa-catalog.ts";
import { getLocalHomeCatalog } from "../src/data/catalog.ts";
import { getCourseCoverage, getCourseCoverageLabel } from "../src/data/course-coverage.ts";
import {
  buildSearchQueryHref,
  courseMatchesCatalogState,
  getCatalogFacetOptions,
  getCourseCardMeta,
  hasCatalogComparisonCriteria,
  hasFullCatalogPlayback,
  readCatalogQueryState,
  scoreCourseForQuery,
} from "../src/data/catalog-navigation.ts";
import { buildCatalogReturnPath } from "../src/data/course-entry-context.ts";

const courses = getLocalHomeCatalog().courses;
const original = courses.find((course) => course.id === "mit-6-006");
assert.ok(original?.syllabus[0]);
const first = original.syllabus[0];
const complete = { ...original, id: "qa-complete", lessons: 1, syllabus: [first], completenessStatus: "complete" };
const partial = { ...complete, id: "qa-partial", lessons: 2 };
const advanced = { ...complete, id: "qa-advanced", normalizedLevel: "advanced" };
const otherTopic = { ...complete, id: "qa-other-topic", subject: "물리학" };
const state = (params) => readCatalogQueryState(params);

test("topic, difficulty and full platform coverage are conjunctive", () => {
  const filters = state({ subject: complete.subject, level: complete.normalizedLevel, coverage: "full" });
  const candidates = [complete, partial, advanced, otherTopic];
  assert.deepEqual(candidates.filter((course) => courseMatchesCatalogState(course, filters)), [complete]);
  assert.deepEqual(candidates.filter((course) => courseMatchesCatalogState(course, { ...filters, coverage: "" })), [complete, partial]);
  assert.deepEqual(new Set(getCatalogFacetOptions(candidates, filters).levels), new Set([complete.normalizedLevel, "advanced"]));
});

test("an original-complete or native-only item is not promoted as fully playable", () => {
  const introduction = courses.find((course) => course.id === "mit-8-01sc").syllabus[0];
  const native = { ...first, playback: { ...first.playback, kind: "video", mediaUrl: "https://example.test/original.mp4" } };
  const duplicate = { ...first, id: "duplicate" };
  for (const course of [
    partial,
    { ...complete, syllabus: [introduction] },
    { ...complete, syllabus: [native] },
    { ...complete, syllabus: [{ ...first, availability: "unavailable" }] },
    { ...complete, syllabus: [first, duplicate], lessons: 2 },
    { ...complete, sourceCountUnit: "item" },
  ]) assert.equal(hasFullCatalogPlayback(course), false, course.id);
  assert.equal(hasFullCatalogPlayback(complete), true);
});

test("a filtered listing round-trips through detail and search without losing coverage", () => {
  const filters = state({ view: "all", level: "intermediate", coverage: "full", completeness: "complete" });
  const href = buildCatalogReturnPath("/subjects/computer-science", filters);
  const query = new URL(href, "https://openbound.test").search.slice(1);
  assert.deepEqual(state(Object.fromEntries(new URLSearchParams(query))), filters);
  assert.match(buildSearchQueryHref(query, "6.006", "/subjects/computer-science"), /coverage=full.*q=6.006/);
  assert.equal(hasCatalogComparisonCriteria(state({ coverage: "full" })), true);
  assert.equal(state({ coverage: "complete" }).coverage, "");
  assert.equal(state({ coverage: ["full", "full"] }).coverage, "");
});

test("exact course numbers rank first; only the simple department-code space is optional", () => {
  assert.equal(scoreCourseForQuery(original, "6.006"), 100);
  assert.notEqual(scoreCourseForQuery(original, "6006"), 100);
  const crossCatalogCode = { ...original, courseCode: "CS 229" };
  assert.equal(scoreCourseForQuery(crossCatalogCode, "CS229"), 100);
  assert.equal(courseMatchesCatalogState(crossCatalogCode, state({ q: "ＣＳ２２９" })), true);
  assert.notEqual(scoreCourseForQuery(crossCatalogCode, "CS-229"), 100);
});

test("a restricted Yale syllabus row is not a twentieth embedded lecture", () => {
  const course = getLocalQaCatalog().courses.find(({ id }) => id === "yale-psyc-110");
  assert.equal(course.syllabus.length, 20);
  assert.equal(getCourseCoverage(course).recordingLinkCount, 19);
  assert.equal(getCourseCoverage(course).isFullyConnected, false);
  assert.equal(hasFullCatalogPlayback(course), false);
  assert.match(getCourseCardMeta(course), /19\/20강 연결$/);
  assert.equal(getCourseCoverageLabel(course), "목차 20강 · 영상 연결 19강");
  assert.equal(course.syllabus.find(({ id }) => id === "lecture-18").playback.reason, "age-restricted");
});

test("correcting Stanford lecture 4's official title does not replace its media or route", () => {
  const course = courses.find(({ id }) => id === "stanford-cs229");
  const lesson = course.syllabus.find(({ id }) => id === "lecture-4");
  assert.equal(lesson.title, "Newton's Method");
  assert.equal(lesson.playback.videoId, "nLKOQfKLUks");
});

test("all videos from one event playlist are not the entire official program", () => {
  const course = courses.find(({ id }) => id === "harvard-gsd-public-programs-spring-2026");
  assert.equal(getCourseCoverage(course).recordingLinkCount, 19);
  assert.equal(hasFullCatalogPlayback(course), false);
  assert.match(getCourseCardMeta(course), /영상 19편 연결$/);
  assert.doesNotMatch(course.description, /전체 기록/);
});
