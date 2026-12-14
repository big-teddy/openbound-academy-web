import { summarizeInventoryCandidates } from "./inventory-summary.mjs";
import { readFile } from "node:fs/promises";
import { parseArgs } from "node:util";
import {
  SourcePersistenceError,
  persistYoutubeInventoryPlan,
} from "./persist-inventory.mjs";
import {
  buildYoutubePersistencePlan,
  inspectYoutubeCollections,
  projectInventoryToReviewCandidates,
} from "./youtube-inventory.mjs";
import { checkedWriteRpc } from "./write-preflight.mjs";

const { values } = parseArgs({
  options: {
    commit: { type: "boolean", default: false },
    "expect-project": { type: "string" },
    region: { type: "string", default: "KR" },
    summary: { type: "boolean", default: false },
  },
  strict: true,
});

// Reject missing authorization or a mismatched destination before using YouTube quota.
const rpc = values.commit
  ? checkedWriteRpc({ env: process.env, action: "inventory", expectedProject: values["expect-project"] })
  : null;

const fixture = JSON.parse(
  await readFile(
    new URL(
      "../../gate-0/p0-collection-readiness/fixture.v0.json",
      import.meta.url,
    ),
    "utf8",
  ),
);
const report = await inspectYoutubeCollections({
  collections: fixture.collections,
  apiKey: process.env.YOUTUBE_API_KEY,
  requestRegion: values.region,
});
const reviewBundle = projectInventoryToReviewCandidates(report);
const plan = buildYoutubePersistencePlan(report, reviewBundle);
const observations = summarizeInventoryCandidates(plan.payloads);

let persistenceResult = null;
if (rpc) {
  try {
    persistenceResult = await persistYoutubeInventoryPlan({
      plan,
      rpc,
    });
  } catch (error) {
    if (error instanceof SourcePersistenceError && error.progress) {
      console.error(JSON.stringify({ code: error.safeCode, ...error.progress,
        nextAction: "Check the unconfirmed item against run history before retrying." }));
      process.exit(1);
    }
    throw error;
  }
}

const summary = {
  inventoryState: report.state,
  collectionsComplete: report.summary?.collectionsCompleteForEndpoint ?? 0,
  persistenceEligible: plan.persistenceEligible,
  persistenceRequested: values.commit,
  observations,
  persistedCollections: persistenceResult?.persistedCollections ?? 0,
  createdSnapshots: persistenceResult?.createdSnapshots ?? 0,
  recordedHolds: persistenceResult?.recordedHolds ?? null,
  membershipOnly: persistenceResult?.membershipOnly ?? null,
  replayedCollections: persistenceResult?.replayedCollections ?? null,
  activationChanged: false,
  publicationChanged: false,
  homeChanged: false,
  rawResponsesStored: false,
  secretsRecorded: false,
};

console.log(JSON.stringify(values.summary ? summary : { summary, plan }, null, 2));

if (!plan.persistenceEligible) process.exitCode = 1;
