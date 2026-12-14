import assert from "node:assert/strict";
import test from "node:test";
import { getLocalHomeCatalog } from "../src/data/catalog.ts";
import { firstSixOxfordRows, oxford2018Id } from "./fixtures/oxford-2018-inventory.mjs";
import { canLeadHomeWithFullCourse, canStartWithoutPrerequisites, getHomeSpotlightDeck, getHomeSpotlightIndex } from "../src/data/home-spotlight.ts";
import { getLocalQaCatalog } from "../src/data/local-qa-catalog.ts";
import { getHomeCourseCollections } from "../src/data/catalog-collections.ts";

const base = getLocalHomeCatalog();
const algorithms = base.courses.find(({ id }) => id === "mit-6-006");
const [one, two] = algorithms.syllabus;
const course = (id, state = {}) => ({
  ...algorithms, id, syllabus: [one, two], lessons: 2,
  academicStage: "undergraduate", normalizedLevel: "intermediate", ...state,
});

test("full regular courses from the visible catalog rank ahead of original-complete partial courses without an editorial row", () => {
  const full = course("full-regular");
  const partial = base.spotlights[0];
  const deck = getHomeSpotlightDeck({ courses: [...firstSixOxfordRows(base.courses), full], spotlights: base.spotlights });
  assert.equal(deck[0].id, full.id);
  assert.equal(deck[0].headline, full.title);
  assert.equal(deck.length, 1, "partial editorial rows are not alternate slides");
  assert.equal(canLeadHomeWithFullCourse(partial), false);
  assert.match(deck[0].level, /학부.*중급/);
  const allEight = getHomeSpotlightDeck({ courses: [...base.courses, full], spotlights: base.spotlights });
  assert.deepEqual(allEight.slice(0, 2).map(({ id }) => id), [oxford2018Id, full.id]);
  assert.equal(allEight[0].syllabus.length, 8);
});

test("structured academic stage and learner difficulty take priority over recency and numeric course codes", () => {
  const choices = [
    course("graduate", { academicStage: "graduate", normalizedLevel: "introductory", courseCode: "101", lastVerified: "2099-01-01" }),
    course("mid", { courseCode: "002" }),
    course("intro", { normalizedLevel: "introductory", courseCode: "999J" }),
    course("unknown", { normalizedLevel: "unknown", courseCode: "001" }),
    course("advanced", { normalizedLevel: "advanced" }),
  ];
  assert.deepEqual(getHomeSpotlightDeck({ courses: [...choices, ...firstSixOxfordRows(base.courses)], spotlights: [] }).map(({ id }) => id),
    ["intro", "mid", "advanced", "unknown", "graduate"]);
});

test("talks, intro-only courses, duplicate media and unavailable or unsupported playback cannot lead as full regular courses", () => {
  const variants = [
    course("standalone", { catalogFormat: "special_lecture" }),
    course("public-series", { catalogFormat: "lecture_series" }),
    course("duplicate", { syllabus: [one, { ...one, id: two.id }] }),
    course("missing", { syllabus: [one, { ...two, availability: "temporarily-unavailable" }] }),
    course("later-first", { syllabus: [two, one] }),
    course("unverified-first", { syllabus: [{ ...one, playback: { ...one.playback, verifiedAt: "2026-02-30" } }, two] }),
    course("external", { syllabus: [one, { ...two, playback: { kind: "external" } }] }),
    course("native", { syllabus: [one, { ...two, playback: { kind: "video", mediaUrl: "https://example.test/lecture.mp4" } }] }),
    { ...base.spotlights[0], lessons: base.spotlights[0].syllabus.length },
  ];
  assert.ok(variants.every((item) => !canLeadHomeWithFullCourse(item)));
  assert.deepEqual(getHomeSpotlightDeck({ courses: variants, spotlights: [] }), []);
});

test("without full courses, omit the hero and do not revive a partial selection on return", () => {
  const stale = { ...base.spotlights[0], title: "Stale", lessons: 1 };
  const withdrawn = { ...stale, id: "withdrawn" };
  const editorial = [withdrawn, stale, ...base.spotlights.slice(1)];
  const deck = getHomeSpotlightDeck({ courses: firstSixOxfordRows(base.courses), spotlights: editorial });
  assert.deepEqual(deck, []);
  assert.deepEqual(getHomeSpotlightDeck({ courses: firstSixOxfordRows(base.courses), spotlights: editorial }, oxford2018Id), []);
  const full = getHomeSpotlightDeck({ courses: base.courses, spotlights: firstSixOxfordRows(editorial) });
  assert.equal(full[0].id, oxford2018Id);
  assert.equal(full[0].syllabus.length, 8, "stale editorial copy cannot hide available recordings either");
});

test("a still-visible return target survives the cap without displacing the first recommendation", () => {
  const population = [...base.courses, ...Array.from({ length: 6 }, (_, i) => course(`full-${i}`))];
  const requested = "full-5";
  const catalog = { courses: population, spotlights: base.spotlights };
  const defaultDeck = getHomeSpotlightDeck(catalog);
  const returning = getHomeSpotlightDeck(catalog, requested);
  assert.equal(defaultDeck.length, 5);
  assert.equal(returning.length, 5);
  assert.equal(defaultDeck[0].id, returning[0].id);
  assert.equal(returning[getHomeSpotlightIndex(returning, requested)].id, requested);
  assert.deepEqual(getHomeSpotlightDeck(catalog, "withdrawn-unknown"), defaultDeck);
  assert.deepEqual(getHomeSpotlightDeck(catalog, base.spotlights[0].id), defaultDeck);
});

test("active placements precede edition-proven starters, not fallback copy or incomplete courses", () => {
  const catalog = getLocalQaCatalog();
  const [starter, second, oxford] = getHomeSpotlightDeck(catalog);
  assert.ok(canStartWithoutPrerequisites(starter) && canStartWithoutPrerequisites(second));
  assert.equal(canStartWithoutPrerequisites(oxford), false);
  assert.equal(canStartWithoutPrerequisites({ ...starter, prerequisites: "동시 수강 필요" }), false);
  assert.equal(canStartWithoutPrerequisites({ ...starter, edition: "another" }), false);
  assert.equal(canStartWithoutPrerequisites({ ...starter, prerequisiteReview: undefined, prerequisites: "없음" }), false);
  const featured = { ...oxford, editorialSelection: true };
  const placed = { ...catalog, spotlights: [{ ...base.spotlights[0], editorialSelection: true }, featured] };
  assert.equal(getHomeSpotlightDeck(placed)[0].id, oxford.id);
  assert.equal(getHomeSpotlightDeck({ ...placed, spotlights: [{ ...featured, edition: "old" }] })[0].id, starter.id);
});

test("resume beats a requested feature and public rails leave out full slides and intro-only items", () => {
  const catalog = getLocalQaCatalog();
  const resume = getHomeSpotlightDeck(catalog)[0];
  const reserved = new Set([resume.id]);
  const deck = getHomeSpotlightDeck(catalog, resume.id, reserved);
  assert.ok(deck.every(({ id }) => id !== resume.id));
  for (const item of deck) reserved.add(item.id);
  const rails = Object.values(getHomeCourseCollections(catalog, reserved)).flat();
  assert.ok(rails.length > 1 && rails.every(({ id }) => !reserved.has(id) && id !== "mit-8-01sc"));
  const small = getHomeSpotlightDeck({ courses: [course("a"), course("b"), course("c")], spotlights: [] });
  assert.equal(small.length, 1);
});
