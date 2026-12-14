import { readFile, readdir, stat } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { inspectPublicBuild } from "./public-build-fixture-audit.mjs";

const appRoot = fileURLToPath(new URL("../", import.meta.url));
const output = path.resolve(appRoot, process.argv[2] ?? ".next");
const source = (name) => readFile(path.join(appRoot, "src/data", name), "utf8");
const [starter, rolling, evidence, admin, outline, physics, runtimes] = await Promise.all([
  source("local-starter-content.ts"),
  source("local-rolling-content.ts"),
  source("starter-media-evidence.ts"),
  source("admin-observability-preview.json").then(JSON.parse),
  source("local-official-roster.ts"),
  source("local-yale-physics.ts"),
  source("local-study-runtimes.ts"),
]);

const result = await inspectPublicBuild(output, { starter, rolling, evidence, admin, outline, physics, runtimes }, {
  readdir, readFile, stat,
});
if (result.hits.length) {
  // Paths and category only; never print fixture contents.
  for (const { file, categories } of result.hits) {
    console.error(`${file}: ${categories.join(", ")}`);
  }
  console.error(`Public build includes QA fixture data in ${result.hits.length} file(s).`);
  process.exitCode = 1;
} else {
  console.log(`Public build fixture audit: ${result.scanned} files, ${result.markerCount} markers, no matches.`);
}
