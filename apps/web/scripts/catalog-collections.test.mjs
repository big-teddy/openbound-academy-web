import assert from "node:assert/strict";
import test from "node:test";
import { getLocalHomeCatalog } from "../src/data/catalog.ts";
import { getCollectionSections, getHomeCourseCollections } from "../src/data/catalog-collections.ts";
import { isAcademicEvent } from "../src/data/catalog-navigation.ts";

const catalog = getLocalHomeCatalog();
const ids = (courses) => courses.map((course) => course.id);

test("a one-course subject is a single feature, not a duplicate rail", () => {
  const courses = catalog.courses.filter((course) => course.subject === "수학");
  assert.equal(courses.length, 1);
  assert.deepEqual(getCollectionSections(courses, "subject", courses[0].id), []);
});

test("a university collection shows each remaining course exactly once", () => {
  const courses = catalog.courses.filter((course) => course.university === "MIT");
  const sections = getCollectionSections(courses, "university", courses[0].id);
  assert.deepEqual(ids(sections.flatMap((section) => section.courses)).sort(), ids(courses.slice(1)).sort());
  assert.deepEqual(sections.map((section) => section.id), ["undergraduate", "graduate"]);
});

test("academic stage does not invent a level or duplicate mixed-level courses", () => {
  const mixed = { ...catalog.courses[0], id: "mixed", normalizedLevel: "mixed", academicStage: "graduate" };
  const intro = { ...mixed, id: "intro", normalizedLevel: "introductory" };
  const unknown = { ...mixed, id: "unknown", normalizedLevel: "unknown" };
  const sections = getCollectionSections([mixed, intro, unknown], "subject");
  assert.deepEqual(sections.map((section) => [section.id, ids(section.courses)]), [
    ["introductory", ["intro"]], ["mixed", ["mixed"]], ["unknown", ["unknown"]],
  ]);
});

test("seminars retain their own section regardless of degree stage or level", () => {
  const seminar = catalog.courses.find((course) => course.catalogFormat === "seminar_series");
  assert.ok(seminar);
  for (const mode of ["subject", "university"]) {
    const sections = getCollectionSections([seminar, seminar], mode);
    assert.equal(sections.length, 1);
    assert.equal(sections[0].id, "events");
    assert.deepEqual(ids(sections[0].courses), [seminar.id]);
  }
});

test("classification remains exhaustive for the full approved catalog", () => {
  for (const mode of ["subject", "university"]) {
    const original = ids(catalog.courses);
    const sections = getCollectionSections(catalog.courses, mode);
    assert.deepEqual(ids(sections.flatMap((section) => section.courses)).sort(), [...original].sort());
    assert.deepEqual(ids(catalog.courses), original);
    assert.deepEqual(getCollectionSections([], mode), []);
  }
});

test("home public collections do not repeat the same inventory under different labels", () => {
  const collections = getHomeCourseCollections(catalog);
  const all = Object.values(collections).flat();
  assert.equal(new Set(ids(all)).size, all.length);
  assert.equal(collections.newlyChangedCourses.length, 4);
  assert.equal(collections.undergraduateCourses.length, 6);
  assert.equal(collections.graduateCourses.length, 4);
  for (const [key, stage] of [["undergraduateCourses", "undergraduate"], ["graduateCourses", "graduate"]]) {
    assert.ok(collections[key].every((course) => course.academicStage === stage && !isAcademicEvent(course)));
  }
});

test("home ignores orphaned events, deduplicates sessions, and preserves source ordering", () => {
  const originalCourses = ids(catalog.courses);
  const originalEvents = catalog.changeEvents.map((event) => event.id);
  const collections = getHomeCourseCollections({
    courses: catalog.courses,
    changeEvents: [...catalog.changeEvents, { ...catalog.changeEvents[0], id: "session-2", eventType: "new_session" }, { ...catalog.changeEvents[0], id: "orphan", courseId: "missing" }],
  });
  assert.equal(collections.newlyChangedCourses.length, 4);
  assert.deepEqual(ids(catalog.courses), originalCourses);
  assert.deepEqual(catalog.changeEvents.map((event) => event.id), originalEvents);
  assert.ok(Object.values(getHomeCourseCollections({ courses: [], changeEvents: [] })).every((courses) => !courses.length));
});

test("a new graduate publication batch cannot erase the graduate home destination", () => {
  const graduate = catalog.courses.filter((course) => course.academicStage === "graduate" && !isAcademicEvent(course)).slice(0, 3);
  const undergraduate = catalog.courses.filter((course) => course.academicStage === "undergraduate" && !isAcademicEvent(course));
  const courses = [...graduate, ...undergraduate];
  const changeEvents = courses.map((course, index) => ({ ...catalog.changeEvents[0], id: `batch-${index}`, courseId: course.id, occurredAt: new Date(Date.UTC(2026, 7, 22, 12 - index)).toISOString() }));
  const collections = getHomeCourseCollections({ courses, changeEvents });
  assert.equal(collections.graduateCourses.length, 2);
  assert.ok(collections.undergraduateCourses.length >= 2);
  assert.equal(collections.newlyChangedCourses[0].id, graduate[0].id);
  assert.equal(collections.newlyChangedCourses.length, 4);
  const all = Object.values(collections).flat();
  assert.equal(new Set(ids(all)).size, all.length);
});

test("small academic catalogs keep their destination instead of a one-item new rail", () => {
  const courses = catalog.courses.filter((course) => course.academicStage === "graduate" && !isAcademicEvent(course)).slice(0, 2);
  const changeEvents = courses.map((course, index) => ({ ...catalog.changeEvents[0], id: `small-${index}`, courseId: course.id }));
  const collections = getHomeCourseCollections({ courses, changeEvents });
  assert.equal(collections.graduateCourses.length, 2);
  assert.equal(collections.newlyChangedCourses.length, 0);
});

test("academic lecture series keep their level or stage while verified public programs keep event ownership", () => {
  const oxford = catalog.courses.find((course) => course.id === "oxford-general-philosophy");
  const publicProgram = catalog.courses.find((course) => course.id === "harvard-gsd-public-programs-spring-2026");
  const unknown = { ...oxford, id: "unclassified-series", lectureSeriesContext: "unknown", academicStage: "public", normalizedLevel: "unknown" };
  const missing = { ...unknown, id: "missing-purpose-series" };
  delete missing.lectureSeriesContext;
  const graduateEvent = { ...publicProgram, academicStage: "graduate", normalizedLevel: "advanced" };
  const candidates = [oxford, graduateEvent, unknown, missing];
  for (const [mode, oxfordSection] of [["subject", "introductory"], ["university", "undergraduate"]]) {
    const sections = getCollectionSections(candidates, mode);
    const sectionOf = (id) => sections.find((section) => section.courses.some((course) => course.id === id))?.id;
    assert.equal(sectionOf(oxford.id), oxfordSection);
    assert.equal(sectionOf(graduateEvent.id), "events");
    assert.notEqual(sectionOf(unknown.id), "events");
    assert.notEqual(sectionOf(missing.id), "events");
    assert.equal(sections.flatMap((section) => section.courses).length, candidates.length);
  }
});

test("home destinations do not promote missing-purpose lecture series as seminars or graduate public programs as courses", () => {
  const oxford = catalog.courses.find((course) => course.id === "oxford-general-philosophy");
  const publicProgram = catalog.courses.find((course) => course.id === "harvard-gsd-public-programs-spring-2026");
  const missing = { ...oxford, id: "missing-purpose-series" };
  delete missing.lectureSeriesContext;
  const unknown = { ...missing, id: "unknown-purpose-series", lectureSeriesContext: "unknown" };
  const graduateEvent = { ...publicProgram, academicStage: "graduate" };
  const collections = getHomeCourseCollections({ courses: [oxford, missing, unknown, graduateEvent], changeEvents: [] });
  assert.deepEqual(ids(collections.seminarCourses), [graduateEvent.id]);
  assert.deepEqual(ids(collections.graduateCourses), []);
  assert.deepEqual(ids(collections.undergraduateCourses).sort(), [oxford.id, missing.id, unknown.id].sort());
  assert.deepEqual(ids(collections.newlyChangedCourses), []);
});
