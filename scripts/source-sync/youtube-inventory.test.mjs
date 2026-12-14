import assert from "node:assert/strict";
import test from "node:test";
import {
  buildYoutubePersistencePlan,
  parseIsoDuration,
  projectInventoryToReviewCandidates,
} from "./youtube-inventory.mjs";

function completeCollection(overrides = {}) {
  return {
    collectionId: "official-course",
    sourceKey: "youtube:UCEBb1b_L6zDS3xTUrIALZOw",
    sourcePolicyKey: "mit_ocw",
    providerPlaylistId: "PL-COURSE",
    inventoryScope: "api_visible_public_exact_playlist",
    state: "complete_for_endpoint",
    commitEligible: true,
    activationEligible: false,
    snapshotCandidateHash: "a".repeat(64),
    observedAt: "2026-08-11T00:00:00.000Z",
    refreshDueAt: "2026-09-10T00:00:00.000Z",
    blockers: ["human_activation_required"],
    playlist: {
      title: "Introduction to Testing Course",
      description: "Official lecture series",
      publishedAt: "2026-08-01T00:00:00Z",
    },
    memberships: [
      { membershipId: "PLI-1", videoId: "VIDEO-ID-01", position: 0 },
      { membershipId: "PLI-2", videoId: "VIDEO-ID-02", position: 1 },
      { membershipId: "PLI-3", videoId: "VIDEO-ID-03", position: 2 },
    ],
    capabilities: [
      {
        videoId: "VIDEO-ID-01",
        title: "Lecture 1: Foundations",
        duration: "PT1H2M3S",
        publishedAt: "2026-08-01T00:00:00Z",
        availability: "available",
        embedCapability: "embed_candidate",
      },
      {
        videoId: "VIDEO-ID-02",
        apiOmitted: true,
        availability: "unknown",
        embedCapability: "unknown",
      },
      {
        videoId: "VIDEO-ID-03",
        title: "Lecture 3: Practice",
        duration: "PT45M",
        publishedAt: "2026-08-03T00:00:00Z",
        availability: "available",
        embedCapability: "embed_candidate",
      },
    ],
    ...overrides,
  };
}

test("complete endpoint snapshots become held private-review candidates", () => {
  const bundle = projectInventoryToReviewCandidates({
    state: "completed_with_holds",
    generatedAt: "2026-08-11T00:00:00.000Z",
    collections: [completeCollection()],
  });
  const projected = bundle.collections[0];

  assert.equal(projected.persistenceEligible, true);
  assert.equal(projected.candidates.length, 4);
  assert.equal(projected.candidates[0].classification.classification, "course");
  assert.ok(
    projected.candidates.every(
      (candidate) =>
        candidate.reviewState === "pending" &&
        candidate.publicationEligible === false &&
        /^[a-f0-9]{64}$/.test(candidate.payloadHash),
    ),
  );
  assert.equal(bundle.automaticActivation, false);
  assert.equal(bundle.automaticPublication, false);
});

test("real capability durations reach classification before any playlist can suggest a lesson", () => {
  const source = completeCollection();
  source.capabilities[0].duration = "PT2M";
  const { collections: [review] } = projectInventoryToReviewCandidates({
    state: "completed_with_holds", generatedAt: source.observedAt, collections: [source],
  });
  const clip = review.candidates.find(item => item.externalItemId === "VIDEO-ID-01");
  assert.equal(clip.durationSeconds, 120);
  assert.equal(clip.classification.classification, "review_required");
  assert.deepEqual(clip.classification.reasons, ["short-recording"]);
  assert.equal(clip.publicationEligible, false);
  assert.equal(review.candidates.find(item => item.externalItemId === "VIDEO-ID-03").classification.classification, "lecture_series");
});

test("partial inventory emits no candidates and preserves the hold reason", () => {
  const bundle = projectInventoryToReviewCandidates({
    state: "partial",
    generatedAt: "2026-08-11T00:00:00.000Z",
    collections: [
      completeCollection({
        state: "partial",
        commitEligible: false,
        snapshotCandidateHash: null,
        safeReason: "playlist_item_count_changed_or_mismatched",
      }),
    ],
  });

  assert.deepEqual(bundle.collections[0].candidates, []);
  assert.equal(bundle.collections[0].persistenceEligible, false);
  assert.equal(
    bundle.collections[0].holdReason,
    "playlist_item_count_changed_or_mismatched",
  );
});

test("API-omitted videos remain explicit review-required candidates", () => {
  const bundle = projectInventoryToReviewCandidates({
    state: "completed_with_holds",
    generatedAt: "2026-08-11T00:00:00.000Z",
    collections: [completeCollection()],
  });
  const omitted = bundle.collections[0].candidates.find(
    (candidate) => candidate.externalItemId === "VIDEO-ID-02",
  );

  assert.equal(omitted.classification.classification, "review_required");
  assert.equal(omitted.thumbnail, null);
  assert.equal(omitted.publicationEligible, false);
});

test("verified official course authority classifies an ambiguous playlist title without publishing it", () => {
  const bundle = projectInventoryToReviewCandidates({
    state: "completed_with_holds",
    generatedAt: "2026-08-11T00:00:00.000Z",
    collections: [
      completeCollection({
        playlist: { title: "14.12 Economic Applications", description: "" },
        officialAuthority: {
          status: "verified",
          authority: "official_course_page",
          url: "https://example.edu/course",
        },
      }),
    ],
  });
  const playlist = bundle.collections[0].candidates[0];

  assert.equal(playlist.classification.classification, "course");
  assert.equal(playlist.classification.confidence, 0.98);
  assert.equal(playlist.publicationEligible, false);
});

test("ISO 8601 durations normalize to bounded integer seconds", () => {
  assert.equal(parseIsoDuration("PT1H2M3S"), 3723);
  assert.equal(parseIsoDuration("P1DT30M"), 88200);
  assert.equal(parseIsoDuration("invalid"), null);
  assert.equal(parseIsoDuration(null), null);
});

test("complete review projections become normalized persistence payloads", () => {
  const report = {
    state: "completed_with_holds",
    generatedAt: "2026-08-11T00:00:00.000Z",
    requestRegion: "KR",
    collections: [completeCollection()],
  };
  const reviewBundle = projectInventoryToReviewCandidates(report);
  const plan = buildYoutubePersistencePlan(report, reviewBundle);

  assert.equal(plan.persistenceEligible, true);
  assert.equal(plan.payloads.length, 1);
  assert.equal(plan.payloads[0].schemaVersion, 2);
  assert.equal(plan.payloads[0].memberships.length, 3);
  assert.match(
    plan.payloads[0].memberships[0].normalizedPayloadHash,
    /^[a-f0-9]{64}$/,
  );
  assert.equal(plan.payloads[0].activationEligible, false);
  assert.equal(plan.payloads[0].publicationImpact, "none");
  assert.equal(JSON.stringify(plan.payloads[0]).includes("etag"), false);
  assert.equal(JSON.stringify(plan.payloads[0]).includes("privacyStatus"), false);
});

test("one partial collection prevents every persistence payload", () => {
  const report = {
    state: "partial",
    generatedAt: "2026-08-11T00:00:00.000Z",
    requestRegion: "KR",
    collections: [
      completeCollection({
        state: "partial",
        commitEligible: false,
        snapshotCandidateHash: null,
        safeReason: "network_error",
      }),
    ],
  };
  const reviewBundle = projectInventoryToReviewCandidates(report);
  const plan = buildYoutubePersistencePlan(report, reviewBundle);

  assert.equal(plan.persistenceEligible, false);
  assert.deepEqual(plan.payloads, []);
});

test("the same membership hash cannot authorize a stale or mixed review bundle", () => {
  const report = { state: "completed_with_holds", generatedAt: "2026-08-11T00:00:00Z", requestRegion: "KR",
    collections: [completeCollection()] };
  const review = projectInventoryToReviewCandidates(report);
  const revised = structuredClone(report);
  revised.collections[0].officialAuthority = {
    status: "verified", authority: "official_course_page", url: "https://example.edu/other-edition",
  };
  assert.equal(buildYoutubePersistencePlan(revised, review).persistenceEligible, false);
  const bad = structuredClone(review);
  bad.collections[0].candidates[0].publicationEligible = true;
  assert.equal(buildYoutubePersistencePlan(report, bad).persistenceEligible, false);
  review.collections.push(structuredClone(review.collections[0]));
  assert.equal(buildYoutubePersistencePlan(report, review).persistenceEligible, false);
});

test("parent authority-only changes invalidate every video without changing membership snapshots", () => {
  const project = (authority) => {
    const report = {
      state: "completed_with_holds", generatedAt: "2026-08-11T00:00:00Z", requestRegion: "KR",
      collections: [completeCollection({ officialAuthority: authority })],
    };
    const review = projectInventoryToReviewCandidates(report);
    return { candidates: review.collections[0].candidates, payload: buildYoutubePersistencePlan(report, review).payloads[0] };
  };
  const authority = { status: "verified", authority: "official_course_page", url: "https://example.edu/official-course" };
  const before = project(authority);
  for (const changed of [
    { ...authority, status: "unverified" },
    { ...authority, authority: "official_program_page" },
    { ...authority, url: "https://example.edu/other-course" },
  ]) {
    const after = project(changed);
    assert.equal(after.payload.snapshotHash, before.payload.snapshotHash);
    assert.deepEqual(after.payload.memberships, before.payload.memberships);
    after.candidates.forEach((candidate, index) => {
      assert.deepEqual(candidate.officialAuthority, changed);
      assert.notEqual(candidate.payloadHash, before.candidates[index].payloadHash);
    });
  }
});
