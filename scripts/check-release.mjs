import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

const component = "(?:0|[1-9][0-9]*)";
const versionPattern = new RegExp("^" + component + "\\." + component + "\\." + component + "$");
const hasNote = section => /^- \S/m.test(section);
const compare = (a, b) => {
  const other = b.split(".");
  for (const [index, part] of a.split(".").entries()) {
    const difference = BigInt(part) - BigInt(other[index]);
    if (difference) return difference;
  }
  return 0n;
};

// Offline preflight only. No git, hosting, registry or database operations.
export function checkRelease(version, markdown, tag, today = new Date().toISOString().slice(0, 10)) {
  if (typeof version !== "string" || !versionPattern.test(version)) throw new Error("Expected a numeric X.Y.Z app version.");
  const [, pending, ...history] = markdown.replaceAll("\r\n", "\n").split(/^## /m);
  if (pending?.split("\n")[0] !== "[Unreleased]") throw new Error("The first section must be ## [Unreleased].");
  let previous;
  let latest;
  for (const section of history) {
    const heading = section.split("\n")[0];
    const parts = /^\[([^\]]+)\] - (\d{4}-\d{2}-\d{2})$/.exec(heading);
    if (!parts || !versionPattern.test(parts[1])) throw new Error("Expected ## [X.Y.Z] - YYYY-MM-DD.");
    const [, number, day] = parts;
    const date = new Date(day);
    if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== day || day > today) {
      throw new Error("Release date must be valid and not in the future (UTC).");
    }
    if (previous && (compare(previous.number, number) <= 0 || previous.day < day)) {
      throw new Error("Release entries must be unique, newest first.");
    }
    if (!hasNote(section)) throw new Error("Each dated entry needs at least one change.");
    previous = { number, day };
    latest ??= number;
  }
  if (latest && compare(version, latest) < 0) throw new Error("The app version precedes the latest release entry.");
  if (!latest && !hasNote(pending)) throw new Error("Record at least one change before the first release.");
  if (tag !== undefined) {
    if (tag !== "v" + version) throw new Error("The requested tag must equal v followed by the app version.");
    if (latest !== version) throw new Error("Missing a dated changelog entry for the requested version.");
    if (hasNote(pending)) throw new Error("Resolve unreleased changes before checking a tag candidate.");
  }
  return { version, latest: latest ?? null, candidate: tag ?? null };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const args = process.argv.slice(2);
    if (args.length && (args.length !== 2 || args[0] !== "--tag")) {
      throw new Error("Usage: node scripts/check-release.mjs [--tag vX.Y.Z]");
    }
    const read = path => readFileSync(new URL(path, import.meta.url), "utf8");
    const { version } = JSON.parse(read("../apps/web/package.json"));
    const info = checkRelease(version, read("../CHANGELOG.md"), args[1]);
    console.log(JSON.stringify(info));
    console.log("Local metadata only. No tag, release, package or deployment created.");
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
