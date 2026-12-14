import assert from "node:assert/strict";
import { getLocalQaCatalog } from "../src/data/local-qa-catalog.ts";
import { firstSixOxfordRows, oxford2018Id } from "./fixtures/oxford-2018-inventory.mjs";
import test from "node:test";
import { courses, getLocalHomeCatalog, spotlights } from "../src/data/catalog.ts";
import { hasFullCatalogPlayback } from "../src/data/catalog-navigation.ts";
import { resolveCourseThumbnail } from "../src/data/catalog-thumbnail-policy.ts";
import { getCourseTitlePresentation } from "../src/data/course-localization.ts";
import { getCourseStudyFacts } from "../src/data/course-study-facts.ts";
import { getHomeSpotlightDeck } from "../src/data/home-spotlight.ts";
import { getNewContentEntries } from "../src/data/new-content.ts";
import { getVerifiedStarterTranscript } from "../src/data/starter-media-evidence.ts";
import { isCurrentYoutubeThumbnail } from "../src/data/youtube-thumbnail-refresh.ts";

const local = getLocalQaCatalog();

// Captured in the same order from the corresponding university session
// listings; pin identities independently of the rendering fixture.
const expected = [
  {
    id: "mit-6-100l",
    source: "https://ocw.mit.edu",
    subject: "컴퓨터과학",
    count: 26,
    videoIds: "xAcTmDO6NTI UdEX0E9lIQM lzYrMcI92kw fWNZAw5Bmco OF2sr5e7PrY PJ_5VNvJGtA Qf6OVR8MLnU 0fEJFRKJN4U h5abkZ_Ch6c Z4bm7xzYpKM hpsp-LQurco AZBxs3OvFrY qT3_7FMuv-U lTgLOuaQsvk Bbyp4VRbmyY 2XxGplWqXVQ tsMrUdynbQQ gLnCmUkgUQk rgM7Z9BNm1s -wyc5FwzkcM lvp4NfED6K4 RJhoT5PEf_0 loX34ct0hxs R8Rw9mIa7JQ Jov7G7IpuLo 4H0GXzQ41t0",
  },
  {
    id: "yale-evst-255",
    source: "https://oyc.yale.edu",
    subject: "환경·정책",
    count: 24,
    videoIds: "3DyRdQ_Nih0 R8BG-MJErSM CRuZa_kJlew iUaJB7z2yJ0 xm6xTAbMXck zKS3Ul-kuaw FMlxKKtd3zE LqcN3bk54mc gSrHJKUYNxo kRDLZQiZz0E 22VZxGnAnKk XswiS8KN7dw q4AJ5McDhIE lIeWf8Oki2A CTMDkjd2u9c tJz7UEMvrBc 8mObWsofBXY Jpxa_41hiX0 Q5VGZL3xqDI VQJPzq8aLvU nMF2Sd0rS4w wpDodpl8se4 wT_q2YACfwI fvbHwDujydM",
  },
];

test("ordinary fallback and the default fixture never expose the local content pilot", () => {
  const fallback = getLocalHomeCatalog();
  const pilotIds = new Set(expected.map(({ id }) => id));
  assert.equal(fallback.source, "local-fixture");
  assert.deepEqual(fallback.courses, courses);
  assert.deepEqual(fallback.spotlights, spotlights);
  assert.equal(fallback.courses.some(({ id }) => pilotIds.has(id)), false);
  assert.equal(fallback.changeEvents.some(({ courseId }) => pilotIds.has(courseId)), false);
  assert.equal(fallback.courses.find(({ id }) => id === "yale-psyc-110").syllabus.length, 6);
});

for (const reviewed of expected) {
  test(`${reviewed.id} is a complete local-only course in official order`, () => {
    assert.equal(local.source, "local-fixture");
    const course = local.courses.find(({ id }) => id === reviewed.id);
    assert.ok(course);
    assert.equal(courses.some(({ id }) => id === reviewed.id), false, "not in the reviewed live projection");
    assert.equal(course.academicStage, "undergraduate");
    assert.equal(course.normalizedLevel, "introductory");
    assert.equal(course.catalogFormat, "course");
    assert.equal(course.subject, reviewed.subject);
    assert.equal(course.lessons, reviewed.count);
    assert.ok(hasFullCatalogPlayback(course));
    assert.deepEqual(course.syllabus.map((lesson) => lesson.playback.videoId), reviewed.videoIds.split(" "));
    assert.ok(course.syllabus.every((lesson, index) =>
      lesson.id === `lecture-${index + 1}` && lesson.availability === "official-source" &&
      lesson.playback.kind === "youtube" && new URL(lesson.playback.sourceUrl).origin === reviewed.source));
    assert.equal(course.thumbnail.kind, "youtube-original");
    assert.equal(course.thumbnail.sourceId, course.syllabus[0].playback.videoId);
    const fresh = Date.parse(course.thumbnail.fetchedAt) + 1;
    assert.ok(isCurrentYoutubeThumbnail(course.thumbnail, fresh));
    assert.equal(resolveCourseThumbnail(course, fresh), course.thumbnail);
    const expired = resolveCourseThumbnail(course, Date.parse(course.thumbnail.refreshDueAt));
    assert.equal(expired.kind, "editorial");
    assert.notEqual(expired.url, course.thumbnail.url);
    assert.equal(course.image, course.thumbnail.url);
    assert.equal(getCourseTitlePresentation(course).translated, true);
    const [event, extra] = local.changeEvents.filter(({ courseId }) => courseId === reviewed.id);
    assert.ok(event && !extra);
    assert.equal(event.eventType, "new_to_openbound");
    assert.equal(event.sourcePublishedAt, null);
    assert.equal(event.occurredAt.slice(0, 10), "2026-11-23");
  });

  test(`${reviewed.id} exposes reviewed audio, non-ASR captions and a distinct official transcript for each video`, () => {
    const course = local.courses.find(({ id }) => id === reviewed.id);
    assert.equal(getCourseStudyFacts(course).audioLabel, "영어 음성");
    assert.equal(getCourseStudyFacts(course).captionsLabel, "영어 자막 확인");
    const transcripts = course.syllabus.map((lesson, index) => {
      const [resource] = lesson.resources;
      const url = new URL(resource.officialUrl);
      assert.equal(url.origin, reviewed.source);
      assert.equal(resource.title, "공식 영어 대본");
      assert.equal(resource.scope, "lecture");
      assert.notEqual(resource.officialUrl, lesson.playback.watchUrl);
      if (reviewed.id === "yale-evst-255") {
        assert.equal(url.pathname, `/environmental-studies/evst-255/lecture-${index + 1}`);
        assert.equal(url.hash, "#transcript-top");
      } else {
        assert.match(url.pathname, /_transcript\.pdf$/);
        assert.equal(resource.fileType, "PDF");
      }
      return resource.officialUrl;
    });
    assert.equal(new Set(transcripts).size, reviewed.count);
    assert.equal(course.resources.filter(({ resourceType }) => resourceType === "transcript").length, 1);

    const [first, ...rest] = course.syllabus;
    const replacement = { ...first, playback: { ...first.playback, videoId: "qaOther0001" } };
    assert.equal(getVerifiedStarterTranscript(replacement.playback.videoId), null);
    const after = getCourseStudyFacts({ ...course, syllabus: [replacement, ...rest] });
    assert.equal(after.audioLabel, "영어 음성 일부 확인");
    assert.equal(after.captionsLabel, `영어 자막 ${reviewed.count - 1}/${reviewed.count}개 영상 확인`);
  });
}

test("the opt-in Home and New use the verified starter additions without treating them as new uploads", () => {
  const ids = expected.map(({ id }) => id);
  assert.deepEqual(getHomeSpotlightDeck(local).map(({ id }) => id), [...ids, oxford2018Id]);
  const earlier = { ...local, courses: firstSixOxfordRows(local.courses) };
  assert.deepEqual(getHomeSpotlightDeck(earlier).slice(0, 2).map(({ id }) => id), ids);
  const entries = getNewContentEntries(local).slice(0, 2);
  assert.deepEqual(entries.map(({ course }) => course.id), ids);
  assert.deepEqual(getNewContentEntries(earlier).map(({ event }) => event.id),
    getNewContentEntries(local).map(({ event }) => event.id), "finishing the Oxford inventory does not invent an upload event");
  assert.ok(entries.every(({ event }) => event.eventType === "new_to_openbound" && event.sourcePublishedAt === null));
});

test("PSYC 110 preserves existing identifiers and the required external lecture 18", () => {
  const id = "yale-psyc-110";
  const published = courses.find((course) => course.id === id);
  const course = local.courses.find((course) => course.id === id);
  assert.ok(published && course);
  assert.equal(published.syllabus.length, 6);
  assert.deepEqual(course.syllabus.slice(0, 6), published.syllabus);
  assert.equal(spotlights.find((spotlight) => spotlight.id === id).syllabus.length, 6);
  assert.deepEqual(local.spotlights.find((spotlight) => spotlight.id === id).syllabus, course.syllabus);
  assert.equal(course.syllabus.length, 20);
  assert.deepEqual(course.syllabus.map((lesson, index) => {
    assert.equal(lesson.id, `lecture-${index + 1}`);
    return lesson.playback.videoId || null;
  }), "P3FKHH2RzjI vg01Q1BI4WM 7emS3ye3cVU rCKK6r15fro eznq75eBy2o Uf9tlbMckS0 DmWrOUK2zgA Yuwqr5o58Z0 kZoBgX8rScg AMsQfgV07vU 8UySWKNjw5Y i5IrSEIPdwk piDznzrNymE RCNgknc7Qv8 xpmESnTeZP8 jsrB5m3mL-A S6OfFaBWtx4 rW79ZwDPKsY 4wtl3q87Rn8 7dep9KPWp3g".split(" ").map((videoId, index) => index === 17 ? null : videoId));

  const restricted = course.syllabus[17];
  assert.equal(restricted.availability, "official-source");
  assert.notEqual(restricted.optional, true);
  assert.deepEqual(restricted.playback, {
    kind: "external",
    reason: "age-restricted",
    sourceUrl: "https://oyc.yale.edu/psychology/psyc-110/lecture-18",
    providerLabel: "Open Yale Courses",
    verifiedAt: "2026-11-23",
  });
  assert.equal(getCourseStudyFacts(course).coverageLabel, "일부 연결 · 19/20회차");
  assert.equal(getCourseStudyFacts(published).captionsLabel, "영어 자막 확인");
  assert.equal(getCourseStudyFacts(course).captionsLabel, "영어 자막 6/19개 영상 확인");
  assert.equal(hasFullCatalogPlayback(course), false);
});
