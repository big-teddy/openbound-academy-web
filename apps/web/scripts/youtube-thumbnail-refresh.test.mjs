import assert from "node:assert/strict";
import test from "node:test";
import { courses, getLocalHomeCatalog } from "../src/data/catalog.ts";
import { applyCatalogThumbnailPolicy } from "../src/data/catalog-thumbnail-policy.ts";
import {
  getYoutubeThumbnailTarget, isCurrentYoutubeThumbnail, isMatchingYoutubeThumbnailUrl,
  normalizeYoutubeThumbnailObservation, refreshCatalogYoutubeThumbnails,
  normalizeYoutubeVideoThumbnailObservation,
  YOUTUBE_THUMBNAIL_MAX_AGE_MS,
} from "../src/data/youtube-thumbnail-refresh.ts";

const course = courses[0];
const now = Date.parse("2026-10-31T10:00:00Z");
const target = getYoutubeThumbnailTarget(course);
const response = {
  type: "video", provider_name: "YouTube", author_url: "https://www.youtube.com/@mitocw",
  thumbnail_url: course.thumbnail.url, thumbnail_width: 480, thumbnail_height: 360,
};
const observed = () => normalizeYoutubeThumbnailObservation(target, response, now);
const videoResponse = (thumbnails, channelId = target.channelId) => ({ items: [{
  id: target.videoId, snippet: { channelId, thumbnails },
}] });

test("Data API uses the highest returned valid resolution and verifies both video and official channel", () => {
  const high = { url: response.thumbnail_url, width: 480, height: 360 };
  const maxres = { url: `https://i.ytimg.com/vi/${target.videoId}/maxresdefault.jpg`, width: 1280, height: 720 };
  assert.equal(normalizeYoutubeVideoThumbnailObservation(target, videoResponse({ high, maxres }), now).url, maxres.url);
  assert.equal(normalizeYoutubeVideoThumbnailObservation(target, videoResponse({ high }), now).url, high.url);
  assert.equal(normalizeYoutubeVideoThumbnailObservation(target, videoResponse({ high, maxres: { ...maxres, url: "https://evil.invalid/image.jpg" } }), now).url, high.url);
  for (const value of [null, {}, { items: [] }, videoResponse({ high }, "unofficial-channel"),
    { items: [{ id: "other123456", snippet: { channelId: target.channelId, thumbnails: { high } } }] },
    { items: [...videoResponse({ high }).items, ...videoResponse({ high }).items] },
  ]) assert.equal(normalizeYoutubeVideoThumbnailObservation(target, value, now), null);
});

test("only reviewed official identities and videos bound to a published lesson are reobserved", () => {
  assert.equal(target.videoId, course.thumbnail.sourceId);
  assert.equal(target.authorUrl, response.author_url);
  for (const changed of [
    { ...course, source: "Unreviewed channel" },
    { ...course, syllabus: [] },
    { ...course, syllabus: course.syllabus.map(lesson => ({ ...lesson, availability: "temporarily-unavailable" })) },
    { ...course, thumbnail: { ...course.thumbnail, kind: "editorial" } },
    { ...course, thumbnail: { ...course.thumbnail, sourceId: "../wrong" } },
    { ...course, thumbnail: { ...course.thumbnail, sourceId: "other123456" } },
  ]) assert.equal(getYoutubeThumbnailTarget(changed), null);
});

test("normalization keeps the returned original frame and an actual 30-day observation boundary", () => {
  const thumbnail = observed();
  assert.equal(thumbnail.url, response.thumbnail_url);
  assert.equal(thumbnail.width, 480);
  assert.equal(thumbnail.height, 360);
  assert.equal(thumbnail.sourceId, target.videoId);
  assert.equal(Date.parse(thumbnail.fetchedAt), now);
  assert.equal(Date.parse(thumbnail.refreshDueAt), now + YOUTUBE_THUMBNAIL_MAX_AGE_MS);
  assert.ok(isCurrentYoutubeThumbnail(thumbnail, now));
  assert.equal(isCurrentYoutubeThumbnail(thumbnail, now + YOUTUBE_THUMBNAIL_MAX_AGE_MS), false);
  assert.equal(isCurrentYoutubeThumbnail(thumbnail, now - 1), false);
});

for (const changes of [
  { author_url: "https://www.youtube.com/@unofficial" }, { type: "photo" },
  { provider_name: "Another provider" }, { thumbnail_width: 0 }, { thumbnail_height: 4097 },
  { thumbnail_width: "480" }, { thumbnail_height: 360.5 },
  { thumbnail_url: "https://i.ytimg.com/vi/other123456/hqdefault.jpg" },
  { thumbnail_url: `https://i.ytimg.com.evil.invalid/vi/${target.videoId}/hqdefault.jpg` },
  { thumbnail_url: `https://user@i.ytimg.com/vi/${target.videoId}/hqdefault.jpg` },
  { thumbnail_url: `https://i.ytimg.com/vi/${target.videoId}/hqdefault.jpg?override=true` },
  { thumbnail_url: `http://i.ytimg.com/vi/${target.videoId}/hqdefault.jpg` },
]) test(`invalid observation is rejected: ${JSON.stringify(changes)}`, () => {
  assert.equal(normalizeYoutubeThumbnailObservation(target, { ...response, ...changes }, now), null);
});

test("invalid source IDs and cache timestamps cannot extend freshness", () => {
  assert.equal(isMatchingYoutubeThumbnailUrl(response.thumbnail_url, "../wrong"), false);
  assert.equal(normalizeYoutubeThumbnailObservation(target, response, NaN), null);
  for (const changes of [
    { fetchedAt: undefined }, { fetchedAt: "bad" }, { refreshDueAt: "bad" },
    { refreshDueAt: new Date(now + YOUTUBE_THUMBNAIL_MAX_AGE_MS + 1).toISOString() },
    { refreshDueAt: new Date(now).toISOString() }, { sourceId: "other123456" },
    { providerLabel: "Openbound" }, { attribution: "" },
  ]) assert.equal(isCurrentYoutubeThumbnail({ ...observed(), ...changes }, now), false);
});

test("refresh deduplicates course/spotlight requests, bounds concurrency and preserves all non-image facts", async () => {
  const catalog = getLocalHomeCatalog();
  const before = JSON.stringify(catalog);
  const calls = [];
  let active = 0, peak = 0;
  const refreshed = await refreshCatalogYoutubeThumbnails(catalog, async request => {
    active++; peak = Math.max(peak, active); calls.push(`${request.authorUrl}:${request.videoId}`);
    await new Promise(resolve => setImmediate(resolve));
    active--;
    return normalizeYoutubeThumbnailObservation(request, {
      ...response, author_url: request.authorUrl,
      thumbnail_url: `https://i.ytimg.com/vi/${request.videoId}/hqdefault.jpg`,
    }, now);
  }, now);
  assert.ok(peak > 1 && peak <= 6);
  assert.equal(calls.length, new Set(calls).size);
  assert.equal(calls.length, 10);
  assert.equal(JSON.stringify(catalog), before);
  const omitThumbnail = ({ thumbnail, ...value }) => { void thumbnail; return value; };
  for (const key of ["courses", "spotlights"]) {
    assert.deepEqual(refreshed[key].map(omitThumbnail), catalog[key].map(omitThumbnail));
    for (const value of refreshed[key].filter(getYoutubeThumbnailTarget)) assert.equal(value.thumbnail.kind, "youtube-original");
  }
  for (const key of ["changeEvents", "subjects", "universities", "source"]) assert.equal(refreshed[key], catalog[key]);
});

test("timeouts, missing images and rejected/stale cached observations fail closed without breaking catalog", async () => {
  const raw = getLocalHomeCatalog();
  for (const lookup of [
    async () => { throw new Error("provider unavailable"); }, async () => null,
    async () => ({ ...observed(), sourceId: "other123456" }),
    async () => ({ ...observed(), fetchedAt: course.thumbnail.fetchedAt, refreshDueAt: course.thumbnail.refreshDueAt }),
  ]) {
    const result = applyCatalogThumbnailPolicy(await refreshCatalogYoutubeThumbnails(raw, lookup, now), now);
    assert.equal(result.courses[0].thumbnail.kind, "editorial");
    assert.equal(result.courses[0].image, raw.courses[0].image);
    assert.equal(result.changeEvents, raw.changeEvents);
  }
});

test("a newly fetched observation is compared after retrieval rather than against request-start time", async () => {
  const result = await refreshCatalogYoutubeThumbnails(getLocalHomeCatalog(), async request =>
    normalizeYoutubeThumbnailObservation(request, {
      ...response, author_url: request.authorUrl,
      thumbnail_url: `https://i.ytimg.com/vi/${request.videoId}/hqdefault.jpg`,
    }, Date.now()));
  assert.equal(result.courses[0].thumbnail.kind, "youtube-original");
  assert.notEqual(result.courses[0].thumbnail.fetchedAt, course.thumbnail.fetchedAt);
});

test("a current verified original needs no lookup or replacement in either surface", async () => {
  const raw = getLocalHomeCatalog();
  const selected = { ...course, thumbnail: observed() };
  const catalog = { ...raw, courses: [selected], spotlights: [selected] };
  let reads = 0;
  const result = await refreshCatalogYoutubeThumbnails(catalog, async () => {
    reads++;
    return null;
  }, now);
  assert.equal(reads, 0);
  assert.equal(result, catalog);
  assert.equal(result.spotlights[0].thumbnail, selected.thumbnail);

  const due = Date.parse(selected.thumbnail.refreshDueAt);
  const renewed = await refreshCatalogYoutubeThumbnails(catalog, async () => {
    reads++;
    return normalizeYoutubeThumbnailObservation(target, response, due);
  }, due);
  assert.equal(reads, 1);
  assert.equal(renewed.courses[0].thumbnail.fetchedAt, new Date(due).toISOString());
  assert.equal(renewed.spotlights[0].thumbnail, renewed.courses[0].thumbnail);
});

test("the batch budget protects ready results and stops the queue after the cutoff", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now });
  const input = getLocalHomeCatalog();
  const wait = Promise.withResolvers();
  let calls = 0;
  const pending = refreshCatalogYoutubeThumbnails(input, async (request) => {
    calls++;
    if (request.videoId !== target.videoId) await wait.promise;
    return normalizeYoutubeThumbnailObservation(request, {
      ...response, author_url: request.authorUrl,
      thumbnail_url: `https://i.ytimg.com/vi/${request.videoId}/hqdefault.jpg`,
    }, now);
  }, now);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(calls, 7);
  t.mock.timers.tick(750);
  const result = await Promise.race([pending, new Promise((resolve) => setImmediate(resolve))]);
  assert.ok(result, "a slow provider must not hold the catalog after its deadline");
  const current = result.courses.filter((row) => isCurrentYoutubeThumbnail(row.thumbnail, now));
  assert.equal(current.length, 1);
  assert.equal(current[0].id, course.id);
  const before = JSON.stringify(result);
  wait.resolve();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(JSON.stringify(result), before);
  assert.equal(calls, 7);
});
