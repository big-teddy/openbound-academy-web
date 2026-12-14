import assert from "node:assert/strict";
import { mkdtemp, readFile, rmdir, unlink, writeFile } from "node:fs/promises";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { course, channelId, uploadsId, second, a, b, background, first, secondDay, third, published, provider, run, rows } from "./youtube-upload-fixture.mjs";

test("repeated upload IDs are one candidate; later course evidence adds a separate relation", async () => {
  const before = await run(provider({ uploadPages: [[a], [a]] }));
  assert.equal(before.upload.inspected, 1);
  assert.equal(before.addedCandidates, 1);
  assert.equal(before.addedMemberships, 0);
  assert.deepEqual(before.state.candidates, [{
    videoId: a, publishedAt: published, firstSeenAt: first, reviewState: "pending", publicationEligible: false,
  }]);

  const source = provider({ courseRows: rows(background, a) });
  const after = await run(source, { observedAt: secondDay, prior: before.state });
  assert.equal(after.addedCandidates, 0);
  assert.equal(after.addedMemberships, 1);
  assert.deepEqual(after.state.candidates, before.state.candidates);
  assert.deepEqual(after.state.memberships, [{
    videoId: a, playlistId: course.providerPlaylistId, collectionId: course.collectionId,
    membershipId: `${course.providerPlaylistId}:${a}:0`, position: 1, addedAt: published, verifiedAt: secondDay,
  }]);
  assert.equal(after.automaticPublication, false);
  assert.equal(after.monitoringActivated, false);
  assert.doesNotMatch(JSON.stringify(after), /test-only-key|googleapis|Synthetic lecture/);
  assert.ok(source.calls.every((call) => !call.startsWith("playlists:" + uploadsId)));

  // Retry through the JSON state contract, as after a separate process invocation.
  const retried = await run(source, { observedAt: secondDay, prior: JSON.parse(JSON.stringify(after)).state });
  assert.equal(retried.addedCandidates, 0);
  assert.equal(retried.addedMemberships, 0);
  assert.deepEqual(retried.state, after.state);
});

test("an upload page failure holds its whole window, and a retry adds the fresh candidate once", async () => {
  const before = await run(provider());
  const options = { uploadPages: [[b], [a]], courseRows: rows(a) };
  const failure = await run(provider({ ...options, failing: [`playlistItems:${uploadsId}:1`] }), {
    prior: before.state, observedAt: secondDay,
  });
  assert.equal(failure.upload.status, "partial");
  assert.equal(failure.addedCandidates, 0);
  assert.equal(failure.state.lastCompleteUploadAt, first);
  assert.deepEqual(failure.state.candidates, before.state.candidates);
  assert.equal(failure.addedMemberships, 1, "complete course can link a previously held candidate");
  const after = await run(provider(options), { prior: failure.state, observedAt: third });
  assert.equal(after.addedCandidates, 1);
  assert.equal(after.state.candidates.length, 2);
  assert.equal(after.state.lastCompleteUploadAt, third);
  assert.equal(after.state.memberships.length, 1);
});

test("a failed course read leaves prior membership untouched while the second course can link the same video", async () => {
  const before = await run(provider({ courseRows: rows(a) }), { officialCollections: [course, second] });
  const failed = await run(provider({
    courseRows: { ...rows(background, a), [second.providerPlaylistId]: [b, a] },
    failing: [`playlistItems:${course.providerPlaylistId}:0`],
  }), { officialCollections: [course, second], observedAt: secondDay, prior: before.state });
  assert.equal(failed.collectionChecks[0].status, "held");
  assert.deepEqual(failed.collectionChecks[0].retainedVideoIds, [a]);
  assert.deepEqual(failed.collectionChecks[1].confirmedVideoIds, [a]);
  assert.equal(failed.addedMemberships, 1);
  assert.equal(failed.state.candidates.length, 1);
  assert.deepEqual(failed.state.memberships.find((r) => r.collectionId === course.collectionId), before.state.memberships[0]);
  assert.equal(failed.state.memberships.length, 2);

  const retry = await run(provider({
    courseRows: { ...rows(background, a), [second.providerPlaylistId]: [b, a] },
  }), { officialCollections: [course, second], observedAt: third, prior: failed.state });
  assert.equal(retry.addedMemberships, 0);
  assert.equal(retry.state.memberships.find((r) => r.collectionId === course.collectionId).position, 1);
  const stale = await run(provider({ courseRows: rows(a) }), {
    officialCollections: [course, second], observedAt: first, prior: retry.state,
  });
  assert.deepEqual(stale.state, retry.state, "older or absent evidence must not overwrite last known links");
});

test("a stale observation cannot insert a new candidate or restore a link that did not appear in a newer read", async () => {
  const latest = await run(provider({ courseRows: rows(background) }), { observedAt: third });
  assert.equal(latest.state.memberships.length, 0);
  const source = provider({ uploadPages: [[b]], courseRows: rows(a, b) });
  const stale = await run(source, { observedAt: secondDay, prior: latest.state });
  assert.equal(stale.upload.reason, "stale_upload_snapshot");
  assert.equal(stale.collectionChecks[0].reason, "stale_official_playlist_snapshot");
  assert.deepEqual(stale.state, latest.state);
  assert.equal(source.calls.length, 1, "only channel identity is read after finding a stale snapshot");
});

test("wrong video ownership, omitted details and duplicate video occurrences do not become course links", async () => {
  const before = await run(provider());
  for (const options of [{ wrongOwner: a }, { omitted: a }, { courseRows: rows(a, a) }]) {
    const report = await run(provider({ courseRows: rows(a), ...options }), { prior: before.state, observedAt: secondDay });
    assert.equal(report.addedMemberships, 0);
    assert.equal(report.collectionChecks[0].status, "held");
    assert.deepEqual(report.state.candidates, before.state.candidates);
  }
});

test("a different or unlisted playlist, or the uploads feed itself, cannot authorize a course link", async () => {
  for (const options of [{ wrongPlaylistId: course.providerPlaylistId }, { hidden: course.providerPlaylistId }]) {
    const report = await run(provider({ courseRows: rows(a), ...options }));
    assert.equal(report.addedMemberships, 0);
    assert.equal(report.collectionChecks[0].status, "held");
    assert.equal(report.addedCandidates, 1);
  }
  const misconfigured = { ...course, providerPlaylistId: uploadsId };
  const report = await run(provider({ failing: [`playlistItems:${uploadsId}:0`] }), { officialCollections: [misconfigured] });
  assert.equal(report.collectionChecks[0].reason, "uploads_feed_is_not_a_course");
  assert.equal(report.addedMemberships, 0);
});

test("a bounded upload prefix makes no claim about older videos and rejects unread details", async () => {
  const bounded = await run(provider({ uploadPages: [[a], [b]] }), { maxPages: 1 });
  assert.equal(bounded.upload.morePages, true);
  assert.deepEqual(bounded.state.candidates.map((c) => c.videoId), [a]);
  const missing = await run(provider({ uploadPages: [[b], [a]], omitted: b }), {
    prior: bounded.state, observedAt: third,
  });
  assert.equal(missing.upload.reason, "upload_video_details_incomplete");
  assert.deepEqual(missing.state, {
    ...bounded.state, collectionChecks: [{ playlistId: course.providerPlaylistId, checkedAt: third }],
  });
});

test("a completed course read reports last-known but absent memberships separately", async () => {
  const before = await run(provider({ courseRows: rows(a) }));
  const after = await run(provider(), { observedAt: secondDay, prior: before.state });
  assert.deepEqual(after.state.memberships, before.state.memberships);
  assert.deepEqual(after.collectionChecks[0].confirmedVideoIds, []);
  assert.deepEqual(after.collectionChecks[0].retainedVideoIds, [a]);
  assert.equal(after.state.collectionChecks[0].checkedAt, secondDay);
});

test("failure to verify the uploads-list identity avoids any course requests", async () => {
  const source = provider({ failing: [`channels:${channelId}:0`] });
  const report = await run(source);
  assert.equal(report.upload.status, "partial");
  assert.equal(report.collectionChecks[0].reason, "uploads_playlist_identity_unknown");
  assert.equal(source.calls.length, 1);
});

test("invalid prior state or missing credential never makes a provider request", async () => {
  const source = provider();
  await assert.rejects(run(source, { prior: null }), /invalid_prior_state/);
  await assert.rejects(run(source, { officialCollections: [{ ...course, officialAuthority: { ...course.officialAuthority, url: undefined } }] }), /invalid_official_collection/);
  await assert.rejects(run(source, { prior: { schemaVersion: 1, channelId, candidates: [], memberships: [null], collectionChecks: [] } }), /invalid_prior_membership/);
  const report = await run(source, { apiKey: "" });
  assert.equal(report.upload.status, "not_run");
  assert.equal(report.collectionChecks[0].status, "not_run");
  assert.equal(source.calls.length, 0);
});

test("separate CLI process can reopen a prior report and never replaces it", async () => {
  const runner = fileURLToPath(new URL("./run-youtube-upload-dry-run.mjs", import.meta.url));
  const env = { ...process.env, YOUTUBE_API_KEY: "" };
  const result = spawnSync(process.execPath, [runner], { env, encoding: "utf8" });
  assert.equal(result.status, 2, result.stderr);
  const report = JSON.parse(result.stdout);
  assert.equal(report.mode, "local_candidate_dry_run");
  assert.equal(report.state.channelId, channelId);
  assert.equal(report.upload.status, "not_run");
  const invalid = spawnSync(process.execPath, [runner, "--prior", ""], { env, encoding: "utf8" });
  assert.equal(invalid.status, 1);
  assert.equal(invalid.stdout, "");

  const before = await run(provider({ courseRows: rows(a) }));
  const directory = await mkdtemp(join(tmpdir(), "openbound-upload-test-"));
  const path = join(directory, "synthetic-prior.json");
  const body = JSON.stringify(before);
  await writeFile(path, body, { flag: "wx", mode: 0o600 });
  try {
    const reread = spawnSync(process.execPath, [runner, "--prior", path], { env, encoding: "utf8" });
    assert.equal(reread.status, 2, reread.stderr);
    assert.deepEqual(JSON.parse(reread.stdout).state, before.state);
    assert.equal(await readFile(path, "utf8"), body);
  } finally {
    await unlink(path);
    await rmdir(directory);
  }
});

test("an exact retry is idempotent, but conflicting order, identity or links at the same instant are held", async () => {
  const before = await run(provider({ courseRows: rows(a), uploadPages: [[a,b]] }));
  for (const options of [
    { courseRows: rows(background,a) }, { courseRows: rows(a), itemIds: { [a]: "new-item" } },
    { courseRows: rows(background) }, { courseRows: rows(a,b) }, { courseRows: rows(a), itemAddedAt: first },
  ]) {
    const report = await run(provider(options), { prior: before.state });
    assert.equal(report.collectionChecks[0].status, "held");
    assert.equal(report.collectionChecks[0].reason, "conflicting_official_playlist_snapshot");
    assert.deepEqual(report.collectionChecks[0].confirmedVideoIds, []);
    assert.deepEqual(report.collectionChecks[0].retainedVideoIds, [a]);
    assert.deepEqual(report.state, before.state);
  }
  const retry = await run(provider({ courseRows: rows(a) }), { prior: before.state });
  assert.equal(retry.collectionChecks[0].status, "complete");
  assert.deepEqual(retry.collectionChecks[0].confirmedVideoIds, [a]);
});

test("an upload retry cannot append a candidate to an already completed checkpoint", async () => {
  const firstRead = await run(provider());
  const retry = await run(provider({ uploadPages: [[a,b]], courseRows: rows(a,b) }), { prior: firstRead.state });
  assert.equal(retry.upload.status, "held");
  assert.equal(retry.upload.reason, "conflicting_upload_snapshot");
  assert.equal(retry.addedCandidates, 0);
  assert.deepEqual(retry.state, firstRead.state);
  const later = await run(provider({ uploadPages: [[a,b]], courseRows: rows(a,b) }),
    { prior: retry.state, observedAt: secondDay });
  assert.equal(later.addedCandidates, 1);
  assert.equal(later.addedMemberships, 2);
});

test("future-dated uploads and items never enter a reported snapshot", async () => {
  const before = await run(provider({ courseRows: rows(a) }));
  const future = await run(provider({ uploadPages: [[a,b]], videoPublishedAt: third }), { prior: before.state, observedAt: secondDay });
  assert.equal(future.upload.status, "partial");
  assert.deepEqual(future.state.candidates, before.state.candidates);
  assert.equal(future.state.lastCompleteUploadAt, first);
  const item = await run(provider({ courseRows: rows(background, a), itemAddedAt: third }), { prior: before.state, observedAt: secondDay });
  assert.equal(item.collectionChecks[0].status, "held");
  assert.deepEqual(item.collectionChecks[0].retainedVideoIds, [a]);
  assert.deepEqual(item.state.memberships, before.state.memberships);
});

test("a late run between a partial and successful checkpoint cannot back-fill a different timeline", async () => {
  const base = await run(provider());
  const uploaded = await run(provider({ failing: ["playlistItems:" + course.providerPlaylistId + ":0"] }), { prior: base.state, observedAt: third });
  const checked = await run(provider({ failing: ["playlistItems:" + uploadsId + ":0"] }), { prior: base.state, observedAt: third });
  for (const prior of [uploaded, checked]) {
    const stale = await run(provider({ uploadPages: [[a,b]], courseRows: rows(a,b) }), { prior: prior.state, observedAt: secondDay });
    assert.deepEqual(stale.state, prior.state);
    assert.equal(stale.upload.status, "held");
    assert.equal(stale.collectionChecks[0].status, "held");
  }
});

test("contradictory retained positions and identities fail before touching a provider, not a legitimate re-use on a later read", async () => {
  const before = await run(provider({ uploadPages: [[a,b]], courseRows: rows(a,b) }));
  const source = provider();
  for (const change of [
    (entries) => { entries[0].position = entries[1].position; },
    (entries) => { entries[0].membershipId = entries[1].membershipId; },
    (entries) => { entries[0].addedAt = "0"; },
  ]) {
    const prior = structuredClone(before.state);
    change(prior.memberships);
    await assert.rejects(run(source, { prior, observedAt: third }), /invalid_(prior|timestamp)/);
  }
  assert.equal(source.calls.length, 0);
  const later = await run(provider({ courseRows: rows(b) }), {prior: before.state,observedAt: secondDay});
  const restored = await run(source,{prior: later.state, observedAt: third});
  assert.equal(restored.state.memberships.length, 2);
});

test("bad prior timing cannot seed future steps or cause a provider request", async () => {
  const before = await run(provider({ courseRows: rows(a) }));
  const source = provider();
  for (const change of [
    (state) => { state.lastCompleteUploadAt = null; },
    (state) => { state.candidates[0].publishedAt = secondDay; },
    (state) => { state.candidates[0].firstSeenAt = secondDay; },
    (state) => { state.memberships[0].verifiedAt = published; },
    (state) => { state.memberships[0].addedAt = third; },
    (state) => { state.memberships[0].membershipId = " "; },
    (state) => { state.memberships[0].position = null; },
    (state) => { state.memberships[0].position = Number.MAX_SAFE_INTEGER; },
  ]) {
    const prior = structuredClone(before.state);
    change(prior);
    await assert.rejects(run(source, { prior, observedAt: third }), /invalid_prior/);
  }
  assert.equal(source.calls.length, 0);
});
