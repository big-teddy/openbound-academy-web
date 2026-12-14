import { readFile } from "node:fs/promises";
import { parseArgs } from "node:util";
import { runYoutubeUploadCandidateDryRun } from "./youtube-upload-candidates.mjs";

// Explicit, local-only MIT OCW pilot. Never call a worker, database, or publisher.
const MIT_OCW = "UCEBb1b_L6zDS3xTUrIALZOw";
const MIT_COURSE = "mit-14-12-2025f";

try {
  const { values } = parseArgs({
    options: { prior: { type: "string" } },
    strict: true,
  });
  const fixture = JSON.parse(await readFile(
    new URL("../../gate-0/p0-collection-readiness/fixture.v0.json", import.meta.url),
    "utf8",
  ));
  const officialCollections = fixture.collections.filter((row) => row.collectionId === MIT_COURSE);
  if (officialCollections.length !== 1) throw new Error("missing_course_fixture");
  let prior;
  if (values.prior !== undefined) {
    const previousRun = JSON.parse(await readFile(values.prior, "utf8"));
    if (previousRun?.mode !== "local_candidate_dry_run" || !previousRun.state) {
      throw new Error("invalid_prior_report");
    }
    prior = previousRun.state;
  }
  const report = await runYoutubeUploadCandidateDryRun({
    channelId: MIT_OCW, officialCollections, prior, apiKey: process.env.YOUTUBE_API_KEY,
  });
  console.log(JSON.stringify(report, null, 2));
  if (report.upload.status !== "complete" || report.collectionChecks.some((c) => c.status !== "complete")) {
    process.exitCode = 2;
  }
} catch {
  // Never echo paths, credentials, provider payloads, or command arguments.
  console.error("YouTube upload dry-run could not start. Check --prior and the local pilot configuration.");
  process.exitCode = 1;
}
