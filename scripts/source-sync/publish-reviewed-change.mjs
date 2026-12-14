const EVENT_TYPES = new Set([
  "new_learning_object",
  "new_to_openbound",
  "new_edition",
  "new_session",
  "major_update",
]);

const SAFE_RPC_ERROR_MESSAGES = new Set([
  "catalog_change_event_edition_not_published",
  "catalog_change_event_edition_scope_invalid",
  "catalog_change_event_edition_target_required",
  "catalog_change_event_lecture_not_published",
  "catalog_change_event_lecture_scope_invalid",
  "catalog_change_event_object_not_published",
  "catalog_change_event_object_target_required",
  "catalog_change_event_session_edition_not_current",
  "catalog_change_event_session_target_required",
  "catalog_change_event_source_time_required",
  "catalog_change_review_candidate_not_found",
  "catalog_change_review_observation_changed",
  "catalog_change_review_membership_stale",
  "catalog_change_review_inventory_busy",
  "catalog_change_review_target_authority_mismatch",
  "catalog_change_review_candidate_not_publishable",
  "catalog_change_review_candidate_stale",
  "catalog_change_review_candidate_version_changed",
  "catalog_change_review_copy_invalid",
  "catalog_change_review_edition_candidate_invalid",
  "catalog_change_review_edition_invalid",
  "catalog_change_review_edition_not_published",
  "catalog_change_review_edition_target_required",
  "catalog_change_review_event_type_invalid",
  "catalog_change_review_explicit_approval_required",
  "catalog_change_review_idempotency_conflict",
  "catalog_change_review_lecture_invalid",
  "catalog_change_review_lecture_source_mismatch",
  "catalog_change_review_revision_changed",
  "catalog_change_review_lecture_not_published",
  "catalog_change_review_object_target_required",
  "catalog_change_review_payload_hash_invalid",
  "catalog_change_review_payload_required",
  "catalog_change_review_reviewer_invalid",
  "catalog_change_review_reviewer_not_authorized",
  "catalog_change_review_schema_version_unsupported",
  "catalog_change_review_session_candidate_invalid",
  "catalog_change_review_session_edition_not_current",
  "catalog_change_review_session_target_required",
  "catalog_change_review_source_authority_mismatch",
  "catalog_change_review_source_time_invalid",
  "catalog_change_review_source_time_required",
  "catalog_change_review_target_invalid",
]);

export class CatalogChangePublicationError extends Error {
  constructor(safeCode) {
    super(safeCode);
    this.name = "CatalogChangePublicationError";
    this.safeCode = safeCode;
  }
}

export function validateReviewedCatalogChange(review) {
  if (
    !review ||
    typeof review !== "object" ||
    ![1, 2].includes(review.schemaVersion) ||
    review.reviewDecision !== "approved" ||
    review.publicationEligible !== true ||
    review.autoPublish !== false ||
    review.publicationImpact !== "catalog_change_event" ||
    review.catalogFeedImpact !== "new_updated" ||
    review.homeImpact !== "none"
  ) {
    throw new CatalogChangePublicationError(
      "catalog_change_review_explicit_approval_required",
    );
  }

  if (
    !isPositiveInteger(review.sourceCandidateId) ||
    !isPositiveInteger(review.learningObjectId) ||
    !/^[a-f0-9]{64}$/.test(String(review.sourcePayloadHash ?? "")) ||
    !EVENT_TYPES.has(review.eventType)
  ) {
    throw new CatalogChangePublicationError(
      "catalog_change_review_identity_invalid",
    );
  }

  // Manual legacy records may not have a playlist. The DB, not the client,
  // decides whether the candidate requires a pinned observation.
  const validObservation = review.schemaVersion === 2
    ? isPositiveInteger(review.sourceSnapshotId) && isPositiveInteger(review.sourceRunId)
    : !Object.hasOwn(review, "sourceSnapshotId") && !Object.hasOwn(review, "sourceRunId");
  if (!validObservation) {
    throw new CatalogChangePublicationError("catalog_change_review_observation_changed");
  }

  const editionId = review.courseEditionId ?? null;
  const lectureId = review.lectureId ?? null;
  if (editionId !== null && !isPositiveInteger(editionId)) {
    throw new CatalogChangePublicationError(
      "catalog_change_review_edition_invalid",
    );
  }
  if (lectureId !== null && !isPositiveInteger(lectureId)) {
    throw new CatalogChangePublicationError(
      "catalog_change_review_lecture_invalid",
    );
  }
  if (review.schemaVersion === 2 && editionId !== null
    ? !isPositiveInteger(review.targetRevisionId)
    : Object.hasOwn(review, "targetRevisionId")) {
    throw new CatalogChangePublicationError("catalog_change_review_revision_changed");
  }
  if (
    review.eventType === "new_session" &&
    (editionId === null || lectureId === null)
  ) {
    throw new CatalogChangePublicationError(
      "catalog_change_review_session_target_required",
    );
  }
  if (
    review.eventType === "new_edition" &&
    (editionId === null || lectureId !== null)
  ) {
    throw new CatalogChangePublicationError(
      "catalog_change_review_edition_target_required",
    );
  }
  if (
    ["new_learning_object", "new_to_openbound"].includes(review.eventType) &&
    (editionId !== null || lectureId !== null)
  ) {
    throw new CatalogChangePublicationError(
      "catalog_change_review_object_target_required",
    );
  }

  if (
    !isUuid(review.reviewerId) ||
    !isBoundedText(review.title, 1, 160) ||
    !isBoundedText(review.summary, 1, 500) ||
    !isBoundedText(review.learnerImpact, 1, 500) ||
    !isBoundedText(review.reviewNote, 8, 1000)
  ) {
    throw new CatalogChangePublicationError(
      "catalog_change_review_copy_or_reviewer_invalid",
    );
  }

  return {
    ...review,
    courseEditionId: editionId,
    lectureId,
    title: review.title.trim(),
    summary: review.summary.trim(),
    learnerImpact: review.learnerImpact.trim(),
    reviewNote: review.reviewNote.trim(),
  };
}

export async function publishReviewedCatalogChange({ review, rpc }) {
  const validatedReview = validateReviewedCatalogChange(review);
  if (typeof rpc !== "function") {
    throw new CatalogChangePublicationError(
      "catalog_change_publication_rpc_unavailable",
    );
  }

  const { data, error } = await rpc("publish_reviewed_catalog_change", {
    request_payload: validatedReview,
  });
  if (error) {
    throw new CatalogChangePublicationError(normalizeRpcError(error));
  }
  if (!isPublicationReceipt(data, validatedReview)) {
    throw new CatalogChangePublicationError(
      "catalog_change_publication_receipt_invalid",
    );
  }
  return data;
}

function isPublicationReceipt(value, review) {
  return (
    value &&
    typeof value === "object" &&
    value.sourceCandidateId === review.sourceCandidateId &&
    value.sourcePayloadHash === review.sourcePayloadHash &&
    Number.isInteger(value.changeEventId) &&
    value.changeEventId > 0 &&
    value.eventType === review.eventType &&
    typeof value.createdNewEvent === "boolean" &&
    value.reviewState === "approved" &&
    typeof value.publicationChanged === "boolean" &&
    typeof value.catalogFeedChanged === "boolean" &&
    typeof value.homeChanged === "boolean" &&
    (value.createdNewEvent
      ? value.publicationChanged === true &&
        value.catalogFeedChanged === true &&
        value.homeChanged === false
      : value.publicationChanged === false &&
        value.catalogFeedChanged === false &&
        value.homeChanged === false)
  );
}

function isPositiveInteger(value) {
  return Number.isSafeInteger(value) && value > 0;
}

function isBoundedText(value, minimum, maximum) {
  if (typeof value !== "string") return false;
  const length = value.trim().length;
  return length >= minimum && length <= maximum;
}

function isUuid(value) {
  return (
    typeof value === "string" &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
      value,
    )
  );
}

function normalizeRpcError(error) {
  const message = typeof error?.message === "string" ? error.message : "";
  const safeMessage = message.match(/catalog_change_[a-z_]+/)?.[0];
  if (safeMessage && SAFE_RPC_ERROR_MESSAGES.has(safeMessage)) {
    return safeMessage;
  }

  return typeof error?.code === "string" && /^[A-Z0-9]{5}$/.test(error.code)
    ? `catalog_change_publication_rpc_${error.code.toLowerCase()}`
    : "catalog_change_publication_rpc_failed";
}
