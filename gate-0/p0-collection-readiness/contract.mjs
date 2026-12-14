function requiredString(value, field) {
  if (typeof value !== "string" || value.trim() === "") {
    throw new Error(`invalid_${field}`);
  }
  return value.trim();
}

function requiredUrl(value, field) {
  const url = new URL(requiredString(value, field));
  if (url.protocol !== "https:") throw new Error(`invalid_${field}`);
  return url.toString();
}

export function validateCollection(collection) {
  requiredString(collection.collectionId, "collection_id");
  requiredString(collection.sourceKey, "source_key");
  requiredString(collection.sourcePolicyKey, "source_policy_key");
  requiredString(collection.providerPlaylistId, "provider_playlist_id");
  if (
    collection.officialAuthority?.status !== "verified" ||
    collection.officialAuthority?.authority !== "official_course_page"
  ) {
    throw new Error("official_course_authority_required");
  }
  requiredUrl(collection.officialAuthority.url, "official_authority_url");
  if (
    !Number.isInteger(collection.inventoryExpectation?.itemCount) ||
    collection.inventoryExpectation.itemCount < 1
  ) {
    throw new Error("invalid_expected_item_count");
  }
  if (collection.inventoryExpectation.apiVisibleCountVerified !== false) {
    throw new Error("fixture_may_not_claim_api_count_verification");
  }
  if (
    collection.sync?.status === "not_run" &&
    !collection.sync?.reason
  ) {
    throw new Error("not_run_sync_requires_reason");
  }

  const coverage = collection.capabilityCoverage;
  const terminalCoverage =
    coverage.embeddableItems +
    coverage.externalOnlyItems +
    coverage.unavailableItems +
    coverage.unknownItems;
  if (terminalCoverage !== coverage.expectedItems) {
    throw new Error("capability_coverage_count_mismatch");
  }
  if (coverage.expectedItems !== collection.inventoryExpectation.itemCount) {
    throw new Error("inventory_capability_expectation_mismatch");
  }
  if (coverage.verifiedItems > coverage.expectedItems) {
    throw new Error("verified_capability_overflow");
  }
  if (collection.rightsReview.itemCreditsReviewed > coverage.expectedItems) {
    throw new Error("rights_review_overflow");
  }
  return true;
}

export function projectCollectionReadiness(collection, defaults) {
  validateCollection(collection);
  const expected = collection.capabilityCoverage.expectedItems;
  const syncReady =
    collection.sync.status === "complete_for_endpoint" &&
    Boolean(collection.sync.committedSnapshotHash);
  const capabilityReady =
    collection.capabilityCoverage.verifiedItems === expected &&
    collection.capabilityCoverage.unknownItems === 0 &&
    collection.capabilityCoverage.ageRegionReviewedItems === expected;
  const rightsReady =
    collection.rightsReview.decision === "passed" &&
    collection.rightsReview.itemCreditsReviewed === expected;
  const blockers = [];
  if (!syncReady) blockers.push("complete_committed_snapshot_required");
  if (!capabilityReady) blockers.push("item_capability_coverage_incomplete");
  if (!rightsReady) blockers.push("item_rights_review_incomplete");

  return {
    collectionId: collection.collectionId,
    decisionScope: "collection",
    sourceWideApproval: false,
    officialAuthorityReady: true,
    syncReady,
    capabilityReady,
    rightsReady,
    monitoringEligibility: blockers.length === 0 ? "eligible" : "held",
    blockers,
    monitoring: defaults.monitoring,
    catalog: defaults.catalog,
    home: defaults.home,
    autoPublish: defaults.autoPublish,
    mediaRehost: defaults.mediaRehost,
    transcriptReuse: defaults.transcriptReuse,
    artworkReuse: defaults.artworkReuse,
    logoUse: defaults.logoUse,
  };
}

export function chooseLearnerPlayback({
  availability,
  embeddable,
  embedRightsApproved,
  externalWatchVerified,
}) {
  if (["private", "deleted", "region_blocked", "age_blocked"].includes(availability)) {
    return "unavailable_preserve_state";
  }
  if (availability !== "available") return "unknown_no_player";
  if (embeddable === true && embedRightsApproved === true) return "provider_embed";
  if (externalWatchVerified === true) return "official_watch_link";
  return "unavailable_preserve_state";
}

export function validateReviewedSnapshot({ reviewedSnapshotHash, currentSnapshotHash }) {
  requiredString(reviewedSnapshotHash, "reviewed_snapshot_hash");
  requiredString(currentSnapshotHash, "current_snapshot_hash");
  if (reviewedSnapshotHash !== currentSnapshotHash) {
    return { decision: "blocked", reason: "changed_since_review" };
  }
  return { decision: "may_continue", reason: "snapshot_match" };
}

export function collapseArchiveOnboardingEvents(
  collections,
  existingEventKeys = new Set(),
) {
  if (!(existingEventKeys instanceof Set)) {
    throw new Error("invalid_existing_event_keys");
  }
  const seenCollectionIds = new Set();
  const events = [];
  for (const collection of collections) {
    const collectionId = requiredString(
      collection.collectionId,
      "archive_collection_id",
    );
    if (seenCollectionIds.has(collectionId)) continue;
    seenCollectionIds.add(collectionId);
    const eventKey = `new_to_openbound:${collectionId}`;
    if (existingEventKeys.has(eventKey)) continue;
    events.push({
      eventKey,
      learningObjectId: collectionId,
      label: "New to Openbound",
      itemEventCount: 0,
      pushEligible: false,
      homeNewReleaseEligible: false,
    });
  }
  return events;
}
