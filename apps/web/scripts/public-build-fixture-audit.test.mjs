import assert from "node:assert/strict";
import path from "node:path";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { inspectPublicBuild } from "./public-build-fixture-audit.mjs";

const root = "/synthetic-openbound-build";
const citation = "https://catalog.example.edu/isolated-review/lecture-2#transcript";
const source = {
  starter: '  [1, "Starter", "fixture0101", "authority", "01:00"],\n  citationUrl: "' + citation + '",',
  rolling: '  [1, "Session", "rolling0101", "authority", "01:00"],',
  evidence: '  ["fixture0101", "english-transcript-file"],',
  admin: { snapshotAt: "2026-11-01T00:00:00Z" },
};
function virtualBuild(html) {
  return {
    async readdir(dir) {
      return dir === root ? [] : [{ name: "entry.js", parentPath: dir, isFile: () => true }];
    },
    async readFile(file) { return file === path.join(root, "static", "entry.js") ? html : ""; },
    async stat() { throw Object.assign(new Error("no standalone build"), { code: "ENOENT" }); },
  };
}

test("browser assets cannot bundle the baseline presentation catalog; server bindings and client language evidence remain valid", async () => {
  const expected = [{ file: path.join("static", "entry.js"), categories: ["client baseline catalog"] }];
  for (const id of ["J7DzL2_Na80", "UzxYlbK2c7E", "B53W30-GJ10"]) {
    assert.deepEqual((await inspectPublicBuild(root, source, virtualBuild(id))).hits, expected);
  }
  const split = virtualBuild("");
  split.readFile = async file => file === path.join(root, "server", "entry.js")
    ? "J7DzL2_Na80" : "HtSuA80QTyo yLb_a1EE888";
  assert.deepEqual((await inspectPublicBuild(root, source, split)).hits, []);
});

test("an isolated prerequisite citation cannot ship on its own without other pilot markers", async () => {
  const result = await inspectPublicBuild(root, source, virtualBuild(citation));
  assert.deepEqual(result.hits, [{ file: path.join("static", "entry.js"), categories: ["QA prerequisite citation"] }]);
  assert.deepEqual((await inspectPublicBuild(root, source, virtualBuild("교수자 설명"))).hits, []);
});

test("an unrecognized citation in the QA fixture cannot silently drop out of the audit", async () => {
  await assert.rejects(inspectPublicBuild(root, {
    ...source, starter: source.starter + "\n  citationUrl: unexpectedComputedValue,",
  }, virtualBuild("")), /Cannot derive QA artifact markers/u);
});

test("public builds reject individual local PHYS 200 additions and timing pins, not the six baseline lessons", async () => {
  const physics = await readFile(new URL("../src/data/local-yale-physics.ts", import.meta.url), "utf8");
  const runtimes = await readFile(new URL("../src/data/local-study-runtimes.ts", import.meta.url), "utf8");
  const current = { ...source, physics, runtimes };
  const pin = runtimes.match(/pin: "([a-f0-9]{64})"/u)[1];
  for (const needle of ["KTaIPz6oC9U", "BulqGSY_FlE", "ouSLRgkPzbI", "local-study-runtimes.ts", pin]) {
    const result = await inspectPublicBuild(root, current, virtualBuild(needle));
    assert.deepEqual(result.hits, [{ file: path.join("static", "entry.js"), categories: ["local study fixture"] }]);
  }
  assert.deepEqual((await inspectPublicBuild(root, current, virtualBuild("R74EhX8O0Nw"))).hits, []);
  await assert.rejects(inspectPublicBuild(root, { ...current, physics: physics.replace("BulqGSY_FlE", "") },
    virtualBuild("")), /Unrecognized local study fixture/);
  await assert.rejects(inspectPublicBuild(root, { ...current, runtimes: undefined }, virtualBuild("")),
    /Unrecognized local study fixture/);
});

test("a single supplemental recording or text URL in a public artifact fails the offline audit", async () => {
  const outline = await readFile(new URL("../src/data/local-official-roster.ts", import.meta.url), "utf8");
  const review = { ...source, outline };
  for (const needle of ["dU40AvBURDQ", "local-outline-review.ts", "https://ocw.mit.edu/courses/8-01sc-classical-mechanics-fall-2016/pages/week-1-kinematics/1-6-derivatives/"]) {
    const result = await inspectPublicBuild(root, review, virtualBuild("..." + needle + "..."));
    assert.deepEqual(result.hits, [{ file: path.join("static", "entry.js"), categories: ["offline official outline"] }]);
  }
  assert.deepEqual((await inspectPublicBuild(root, review, virtualBuild("HtSuA80QTyo"))).hits, []);
  await assert.rejects(inspectPublicBuild(root, { ...review, outline: outline.replace("dU40AvBURDQ", "broken") },
    virtualBuild("")), /Unrecognized offline official outline/u);
});
