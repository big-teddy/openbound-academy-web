/** Read-only, browser-local comparison. Never return raw documents or provider text. */
export const REPORT_BYTE_LIMIT = 2 * 1024 * 1024;
const MAX_ROWS = 10_000;
type PendingReason = "absent" | "held" | "not_run";
type Member = {
  playlist: string; video: string; position: number; collection: string;
  itemId: string; addedAt: string; verified: string; pending: PendingReason | null;
};
type Status = "complete" | "partial" | "held" | "not_run";
type Delta = {
  type: "new" | "linked" | "moved" | "verify" | "waiting" | "reconfirmed" | "itemChanged";
  video: string; playlist?: string; before?: number; after?: number;
  reason?: PendingReason; unlinked?: true;
};
function check(value: unknown): asserts value {
  if (!value) throw new Error("invalid_local_report");
}
function obj(value: unknown) {
  check(value && typeof value === "object" && !Array.isArray(value));
  return value as Record<string, unknown>;
}
function array(value: unknown) {
  check(Array.isArray(value) && value.length <= MAX_ROWS);
  return value as unknown[];
}
function id(value: unknown, pattern: RegExp) {
  check(typeof value === "string" && pattern.test(value));
  return value;
}
function instant(value: unknown) {
  check(typeof value === "string" && value.length === 24 && Number.isFinite(Date.parse(value)) &&
    new Date(value).toISOString() === value);
  return value;
}
function integer(value: unknown) {
  check(typeof value === "number" && Number.isSafeInteger(value) && value >= 0 && value < Number.MAX_SAFE_INTEGER);
  return value;
}
const videoPattern = /^[A-Za-z0-9_-]{11}$/;
const playlistPattern = /^[A-Za-z0-9_-]{8,100}$/;
const collectionPattern = /^[A-Za-z0-9_.:-]{1,160}$/;

function parseReport(input: unknown, channelId: string) {
  const raw = obj(input);
  const state = obj(raw.state);
  const at = instant(raw.observedAt);
  const upload = obj(raw.upload);
  check(raw.mode === "local_candidate_dry_run" && raw.monitoringActivated === false && raw.automaticPublication === false);
  check(state.schemaVersion === 1 && state.channelId === channelId && /^UC[A-Za-z0-9_-]{22}$/.test(channelId));
  const status = upload.status;
  check(status === "complete" || status === "partial" || status === "held" || status === "not_run");
  const lastUpload = state.lastCompleteUploadAt === null ? null : instant(state.lastCompleteUploadAt);
  check(!lastUpload || lastUpload <= at);
  if (status === "complete") {
    check(lastUpload === at && typeof upload.morePages === "boolean");
    id(upload.uploadsPlaylist, playlistPattern);
    integer(upload.inspected);
  }
  const candidates = new Map<string, { seen: string; published: string }>();
  for (const value of array(state.candidates)) {
    const row = obj(value);
    const video = id(row.videoId, videoPattern);
    const seen = instant(row.firstSeenAt);
    check(row.reviewState === "pending" && row.publicationEligible === false && !candidates.has(video));
    const published = instant(row.publishedAt);
    check(lastUpload && seen <= lastUpload && published <= seen);
    candidates.set(video, { seen, published });
  }
  const checked = new Map<string, string>();
  for (const value of array(state.collectionChecks)) {
    const row = obj(value);
    const playlist = id(row.playlistId, playlistPattern);
    const checkedAt = instant(row.checkedAt);
    check(!checked.has(playlist) && checkedAt <= at && playlist !== upload.uploadsPlaylist);
    checked.set(playlist, checkedAt);
  }

  const evidence = new Map<string, PendingReason | null>();
  let conflict = status === "held" && upload.reason === "conflicting_upload_snapshot";
  const collections = new Set<string>();
  const byCollection = new Map<string, string>();
  const byPlaylist = new Map<string, string>();
  let explicitBindings = 0;
  let blocked = 0;
  for (const value of array(raw.collectionChecks)) {
    const row = obj(value);
    const collection = id(row.collectionId, collectionPattern);
    check(!collections.has(collection) &&
      (row.status === "complete" || row.status === "held" || row.status === "not_run"));
    collections.add(collection);
    // Earlier reports had only collection names. In new reports an empty list
    // must also be tied to the playlist that was actually checked.
    if (row.playlistId !== undefined) {
      const playlist = id(row.playlistId, playlistPattern);
      check(!byPlaylist.has(playlist));
      byCollection.set(collection, playlist);
      byPlaylist.set(playlist, collection);
      explicitBindings++;
      if (row.status === "complete" || (row.status === "held" && row.heldLinks !== undefined && integer(row.heldLinks) > 0)) {
        check(checked.get(playlist) === at);
      }
    }
    if (row.status !== "complete") blocked++;
    if (row.status === "held" && row.reason === "conflicting_official_playlist_snapshot") conflict = true;
    if (row.heldLinks !== undefined) check(integer(row.heldLinks) === 0 || row.status === "held");
    for (const name of ["confirmedVideoIds", "retainedVideoIds"] as const) {
      const confirmed = name === "confirmedVideoIds";
      for (const item of array(row[name])) {
        const video = id(item, videoPattern);
        const key = collection + "/" + video;
        check(!evidence.has(key) && (!confirmed || row.status === "complete" ||
          (row.status === "held" && integer(row.heldLinks) > 0)));
        evidence.set(key, confirmed ? null : row.status === "complete" ? "absent" : row.status);
      }
    }
  }
  check(!explicitBindings || explicitBindings === collections.size);
  check(checked.size <= collections.size);
  if (explicitBindings) for (const key of checked.keys()) check(byPlaylist.has(key));
  const members = new Map<string, Member>();
  const positions = new Set<string>();
  const items = new Set<string>();
  let confirmed = 0;
  for (const value of array(state.memberships)) {
    const row = obj(value);
    const playlist = id(row.playlistId, playlistPattern);
    const collection = id(row.collectionId, collectionPattern);
    const video = id(row.videoId, videoPattern);
    const position = integer(row.position) + 1;
    const key = playlist + "/" + video;
    const proof = collection + "/" + video;
    const pending = evidence.get(proof);
    const verified = instant(row.verifiedAt);
    const addedAt = instant(row.addedAt);
    const itemId = id(row.membershipId, /^\S{1,512}$/);
    const checkedAt = checked.get(playlist);
    const candidate = candidates.get(video);
    check(candidate && !members.has(key) && checkedAt && candidate.seen <= verified &&
      addedAt <= verified && verified <= checkedAt && pending !== undefined);
    // Stale rows may share a position with a later observation; two different
    // items at that position in one observation are never consistent.
    const slot = verified + "/" + playlist + "/" + position;
    const item = verified + "/" + itemId;
    check(!positions.has(slot) && !items.has(item));
    positions.add(slot);
    items.add(item);
    if (pending === null) {
      check(verified === at);
      confirmed++;
    } else if (pending === "absent") check(checkedAt === at && verified < at);
    check(!byCollection.has(collection) || byCollection.get(collection) === playlist);
    check(!byPlaylist.has(playlist) || byPlaylist.get(playlist) === collection);
    byCollection.set(collection, playlist);
    byPlaylist.set(playlist, collection);
    members.set(key, { playlist, collection, video, pending, position, itemId, addedAt, verified });
    evidence.delete(proof);
  }
  check(!evidence.size);
  return { at, status: status as Status, more: upload.morePages === true, candidates, members,
    blocked, collections, byCollection, lastUpload, checked, confirmed, conflict };
}

/** One file is an inventory, never a claim that every candidate is new.
 * Comparing files deliberately does not trust their self-reported addition counters. */
export function reviewCollectionReports(inputs: unknown[], channelId: string) {
  check(inputs.length === 1 || inputs.length === 2);
  const [now, prior] = inputs.map((input) => parseReport(input, channelId)).sort((a, b) => b.at.localeCompare(a.at));
  const changes: Delta[] = [];
  if (prior) {
    check(now.at > prior.at && prior.collections.size === now.collections.size);
    for (const name of prior.collections) {
      check(now.collections.has(name));
      const old = prior.byCollection.get(name);
      const next = now.byCollection.get(name);
      check(!old || !next || old === next);
    }
    // Incompatible lineage must not look like mass removals or a fresh import.
    check(!prior.lastUpload || (now.lastUpload && now.lastUpload >= prior.lastUpload));
    for (const [playlist, checkedAt] of prior.checked) {
      const next = now.checked.get(playlist);
      check(next && next >= checkedAt);
    }
    for (const [video, old] of prior.candidates) {
      const current = now.candidates.get(video);
      check(current && current.seen === old.seen && current.published === old.published);
    }
    for (const [key, old] of prior.members) {
      const current = now.members.get(key);
      check(current && current.collection === old.collection && current.verified >= old.verified);
      // Non-adjacent reports can contain an intervening verification. Without one,
      // the snapshot must preserve the exact last-known item, date and position.
      if (current.verified <= prior.at) {
        check(current.verified === old.verified && current.itemId === old.itemId &&
          current.addedAt === old.addedAt && current.position === old.position);
      }
    }
  }

  const linked = new Set<string>();
  for (const [key, row] of now.members) {
    linked.add(row.video);
    const { video, playlist } = row;
    const old = prior?.members.get(key);
    if (prior && !old) check(row.verified > prior.at);
    if (row.pending) {
      changes.push({ type: "verify", video, playlist, before: row.position, reason: row.pending });
    } else if (prior && !old) {
      changes.push({ type: "linked", video, playlist, after: row.position });
    } else if (old) {
      if (old.pending) changes.push({ type: "reconfirmed", video, playlist, after: row.position });
      if (old.itemId !== row.itemId) changes.push({ type: "itemChanged", video, playlist, after: row.position });
      if (old.position !== row.position) {
        changes.push({ type: "moved", video, playlist, before: old.position, after: row.position });
      }
    }
  }
  for (const [video, { seen }] of now.candidates) {
    if (prior && !prior.candidates.has(video)) {
      check(seen > prior.at);
      changes.push({ type: "new", video, ...(!linked.has(video) ? { unlinked: true as const } : {}) });
    } else if (!linked.has(video)) changes.push({ type: "waiting", video });
  }
  return {
    at: now.at, previous: prior?.at, candidates: now.candidates.size, memberships: now.members.size,
    status: now.status, more: now.more, blocked: now.blocked, checked: now.collections.size,
    confirmed: now.confirmed, retained: now.members.size - now.confirmed, conflict: now.conflict, changes,
  };
}
