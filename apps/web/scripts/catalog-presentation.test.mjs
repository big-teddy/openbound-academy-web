import assert from "node:assert/strict";
import test from "node:test";
import { getLocalHomeCatalog } from "../src/data/catalog.ts";
import { applyPublishedCoursePresentation } from "../src/data/catalog-presentation.ts";
import { getCourseTitle, getCourseSearchTitles } from "../src/data/course-localization.ts";

const fixture = getLocalHomeCatalog().courses[0];
const course = { ...fixture, catalogBinding: { learningObjectId: 42, courseEditionId: 10, courseRevisionId: 20 } };
const subjects = new Map([[7, "수학"]]);
const row = {
  learning_object_id: 42, canonical_title_at_review: course.title, korean_title: "검수한 한국어 제목",
  primary_subject_id: 7, academic_stage: "graduate", normalized_level: "advanced", catalog_format: "lecture_series",
  lecture_series_context: "academic-course", revision: 1, published_at: "2026-10-27T00:00:00Z",
};

test("published presentation updates discovery without replacing immutable provider facts", () => {
  const result = applyPublishedCoursePresentation(course, row, subjects);
  assert.equal(getCourseTitle(result), row.korean_title);
  assert.equal(getCourseTitle(result, "en"), course.title);
  assert.deepEqual(getCourseSearchTitles(result), [course.title, row.korean_title]);
  assert.equal(result.subject, "수학");
  assert.equal(result.academicStage, "graduate");
  assert.equal(result.catalogFormat, "lecture_series");
  assert.equal(result.lectureSeriesContext, "academic-course");
  assert.equal(result.normalizedLevel, "advanced");
  assert.match(result.level, /고급/);
  for (const key of ["id", "title", "source", "sourceUrl", "university", "syllabus", "catalogBinding", "lessons"]) {
    assert.equal(result[key], course[key], key);
  }
  assert.equal(course.publishedPresentation, undefined);
});

test("stale titles, wrong IDs and incomplete or invalid presentations never leak partial classification", () => {
  for (const patch of [
    { canonical_title_at_review: "Changed official title" }, { learning_object_id: 43 }, { revision: 0 },
    { revision: 1.5 }, { published_at: "not-a-date" }, { korean_title: "" }, { korean_title: "x".repeat(161) },
    { korean_title: " title " }, { primary_subject_id: 99 }, { academic_stage: "doctorate" },
    { normalized_level: "200" }, { catalog_format: "playlist" }, { lecture_series_context: "event" },
  ]) assert.equal(applyPublishedCoursePresentation(course, { ...row, ...patch }, subjects), course, JSON.stringify(patch));
  assert.equal(applyPublishedCoursePresentation(course, undefined, subjects), course);
  assert.equal(applyPublishedCoursePresentation({ ...course, catalogBinding: undefined }, row, subjects).publishedPresentation, undefined);
});

test("a stale published Korean title cannot follow a source rename", () => {
  const published = applyPublishedCoursePresentation(course, row, subjects);
  assert.equal(getCourseTitle({ ...published, title: "A completely different official course" }), "A completely different official course");
});
