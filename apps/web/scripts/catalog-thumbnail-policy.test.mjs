import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import test from "node:test";
import { courses, getLocalHomeCatalog } from "../src/data/catalog.ts";
import { applyCatalogThumbnailPolicy, resolveCourseThumbnail } from "../src/data/catalog-thumbnail-policy.ts";

const deadline = Date.parse("2026-09-10T00:00:00Z");
const editorialAssets = ["/images/mechanics-spotlight.png", "/images/algorithms-course.png", "/images/psychology-course.png", "/images/philosophy-course.png"];
const course = courses[0];

test("fresh YouTube originals retain all original metadata and reference identity", () => {
  assert.equal(resolveCourseThumbnail(course, deadline - 1), course.thumbnail);
  const catalog = getLocalHomeCatalog();
  assert.equal(applyCatalogThumbnailPolicy(catalog, deadline - 1), catalog);
});

for (const now of [deadline, deadline + 1, NaN, Infinity]) {
  test(`deadline boundary ${now} fails closed to clean local editorial provenance`, () => {
    assert.deepEqual(resolveCourseThumbnail(course, now), {
      kind: "editorial", url: course.image, providerLabel: "Openbound", attribution: "Openbound Academy",
    });
  });
}

for (const refreshDueAt of [undefined, "", "invalid", "Infinity"]) {
  test(`missing/invalid deadline ${refreshDueAt} cannot render a YouTube thumbnail`, () => {
    const candidate = { ...course, thumbnail: { ...course.thumbnail, refreshDueAt } };
    assert.equal(resolveCourseThumbnail(candidate, deadline - 1).kind, "editorial");
  });
}

test("all seven external artwork courses have exact finite local fallbacks", () => {
  const expected = {
    "mit-14-310x": "/images/philosophy-course.png", "mit-6-s897": "/images/algorithms-course.png", "mit-8-701": "/images/mechanics-spotlight.png",
    "stanford-gsb-leadership-divisive-times-2026": "/images/psychology-course.png", "cambridge-sfx-symposium-2025": "/images/mechanics-spotlight.png",
    "harvard-gsd-public-programs-spring-2026": "/images/philosophy-course.png", "berkeley-cultural-analytics-workshop-week-2026": "/images/algorithms-course.png",
  };
  const external = courses.filter((candidate) => candidate.image.startsWith("https://"));
  assert.equal(external.length, 7);
  for (const candidate of external) {
    const fallback = resolveCourseThumbnail(candidate, deadline);
    assert.equal(fallback.url, expected[candidate.id]);
    assert.notEqual(fallback.url, candidate.image);
    assert.equal(fallback.kind, "editorial");
    assert.equal(fallback.providerLabel, "Openbound");
    assert.equal(fallback.attribution, "Openbound Academy");
    assert.deepEqual(Object.keys(fallback).sort(), ["attribution", "kind", "providerLabel", "url"]);
  }
});

test("only exact allowlisted course artwork is eligible, never arbitrary local/remote paths", () => {
  for (const image of editorialAssets) {
    assert.equal(resolveCourseThumbnail({ ...course, image }, deadline).url, image);
    assert.ok(existsSync(new URL(`../public${image}`, import.meta.url)));
  }
  for (const image of ["https://i.ytimg.com/vi/source/hqdefault.jpg", "/images/unreviewed.png", "/images/../secret.png"]) {
    assert.equal(resolveCourseThumbnail({ ...course, id: "unmapped-course", image }, deadline).url, "/images/philosophy-course.png");
  }
  for (const id of ["toString", "constructor", "__proto__"]) {
    assert.equal(resolveCourseThumbnail({ ...course, id, image: "https://unreviewed.invalid/image.jpg" }, deadline).url, "/images/philosophy-course.png");
  }
});

test("non-YouTube thumbnails are unchanged and all source objects remain immutable", () => {
  const original = getLocalHomeCatalog();
  const before = JSON.stringify(original);
  const freeze = (value) => {
    if (!value || typeof value !== "object" || Object.isFrozen(value)) return;
    Object.values(value).forEach(freeze); Object.freeze(value);
  };
  const raw = structuredClone(original);
  freeze(raw);
  const result = applyCatalogThumbnailPolicy(raw, deadline);
  assert.equal(JSON.stringify(raw), before);
  assert.equal(JSON.stringify(original), before);
  for (const key of ["courses", "spotlights"]) {
    const withoutThumbnail = ({ thumbnail, ...rest }) => { void thumbnail; return rest; };
    assert.deepEqual(result[key].map(withoutThumbnail), raw[key].map(withoutThumbnail));
    for (const [index, candidate] of result[key].entries()) {
      assert.equal(candidate.image, raw[key][index].image);
      assert.equal(candidate.syllabus, raw[key][index].syllabus);
      if (raw[key][index].thumbnail.kind !== "youtube-original") assert.equal(candidate, raw[key][index]);
      else assert.ok(editorialAssets.includes(candidate.thumbnail.url));
    }
  }
  for (const key of ["changeEvents", "subjects", "universities", "source"]) assert.equal(result[key], raw[key]);
});
