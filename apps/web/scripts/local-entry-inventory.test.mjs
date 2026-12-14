import assert from "node:assert/strict";
import test from "node:test";
import { getLocalHomeCatalog } from "../src/data/catalog.ts";
import { localStarterCourses } from "../src/data/local-starter-content.ts";
import { buildLocalEntryInventory } from "./local-entry-inventory.mjs";

test("ordinary fallback and separately reviewed pilot editions are distinct; an unread publication is not zero", () => {
  const baseline = getLocalHomeCatalog().courses;
  const report = buildLocalEntryInventory(baseline, localStarterCourses);
  assert.equal(report.localReviewCatalog.total, baseline.length);
  assert.equal(report.localStarterPilotsOnly.total, localStarterCourses.length);
  assert.deepEqual(report.localStarterPilotsOnly.entries.map(row => [row.code, row.edition, row.meetsEntryCriteria]), [
    ["6.100L", "Fall 2022", true], ["EVST 255", "Spring 2010", true],
  ]);
  assert.ok(report.localReviewCatalog.entries.every(row => !["6.100L", "EVST 255"].includes(row.code)));
  assert.deepEqual(report.publishedCatalog, { status: "not-queried", total: null });
  assert.deepEqual(buildLocalEntryInventory([], []).publishedCatalog, report.publishedCatalog);
});

test("a partial series, a stale edition or unsubstantiated absence cannot pass the learner entry criteria", () => {
  const [course] = localStarterCourses;
  for (const change of [
    { syllabus: course.syllabus.slice(1) },
    { releaseStatus: "ongoing" },
    { edition: "unreviewed edition" },
    { prerequisiteReview: undefined, prerequisites: "선수 지식 없음" },
    { prerequisiteReview: undefined, prerequisites: "공식 소개에 별도 명시 없음" },
  ]) {
    const report = buildLocalEntryInventory([], [{...course, ...change}]);
    assert.equal(report.localStarterPilotsOnly.introductory, 1);
    assert.equal(report.localStarterPilotsOnly.fullyLinkedWithConfirmedNoPrerequisites, 0);
  }
  for (const change of [{ academicStage:"graduate" }, { normalizedLevel:"advanced" }, { catalogFormat:"workshop" }]) {
    assert.equal(buildLocalEntryInventory([], [{...course, ...change}]).localStarterPilotsOnly.introductory, 0);
  }
});

test("an overlapping route or repeated entry stops the local count instead of mixing scopes", () => {
  const [course] = localStarterCourses;
  assert.throws(() => buildLocalEntryInventory([course], [{...course, edition:"different edition"}]), /경계/);
  assert.throws(() => buildLocalEntryInventory([], [course,course]), /경계/);
});
