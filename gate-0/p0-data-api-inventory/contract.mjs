import { createHash } from "node:crypto";

const API_BASE = "https://www.googleapis.com/youtube/v3/";
const MAX_PAGE_SIZE = 50;
const MAX_VIDEO_BATCH = 50;
const RETENTION_DAYS = 30;

function requiredString(value, field) {
  if (typeof value !== "string" || value.trim() === "") {
    throw new Error(`invalid_${field}`);
  }
  return value.trim();
}

function requiredTimestamp(value, field) {
  const timestamp = requiredString(value, field);
  if (Number.isNaN(Date.parse(timestamp))) throw new Error(`invalid_${field}`);
  return timestamp;
}

function sha256(value) {
  return createHash("sha256").update(value).digest("hex");
}

function chunk(values, size) {
  const result = [];
  for (let index = 0; index < values.length; index += size) {
    result.push(values.slice(index, index + size));
  }
  return result;
}

function sourceChannelId(sourceKey) {
  const value = requiredString(sourceKey, "source_key");
  if (!value.startsWith("youtube:")) throw new Error("invalid_youtube_source_key");
  const channelId = requiredString(
    value.slice("youtube:".length),
    "source_channel_id",
  );
  if (!/^UC[A-Za-z0-9_-]{20,}$/.test(channelId)) {
    throw new Error("invalid_youtube_source_channel_id");
  }
  return channelId;
}

function validateCollectionInput(collection) {
  requiredString(collection.collectionId, "collection_id");
  sourceChannelId(collection.sourceKey);
  requiredString(collection.providerPlaylistId, "provider_playlist_id");
  if (collection.officialAuthority?.status !== "verified") {
    throw new Error("verified_official_authority_required");
  }
  return true;
}

function refreshDueAt(observedAt) {
  return new Date(
    Date.parse(observedAt) + RETENTION_DAYS * 24 * 60 * 60 * 1000,
  ).toISOString();
}

function safeFailure(status, error = null) {
  if (error?.name === "AbortError") return "timeout";
  if (error instanceof TypeError) return "network_error";
  if (status === 400) return "invalid_request";
  if (status === 401) return "credential_rejected";
  if (status === 403) return "forbidden_or_quota";
  if (status === 404) return "not_found";
  if (status === 429) return "quota_or_rate_limited";
  if (status >= 500) return "provider_unavailable";
  return "unexpected_provider_response";
}

function endpointUrl(resource, params, apiKey) {
  const url = new URL(resource, API_BASE);
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null && value !== "") {
      url.searchParams.set(key, String(value));
    }
  }
  url.searchParams.set("key", apiKey);
  return url;
}

async function fetchJson({ resource, params, apiKey, fetchImpl, timeoutMs }) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  let response;
  try {
    response = await fetchImpl(endpointUrl(resource, params, apiKey), {
      method: "GET",
      signal: controller.signal,
      headers: { "user-agent": "Openbound-Gate0-P0-Inventory/1.0" },
    });
    if (!response?.ok) {
      return {
        ok: false,
        status: Number.isInteger(response?.status) ? response.status : null,
        safeReason: safeFailure(response?.status ?? 0),
      };
    }
    const data = await response.json();
    if (!data || typeof data !== "object" || !Array.isArray(data.items)) {
      return { ok: false, status: response.status, safeReason: "invalid_json_shape" };
    }
    return { ok: true, status: response.status, data };
  } catch (error) {
    return { ok: false, status: null, safeReason: safeFailure(0, error) };
  } finally {
    clearTimeout(timer);
  }
}

function regionBlocked(regionRestriction, requestRegion) {
  const allowed = regionRestriction?.allowed;
  const blocked = regionRestriction?.blocked;
  if (Array.isArray(allowed)) return !allowed.includes(requestRegion);
  if (Array.isArray(blocked)) return blocked.includes(requestRegion);
  return false;
}

function normalizeVideoCapability(video, requestRegion) {
  const status = video.status ?? {};
  const details = video.contentDetails ?? {};
  const ageRestricted = details.contentRating?.ytRating === "ytAgeRestricted";
  const blockedInRequestRegion = regionBlocked(
    details.regionRestriction,
    requestRegion,
  );
  const processedAndRegionAvailable =
    status.uploadStatus === "processed" &&
    !blockedInRequestRegion &&
    !ageRestricted;
  const publiclyAvailable =
    status.privacyStatus === "public" && processedAndRegionAvailable;
  const unlistedPlaylistCandidate =
    status.privacyStatus === "unlisted" && processedAndRegionAvailable;
  const embedCapability =
    publiclyAvailable && status.embeddable === true && !ageRestricted
      ? "embed_candidate"
      : publiclyAvailable
        ? "external_only_candidate"
        : unlistedPlaylistCandidate
          ? "unlisted_playlist_candidate"
        : "unavailable_or_restricted";

  return {
    videoId: requiredString(video.id, "video_id"),
    title: video.snippet?.title ?? null,
    providerOwnerChannelId: video.snippet?.channelId ?? null,
    publishedAt: video.snippet?.publishedAt ?? null,
    duration: details.duration ?? null,
    captionIndicator: details.caption ?? null,
    privacyStatus: status.privacyStatus ?? null,
    uploadStatus: status.uploadStatus ?? null,
    embeddable: status.embeddable ?? null,
    license: status.license ?? null,
    madeForKids: status.madeForKids ?? null,
    ageRestricted,
    regionRestriction: details.regionRestriction ?? null,
    requestRegion,
    blockedInRequestRegion,
    availability: publiclyAvailable
      ? "available"
      : unlistedPlaylistCandidate
        ? "unlisted_via_exact_playlist"
        : "unavailable_or_restricted",
    embedCapability,
    rightsDecision: "not_reviewed",
    learnerPlaybackEligible: false,
  };
}

function omittedCapability(videoId, requestRegion) {
  return {
    videoId,
    apiOmitted: true,
    omissionReason: "videos_list_omitted_unknown",
    requestRegion,
    availability: "unknown",
    embedCapability: "unknown",
    rightsDecision: "not_reviewed",
    learnerPlaybackEligible: false,
  };
}

function snapshotCandidateHash(collectionId, memberships, capabilities) {
  return sha256(
    JSON.stringify({
      collectionId,
      memberships: [...memberships].sort((a, b) => a.position - b.position),
      capabilities: [...capabilities].sort((a, b) =>
        a.videoId.localeCompare(b.videoId),
      ),
    }),
  );
}

async function inspectCollection({
  collection,
  apiKey,
  fetchImpl,
  observedAt,
  requestRegion,
  timeoutMs,
}) {
  validateCollectionInput(collection);
  const expectedOwnerChannelId = sourceChannelId(collection.sourceKey);
  const base = {
    collectionId: collection.collectionId,
    sourceKey: collection.sourceKey,
    providerPlaylistId: collection.providerPlaylistId,
    inventoryScope: "api_visible_public_exact_playlist",
    observedAt,
    dataClass: "youtube_non_authorized_api_data",
    refreshDueAt: refreshDueAt(observedAt),
    rawResponsesStored: false,
    publicationImpact: "none",
    homeImpact: "none",
  };

  const playlistResult = await fetchJson({
    resource: "playlists",
    params: {
      part: "snippet,contentDetails,status",
      id: collection.providerPlaylistId,
      maxResults: 1,
    },
    apiKey,
    fetchImpl,
    timeoutMs,
  });
  const playlist = playlistResult.ok && playlistResult.data.items[0];
  if (!playlistResult.ok || playlistResult.data.items.length !== 1 ||
      playlist?.id !== collection.providerPlaylistId) {
    return {
      ...base,
      state: "partial",
      safeReason: !playlistResult.ok ? playlistResult.safeReason
        : playlistResult.data.items.length !== 1 ? "playlist_identity_not_exactly_one"
          : "playlist_identity_mismatch",
      requestCounts: { playlists: 1, playlistItems: 0, videos: 0 },
      commitEligible: false,
      snapshotCandidateHash: null,
      memberships: [],
      capabilities: [],
      removalFactsEmitted: 0,
    };
  }

  const providerOwnerChannelId = playlist.snippet?.channelId ?? null;
  const playlistReportedItemCount = playlist.contentDetails?.itemCount;
  const playlistOwnerMatchesSource = providerOwnerChannelId === expectedOwnerChannelId;
  const memberships = [];
  const pageTotals = [];
  const seenPageTokens = new Set();
  let nextPageToken = null;
  let playlistItemRequests = 0;
  let inconsistentVideoId = false;

  do {
    const tokenKey = nextPageToken ?? "__first__";
    if (seenPageTokens.has(tokenKey)) {
      return {
        ...base,
        state: "partial",
        safeReason: "playlist_pagination_cycle",
        requestCounts: { playlists: 1, playlistItems: playlistItemRequests, videos: 0 },
        commitEligible: false,
        snapshotCandidateHash: null,
        memberships: [],
        stagedMembershipCount: memberships.length,
        capabilities: [],
        removalFactsEmitted: 0,
      };
    }
    seenPageTokens.add(tokenKey);
    const page = await fetchJson({
      resource: "playlistItems",
      params: {
        part: "snippet,contentDetails,status",
        playlistId: collection.providerPlaylistId,
        maxResults: MAX_PAGE_SIZE,
        pageToken: nextPageToken,
      },
      apiKey,
      fetchImpl,
      timeoutMs,
    });
    playlistItemRequests += 1;
    if (!page.ok) {
      return {
        ...base,
        state: "partial",
        safeReason: page.safeReason,
        requestCounts: { playlists: 1, playlistItems: playlistItemRequests, videos: 0 },
        commitEligible: false,
        snapshotCandidateHash: null,
        memberships: [],
        stagedMembershipCount: memberships.length,
        capabilities: [],
        removalFactsEmitted: 0,
      };
    }
    if (Number.isInteger(page.data.pageInfo?.totalResults)) {
      pageTotals.push(page.data.pageInfo.totalResults);
    }
    for (const item of page.data.items) {
      const detailsId = item.contentDetails?.videoId;
      const resourceId = item.snippet?.resourceId?.videoId;
      if (detailsId != null && resourceId != null && detailsId !== resourceId) {
        inconsistentVideoId = true;
      }
      memberships.push({
        sourceId: collection.sourceKey,
        collectionId: collection.collectionId,
        membershipId: requiredString(item.id, "playlist_item_id"),
        videoId: requiredString(detailsId ?? resourceId, "playlist_item_video_id"),
        position: item.snippet?.position,
        playlistId: item.snippet?.playlistId,
        providerOwnerChannelId: item.snippet?.videoOwnerChannelId ?? null,
        itemAddedAt: item.snippet?.publishedAt ?? null,
        videoPublishedAt: item.contentDetails?.videoPublishedAt ?? null,
        privacyStatus: item.status?.privacyStatus ?? null,
        etag: item.etag ?? null,
      });
    }
    nextPageToken = page.data.nextPageToken ?? null;
  } while (nextPageToken);

  const membershipIds = memberships.map((row) => row.membershipId);
  const positions = memberships.map((row) => row.position);
  const reportedTotalsStable = new Set(pageTotals).size <= 1;
  const reportedTotal = pageTotals.at(-1) ?? null;
  const membershipShapeValid =
    !inconsistentVideoId &&
    new Set(membershipIds).size === memberships.length &&
    positions.every((position) => Number.isInteger(position) && position >= 0) &&
    new Set(positions).size === memberships.length &&
    [...positions].sort((a, b) => a - b).every((position, index) => position === index) &&
    memberships.every((row) => row.playlistId === collection.providerPlaylistId);
  const countsMatch =
    reportedTotalsStable &&
    (reportedTotal === null || reportedTotal === memberships.length) &&
    (!Number.isInteger(playlistReportedItemCount) ||
      playlistReportedItemCount === memberships.length);

  if (!membershipShapeValid || !countsMatch) {
    return {
      ...base,
      state: "partial",
      safeReason: !membershipShapeValid
        ? "invalid_membership_snapshot_shape"
        : "playlist_item_count_changed_or_mismatched",
      requestCounts: { playlists: 1, playlistItems: playlistItemRequests, videos: 0 },
      commitEligible: false,
      snapshotCandidateHash: null,
      memberships: [],
      stagedMembershipCount: memberships.length,
      capabilities: [],
      removalFactsEmitted: 0,
    };
  }

  const videoIds = [...new Set(memberships.map((row) => row.videoId))];
  const capabilitiesById = new Map();
  let videoRequests = 0;
  for (const videoBatch of chunk(videoIds, MAX_VIDEO_BATCH)) {
    const response = await fetchJson({
      resource: "videos",
      params: {
        part: "snippet,contentDetails,status,player,liveStreamingDetails",
        id: videoBatch.join(","),
        maxResults: MAX_VIDEO_BATCH,
      },
      apiKey,
      fetchImpl,
      timeoutMs,
    });
    videoRequests += 1;
    if (!response.ok) {
      return {
        ...base,
        state: "partial",
        safeReason: response.safeReason,
        requestCounts: {
          playlists: 1,
          playlistItems: playlistItemRequests,
          videos: videoRequests,
        },
        commitEligible: false,
        snapshotCandidateHash: null,
        memberships: [],
        stagedMembershipCount: memberships.length,
        capabilities: [],
        removalFactsEmitted: 0,
      };
    }
    const responseVideoIds = response.data.items.map((video) => video?.id);
    if (
      responseVideoIds.some(
        (videoId) => typeof videoId !== "string" || !videoBatch.includes(videoId),
      ) ||
      new Set(responseVideoIds).size !== responseVideoIds.length
    ) {
      return {
        ...base,
        state: "partial",
        safeReason: "invalid_video_batch_shape",
        requestCounts: {
          playlists: 1,
          playlistItems: playlistItemRequests,
          videos: videoRequests,
        },
        commitEligible: false,
        snapshotCandidateHash: null,
        memberships: [],
        stagedMembershipCount: memberships.length,
        capabilities: [],
        removalFactsEmitted: 0,
      };
    }
    for (const video of response.data.items) {
      const capability = normalizeVideoCapability(video, requestRegion);
      capabilitiesById.set(capability.videoId, capability);
    }
  }
  const capabilities = videoIds.map(
    (videoId) =>
      capabilitiesById.get(videoId) ?? omittedCapability(videoId, requestRegion),
  );
  const unknownItems = capabilities.filter(
    (capability) => capability.embedCapability === "unknown",
  ).length;
  const embedCandidates = capabilities.filter(
    (capability) => capability.embedCapability === "embed_candidate",
  ).length;
  const externalOnlyCandidates = capabilities.filter(
    (capability) => capability.embedCapability === "external_only_candidate",
  ).length;
  const unlistedPlaylistCandidates = capabilities.filter(
    (capability) => capability.embedCapability === "unlisted_playlist_candidate",
  ).length;
  const unavailableOrRestricted = capabilities.filter(
    (capability) => capability.embedCapability === "unavailable_or_restricted",
  ).length;
  const ownerMismatchCount = memberships.filter(
    (row) =>
      row.providerOwnerChannelId &&
      row.providerOwnerChannelId !== expectedOwnerChannelId,
  ).length;
  const itemOwnerUnknownCount = memberships.filter(
    (row) => !row.providerOwnerChannelId,
  ).length;
  const capabilityOwnerMismatchCount = capabilities.filter(
    (row) =>
      row.providerOwnerChannelId &&
      row.providerOwnerChannelId !== expectedOwnerChannelId,
  ).length;
  const capabilityOwnerUnknownCount = capabilities.filter(
    (row) => !row.apiOmitted && !row.providerOwnerChannelId,
  ).length;
  const duplicateVideoMembershipCount =
    memberships.length - new Set(memberships.map((row) => row.videoId)).size;
  const expectedUiCount = collection.inventoryExpectation?.itemCount ?? null;

  return {
    ...base,
    state: "complete_for_endpoint",
    safeReason: null,
    providerOwnerChannelId,
    expectedOwnerChannelId,
    playlistOwnerMatchesSource,
    ownerMismatchCount,
    itemOwnerUnknownCount,
    capabilityOwnerMismatchCount,
    capabilityOwnerUnknownCount,
    duplicateVideoMembershipCount,
    playlist: {
      playlistId: collection.providerPlaylistId,
      title: playlist.snippet?.title ?? null,
      description: playlist.snippet?.description ?? null,
      publishedAt: playlist.snippet?.publishedAt ?? null,
      privacyStatus: playlist.status?.privacyStatus ?? null,
      providerItemCount: playlist.contentDetails?.itemCount ?? null,
      etag: playlist.etag ?? null,
    },
    apiVisibleMembershipCount: memberships.length,
    expectedUiAdvisoryCount: expectedUiCount,
    uiAdvisoryCountDelta:
      Number.isInteger(expectedUiCount) ? memberships.length - expectedUiCount : null,
    requestCounts: {
      playlists: 1,
      playlistItems: playlistItemRequests,
      videos: videoRequests,
    },
    capabilityCoverage: {
      uniqueVideos: videoIds.length,
      embedCandidates,
      externalOnlyCandidates,
      unlistedPlaylistCandidates,
      unavailableOrRestricted,
      unknownItems,
      rightsReviewedItems: 0,
      learnerPlaybackEligibleItems: 0,
    },
    commitEligible: true,
    activationEligible: false,
    blockers: [
      ...(playlistOwnerMatchesSource ? [] : ["playlist_owner_mismatch_review"]),
      ...(ownerMismatchCount > 0 ? ["item_owner_mismatch_review"] : []),
      ...(itemOwnerUnknownCount > 0 ? ["item_owner_unknown_review"] : []),
      ...(capabilityOwnerMismatchCount > 0
        ? ["capability_owner_mismatch_review"]
        : []),
      ...(capabilityOwnerUnknownCount > 0
        ? ["capability_owner_unknown_review"]
        : []),
      ...(duplicateVideoMembershipCount > 0
        ? ["duplicate_video_membership_review"]
        : []),
      ...(unknownItems > 0 ? ["item_capability_unknown"] : []),
      ...(unlistedPlaylistCandidates > 0
        ? ["unlisted_exact_playlist_item_review"]
        : []),
      ...(Number.isInteger(expectedUiCount) && expectedUiCount !== memberships.length
        ? ["api_ui_count_mismatch_review"]
        : []),
      "item_rights_review_incomplete",
      "runtime_origin_probe_not_run",
      "human_activation_required",
    ],
    snapshotCandidateHash: snapshotCandidateHash(
      collection.collectionId,
      memberships,
      capabilities,
    ),
    memberships,
    capabilities,
    removalFactsEmitted: 0,
  };
}

export async function runP0DataApiInventory({
  collections,
  apiKey,
  fetchImpl = fetch,
  observedAt = new Date().toISOString(),
  requestRegion = "KR",
  timeoutMs = 15_000,
}) {
  if (!Array.isArray(collections) || collections.length === 0) {
    throw new Error("collections_required");
  }
  for (const collection of collections) validateCollectionInput(collection);
  const normalizedObservedAt = requiredTimestamp(observedAt, "observed_at");
  const normalizedRequestRegion = requiredString(
    requestRegion,
    "request_region",
  ).toUpperCase();
  if (!/^[A-Z]{2}$/.test(normalizedRequestRegion)) {
    throw new Error("invalid_request_region");
  }
  const collectionIds = collections.map((collection) => collection.collectionId);
  if (new Set(collectionIds).size !== collectionIds.length) {
    throw new Error("duplicate_collection_id");
  }
  if (typeof apiKey !== "string" || apiKey.trim() === "") {
    return {
      schemaVersion: 1,
      generatedAt: normalizedObservedAt,
      requestMode: "read_only",
      state: "not_run",
      reason: "YOUTUBE_API_KEY_unset",
      requestRegion: normalizedRequestRegion,
      secretsRecorded: false,
      rawResponsesStored: false,
      publicationImpact: "none",
      homeImpact: "none",
      collections: collections.map((collection) => ({
        collectionId: collection.collectionId,
        providerPlaylistId: collection.providerPlaylistId,
        state: "not_run",
        reason: "youtube_data_api_credential_missing",
        commitEligible: false,
        activationEligible: false,
      })),
    };
  }
  const normalizedApiKey = apiKey.trim();
  const results = [];
  for (const collection of collections) {
    try {
      results.push(
        await inspectCollection({
          collection,
          apiKey: normalizedApiKey,
          fetchImpl,
          observedAt: normalizedObservedAt,
          requestRegion: normalizedRequestRegion,
          timeoutMs,
        }),
      );
    } catch {
      results.push({
        collectionId: collection.collectionId,
        sourceKey: collection.sourceKey,
        providerPlaylistId: collection.providerPlaylistId,
        inventoryScope: "api_visible_public_exact_playlist",
        observedAt: normalizedObservedAt,
        dataClass: "youtube_non_authorized_api_data",
        refreshDueAt: refreshDueAt(normalizedObservedAt),
        rawResponsesStored: false,
        publicationImpact: "none",
        homeImpact: "none",
        state: "partial",
        safeReason: "invalid_provider_response_shape",
        requestCounts: { playlists: 0, playlistItems: 0, videos: 0 },
        commitEligible: false,
        snapshotCandidateHash: null,
        memberships: [],
        capabilities: [],
        removalFactsEmitted: 0,
      });
    }
  }
  const partialCount = results.filter((result) => result.state !== "complete_for_endpoint").length;
  return {
    schemaVersion: 1,
    generatedAt: normalizedObservedAt,
    requestMode: "read_only",
    state: partialCount === 0 ? "completed_with_holds" : "partial",
    requestRegion: normalizedRequestRegion,
    secretsRecorded: false,
    rawResponsesStored: false,
    publicationImpact: "none",
    homeImpact: "none",
    summary: {
      collectionsRequested: collections.length,
      collectionsCompleteForEndpoint: collections.length - partialCount,
      collectionsPartial: partialCount,
      collectionsActivationEligible: 0,
      requestCounts: results.reduce(
        (sum, result) => ({
          playlists: sum.playlists + (result.requestCounts?.playlists ?? 0),
          playlistItems: sum.playlistItems + (result.requestCounts?.playlistItems ?? 0),
          videos: sum.videos + (result.requestCounts?.videos ?? 0),
        }),
        { playlists: 0, playlistItems: 0, videos: 0 },
      ),
    },
    collections: results,
  };
}

export const limits = Object.freeze({
  playlistItemsPageSize: MAX_PAGE_SIZE,
  videosBatchSize: MAX_VIDEO_BATCH,
  retentionDays: RETENTION_DAYS,
});
