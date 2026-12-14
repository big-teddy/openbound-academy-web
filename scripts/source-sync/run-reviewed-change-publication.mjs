import { readFile } from "node:fs/promises";
import { parseArgs } from "node:util";
import { checkedWriteRpc } from "./write-preflight.mjs";
import {
  publishReviewedCatalogChange,
  validateReviewedCatalogChange,
} from "./publish-reviewed-change.mjs";

const { values } = parseArgs({
  options: {
    "expect-project": { type: "string" },
    input: { type: "string" },
    commit: { type: "boolean", default: false },
    summary: { type: "boolean", default: false },
  },
  strict: true,
});

if (!values.input) {
  throw new Error("catalog_change_review_input_required");
}

const review = validateReviewedCatalogChange(
  JSON.parse(await readFile(values.input, "utf8")),
);
let receipt = null;

if (values.commit) {
  // A v1 request could be accepted by a legacy DB with no observation guard.
  // Keep old reviews readable, but do not send unbound requests for a write.
  if (review.schemaVersion !== 2) throw new Error("catalog_change_review_legacy_read_only");
  const rpc = checkedWriteRpc({
    env: process.env,
    action: "announcement",
    expectedProject: values["expect-project"],
  });
  receipt = await publishReviewedCatalogChange({ review, rpc });
}

const output = {
  reviewValidated: true,
  inventoryObservationPinned: review.schemaVersion === 2,
  liveEvidenceChecked: receipt?.createdNewEvent === true,
  publicationRequested: values.commit,
  schemaVersion: review.schemaVersion,
  sourceSnapshotId: review.sourceSnapshotId ?? null,
  sourceRunId: review.sourceRunId ?? null,
  targetRevisionId: review.targetRevisionId ?? null,
  sourceCandidateId: review.sourceCandidateId,
  sourcePayloadHash: review.sourcePayloadHash,
  learningObjectId: review.learningObjectId,
  eventType: review.eventType,
  createdNewEvent: receipt?.createdNewEvent ?? false,
  changeEventId: receipt?.changeEventId ?? null,
  publicationChanged: receipt?.publicationChanged ?? false,
  catalogFeedChanged: receipt?.catalogFeedChanged ?? false,
  homeChanged: receipt?.homeChanged ?? false,
  autoPublish: false,
};

console.log(JSON.stringify(values.summary ? output : { output, review }, null, 2));
