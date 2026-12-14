import test from "node:test";
import assert from "node:assert/strict";
import { reviewCollectionReports as compare } from "../src/data/admin-collection-review.ts";
import {
  run, provider, rows, a, b, background, secondDay, third, course, second, channelId,
} from "../../../scripts/source-sync/youtube-upload-fixture.mjs";

test("review uses the actual local pipeline: new upload, course association, reorder and retry", async () => {
  const one = await run(provider({ uploadPages: [[a], [a]] }));
  const two = await run(provider({ uploadPages: [[a,b]], courseRows: rows(background, a) }),
    { observedAt: secondDay, prior: one.state });
  const baseline = JSON.stringify([one,two]);
  assert.deepEqual(compare([one], channelId).changes, [{ type: "waiting", video: a }]);
  const delta = compare([two, one], channelId);
  assert.equal(delta.candidates, 2);
  assert.deepEqual(delta.changes, [
    { type: "linked", video: a, playlist: course.providerPlaylistId, after: 2 },
    { type: "new", video: b, unlinked: true },
  ]);
  const retry = await run(provider({ courseRows: rows(background,a) }), { observedAt: third, prior: two.state });
  assert.deepEqual(compare([two, retry], channelId).changes, [{ type: "waiting", video: b }]);
  const moved = await run(provider({ courseRows: rows(a,background) }), { observedAt: third, prior: two.state });
  assert.deepEqual(compare([two, moved], channelId).changes[0],
    { type: "moved", video: a, playlist: course.providerPlaylistId, before: 2, after: 1 });
  assert.deepEqual(compare([two, moved], channelId).changes.map((r) => r.type), ["moved", "waiting"]);
  assert.equal(JSON.stringify([one,two]), baseline);
});

test("failure, omission and a second playlist retain evidence separately; no deletion or duplicate video", async () => {
  const officialCollections = [course, second];
  const before = await run(provider({ courseRows: rows(a) }), { officialCollections });
  for (const failing of [[], [`playlistItems:${course.providerPlaylistId}:0`]]) {
    const after = await run(provider({ courseRows: { [second.providerPlaylistId]: [a] }, failing }),
      { officialCollections, prior: before.state, observedAt: secondDay });
    const diff = compare([before, after], channelId);
    assert.equal(diff.candidates, 1);
    assert.equal(diff.memberships, 2);
    assert.equal(diff.blocked, failing.length);
    assert.deepEqual(diff.changes.map(row => row.type).sort(), ["linked", "verify"]);
  }
});

test("unrelated, stale, contradictory and duplicate evidence cannot simulate an update", async () => {
  const one = await run(provider({ courseRows: rows(a) }));
  const two = await run(provider({ courseRows: rows(a,b) }), { observedAt: secondDay, prior: one.state });
  for (const mutate of [
    r => { r.state.channelId = "UC4EY_qnSeAP1xGsh61eOoJA"; },
    r => { r.state.candidates[0].publicationEligible = true; },
    r => { r.automaticPublication = true; },
    r => { r.monitoringActivated = true; },
    r => { r.state.candidates.push(r.state.candidates[0]); },
    r => { r.state.memberships.push(r.state.memberships[0]); },
    r => { r.state.memberships = []; r.collectionChecks[0].confirmedVideoIds = []; },
    r => { r.collectionChecks[0].retainedVideoIds = [a]; },
    r => { r.state.candidates[0].firstSeenAt = third; },
    r => { r.state.memberships[0].position = -1; },
    r => { r.state.memberships[0].verifiedAt = third; },
    r => { r.observedAt = one.observedAt; },
  ]) {
    const bad = structuredClone(two);
    mutate(bad);
    assert.throws(() => compare([one, bad], channelId), /invalid_local_report/);
  }
  assert.throws(() => compare([one, one], channelId));
  assert.throws(() => compare([], channelId));
  assert.throws(() => compare([one, two, two], channelId));
  assert.doesNotMatch(JSON.stringify(compare([{ ...two, addedCandidates: 99, detail: "provider-body" }], channelId)), /provider-body|addedCandidates/);
});

test("a recovered playlist item is not a new video or another link; retries settle", async () => {
  const known = await run(provider({ courseRows: rows(a) }));
  for (const [cause, options] of [
    ["absent", {}],
    ["held", { failing: ["playlistItems:" + course.providerPlaylistId + ":0"] }],
    ["held", { courseRows: rows(a, a) }],
    ["not_run", null],
  ]) {
    const held = await run(provider(options ?? {}), { prior: known.state, observedAt: secondDay, ...(options ? {} : { apiKey: "" }) });
    const pending = compare([known, held], channelId);
    assert.equal(pending.confirmed, 0);
    assert.equal(pending.retained, 1);
    assert.deepEqual(pending.changes, [{ type: "verify", video: a, playlist: course.providerPlaylistId, before: 1, reason: cause }]);
    const retry = await run(provider({ courseRows: rows(a) }), { prior: held.state, observedAt: third });
    const delta = compare([retry, held], channelId);
    assert.deepEqual(delta.changes, [{ type: "reconfirmed", video: a, playlist: course.providerPlaylistId, after: 1 }]);
    assert.equal(delta.candidates, 1);
    assert.equal(delta.confirmed, 1);
    assert.equal(delta.retained, 0);
    assert.deepEqual(compare([known, retry], channelId).changes, []);
    assert.deepEqual(compare([retry], channelId).changes, []);
  }
});

test("the same video at the same position with a different playlist item is not the same relation", async () => {
  const known = await run(provider({ courseRows: rows(a) }));
  const changed = await run(provider({ courseRows: rows(a), itemIds: { [a]: "item-do-not-display" }, itemAddedAt: secondDay }),
    { prior: known.state, observedAt: secondDay });
  const report = compare([known, changed], channelId);
  assert.equal(report.candidates, 1);
  assert.equal(report.memberships, 1);
  assert.deepEqual(report.changes, [{ type: "itemChanged", video: a, playlist: course.providerPlaylistId, after: 1 }]);
  assert.doesNotMatch(JSON.stringify(report), /item-do-not-display/);
  const next = await run(provider({ courseRows: rows(background, a) }), { prior: changed.state, observedAt: third });
  assert.deepEqual(compare([changed, next], channelId).changes.map(r => r.type).sort(), ["itemChanged", "moved"]);
});

test("retained evidence cannot rewrite IDs, first observation, or move a checkpoint backwards", async () => {
  const known = await run(provider({ courseRows: rows(a) }));
  const later = await run(provider(), { prior: known.state, observedAt: secondDay });
  const latest = await run(provider(), { prior: later.state, observedAt: third, apiKey: "" });
  for (const mutate of [
    r => { r.state.memberships[0].membershipId = "other-item"; },
    r => { r.state.memberships[0].addedAt = secondDay; },
    r => { r.state.candidates[0].publishedAt = known.observedAt; },
    r => { r.state.lastCompleteUploadAt = known.observedAt; },
    r => { r.state.collectionChecks[0].checkedAt = known.observedAt; },
    r => { r.state.memberships[0].verifiedAt = "2026-11-17T01:00:00.000Z"; },
  ]) {
    const bad = structuredClone(latest);
    mutate(bad);
    assert.throws(() => compare([later, bad], channelId), /invalid_local_report/);
  }
  assert.equal(compare([later, latest], channelId).retained, 1);
});

test("the same video can have two memberships, but one playlist item cannot belong to two playlists",async()=>{
  const officialCollections=[course, second];
  const courseRows={ ...rows(a,b), [second.providerPlaylistId]: [a] };
  const options={uploadPages:[[a,b]],courseRows};
  const ok=await run(provider(options), {officialCollections});
  assert.equal(ok.state.memberships.length,3);
  const conflict=await run(provider({...options,itemIds:{[a]:"same-item"}}),{officialCollections,prior:ok.state,observedAt:secondDay});
  assert.deepEqual(conflict.collectionChecks.map(c=>c.status),["held","held"]);
  assert.equal(compare([ok,conflict],channelId).retained,2);
  assert.equal(compare([conflict],channelId).confirmed,1);
  const resumed=await run(provider(options),{officialCollections,prior:conflict.state,observedAt:third});
  assert.equal(resumed.addedMemberships,0);
  assert.equal(compare([conflict,resumed],channelId).changes.filter(row=>row.type==="reconfirmed").length,2);
  const concurrent=await run(provider({...options,failing:["playlistItems:"+second.providerPlaylistId+":0"]}),{officialCollections});
  const atSameTime=await run(provider({...options,itemIds:{[a]:concurrent.state.memberships.find(m=>m.videoId===a).membershipId}}),
    {officialCollections,prior:concurrent.state,observedAt:concurrent.observedAt});
  assert.equal(atSameTime.state.memberships.length,concurrent.state.memberships.length);
  assert.doesNotThrow(()=>compare([atSameTime],channelId));
});

test("reports attest to the exact official collection even without an existing membership", async () => {
  const one = await run(provider());
  const two = await run(provider(), { observedAt: secondDay, prior: one.state });
  assert.equal(two.collectionChecks[0].playlistId, course.providerPlaylistId);
  const legacy = structuredClone(one);
  delete legacy.collectionChecks[0].playlistId;
  assert.equal(compare([legacy,two],channelId).changes[0].type,"waiting");
  for (const change of [
    (r) => { r.collectionChecks[0].playlistId = second.providerPlaylistId; },
    (r) => { r.state.collectionChecks[0].checkedAt = one.observedAt; },
    (r) => { r.state.collectionChecks.push({playlistId:second.providerPlaylistId, checkedAt:secondDay}); },
  ]) {
    const bad = structuredClone(two); change(bad);
    assert.throws(() => compare([bad], channelId), /invalid_local_report/);
  }
  const switched = structuredClone(two);
  switched.collectionChecks[0].playlistId = switched.state.collectionChecks[0].playlistId = second.providerPlaylistId;
  assert.throws(() => compare([one,switched],channelId), /invalid_local_report/);
});

test("same-batch contradictory retained items are invalid but later legitimate position reuse is preserved", async () => {
  const before = await run(provider({ uploadPages: [[a,b]], courseRows: rows(a,b) }));
  const fail = await run(provider({ failing: ["playlistItems:" + course.providerPlaylistId + ":0"] }), {prior: before.state, observedAt: secondDay});
  for (const field of ["membershipId","position"]) {
    const bad = structuredClone(fail);
    bad.state.memberships[0][field] = bad.state.memberships[1][field];
    assert.throws(() => compare([bad],channelId), /invalid_local_report/);
  }
  const later = await run(provider({ courseRows: rows(b) }), {prior: before.state, observedAt: secondDay});
  assert.equal(compare([before,later],channelId).retained,1);
});

test("a real intervening run can update a position before the newest read fails", async () => {
  const known = await run(provider({ courseRows: rows(a) }));
  const moved = await run(provider({ courseRows: rows(background,a) }), { prior: known.state, observedAt: secondDay });
  const latest = await run(provider(), { prior: moved.state, observedAt: third, apiKey: "" });
  assert.deepEqual(compare([known, latest], channelId).changes, [
    { type: "verify", video: a, playlist: course.providerPlaylistId, before: 2, reason: "not_run" },
  ]);
});
