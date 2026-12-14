import { inspectYoutubeCollections } from "./youtube-inventory.mjs";

const API = "https://www.googleapis.com/youtube/v3/";
const CHANNEL_ID = /^UC[A-Za-z0-9_-]{22}$/;
const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;
const PLAYLIST_ID = /^[A-Za-z0-9_-]{8,100}$/;
const PAGE_SIZE = 50;
const COURSE_AUTHORITY = "official_course_page";

function timestamp(value) {
  // Date.parse also accepts "0" and silently carries February 30 into March.
  // Accept normal provider instants, but not locale dates or invalid calendar days.
  if (typeof value !== "string" || !/^\d{4}-\d\d-\d\dT(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)$/.test(value) ||
      !Number.isFinite(Date.parse(value)) || new Date(value.slice(0,10)).toISOString().slice(0,10) !== value.slice(0,10)) {
    throw new Error("invalid_timestamp");
  }
  const normalized = new Date(value).toISOString();
  if (normalized.length !== 24) throw new Error("invalid_timestamp");
  return normalized;
}

function candidate(videoId, publishedAt, firstSeenAt) {
  return { videoId, publishedAt, firstSeenAt, reviewState: "pending", publicationEligible: false };
}

function membershipKey({ videoId, playlistId }) {
  return `${videoId}:${playlistId}`;
}

function hasCourseAuthority(authority) {
  if (authority?.status !== "verified" || authority.authority !== COURSE_AUTHORITY ||
      typeof authority.url !== "string") return false;
  try {
    const url = new URL(authority.url);
    return url.protocol === "https:" && !url.username && !url.password;
  } catch {
    return false;
  }
}

function restoreState(channelId, collectionsByPlaylist, prior) {
  const candidates = new Map();
  const memberships = new Map();
  const collectionCheckedAt = new Map();
  if (prior === undefined) return { candidates, memberships, collectionCheckedAt, lastCompleteUploadAt: null };
  if (prior?.schemaVersion !== 1 || prior.channelId !== channelId ||
      !Array.isArray(prior.candidates) || !Array.isArray(prior.memberships) || !Array.isArray(prior.collectionChecks)) {
    throw new Error("invalid_prior_state");
  }
  for (const row of prior.collectionChecks) {
    if (!collectionsByPlaylist.has(row?.playlistId) || collectionCheckedAt.has(row.playlistId)) {
      throw new Error("invalid_prior_collection_check");
    }
    collectionCheckedAt.set(row.playlistId, timestamp(row.checkedAt));
  }
  const uploadAt = prior.lastCompleteUploadAt == null ? null : timestamp(prior.lastCompleteUploadAt);
  for (const row of prior.candidates) {
    if (typeof row?.videoId !== "string" || !VIDEO_ID.test(row.videoId) ||
        candidates.has(row.videoId) || row.reviewState !== "pending" || row.publicationEligible !== false) {
      throw new Error("invalid_prior_candidate");
    }
    const published = timestamp(row.publishedAt);
    const seen = timestamp(row.firstSeenAt);
    if (published > seen || !uploadAt || seen > uploadAt) {
      throw new Error("invalid_prior_candidate");
    }
    candidates.set(row.videoId, candidate(row.videoId, published, seen));
  }
  const positions = new Set(), itemIds = new Set();
  for (const row of prior.memberships) {
    if (!row || !candidates.has(row.videoId) ||
        collectionsByPlaylist.get(row.playlistId)?.collectionId !== row.collectionId ||
        typeof row.collectionId !== "string" || typeof row.membershipId !== "string" || !/^\S{1,512}$/.test(row.membershipId) ||
        !Number.isSafeInteger(row.position) || row.position < 0 || row.position === Number.MAX_SAFE_INTEGER ||
        memberships.has(membershipKey(row))) {
      throw new Error("invalid_prior_membership");
    }
    const verifiedAt = timestamp(row.verifiedAt);
    const addedAt = timestamp(row.addedAt);
    const slot = verifiedAt + "/" + row.playlistId + "/" + row.position;
    const item = verifiedAt + "/" + row.membershipId;
    if (positions.has(slot) || itemIds.has(item) || addedAt > verifiedAt || candidates.get(row.videoId).firstSeenAt > verifiedAt ||
        !collectionCheckedAt.has(row.playlistId) || verifiedAt > collectionCheckedAt.get(row.playlistId)) {
      throw new Error("invalid_prior_membership");
    }
    positions.add(slot);
    itemIds.add(item);
    memberships.set(membershipKey(row), {
      videoId: row.videoId, playlistId: row.playlistId, collectionId: row.collectionId,
      membershipId: row.membershipId, position: row.position, addedAt, verifiedAt,
    });
  }
  if (prior.lastCompleteUploadAt === undefined) throw new Error("invalid_prior_state");
  return { candidates, memberships, collectionCheckedAt, lastCompleteUploadAt: uploadAt };
}

class UploadReadError extends Error {}

function createReader({ apiKey, fetchImpl, timeoutMs }) {
  return async (resource, params) => {
    const url = new URL(resource, API);
    for (const [key, value] of Object.entries(params)) url.searchParams.set(key, String(value));
    url.searchParams.set("key", apiKey);
    const response = await fetchImpl(url, { method: "GET", signal: AbortSignal.timeout(timeoutMs) });
    if (!response.ok) {
      throw new UploadReadError(`upload_${resource}_http_${Number.isInteger(response.status) ? response.status : "unknown"}`);
    }
    const payload = await response.json();
    if (!Array.isArray(payload?.items)) throw new UploadReadError("invalid_upload_response");
    return payload;
  };
}

async function findUploadsPlaylist(get, channelId) {
  const { items: channels } = await get("channels", {
    id: channelId, part: "id,contentDetails",
    fields: "items(id,contentDetails(relatedPlaylists(uploads)))",
  });
  const uploadsPlaylist = channels[0]?.contentDetails?.relatedPlaylists?.uploads;
  if (channels.length !== 1 || channels[0]?.id !== channelId ||
      typeof uploadsPlaylist !== "string" || !PLAYLIST_ID.test(uploadsPlaylist)) {
    throw new UploadReadError("uploads_playlist_identity_unknown");
  }
  return uploadsPlaylist;
}

async function readUploads(get, { channelId, uploadsPlaylist, maxPages }) {
  const ids = new Set();
  const tokens = new Set();
  const membershipIds = new Set();
  let token, total;
  for (let page = 0; page < maxPages; page++) {
    const payload = await get("playlistItems", {
      playlistId: uploadsPlaylist, part: "id,contentDetails", maxResults: PAGE_SIZE,
      fields: "nextPageToken,pageInfo(totalResults),items(id,contentDetails(videoId))",
      ...(token ? { pageToken: token } : {}),
    });
    const reportedTotal = payload.pageInfo?.totalResults;
    if (!Number.isSafeInteger(reportedTotal) || reportedTotal < 0 ||
        (total !== undefined && reportedTotal !== total) || payload.items.length > PAGE_SIZE) {
      throw new UploadReadError("upload_page_count_changed");
    }
    total = reportedTotal;
    for (const row of payload.items) {
      const id = row?.contentDetails?.videoId;
      if (typeof id !== "string" || !VIDEO_ID.test(id) ||
          typeof row?.id !== "string" || !row.id || membershipIds.has(row.id)) {
        throw new UploadReadError("invalid_upload_membership");
      }
      membershipIds.add(row.id);
      ids.add(id);
    }
    token = payload.nextPageToken ?? null;
    if (token !== null && (typeof token !== "string" || !token ||
        tokens.has(token) || payload.items.length === 0 || membershipIds.size >= total)) {
      throw new UploadReadError("invalid_upload_pagination");
    }
    if (!token) {
      if (membershipIds.size !== total) throw new UploadReadError("upload_page_count_changed");
      break;
    }
    tokens.add(token);
  }
  const allIds = [...ids];
  const videos = [];
  for (let i = 0; i < allIds.length; i += PAGE_SIZE) {
    const batch = allIds.slice(i, i + PAGE_SIZE);
    const { items } = await get("videos", {
      id: batch.join(","), part: "id,snippet,status",
      fields: "items(id,snippet(channelId,publishedAt),status(privacyStatus))",
    });
    const idsReturned = new Set(items.map((v) => v?.id));
    if (items.length !== batch.length || idsReturned.size !== batch.length ||
        batch.some((id) => !idsReturned.has(id))) {
      throw new UploadReadError("upload_video_details_incomplete");
    }
    for (const video of items) {
      if (video.snippet?.channelId !== channelId || !video.status?.privacyStatus) {
        throw new UploadReadError("upload_video_identity_unverified");
      }
      if (video.status.privacyStatus !== "public") continue;
      videos.push({ id: video.id, publishedAt: timestamp(video.snippet.publishedAt) });
    }
  }
  return { status: "complete", uploadsPlaylist, inspected: ids.size, morePages: token !== null, videos };
}

// Local evidence only: this state is not a catalog projection or a persistence plan.
export async function runYoutubeUploadCandidateDryRun({
  channelId, officialCollections, prior, apiKey, fetchImpl = fetch,
  observedAt = new Date().toISOString(), maxPages = 2, timeoutMs = 15_000,
}) {
  const at = timestamp(observedAt);
  if (typeof channelId !== "string" || !CHANNEL_ID.test(channelId) ||
      !Array.isArray(officialCollections) || !Number.isInteger(maxPages) || maxPages < 1 || maxPages > 3) {
    throw new Error("invalid_upload_configuration");
  }
  const collectionsByPlaylist = new Map();
  const collectionIds = new Set();
  for (const collection of officialCollections) {
    if (collection?.sourceKey !== `youtube:${channelId}` ||
        !hasCourseAuthority(collection.officialAuthority) ||
        typeof collection.providerPlaylistId !== "string" || !PLAYLIST_ID.test(collection.providerPlaylistId) ||
        typeof collection.collectionId !== "string" || !/^[A-Za-z0-9_.:-]{1,160}$/.test(collection.collectionId) ||
        collectionsByPlaylist.has(collection.providerPlaylistId) || collectionIds.has(collection.collectionId)) {
      throw new Error("invalid_official_collection");
    }
    collectionsByPlaylist.set(collection.providerPlaylistId, collection);
    collectionIds.add(collection.collectionId);
  }
  const { candidates, memberships, collectionCheckedAt, lastCompleteUploadAt } = restoreState(channelId, collectionsByPlaylist, prior);
  // A complete playlist read can be newer than an interrupted uploads read (or vice versa).
  // Do not back-fill a mixed state from a run older than either checkpoint.
  const stale = (lastCompleteUploadAt && at < lastCompleteUploadAt) ||
    [...collectionCheckedAt.values()].some((checkedAt) => at < checkedAt);
  const apiKeyValue = typeof apiKey === "string" ? apiKey.trim() : "";
  const safeFetch = (url, init) => fetchImpl(url, { ...init, redirect: "error" });
  let upload = { status: "not_run", reason: "youtube_key_missing" };
  let addedCandidates = 0, uploadsPlaylist;
  if (apiKeyValue) {
    const get = createReader({ apiKey: apiKeyValue, fetchImpl: safeFetch, timeoutMs });
    try {
      uploadsPlaylist = await findUploadsPlaylist(get, channelId);
      if (stale) {
        upload = { status: "held", reason: "stale_upload_snapshot", uploadsPlaylist };
      } else {
        const { videos, ...coverage } = await readUploads(get, { channelId, uploadsPlaylist, maxPages });
        if (videos.some((v) => v.publishedAt > at)) throw new UploadReadError("upload_timestamp_in_future");
        if (lastCompleteUploadAt === at && videos.some((v) => !candidates.has(v.id))) {
          upload = { status: "held", reason: "conflicting_upload_snapshot", uploadsPlaylist };
        } else {
          upload = coverage;
          for (const video of videos) {
            if (candidates.has(video.id)) continue;
            candidates.set(video.id, candidate(video.id, video.publishedAt, at));
            addedCandidates++;
          }
        }
      }
    } catch (error) {
      upload = { status: "partial", ...(uploadsPlaylist ? { uploadsPlaylist } : {}),
        reason: error instanceof UploadReadError ? error.message : "upload_response_unavailable" };
    }
  }

  const skipReason = (playlistId) => playlistId === uploadsPlaylist ? "uploads_feed_is_not_a_course"
    : apiKeyValue && !uploadsPlaylist ? "uploads_playlist_identity_unknown"
      : stale ? "stale_official_playlist_snapshot" : null;
  const trusted = officialCollections.filter((c) => !skipReason(c.providerPlaylistId));
  const report = trusted.length ? await inspectYoutubeCollections({
    collections: trusted, apiKey: apiKeyValue, fetchImpl: safeFetch, observedAt: at, timeoutMs,
  }) : { collections: [] };
  const retainedByPlaylist = new Map();
  for (const { playlistId, videoId } of memberships.values()) {
    if (!retainedByPlaylist.has(playlistId)) retainedByPlaylist.set(playlistId, []);
    retainedByPlaylist.get(playlistId).push(videoId);
  }
  const retained = (playlistId) => retainedByPlaylist.get(playlistId) ?? [];
  const checked = new Set(trusted.map((c) => c.providerPlaylistId));
  const collectionChecks = officialCollections.filter((c) => !checked.has(c.providerPlaylistId))
    .map(({ collectionId, providerPlaylistId }) => ({ collectionId, playlistId: providerPlaylistId, status: "held",
      reason: skipReason(providerPlaylistId),
      confirmedVideoIds: [], retainedVideoIds: retained(providerPlaylistId),
    }));
  // A video may appear in many courses. A playlist item, however, has one
  // owner playlist. Check the whole batch before admitting either relation;
  // include a completed sibling endpoint when retrying a partially failed read.
  const itemPlaylists = new Map();
  const recordPlaylist = (item, playlist) => {
    if (!itemPlaylists.has(item)) itemPlaylists.set(item, playlist);
    else if (itemPlaylists.get(item) !== playlist) itemPlaylists.set(item, null);
  };
  for (const link of memberships.values()) {
    if (link.verifiedAt === at) recordPlaylist(link.membershipId, link.playlistId);
  }
  const verifiedList = (observed) => observed.state === "complete_for_endpoint" &&
    observed.playlistOwnerMatchesSource && observed.playlist?.privacyStatus === "public";
  for (const list of report.collections) {
    if (verifiedList(list)) for (const entry of list.memberships) recordPlaylist(entry.membershipId, list.providerPlaylistId);
  }
  let addedMemberships = 0;
  for (const observed of report.collections) {
    const { collectionId, providerPlaylistId: playlistId } = observed;
    if (!verifiedList(observed)) {
      collectionChecks.push({ collectionId, playlistId, status: observed.state === "not_run" ? "not_run" : "held",
        reason: observed.safeReason ?? observed.reason ?? "official_playlist_not_verified",
        confirmedVideoIds: [], retainedVideoIds: retained(playlistId) });
      continue;
    }
    const retry = collectionCheckedAt.get(playlistId) === at;
    const capabilities = new Map(observed.capabilities.map((row) => [row.videoId, row]));
    const byVideo = new Map();
    for (const row of observed.memberships) {
      if (candidates.has(row.videoId)) byVideo.set(row.videoId, byVideo.has(row.videoId) ? null : row);
    }
    let heldLinks = 0;
    const verified = new Map();
    for (const [videoId, row] of byVideo) {
      const capability = capabilities.get(videoId);
      let addedAt;
      try { addedAt = timestamp(row?.itemAddedAt); } catch {
        heldLinks++;
        continue;
      }
      if (row?.providerOwnerChannelId !== channelId || itemPlaylists.get(row.membershipId) !== playlistId ||
          capability?.apiOmitted ||
          capability?.providerOwnerChannelId !== channelId || capability?.privacyStatus !== "public" ||
          typeof row.membershipId !== "string" || !/^\S{1,512}$/.test(row.membershipId) ||
          addedAt > at) {
        heldLinks++;
        continue;
      }
      verified.set(videoId, { videoId, playlistId, collectionId, membershipId: row.membershipId,
        position: row.position, addedAt, verifiedAt: at });
    }
    if (retry) {
      // Same-time retries may attest to identical items only. Don't silently combine
      // positions from distinct responses or label an old link as freshly verified.
      const priorIds = retained(playlistId).filter((videoId) =>
        memberships.get(membershipKey({ videoId, playlistId })).verifiedAt === at);
      if (verified.size !== priorIds.length || priorIds.some((videoId) => {
        const old = memberships.get(membershipKey({ videoId, playlistId }));
        const next = verified.get(videoId);
        return !next || next.membershipId !== old.membershipId ||
          next.position !== old.position || next.addedAt !== old.addedAt;
      })) {
        collectionChecks.push({ collectionId, playlistId, status: "held", reason: "conflicting_official_playlist_snapshot",
          confirmedVideoIds: [], retainedVideoIds: retained(playlistId) });
        continue;
      }
    }
    collectionCheckedAt.set(playlistId, at);
    for (const item of verified.values()) {
      const key = membershipKey(item);
      if (!memberships.has(key)) addedMemberships++;
      memberships.set(key, item);
    }
    // Absence or a held link is not evidence of deletion or playback failure.
    collectionChecks.push({ collectionId, playlistId, status: heldLinks ? "held" : "complete", heldLinks,
      confirmedVideoIds: [...verified.keys()].sort(),
      retainedVideoIds: retained(playlistId).filter((videoId) => !verified.has(videoId)) });
  }
  return {
    mode: "local_candidate_dry_run", observedAt: at, upload, collectionChecks, addedCandidates, addedMemberships,
    automaticPublication: false, monitoringActivated: false,
    state: {
      schemaVersion: 1, channelId,
      lastCompleteUploadAt: upload.status === "complete" && (!lastCompleteUploadAt || at > lastCompleteUploadAt)
        ? at : lastCompleteUploadAt,
      candidates: [...candidates.values()].sort((a, b) => a.videoId.localeCompare(b.videoId)),
      memberships: [...memberships.values()].sort((a, b) => membershipKey(a).localeCompare(membershipKey(b))),
      collectionChecks: [...collectionCheckedAt.entries()].sort(([a], [b]) => a.localeCompare(b))
        .map(([playlistId, checkedAt]) => ({ playlistId, checkedAt })),
    },
  };
}
