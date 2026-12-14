import assert from "node:assert/strict";
import test from "node:test";
import {
  CatalogChangePublicationError,
  publishReviewedCatalogChange,
  validateReviewedCatalogChange,
} from "./publish-reviewed-change.mjs";

const review = {
  schemaVersion: 1,
  reviewDecision: "approved",
  publicationEligible: true,
  autoPublish: false,
  publicationImpact: "catalog_change_event",
  catalogFeedImpact: "new_updated",
  homeImpact: "none",
  sourceCandidateId: 41,
  sourcePayloadHash: "a".repeat(64),
  learningObjectId: 7,
  courseEditionId: 12,
  lectureId: 88,
  eventType: "new_session",
  title: "Lecture 7",
  summary: "A reviewed lecture was added to the published course sequence.",
  learnerImpact: "Learners can continue with one additional official session.",
  reviewerId: "11111111-1111-4111-8111-111111111111",
  reviewNote: "Official source, playlist membership, and target lecture verified.",
};

test("publishes one explicitly reviewed source payload through the service RPC", async () => {
  const calls = [];
  const result = await publishReviewedCatalogChange({
    review,
    rpc: async (...args) => {
      calls.push(args);
      return {
        data: {
          sourceCandidateId: 41,
          sourcePayloadHash: "a".repeat(64),
          changeEventId: 103,
          eventType: "new_session",
          createdNewEvent: true,
          reviewState: "approved",
          publicationChanged: true,
          catalogFeedChanged: true,
          homeChanged: false,
        },
        error: null,
      };
    },
  });

  assert.equal(calls.length, 1);
  assert.equal(calls[0][0], "publish_reviewed_catalog_change");
  assert.deepEqual(calls[0][1], { request_payload: review });
  assert.equal(result.changeEventId, 103);
  assert.equal(result.createdNewEvent, true);
});

test("accepts an idempotent receipt without claiming a second publication", async () => {
  const result = await publishReviewedCatalogChange({
    review,
    rpc: async () => ({
      data: {
        sourceCandidateId: 41,
        sourcePayloadHash: "a".repeat(64),
        changeEventId: 103,
        eventType: "new_session",
        createdNewEvent: false,
        reviewState: "approved",
        publicationChanged: false,
        catalogFeedChanged: false,
        homeChanged: false,
      },
      error: null,
    }),
  });

  assert.equal(result.createdNewEvent, false);
  assert.equal(result.publicationChanged, false);
});

test("rejects any attempt to turn source monitoring into auto publication", () => {
  assert.throws(
    () => validateReviewedCatalogChange({ ...review, autoPublish: true }),
    (error) =>
      error instanceof CatalogChangePublicationError &&
      error.safeCode === "catalog_change_review_explicit_approval_required",
  );
});

test("requires exact published targets for session and edition events", () => {
  assert.throws(
    () => validateReviewedCatalogChange({ ...review, lectureId: null }),
    /catalog_change_review_session_target_required/,
  );
  assert.throws(
    () =>
      validateReviewedCatalogChange({
        ...review,
        eventType: "new_edition",
        lectureId: 88,
      }),
    /catalog_change_review_edition_target_required/,
  );
});

test("rejects malformed receipts instead of reporting a false publication", async () => {
  await assert.rejects(
    publishReviewedCatalogChange({
      review,
      rpc: async () => ({
        data: {
          sourceCandidateId: 41,
          sourcePayloadHash: "a".repeat(64),
          changeEventId: 103,
          eventType: "new_session",
          createdNewEvent: true,
          reviewState: "approved",
          publicationChanged: false,
          catalogFeedChanged: false,
          homeChanged: false,
        },
        error: null,
      }),
    }),
    /catalog_change_publication_receipt_invalid/,
  );
});

test("preserves an allowlisted reviewer authorization failure for operators", async () => {
  await assert.rejects(
    publishReviewedCatalogChange({
      review,
      rpc: async () => ({
        data: null,
        error: {
          code: "P0001",
          message: "catalog_change_review_reviewer_not_authorized",
        },
      }),
    }),
    (error) =>
      error instanceof CatalogChangePublicationError &&
      error.safeCode === "catalog_change_review_reviewer_not_authorized",
  );
});

test("does not expose arbitrary provider error text", async () => {
  await assert.rejects(
    publishReviewedCatalogChange({
      review,
      rpc: async () => ({
        data: null,
        error: {
          code: "P0001",
          message: "catalog_change_database_secret appeared here",
        },
      }),
    }),
    /catalog_change_publication_rpc_p0001/,
  );
});

test("playlist approval pins the exact observation and cannot downshift to a legacy request", async () => {
  const verified = { ...review, schemaVersion: 2, sourceSnapshotId: 51, sourceRunId: 86, targetRevisionId: 98 };
  const stale = (e) => e.safeCode === "catalog_change_review_observation_changed";
  for (const mix of [
    { ...verified, schemaVersion: 1 },
    { ...verified, sourceRunId: null },
    { ...verified, sourceSnapshotId: "51" },
    { ...verified, sourceSnapshotId: 0 },
    { ...verified, sourceRunId: 1.5 },
    { ...verified, sourceRunId: Number.MAX_SAFE_INTEGER + 1 },
  ]) assert.throws(() => validateReviewedCatalogChange(mix), stale);

  for (const value of [0, null, "11", undefined]) {
    assert.throws(() => validateReviewedCatalogChange({ ...verified, targetRevisionId: value }),
      /catalog_change_review_revision_changed/);
  }
  assert.deepEqual(validateReviewedCatalogChange(verified), verified);
  for (const message of [
    "catalog_change_review_inventory_busy",
    "catalog_change_review_membership_stale",
    "catalog_change_review_observation_changed",
    "catalog_change_review_target_authority_mismatch",
  ]) {
    await assert.rejects(() => publishReviewedCatalogChange({
      review: verified,
      rpc: async (name, { request_payload: sent }) => {
        assert.equal(name, "publish_reviewed_catalog_change");
        assert.deepEqual(sent, verified);
        return { data: null, error: { message: message + " (internal: unrelated details)" } };
      },
    }), (e) => e.safeCode === message && e.message === message);
  }
});
