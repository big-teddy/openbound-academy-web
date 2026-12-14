import test from "node:test";
import assert from "node:assert/strict";
import { checkRelease } from "./check-release.mjs";

const version = "0.1.0";
const tag = "v0.1.0";
const header = "# Changes\n\n## [Unreleased]\n";
const section = "\n## [0.1.0] - 2025-02-20\n\n### Added\n\n- Offline review\n";
const check = (notes, request) => checkRelease(version, notes, request, "2025-03-01");

test("a development version is not a release", () => {
  const notes = header + "- Course comparison";
  assert.deepEqual(check(notes), { version, latest: null, candidate: null });
  assert.throws(() => check(notes, tag), /dated changelog/);
  assert.throws(() => check(header), /at least one change/);
});

test("only a matching version, dated entry and explicit tag pass preflight", () => {
  const notes = header + section;
  assert.equal(check(notes.replaceAll("\n", "\r\n"), tag).candidate, tag);
  for (const bad of ["0.1.0", "v0.1.1", "v0.1.0-rc.1"]) assert.throws(() => check(notes, bad), /requested tag/);
  assert.throws(() => check(header + "- Unsigned change\n" + section, tag), /unreleased changes/);
  assert.throws(() => checkRelease("00.1.0", notes), /numeric/);
});

test("bad dates, empty releases, duplicates, reversals and stale versions fail", () => {
  for (const bad of ["2025-02-29", "2025-03-02", "2025-2-1"]) {
    assert.throws(() => check(header + section.replace("2025-02-20", bad)));
  }
  assert.throws(() => check(header + section.split("- Offline")[0]), /one change/);
  assert.throws(() => check(header + section + section), /unique/);
  assert.throws(() => check(header + section + section.replace("0.1.0", "0.2.0")), /newest first/);
  assert.throws(() => check(header + section.replace("0.1.0", "0.2.0")), /precedes/);
  assert.equal(checkRelease("0.10.0", header + section.replace("0.1.0", "0.10.0") +
    section.replace("0.1.0", "0.9.9")).latest, "0.10.0");
});
