import { readFile } from "node:fs/promises";
import { runP0DataApiInventory } from "./contract.mjs";

const fixture = JSON.parse(
  await readFile(
    new URL("../p0-collection-readiness/fixture.v0.json", import.meta.url),
    "utf8",
  ),
);

const report = await runP0DataApiInventory({
  collections: fixture.collections,
  apiKey: process.env.YOUTUBE_API_KEY,
  requestRegion: process.env.YOUTUBE_REQUEST_REGION?.trim() || "KR",
});

console.log(JSON.stringify(report, null, 2));
if (report.state === "partial") process.exitCode = 1;
