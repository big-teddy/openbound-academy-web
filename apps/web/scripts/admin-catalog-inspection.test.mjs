import assert from "node:assert/strict";
import test from "node:test";
import { getLocalHomeCatalog } from "../src/data/catalog.ts";
import {
  getAdminCatalogReturnHref,
  getAdminCourseReviewHref,
  getAdminSelectedCourse,
  readAdminCatalogFilter,
  readAdminSelectedCourseId,
} from "../src/data/admin-catalog.ts";

const catalog = getLocalHomeCatalog();
const algebra = catalog.courses.find((course) => course.id === "mit-18-06");
assert.ok(algebra);
const filter = (params = {}) => readAdminCatalogFilter(params);
const url = (href) => new URL(href, "https://openbound.example");

test("selected course IDs are single bounded values, never repeated parameter choices", () => {
  assert.equal(readAdminSelectedCourseId({ course: "  mit-18-06  " }), algebra.id);
  for (const course of [undefined, "", "   ", [], [algebra.id], [algebra.id, "mit-8-01sc"]]) {
    assert.equal(readAdminSelectedCourseId({ course }), "");
  }
  assert.equal(readAdminSelectedCourseId({ course: "x".repeat(240) }).length, 160);
});

test("review selection only accepts an exact existing course ID", () => {
  assert.equal(getAdminSelectedCourse(catalog, { course: algebra.id }), algebra);
  assert.equal(getAdminSelectedCourse(catalog, { course: `  ${algebra.id}  ` }), algebra);
  for (const course of [algebra.title, "선형대수학", "18.06", "MIT-18-06", "mit-18", "unknown-course", `${algebra.id}?role=admin`, `/${algebra.id}`, [algebra.id]]) {
    assert.equal(getAdminSelectedCourse(catalog, { course }), null, String(course));
  }
  assert.equal(getAdminSelectedCourse(catalog, {}), null);
  assert.equal(getAdminSelectedCourse({ ...catalog, courses: [] }, { course: algebra.id }), null);
});

test("review links preserve the applied query, university and check on both admin surfaces", () => {
  const selected = filter({ q: " MIT 선형대수학 ", university: "MIT", check: "coverage" });
  for (const basePath of ["/admin", "/admin/preview"]) {
    const destination = url(getAdminCourseReviewHref(selected, algebra.id, basePath));
    assert.equal(destination.origin, "https://openbound.example");
    assert.equal(destination.pathname, basePath);
    assert.equal(destination.hash, "#course-review");
    assert.deepEqual([...destination.searchParams], [
      ["q", "MIT 선형대수학"], ["university", "MIT"], ["check", "coverage"], ["course", algebra.id],
    ]);
  }
  assert.equal(getAdminCourseReviewHref(filter(), algebra.id), "/admin?course=mit-18-06#course-review");
  assert.equal(getAdminCourseReviewHref(filter(), ""), "/admin#course-review");
});

test("catalog return links preserve filters without leaving a selected course", () => {
  const selected = filter({ q: "Linear Algebra", university: "MIT", check: "translation" });
  for (const basePath of ["/admin", "/admin/preview"]) {
    const destination = url(getAdminCatalogReturnHref(selected, basePath));
    assert.equal(destination.pathname, basePath);
    assert.equal(destination.hash, "#catalog");
    assert.equal(destination.searchParams.get("q"), "Linear Algebra");
    assert.equal(destination.searchParams.get("university"), "MIT");
    assert.equal(destination.searchParams.get("check"), "translation");
    assert.equal(destination.searchParams.has("course"), false);
  }
  assert.equal(getAdminCatalogReturnHref(filter()), "/admin#catalog");
});

test("URL construction encodes hostile parameter contents rather than creating extra authority or fields", () => {
  const injected = "https://outside.example/?role=admin&next=//outside.example/#x";
  const selected = { query: injected, university: "MIT&check=all#catalog", check: "coverage" };
  const courseId = "mit-18-06&role=admin#fake";
  for (const basePath of ["/admin", "/admin/preview", "//outside.example", "https://outside.example/admin", "/admin/preview?role=admin"]) {
    const destination = url(getAdminCourseReviewHref(selected, courseId, basePath));
    assert.equal(destination.origin, "https://openbound.example");
    assert.equal(destination.pathname, basePath === "/admin/preview" ? basePath : "/admin");
    assert.equal(destination.hash, "#course-review");
    assert.equal(destination.searchParams.get("q"), injected);
    assert.equal(destination.searchParams.get("university"), selected.university);
    assert.equal(destination.searchParams.get("course"), courseId);
    assert.equal(destination.searchParams.get("check"), "coverage");
    assert.equal(destination.searchParams.has("role"), false);
    assert.equal(destination.searchParams.has("next"), false);
    for (const key of ["q", "university", "course", "check"]) assert.equal(destination.searchParams.getAll(key).length, 1);
    const back = url(getAdminCatalogReturnHref(selected, basePath));
    assert.equal(back.origin, "https://openbound.example");
    assert.equal(back.pathname, destination.pathname);
    assert.equal(back.hash, "#catalog");
  }
});

test("untyped filter inputs are normalized again before becoming navigation state", () => {
  const destination = url(getAdminCourseReviewHref({ query: `  ${"x".repeat(240)}  `, university: "  MIT  ", check: "publish" }, `  ${"y".repeat(240)}  `));
  assert.equal(destination.searchParams.get("q"), "x".repeat(160));
  assert.equal(destination.searchParams.get("university"), "MIT");
  assert.equal(destination.searchParams.has("check"), false);
  assert.equal(destination.searchParams.get("course"), "y".repeat(160));
  const repeated = url(getAdminCourseReviewHref({ query: ["first", "second"], university: ["MIT"], check: ["coverage"] }, [algebra.id]));
  assert.equal(repeated.search, "");
  assert.equal(repeated.hash, "#course-review");
});

test("selection and URL construction never mutate catalog data or applied filters", () => {
  const selected = Object.freeze(filter({ q: "선형대수학", university: "MIT", check: "coverage" }));
  const before = JSON.stringify(catalog);
  getAdminSelectedCourse(catalog, { course: algebra.id });
  getAdminCourseReviewHref(selected, algebra.id);
  getAdminCatalogReturnHref(selected);
  assert.equal(JSON.stringify(catalog), before);
  assert.deepEqual(selected, { query: "선형대수학", university: "MIT", check: "coverage" });
});
