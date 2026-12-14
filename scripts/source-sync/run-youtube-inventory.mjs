import { summarizeInventoryCandidates } from "./inventory-summary.mjs";
import { parseArgs } from "node:util";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import {
  inspectYoutubeCollections,
  projectInventoryToReviewCandidates,
} from "./youtube-inventory.mjs";

const { values } = parseArgs({
  options: {
    region: { type: "string", default: "KR" },
    summary: { type: "boolean", default: false },
    fixture: {
      type: "string",
      default: "gate-0/p0-collection-readiness/fixture.v0.json",
    },
  },
  strict: true,
});

const fixture = JSON.parse(
  await readFile(resolve(process.cwd(), values.fixture), "utf8"),
);

const report = await inspectYoutubeCollections({
  collections: fixture.collections,
  apiKey: process.env.YOUTUBE_API_KEY,
  requestRegion: values.region,
});
const reviewBundle = projectInventoryToReviewCandidates(report);

if (values.summary) {
  const persistentCollections = reviewBundle.collections.filter(
    (collection) => collection.persistenceEligible,
  );
  const observations = summarizeInventoryCandidates(persistentCollections);
  console.log(
    JSON.stringify(
      {
        state: report.state,
        generatedAt: report.generatedAt,
        requestRegion: report.requestRegion,
        summary: report.summary ?? null,
        collectionsReadyForPrivateReview: persistentCollections.length,
        observations,
        collections: reviewBundle.collections.map((collection) => ({
          collectionId: collection.collectionId,
          membershipCount: collection.membershipCount ?? 0,
          snapshotCandidateHash: collection.snapshotCandidateHash,
          persistenceEligible: collection.persistenceEligible,
          candidateObservations: collection.candidates.length,
          holdReason: collection.holdReason ?? null,
        })),
        automaticActivation: reviewBundle.automaticActivation,
        automaticPublication: reviewBundle.automaticPublication,
        secretsRecorded: report.secretsRecorded,
        rawResponsesStored: report.rawResponsesStored,
      },
      null,
      2,
    ),
  );
} else {
  console.log(JSON.stringify({ report, reviewBundle }, null, 2));
}

if (report.state === "partial") process.exitCode = 1;
