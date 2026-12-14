import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { reviewRecordings } from "./batch.mjs";
import { lectureReviewSignals } from "./index.mjs";
import example from "./example.json" with { type: "json" };

const file = name => fileURLToPath(new URL(name, import.meta.url));
const cli = (args, input) => spawnSync(process.execPath, [file("./cli.mjs"), ...args], {
  input, encoding: "utf8", timeout: 10000,
});

test("two recordings of equal length can require different evidence", () => {
  const result = reviewRecordings(example);
  assert.deepEqual(result, {
    version: 1, reviewState: "pending", publicationEligible: false,
    results: [
      { id: "welcome", signals: ["orientation-marker", "short-recording"] },
      { id: "example", signals: ["short-recording"] },
      { id: "class", signals: [] },
    ],
  });
});

test("titles, not length alone: English, Korean, compatibility characters and boundaries", () => {
  assert.deepEqual(lectureReviewSignals("ＣＯＵＲＳＥ ＰＲＥＶＩＥＷ", 2020), ["preview-marker"]);
  assert.deepEqual(lectureReviewSignals("1주차 소개", 180), ["orientation-marker", "short-recording"]);
  assert.deepEqual(lectureReviewSignals("Lecture 2: Introduction to proofs", 181), []);
  assert.deepEqual(lectureReviewSignals("예고편", null), ["preview-marker", "unknown-runtime"]);
});

test("duplicate identities, mixed versions, extra metadata and bad runtimes stop the batch", () => {
  const row = example.recordings[0];
  const invalid = [
    null, [], { ...example, version: 2 }, { ...example, user: "private" },
    ...[[], Array(1001).fill(row), [row, row], [null], [{ ...row, title: " " }],
      [{ ...row, title: "가".repeat(501) }], [{ ...row, id: "a?a" }], [{ ...row, notes: "private" }],
      ...[0, -1, 0.5, "120", Number.MAX_SAFE_INTEGER + 1].map(durationSeconds => [{ ...row, durationSeconds }]),
    ].map(recordings => ({ version: 1, recordings })),
  ];
  for (const bad of invalid) assert.throws(() => reviewRecordings(bad), TypeError);
});

test("file and stdin produce the same report without input titles", () => {
  const disk = cli([file("./example.json")]);
  const pipe = cli(["-"], JSON.stringify(example));
  assert.equal(disk.status, 0);
  assert.equal(pipe.status, 0);
  assert.equal(pipe.stderr, "");
  assert.deepEqual(JSON.parse(pipe.stdout), reviewRecordings(example));
  assert.equal(disk.stdout, pipe.stdout);
  assert.ok(!disk.stdout.includes(example.recordings[0].title));
});

test("bad inputs emit a bounded error, no private fragments and no partial report", () => {
  for (const input of ["private-fragment", JSON.stringify({ ...example, notes: "private-fragment" }),
    JSON.stringify({ ...example, recordings: [...example.recordings, { id: "private-fragment" }] })]) {
    const out = cli(["-"], input);
    assert.equal(out.status, 2);
    assert.equal(out.stdout, "");
    assert.ok(out.stderr.length > 0 && out.stderr.length < 140);
    assert.doesNotMatch(out.stderr, /private-fragment/);
  }
});
