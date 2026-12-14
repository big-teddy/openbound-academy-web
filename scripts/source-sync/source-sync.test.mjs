import assert from "node:assert/strict";
import test from "node:test";
import { classifySourceItem } from "./classify-source-item.mjs";
import {
  normalizeYoutubeOEmbed,
  youtubeMetadataPolicy,
} from "./youtube-oembed.mjs";
import {
  hashNormalizedPayload,
  hashSourcePayload,
  reconcileSourceItems,
} from "./reconcile-source-items.mjs";

const mitSource = {
  attribution: "MIT OpenCourseWare",
  allowedAuthorUrls: ["https://www.youtube.com/@mitocw"],
};

test("normalizes an approved YouTube thumbnail with a 30-day refresh boundary", () => {
  const result = normalizeYoutubeOEmbed({
    videoId: "HtSuA80QTyo",
    fetchedAt: "2026-08-11T00:00:00Z",
    source: mitSource,
    response: {
      title: "Lecture 1: Algorithmic Thinking, Peak Finding",
      author_name: "MIT OpenCourseWare",
      author_url: "https://www.youtube.com/@mitocw",
      thumbnail_url: "https://i.ytimg.com/vi/HtSuA80QTyo/hqdefault.jpg",
      thumbnail_width: 480,
      thumbnail_height: 360,
    },
  });

  assert.equal(result.thumbnail.kind, "youtube_original");
  assert.equal(result.thumbnail.refreshDueAt, "2026-09-10T00:00:00.000Z");
  assert.equal(youtubeMetadataPolicy.autoPublish, false);
});

test("rejects a matching video returned by a channel outside the approved source", () => {
  assert.throws(
    () =>
      normalizeYoutubeOEmbed({
        videoId: "HtSuA80QTyo",
        fetchedAt: "2026-08-11T00:00:00Z",
        source: mitSource,
        response: {
          title: "Copied lecture",
          author_name: "Unofficial mirror",
          author_url: "https://www.youtube.com/@unofficial",
          thumbnail_url: "https://i.ytimg.com/vi/HtSuA80QTyo/hqdefault.jpg",
          thumbnail_width: 480,
          thumbnail_height: 360,
        },
      }),
    /not an approved official source/,
  );
});

test("classifies course structures and promotions without making them publishable", () => {
  const course = classifySourceItem({
    itemKind: "playlist",
    title: "CS229 Machine Learning Course",
    totalItems: 20,
  });
  const promotion = classifySourceItem({
    itemKind: "video",
    title: "Campus Tour and Student Life",
  });

  assert.equal(course.classification, "course");
  assert.equal(course.reviewState, "pending");
  assert.equal(course.publicationEligible, false);
  assert.equal(promotion.classification, "promotional");
});

test("reconciliation reports additions, metadata changes and disappearances", () => {
  const before = {
    externalItemId: "video-before",
    itemKind: "video",
    sourceTitle: "Lecture 1",
    sourceUrl: "https://example.edu/lecture-1",
  };
  const removed = {
    externalItemId: "video-removed",
    itemKind: "video",
    sourceTitle: "Lecture 2",
    sourceUrl: "https://example.edu/lecture-2",
  };
  const previous = [before, removed].map((item) => ({
    ...item,
    payloadHash: hashSourcePayload(item),
  }));
  const observed = [
    { ...before, sourceTitle: "Lecture 1 — updated" },
    {
      externalItemId: "video-new",
      itemKind: "video",
      sourceTitle: "Lecture 3",
      sourceUrl: "https://example.edu/lecture-3",
    },
  ];

  const result = reconcileSourceItems(previous, observed);
  assert.deepEqual(
    Object.fromEntries(
      Object.entries(result).map(([key, value]) => [key, value.length]),
    ),
    { added: 1, changed: 1, unchanged: 0, unavailable: 1 },
  );
});

const reviewedItem = {
  externalItemId: "HtSuA80QTyo", externalParentId: "playlist:official",
  itemKind: "video", sourceTitle: "Lecture 1", sourceDescription: "Official lecture",
  sourceUrl: "https://www.youtube.com/watch?v=HtSuA80QTyo",
  publishedAt: "2026-08-01T00:00:00Z", durationSeconds: 120,
  officialAuthority: { status: "verified", authority: "official_course_page", url: "https://example.edu/course" },
  availability: "available", embedCapability: "embed_candidate",
  classification: { classification: "lecture_series", confidence: 0.82, reasons: ["sequenced-video"] },
  thumbnail: { kind: "youtube_original", url: "https://i.ytimg.com/vi/HtSuA80QTyo/hqdefault.jpg", provider: "youtube", sourceId: "HtSuA80QTyo", attribution: "Official university", width: 480, height: 360 },
};

for (const [field, replacements] of Object.entries({
  officialAuthority: [
    { ...reviewedItem.officialAuthority, status: "unverified" },
    { ...reviewedItem.officialAuthority, authority: "official_program_page" },
    { ...reviewedItem.officialAuthority, url: "https://example.edu/other-course" },
  ],
  availability: ["unknown", "unavailable"],
  embedCapability: ["external_only_candidate"],
  classification: [
    { ...reviewedItem.classification, classification: "special_lecture" },
    { ...reviewedItem.classification, confidence: 0.5 },
    { ...reviewedItem.classification, reasons: ["new-review-evidence"] },
  ],
  thumbnail: Object.keys(reviewedItem.thumbnail).map((key) => ({
    ...reviewedItem.thumbnail, [key]: typeof reviewedItem.thumbnail[key] === "number" ? 640 : `${reviewedItem.thumbnail[key]}-changed`,
  })),
  publishedAt: ["2026-08-02T00:00:00Z"],
})) {
  for (const [index, replacement] of replacements.entries()) {
    test(`review payload hash changes for ${field} evidence ${index + 1}`, () => {
      assert.notEqual(hashSourcePayload({ ...reviewedItem, [field]: replacement }), hashSourcePayload(reviewedItem));
    });
  }
}

test("hash canonicalizes key order, null/default evidence and ignores operational review clocks", () => {
  const reordered = Object.fromEntries(Object.entries(reviewedItem).reverse().map(([key, value]) => [
    key, value && typeof value === "object" ? Object.fromEntries(Object.entries(value).reverse()) : value,
  ]));
  assert.equal(hashSourcePayload(reordered), hashSourcePayload(reviewedItem));
  assert.equal(hashSourcePayload({
    ...reviewedItem, observedAt: "later", refreshDueAt: "later", reviewedAt: "later", reviewedBy: "another-reviewer", reviewState: "approved", publicationEligible: true,
    officialAuthority: { ...reviewedItem.officialAuthority, reviewedAt: "later" },
    classification: { ...reviewedItem.classification, reviewState: "approved", publicationEligible: true },
    thumbnail: { ...reviewedItem.thumbnail, fetchedAt: "later", refreshDueAt: "later" },
  }), hashSourcePayload(reviewedItem));
  const { officialAuthority, availability, embedCapability, classification, thumbnail, ...minimal } = reviewedItem;
  void officialAuthority; void availability; void embedCapability; void classification; void thumbnail;
  assert.equal(hashSourcePayload(minimal), hashSourcePayload({
    ...minimal, officialAuthority: null, availability: null, embedCapability: null, classification: null, thumbnail: null,
  }));
  assert.equal(hashSourcePayload(minimal), hashSourcePayload({
    ...minimal, officialAuthority: { status: null, authority: null, url: null }, availability: "available", embedCapability: "unknown",
    classification: { classification: null, confidence: null, reasons: [] }, thumbnail: null,
  }));
});

test("reconciliation hashes its actual availability and disappearance without mutating history", () => {
  const previous = [{ ...reviewedItem, payloadHash: hashSourcePayload(reviewedItem) }];
  const original = JSON.stringify(previous);
  for (const availability of ["unknown", "unavailable_or_restricted", "unlisted_via_exact_playlist"]) {
    const result = reconcileSourceItems(previous, [{ ...reviewedItem, availability }]);
    assert.equal(result.changed[0].availability, availability);
    assert.equal(result.changed[0].payloadHash, hashSourcePayload(result.changed[0]));
  }
  const removed = reconcileSourceItems(previous, []).unavailable[0];
  assert.equal(removed.availability, "unavailable");
  assert.notEqual(removed.payloadHash, previous[0].payloadHash);
  assert.equal(removed.payloadHash, hashSourcePayload(removed));
  assert.equal(JSON.stringify(previous), original);
  const added = reconcileSourceItems([], [{ ...reviewedItem, availability: null }]).added[0];
  assert.equal(added.availability, "available");
  assert.equal(added.payloadHash, hashSourcePayload(added));
});

test("every absent identity field has an explicit canonical null, never undefined text", () => {
  assert.equal(hashSourcePayload({}), hashNormalizedPayload({
    externalItemId: null, externalParentId: null, itemKind: null, sourceTitle: null,
    sourceDescription: "", sourceUrl: null, publishedAt: null, durationSeconds: null,
    officialAuthority: { status: null, authority: null, url: null }, availability: "available", embedCapability: "unknown",
    classification: { label: null, confidence: null, reasons: [] }, thumbnail: null,
  }));
});

test("only missing/null/empty availability and embed evidence receive existing defaults", () => {
  for (const value of [undefined, null, ""]) {
    assert.equal(hashSourcePayload({ ...reviewedItem, availability: value }), hashSourcePayload({ ...reviewedItem, availability: "available" }));
    assert.equal(hashSourcePayload({ ...reviewedItem, embedCapability: value }), hashSourcePayload({ ...reviewedItem, embedCapability: "unknown" }));
  }
  for (const value of [false, 0]) {
    assert.notEqual(hashSourcePayload({ ...reviewedItem, availability: value }), hashSourcePayload({ ...reviewedItem, availability: "available" }));
    assert.notEqual(hashSourcePayload({ ...reviewedItem, embedCapability: value }), hashSourcePayload({ ...reviewedItem, embedCapability: "unknown" }));
    const returned = reconcileSourceItems([], [{ ...reviewedItem, availability: value }]).added[0];
    assert.equal(returned.availability, value);
    assert.equal(returned.payloadHash, hashSourcePayload(returned));
  }
});
