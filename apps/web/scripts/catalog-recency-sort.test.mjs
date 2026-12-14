import assert from "node:assert/strict";
import { getNewContentEntries, getNewContentEventMonth } from "../src/data/new-content.ts";
import test from "node:test";
import { getLocalHomeCatalog } from "../src/data/catalog.ts";
import {
  buildSearchQueryHref,
  getSubjectEntryByName,
  getSubjectEntryBySlug,
  hasCatalogComparisonCriteria,
  readCatalogQueryState,
  sortCatalogCourses,
} from "../src/data/catalog-navigation.ts";
import { buildCatalogReturnPath } from "../src/data/course-entry-context.ts";
import { normalizeReturnPath } from "../src/lib/auth/return-path.ts";

const inventory = getLocalHomeCatalog().courses;
const original = inventory.find(c => c.id === "yale-psyc-110");
const lesson = { ...original.syllabus[0], catalogBinding: { lectureId: 9 } };
const course = (id, options = {}) => ({
  ...original, id, courseCode: id, syllabus: [lesson], lastVerified: "2026-11-23", ...options,
});
const change = (object, options = {}) => ({
  id: `change-${object.id}`, courseId: object.id, courseEditionId: null, lectureId: null,
  targetLessonId: null, eventType: "new_to_openbound", occurredAt: "2026-08-01T00:00:00Z",
  sourcePublishedAt: "2025-01-04T00:00:00Z", verifiedAt: "2026-11-23T00:00:00Z", ...options,
});
const sorted = (courses, sort, events) => sortCatalogCourses(courses, { sort, query: "" }, events).map((entry) => entry.id);

test("the two recency choices use different public timestamp evidence; neither falls back to the verification date", () => {
  const noDate = course("no-date", { lastVerified: "2026-11-25" });
  const recentlyAdded = course("added-later", { lastVerified: "2026-08-02" });
  const sourceNewer = course("source-later", { lastVerified: "2024-01-01" });
  const noSourceDate = course("no-source-date");
  const input = Object.freeze([noDate, recentlyAdded, sourceNewer, noSourceDate]);
  const events = [change(sourceNewer), change(recentlyAdded, {
    occurredAt: "2026-08-03T00:00:00+00:00", sourcePublishedAt: "2020-01-01",
  }), change(noSourceDate, { sourcePublishedAt: null })];

  assert.deepEqual(sorted(input, "recently-added", events), [recentlyAdded.id, sourceNewer.id, noSourceDate.id, noDate.id]);
  assert.deepEqual(sorted(input, "source-recent", events), [sourceNewer.id, recentlyAdded.id, noDate.id, noSourceDate.id]);
  assert.deepEqual(input.map(({ id }) => id), [noDate.id, recentlyAdded.id, sourceNewer.id, noSourceDate.id]);
  assert.equal(sorted(input, "recently-verified", events)[0], noDate.id);
});

test("recency ignores unrelated, old-edition, missing-session and malformed-date evidence", () => {
  const current = course("current", { catalogBinding: { courseEditionId: 7 } });
  const oldEvidence = course("wrong-edition", { catalogBinding: { courseEditionId: 7 } });
  const removedSession = course("missing-session");
  const mismatchedSession = course("wrong-session");
  const malformedDate = course("malformed");
  const explicitUpdate = change(current, { courseEditionId: 7, eventType: "major_update" });
  const input = [oldEvidence, removedSession, mismatchedSession, malformedDate, current];
  const events = [
    change(oldEvidence, { courseEditionId: 6 }),
    change(removedSession, { eventType: "new_session", targetLessonId: "deleted-lesson" }),
    change(mismatchedSession, { eventType: "new_session", targetLessonId: lesson.id, lectureId: 8 }),
    change(malformedDate, { occurredAt: "2099", sourcePublishedAt: "2026-02-30" }),
    explicitUpdate,
    change(course("not-in-filtered-destination")),
  ];
  for (const key of ["recently-added", "source-recent"]) {
    assert.deepEqual(sorted(input, key, events), [current.id, ...input.slice(0, -1).map(({ id }) => id)]);
  }
});

test("a currently linked public session can affect either order; latest valid date wins independent of event load order", () => {
  const linked = course("linked", { catalogBinding: { courseEditionId: 7 } });
  const comparison = course("comparison");
  const events = [
    change(linked, { occurredAt: "2026-08-02T00:00:00Z", sourcePublishedAt: "2025-05-01" }),
    change(comparison),
    change(linked, { eventType: "new_session", courseEditionId: 7, targetLessonId: lesson.id, lectureId: 9,
      occurredAt: "2026-08-03T00:00:00Z", sourcePublishedAt: "2025-08-02" }),
  ];
  for (const key of ["recently-added", "source-recent"]) {
    assert.deepEqual(sorted([comparison, linked], key, events), [linked.id, comparison.id]);
    assert.deepEqual(sorted([comparison, linked], key, [...events].reverse()), [linked.id, comparison.id]);
  }
});

test("the feed and latest sort both reject same-slug wrong lecture bindings and unbound editions", () => {
  const bad = course("stale", { catalogBinding: { courseEditionId: 7 } });
  const current = course("current", { catalogBinding: { courseEditionId: 7 } });
  const projected = (entry, info) => change(entry, { id: entry.id, eventType: "new_session", courseEditionId: 7,
    lectureId: 9, targetLessonId: lesson.id, ...info });
  const valid = projected(current, { occurredAt: "2026-08-01T01:00:00+09:00" });
  for (const patch of [
    { lectureId: 42 }, { courseEditionId: 8 }, { courseEditionId: null },
    { eventType: "new_edition", lectureId: null, targetLessonId: null, courseEditionId: null },
    { eventType: "major_update", targetLessonId: "no-longer-current" },
    { occurredAt: "2026-02-30" }, { occurredAt: "2026-08-31T12:00:00" },
  ]) {
    const invalid = projected(bad, { occurredAt: "2026-12-31", ...patch });
    const data = { courses: [bad, current], changeEvents: [invalid, valid] };
    assert.deepEqual(getNewContentEntries(data).map(row => row.course.id), [current.id], JSON.stringify(patch));
    assert.deepEqual(sorted(data.courses, "recently-added", data.changeEvents), [current.id, bad.id], JSON.stringify(patch));
  }
  const staleDuplicate = { ...valid, lectureId: 42, occurredAt: "2026-12-31" };
  assert.deepEqual(getNewContentEntries({ courses: [current], changeEvents: [staleDuplicate, valid, valid] }).map(row => row.event), [valid]);
  assert.deepEqual(getNewContentEventMonth(valid.occurredAt), {key:"2026-07", label:"2026년 7월"});
  assert.equal(getNewContentEventMonth("2026-02-30"), null);
});

test("a preview, restricted lesson or unverified event cannot promote a course through either recency order", () => {
  const intro = inventory.find(c => c.id === "mit-8-01sc");
  const valid = course("valid");
  const restricted = { ...lesson, id: "restricted", availability: "unavailable" };
  const mixed = course("mixed", { syllabus: [lesson, restricted] });
  const pending = course("pending");
  const courses = [intro, mixed, pending, valid];
  const newer = { occurredAt: "2026-12-01", sourcePublishedAt: "2026-11-30" };
  const events = [change(intro, newer), change(mixed, { ...newer, eventType: "new_session", targetLessonId: restricted.id }),
    change(pending, { ...newer, verifiedAt: null }), change(valid)];
  assert.deepEqual(getNewContentEntries({ courses, changeEvents: events }).map(x => x.course.id), [valid.id]);
  for (const sort of ["recently-added", "source-recent"]) {
    assert.deepEqual(sorted(courses, sort, events), [valid.id, intro.id, mixed.id, pending.id]);
  }
});

test("new sorting survives search and scoped catalog return URLs and rejects duplicate or unsupported values", () => {
  for (const sort of ["recently-added", "source-recent"]) {
    const state = readCatalogQueryState({ sort, q: "EVST 255", coverage: "full", level: "introductory" });
    assert.ok(hasCatalogComparisonCriteria(readCatalogQueryState({ sort })));
    assert.equal(state.sort, sort);
    const path = "/subjects/environment-policy";
    const href = buildCatalogReturnPath(path, state);
    const parsed = new URL(href, "https://openbound.test");
    assert.equal(parsed.searchParams.get("sort"), sort);
    assert.equal(parsed.searchParams.get("coverage"), "full");
    const edited = new URL(buildSearchQueryHref(parsed.search, "환경법", path), parsed);
    assert.equal(edited.searchParams.get("q"), "환경법");
    assert.equal(edited.searchParams.get("sort"), sort);
    assert.equal(edited.pathname, path);
    assert.equal(normalizeReturnPath(`${path}?sort=${sort}`), `${path}?sort=${sort}`);
  }
  for (const sort of ["recent", ["recently-added", "source-recent"], "recently-added,source-recent"]) {
    assert.equal(readCatalogQueryState({ sort }).sort, "best-match");
  }
  assert.equal(normalizeReturnPath("/undergraduate?sort=recently-added&sort=source-recent"), "/undergraduate");
  assert.equal(getSubjectEntryBySlug("environment-policy"), getSubjectEntryByName("환경·정책"));
});
