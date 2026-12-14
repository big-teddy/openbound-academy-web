import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { limits, runP0DataApiInventory } from "./contract.mjs";

const p0Fixture = JSON.parse(
  await readFile(
    new URL("../p0-collection-readiness/fixture.v0.json", import.meta.url),
    "utf8",
  ),
);

function collection(overrides = {}) {
  return {
    collectionId: "test-course",
    sourceKey: "youtube:UCSourceOwner00000000001",
    providerPlaylistId: "PLTestCourse",
    officialAuthority: { status: "verified" },
    inventoryExpectation: { itemCount: 2 },
    ...overrides,
  };
}

function playlistItem(index, overrides = {}) {
  return {
    id: `PLI-${index}`,
    etag: `etag-item-${index}`,
    snippet: {
      playlistId: "PLTestCourse",
      position: index,
      publishedAt: `2026-01-${String(index + 1).padStart(2, "0")}T00:00:00Z`,
      videoOwnerChannelId: "UCSourceOwner00000000001",
      resourceId: { videoId: `VID-${index}` },
    },
    contentDetails: {
      videoId: `VID-${index}`,
      videoPublishedAt: `2025-12-${String(index + 1).padStart(2, "0")}T00:00:00Z`,
    },
    status: { privacyStatus: "public" },
    ...overrides,
  };
}

function video(indexOrId, overrides = {}) {
  const id = String(indexOrId).startsWith("VID-")
    ? String(indexOrId)
    : `VID-${indexOrId}`;
  return {
    id,
    snippet: {
      title: `Lecture ${id}`,
      channelId: "UCSourceOwner00000000001",
      publishedAt: "2026-01-01T00:00:00Z",
    },
    contentDetails: {
      duration: "PT1H",
      caption: "true",
    },
    status: {
      privacyStatus: "public",
      uploadStatus: "processed",
      embeddable: true,
      license: "youtube",
      madeForKids: false,
    },
    ...overrides,
  };
}

function response(body, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => structuredClone(body),
  };
}

function fakeTransport({
  items = [playlistItem(0), playlistItem(1)],
  pages = null,
  playlist = null,
  videos = null,
  failResource = null,
} = {}) {
  const requests = [];
  const playlistBody = playlist ?? {
    id: "PLTestCourse",
    etag: "etag-playlist",
    snippet: {
      channelId: "UCSourceOwner00000000001",
      title: "Test Course",
      description: "Synthetic only",
      publishedAt: "2026-01-01T00:00:00Z",
    },
    contentDetails: { itemCount: items.length },
    status: { privacyStatus: "public" },
  };
  const pageMap = pages ?? new Map([
    ["__first__", { items, pageInfo: { totalResults: items.length } }],
  ]);
  const fetchImpl = async (url) => {
    const parsed = new URL(url);
    const resource = parsed.pathname.split("/").at(-1);
    requests.push({
      resource,
      params: Object.fromEntries(parsed.searchParams),
    });
    if (resource === failResource) return response({}, 503);
    if (resource === "playlists") return response({ items: [playlistBody] });
    if (resource === "playlistItems") {
      const token = parsed.searchParams.get("pageToken") ?? "__first__";
      const page = pageMap.get(token);
      if (page?.status) return response({}, page.status);
      return response(page ?? { items: [], pageInfo: { totalResults: 0 } });
    }
    if (resource === "videos") {
      const ids = parsed.searchParams.get("id").split(",");
      const rows = typeof videos === "function"
        ? videos(ids)
        : videos ?? ids.map((id) => video(id));
      return response({ items: rows });
    }
    return response({}, 404);
  };
  return { fetchImpl, requests };
}

async function run(overrides = {}) {
  const transport = overrides.transport ?? fakeTransport();
  const report = await runP0DataApiInventory({
    collections: overrides.collections ?? [collection()],
    apiKey: Object.hasOwn(overrides, "apiKey") ? overrides.apiKey : "synthetic-secret-key",
    fetchImpl: transport.fetchImpl,
    observedAt: overrides.observedAt ?? "2026-08-03T00:00:00.000Z",
    requestRegion: overrides.requestRegion ?? "KR",
    timeoutMs: 1000,
  });
  return { report, transport };
}

test("DI-01 runner fixture is bound to exactly the three approved P0 collections", () => {
  assert.deepEqual(
    new Set(p0Fixture.collections.map((row) => row.collectionId)),
    new Set([
      "mit-14-12-2025f",
      "yale-econ-252-2011s",
      "stanford-cs336-2026s",
    ]),
  );
});

test("DI-02 missing credential is explicit NOT RUN and performs zero requests", async () => {
  let requests = 0;
  const report = await runP0DataApiInventory({
    collections: p0Fixture.collections,
    apiKey: "",
    fetchImpl: async () => {
      requests += 1;
      throw new Error("must not run");
    },
    observedAt: "2026-08-03T00:00:00.000Z",
  });
  assert.equal(report.state, "not_run");
  assert.equal(report.reason, "YOUTUBE_API_KEY_unset");
  assert.equal(requests, 0);
  assert.ok(report.collections.every((row) => row.commitEligible === false));
});

test("DI-03 exact playlist pagination reaches EOF before snapshot candidacy", async () => {
  const pages = new Map([
    ["__first__", {
      items: [playlistItem(0)],
      nextPageToken: "page-2",
      pageInfo: { totalResults: 2 },
    }],
    ["page-2", {
      items: [playlistItem(1)],
      pageInfo: { totalResults: 2 },
    }],
  ]);
  const { report, transport } = await run({
    transport: fakeTransport({ pages }),
  });
  const result = report.collections[0];
  assert.equal(report.state, "completed_with_holds");
  assert.equal(result.state, "complete_for_endpoint");
  assert.equal(result.commitEligible, true);
  assert.equal(result.memberships.length, 2);
  assert.equal(result.requestCounts.playlistItems, 2);
  assert.match(result.snapshotCandidateHash, /^[a-f0-9]{64}$/);
  assert.equal(
    transport.requests.filter((request) => request.resource === "playlistItems").length,
    2,
  );
});

test("a different or absent playlist id is rejected before fetching memberships", async () => {
  for (const id of ["PLAnotherCourse", undefined]) {
    const transport = fakeTransport({ playlist: {
      id, snippet: { channelId: "UCSourceOwner00000000001" }, contentDetails: { itemCount: 2 },
    } });
    const { report } = await run({ transport });
    const result = report.collections[0];
    assert.equal(result.state, "partial");
    assert.equal(result.safeReason, "playlist_identity_mismatch");
    assert.equal(result.commitEligible, false);
    assert.equal(result.snapshotCandidateHash, null);
    assert.equal(result.removalFactsEmitted, 0);
    assert.deepEqual(transport.requests.map(({ resource }) => resource), ["playlists"]);
  }
});

test("an unbound or conflicting item on the last page cannot certify the first page", async () => {
  for (const identity of [{ playlistId: undefined }, { playlistId: "PLDifferent" },
    { resourceId: { videoId: "VID-OTHER" } }]) {
    const second = playlistItem(1);
    Object.assign(second.snippet, identity);
    const pages = new Map([
      ["__first__", { items: [playlistItem(0)], nextPageToken: "two" }],
      ["two", { items: [second] }],
    ]);
    const { report, transport } = await run({ transport: fakeTransport({ pages }) });
    const result = report.collections[0];
    assert.equal(result.state, "partial");
    assert.equal(result.commitEligible, false);
    assert.deepEqual(result.memberships, []);
    assert.equal(result.removalFactsEmitted, 0);
    assert.equal(result.snapshotCandidateHash, null);
    assert.equal(transport.requests.some(r => r.resource === "videos"), false);
  }
});

test("DI-04 playlist-item identity preserves duplicate video occurrences", async () => {
  const items = [
    playlistItem(0),
    playlistItem(1, {
      id: "PLI-duplicate-occurrence",
      snippet: {
        ...playlistItem(1).snippet,
        resourceId: { videoId: "VID-0" },
      },
      contentDetails: {
        ...playlistItem(1).contentDetails,
        videoId: "VID-0",
      },
    }),
  ];
  const { report } = await run({ transport: fakeTransport({ items }) });
  const result = report.collections[0];
  assert.equal(result.memberships.length, 2);
  assert.equal(result.capabilities.length, 1);
  assert.equal(result.duplicateVideoMembershipCount, 1);
  assert.ok(result.blockers.includes("duplicate_video_membership_review"));
});

test("DI-05 videos.list is split into batches of at most fifty unique IDs", async () => {
  const items = Array.from({ length: 51 }, (_, index) => playlistItem(index));
  const pages = new Map([
    ["__first__", {
      items: items.slice(0, 50),
      nextPageToken: "page-2",
      pageInfo: { totalResults: 51 },
    }],
    ["page-2", {
      items: items.slice(50),
      pageInfo: { totalResults: 51 },
    }],
  ]);
  const transport = fakeTransport({
    items,
    pages,
    playlist: {
      id: "PLTestCourse",
      snippet: { channelId: "UCSourceOwner00000000001", title: "51 items" },
      contentDetails: { itemCount: 51 },
      status: { privacyStatus: "public" },
    },
  });
  const { report } = await run({
    collections: [collection({ inventoryExpectation: { itemCount: 51 } })],
    transport,
  });
  assert.equal(report.collections[0].requestCounts.videos, 2);
  const videoRequests = transport.requests.filter((request) => request.resource === "videos");
  assert.deepEqual(videoRequests.map((request) => request.params.id.split(",").length), [50, 1]);
  assert.equal(limits.videosBatchSize, 50);
});

test("DI-06 a later-page failure retains no partial snapshot or removal facts", async () => {
  const pages = new Map([
    ["__first__", {
      items: [playlistItem(0)],
      nextPageToken: "page-2",
      pageInfo: { totalResults: 2 },
    }],
    ["page-2", { status: 503 }],
  ]);
  const { report } = await run({ transport: fakeTransport({ pages }) });
  const result = report.collections[0];
  assert.equal(report.state, "partial");
  assert.equal(result.commitEligible, false);
  assert.equal(result.stagedMembershipCount, 1);
  assert.deepEqual(result.memberships, []);
  assert.equal(result.removalFactsEmitted, 0);
});

test("DI-07 duplicate or non-contiguous positions fail the entire candidate snapshot", async () => {
  const items = [
    playlistItem(0),
    playlistItem(1, { snippet: { ...playlistItem(1).snippet, position: 0 } }),
  ];
  const { report } = await run({ transport: fakeTransport({ items }) });
  assert.equal(report.collections[0].state, "partial");
  assert.equal(report.collections[0].safeReason, "invalid_membership_snapshot_shape");
});

test("DI-08 videos.list omissions stay unknown and block activation", async () => {
  const transport = fakeTransport({ videos: (ids) => [video(ids[0])] });
  const { report } = await run({ transport });
  const result = report.collections[0];
  assert.equal(result.state, "complete_for_endpoint");
  assert.equal(result.capabilityCoverage.unknownItems, 1);
  assert.equal(result.capabilities[1].omissionReason, "videos_list_omitted_unknown");
  assert.equal(result.activationEligible, false);
});

test("DI-09 age and request-region restrictions are not embed or external candidates", async () => {
  const transport = fakeTransport({
    videos: (ids) => [
      video(ids[0], {
        contentDetails: { duration: "PT1H", contentRating: { ytRating: "ytAgeRestricted" } },
      }),
      video(ids[1], {
        contentDetails: { duration: "PT1H", regionRestriction: { blocked: ["KR"] } },
      }),
    ],
  });
  const { report } = await run({ transport });
  assert.equal(report.collections[0].capabilityCoverage.unavailableOrRestricted, 2);
  assert.ok(
    report.collections[0].capabilities.every(
      (capability) => capability.embedCapability === "unavailable_or_restricted",
    ),
  );
});

test("DI-10 non-embeddable public video remains only an external candidate", async () => {
  const transport = fakeTransport({
    videos: (ids) => ids.map((id) =>
      video(id, { status: { ...video(id).status, embeddable: false } }),
    ),
  });
  const { report } = await run({ transport });
  assert.equal(report.collections[0].capabilityCoverage.externalOnlyCandidates, 2);
  assert.equal(report.collections[0].capabilityCoverage.learnerPlaybackEligibleItems, 0);
});

test("DI-11 playlist and item ownership mismatch opens review without rewriting owner", async () => {
  const items = [
    playlistItem(0, {
      snippet: { ...playlistItem(0).snippet, videoOwnerChannelId: "UCOtherOwner" },
    }),
    playlistItem(1),
  ];
  const playlist = {
    id: "PLTestCourse",
    snippet: { channelId: "UCOtherPlaylistOwner", title: "Cross-owned playlist" },
    contentDetails: { itemCount: 2 },
    status: { privacyStatus: "public" },
  };
  const { report } = await run({ transport: fakeTransport({ items, playlist }) });
  const result = report.collections[0];
  assert.equal(result.playlistOwnerMatchesSource, false);
  assert.equal(result.ownerMismatchCount, 1);
  assert.equal(result.capabilityOwnerMismatchCount, 0);
  assert.ok(result.blockers.includes("playlist_owner_mismatch_review"));
  assert.equal(result.providerOwnerChannelId, "UCOtherPlaylistOwner");
});

test("DI-12 credential and raw provider responses never enter the report", async () => {
  const secret = "synthetic-secret-do-not-record";
  const { report } = await run({ apiKey: secret });
  const serialized = JSON.stringify(report);
  assert.equal(serialized.includes(secret), false);
  assert.equal(report.secretsRecorded, false);
  assert.equal(report.rawResponsesStored, false);
  assert.equal(serialized.includes("https://www.googleapis.com"), false);
});

test("DI-13 provider metadata receives a deadline exactly thirty days from observation", async () => {
  const { report } = await run({ observedAt: "2026-08-03T00:00:00.000Z" });
  assert.equal(report.collections[0].refreshDueAt, "2026-09-02T00:00:00.000Z");
  assert.equal(limits.retentionDays, 30);
});

test("DI-14 public-UI expectation remains advisory and may not falsify API completeness", async () => {
  const { report } = await run({
    collections: [collection({ inventoryExpectation: { itemCount: 99 } })],
  });
  const result = report.collections[0];
  assert.equal(result.state, "complete_for_endpoint");
  assert.equal(result.expectedUiAdvisoryCount, 99);
  assert.equal(result.uiAdvisoryCountDelta, -97);
  assert.ok(result.blockers.includes("api_ui_count_mismatch_review"));
});

test("DI-15 playlist resource count mismatch fails closed as a concurrent snapshot change", async () => {
  const playlist = {
    id: "PLTestCourse",
    snippet: { channelId: "UCSourceOwner00000000001", title: "Changed" },
    contentDetails: { itemCount: 3 },
    status: { privacyStatus: "public" },
  };
  const { report } = await run({ transport: fakeTransport({ playlist }) });
  assert.equal(report.collections[0].state, "partial");
  assert.equal(
    report.collections[0].safeReason,
    "playlist_item_count_changed_or_mismatched",
  );
});

test("DI-16 pagination cycles are detected and never committed", async () => {
  const pages = new Map([
    ["__first__", {
      items: [playlistItem(0)],
      nextPageToken: "loop",
      pageInfo: { totalResults: 2 },
    }],
    ["loop", {
      items: [playlistItem(1)],
      nextPageToken: "loop",
      pageInfo: { totalResults: 2 },
    }],
  ]);
  const { report } = await run({ transport: fakeTransport({ pages }) });
  assert.equal(report.collections[0].safeReason, "playlist_pagination_cycle");
  assert.equal(report.collections[0].commitEligible, false);
});

test("DI-17 malformed provider item becomes a safe partial result instead of escaping", async () => {
  const malformed = playlistItem(0);
  delete malformed.id;
  const { report } = await run({
    collections: [collection({ inventoryExpectation: { itemCount: 1 } })],
    transport: fakeTransport({ items: [malformed] }),
  });
  assert.equal(report.state, "partial");
  assert.equal(report.collections[0].safeReason, "invalid_provider_response_shape");
  assert.deepEqual(report.collections[0].memberships, []);
});

test("DI-18 complete inventory is still held from monitoring, Catalog and Home", async () => {
  const { report } = await run();
  const result = report.collections[0];
  assert.equal(result.activationEligible, false);
  assert.equal(result.publicationImpact, "none");
  assert.equal(result.homeImpact, "none");
  assert.ok(result.blockers.includes("item_rights_review_incomplete"));
  assert.ok(result.blockers.includes("runtime_origin_probe_not_run"));
  assert.ok(result.blockers.includes("human_activation_required"));
});

test("DI-19 duplicate or unrequested videos.list rows invalidate the batch", async () => {
  const transport = fakeTransport({
    videos: (ids) => [video(ids[0]), video(ids[0])],
  });
  const { report } = await run({ transport });
  assert.equal(report.collections[0].state, "partial");
  assert.equal(report.collections[0].safeReason, "invalid_video_batch_shape");
});

test("DI-20 request region is normalized and invalid region scope is rejected", async () => {
  const { report } = await run({ requestRegion: "kr" });
  assert.equal(report.requestRegion, "KR");
  assert.ok(report.collections[0].capabilities.every((row) => row.requestRegion === "KR"));
  await assert.rejects(
    () => run({ requestRegion: "GLOBAL" }),
    /invalid_request_region/,
  );
});

test("DI-21 unlisted items in an exact playlist remain scoped review candidates", async () => {
  const transport = fakeTransport({
    videos: (ids) => ids.map((id) =>
      video(id, {
        status: {
          ...video(id).status,
          privacyStatus: "unlisted",
          embeddable: true,
        },
      }),
    ),
  });
  const { report } = await run({ transport });
  const result = report.collections[0];
  assert.equal(result.capabilityCoverage.unlistedPlaylistCandidates, 2);
  assert.equal(result.capabilityCoverage.unavailableOrRestricted, 0);
  assert.ok(
    result.capabilities.every(
      (capability) =>
        capability.embedCapability === "unlisted_playlist_candidate" &&
        capability.availability === "unlisted_via_exact_playlist",
    ),
  );
  assert.ok(result.blockers.includes("unlisted_exact_playlist_item_review"));
  assert.equal(result.activationEligible, false);
});
