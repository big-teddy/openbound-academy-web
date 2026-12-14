import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import {
  chooseLearnerPlayback,
  collapseArchiveOnboardingEvents,
  projectCollectionReadiness,
  validateCollection,
  validateReviewedSnapshot,
} from "./contract.mjs";

const fixture = JSON.parse(
  fs.readFileSync(new URL("./fixture.v0.json", import.meta.url), "utf8"),
);
const projections = fixture.collections.map((collection) =>
  projectCollectionReadiness(collection, fixture.defaults),
);

test("PR-01 queue contains exactly the three representative P0 collections", () => {
  assert.deepEqual(
    new Set(fixture.collections.map((collection) => collection.collectionId)),
    new Set([
      "mit-14-12-2025f",
      "yale-econ-252-2011s",
      "stanford-cs336-2026s",
    ]),
  );
});

test("PR-02 every collection has exact official Course-page authority", () => {
  for (const collection of fixture.collections) {
    assert.equal(validateCollection(collection), true);
    assert.equal(collection.officialAuthority.status, "verified");
    assert.equal(collection.officialAuthority.authority, "official_course_page");
  }
});

test("PR-03 public UI item counts remain advisory rather than API-verified", () => {
  for (const collection of fixture.collections) {
    assert.equal(collection.inventoryExpectation.evidenceMode, "public_ui_advisory");
    assert.equal(collection.inventoryExpectation.apiVisibleCountVerified, false);
  }
});

test("PR-04 all three Data API collection syncs remain not-run", () => {
  for (const collection of fixture.collections) {
    assert.equal(collection.sync.status, "not_run");
    assert.equal(collection.sync.reason, "youtube_data_api_credential_missing");
    assert.equal(collection.sync.committedSnapshotHash, null);
  }
});

test("PR-05 zero item capability is misrepresented as verified", () => {
  for (const collection of fixture.collections) {
    assert.equal(collection.capabilityCoverage.verifiedItems, 0);
    assert.equal(
      collection.capabilityCoverage.unknownItems,
      collection.capabilityCoverage.expectedItems,
    );
    assert.equal(collection.capabilityCoverage.ageRegionReviewedItems, 0);
  }
});

test("PR-06 capability terminal states must cover the whole expected collection", () => {
  const invalid = structuredClone(fixture.collections[0]);
  invalid.capabilityCoverage.unknownItems -= 1;
  assert.throws(
    () => validateCollection(invalid),
    /capability_coverage_count_mismatch/,
  );
});

test("PR-07 MIT and Yale family evidence does not remove item-credit review", () => {
  for (const collection of fixture.collections.slice(0, 2)) {
    assert.equal(
      collection.rightsReview.familyEvidenceStatus,
      "provisional_verified_with_item_exceptions",
    );
    assert.equal(collection.rightsReview.itemCreditsRequired, true);
    assert.equal(collection.rightsReview.itemCreditsReviewed, 0);
  }
});

test("PR-08 Stanford Online does not inherit the Stanford SEE family license", () => {
  const stanford = fixture.collections.find(
    (collection) => collection.collectionId === "stanford-cs336-2026s",
  );
  assert.equal(stanford.sourcePolicyKey, "stanford_online");
  assert.equal(
    stanford.rightsReview.familyEvidenceStatus,
    "no_open_program_license_verified",
  );
  assert.notEqual(stanford.sourcePolicyKey, "stanford_see");
});

test("PR-09 every readiness decision is collection-scoped and source-wide approval stays false", () => {
  for (const projection of projections) {
    assert.equal(projection.decisionScope, "collection");
    assert.equal(projection.sourceWideApproval, false);
  }
});

test("PR-10 official authority alone advances only to review, not monitoring", () => {
  for (const projection of projections) {
    assert.equal(projection.officialAuthorityReady, true);
    assert.equal(projection.monitoringEligibility, "held");
    assert.deepEqual(new Set(projection.blockers), new Set([
      "complete_committed_snapshot_required",
      "item_capability_coverage_incomplete",
      "item_rights_review_incomplete",
    ]));
  }
});

test("PR-11 monitoring, Catalog and Home all remain off", () => {
  for (const projection of projections) {
    assert.equal(projection.monitoring, "off");
    assert.equal(projection.catalog, "unpublished");
    assert.equal(projection.home, "ineligible");
    assert.equal(projection.autoPublish, false);
  }
});

test("PR-12 rehost, transcript, artwork and logo defaults remain conservative", () => {
  for (const projection of projections) {
    assert.equal(projection.mediaRehost, "denied");
    assert.equal(projection.transcriptReuse, "hold");
    assert.equal(projection.artworkReuse, "hold");
    assert.equal(projection.logoUse, "denied");
  }
});

test("PR-13 verified embed requires availability, capability and rights", () => {
  assert.equal(
    chooseLearnerPlayback({
      availability: "available",
      embeddable: true,
      embedRightsApproved: true,
      externalWatchVerified: true,
    }),
    "provider_embed",
  );
});

test("PR-14 external link fallback requires current watch verification", () => {
  assert.equal(
    chooseLearnerPlayback({
      availability: "available",
      embeddable: false,
      embedRightsApproved: false,
      externalWatchVerified: true,
    }),
    "official_watch_link",
  );
  assert.equal(
    chooseLearnerPlayback({
      availability: "available",
      embeddable: false,
      embedRightsApproved: false,
      externalWatchVerified: false,
    }),
    "unavailable_preserve_state",
  );
});

test("PR-15 private, deleted, region- or age-blocked items never get a blind link fallback", () => {
  for (const availability of ["private", "deleted", "region_blocked", "age_blocked"]) {
    assert.equal(
      chooseLearnerPlayback({
        availability,
        embeddable: false,
        embedRightsApproved: false,
        externalWatchVerified: true,
      }),
      "unavailable_preserve_state",
    );
  }
});

test("PR-16 changed-since-review blocks collection approval", () => {
  assert.deepEqual(
    validateReviewedSnapshot({
      reviewedSnapshotHash: "reviewed",
      currentSnapshotHash: "changed",
    }),
    { decision: "blocked", reason: "changed_since_review" },
  );
});

test("PR-17 a matching reviewed snapshot may continue without implying publication", () => {
  assert.deepEqual(
    validateReviewedSnapshot({
      reviewedSnapshotHash: "same",
      currentSnapshotHash: "same",
    }),
    { decision: "may_continue", reason: "snapshot_match" },
  );
});

test("PR-18 archive onboarding collapses to one non-push event per collection", () => {
  const events = collapseArchiveOnboardingEvents(fixture.collections);
  assert.equal(events.length, 3);
  assert.equal(new Set(events.map((event) => event.eventKey)).size, 3);
  for (const event of events) {
    assert.equal(event.label, "New to Openbound");
    assert.equal(event.itemEventCount, 0);
    assert.equal(event.pushEligible, false);
    assert.equal(event.homeNewReleaseEligible, false);
  }
});

test("PR-19 235 archive items collapse to eight idempotent Course-level events", () => {
  const itemCounts = [25, 23, 18, 32, 41, 36, 29, 31];
  assert.equal(itemCounts.reduce((sum, count) => sum + count, 0), 235);
  const collections = itemCounts.map((itemCount, index) => ({
    collectionId: `archive-course-${index + 1}`,
    itemCount,
  }));
  const first = collapseArchiveOnboardingEvents(collections);
  const existingKeys = new Set(first.map((event) => event.eventKey));
  const retry = collapseArchiveOnboardingEvents(collections, existingKeys);

  assert.equal(first.length, 8);
  assert.equal(retry.length, 0);
  assert.ok(first.every((event) => event.pushEligible === false));
  assert.ok(first.every((event) => event.itemEventCount === 0));
});
