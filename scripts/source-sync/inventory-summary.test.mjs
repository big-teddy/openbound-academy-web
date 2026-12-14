import assert from "node:assert/strict";
import test from "node:test";
import { summarizeInventoryCandidates } from "./inventory-summary.mjs";

const occurrence = (sourceKey, playlist) => ({
  sourceKey,
  membershipCount: 2,
  candidates: [
    { itemKind: "playlist", externalItemId: playlist, classification: { classification: "course" } },
    { itemKind: "video", externalItemId: "Fixture0001", classification: { classification: "lecture_series" } },
  ],
});

test("separates memberships, repeated sightings, global video IDs and per-channel candidates", () => {
  const a = occurrence("channel-one", "A");
  const b = occurrence("channel-one", "B");
  const c = occurrence("channel-two", "C");
  c.sourceConnectorKey = c.sourceKey;
  delete c.sourceKey;
  c.candidates[1].classification.classification = "internal_text";
  assert.deepEqual(summarizeInventoryCandidates([a, b, c]), {
    candidateObservations: 6, uniqueByChannel: 5, distinctVideoIds: 1,
    distinctPlaylistIds: 3, repeatedWithinChannel: 1, membershipRows: 6,
    classificationObservations: { course: 3, lecture_series: 2, unconfirmed: 1 },
  });
});

test("missing inventory is not zero; malformed input cannot produce invented counts", () => {
  const row = occurrence("channel", "A");
  assert.equal(summarizeInventoryCandidates([]).candidateObservations, 0);
  for (const items of [
    undefined, [null], [{ ...row, sourceKey: " " }], [{ ...row, candidates: [null] }],
    [{ ...row, membershipCount: -1 }], [{ ...row, candidates: [{}] }],
    [row, { ...row, membershipCount: Number.MAX_SAFE_INTEGER }],
  ]) assert.equal(summarizeInventoryCandidates(items), null);
});
