// Count sightings separately from persisted changes and the live review queue.
// The same video may be present in several official playlists or channels.
const labels = new Set([
  "course", "lecture_series", "special_lecture", "promotional", "unrelated", "review_required",
]);

export function summarizeInventoryCandidates(collections) {
  if (!Array.isArray(collections)) return null;
  const videos = new Set();
  const playlists = new Set();
  const byChannel = new Set();
  const classifications = new Map();
  let rows = 0;
  let memberships = 0;
  for (const entry of collections) {
    const source = entry?.sourceConnectorKey ?? entry?.sourceKey;
    if (
      typeof source !== "string" || !source.trim() || !Array.isArray(entry.candidates) ||
      !Number.isSafeInteger(entry.membershipCount) || entry.membershipCount < 0
    ) return null;
    memberships += entry.membershipCount;
    if (!Number.isSafeInteger(memberships)) return null;
    for (const candidate of entry.candidates) {
      const id = candidate?.externalItemId;
      const kind = candidate?.itemKind;
      if (typeof id !== "string" || !id.trim() || (kind !== "video" && kind !== "playlist")) return null;
      rows++;
      (kind === "video" ? videos : playlists).add(id);
      byChannel.add(JSON.stringify([source, kind, id]));
      const value = candidate.classification?.classification;
      const name = labels.has(value) ? value : "unconfirmed";
      classifications.set(name, (classifications.get(name) ?? 0) + 1);
    }
  }
  return {
    candidateObservations: rows,
    uniqueByChannel: byChannel.size,
    distinctVideoIds: videos.size,
    distinctPlaylistIds: playlists.size,
    repeatedWithinChannel: rows - byChannel.size,
    membershipRows: memberships,
    classificationObservations: Object.fromEntries(classifications),
  };
}
