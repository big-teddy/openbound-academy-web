import { createHash } from "node:crypto";

export function reconcileSourceItems(previousItems, observedItems) {
  const previousById = new Map(
    previousItems.map((item) => [item.externalItemId, item]),
  );
  const observedById = new Map(
    observedItems.map((item) => [item.externalItemId, item]),
  );

  const added = [];
  const changed = [];
  const unchanged = [];
  const unavailable = [];

  for (const item of observedItems) {
    const observation = { ...item, availability: normalizeAvailability(item.availability) };
    const payloadHash = hashSourcePayload(observation);
    const previous = previousById.get(item.externalItemId);
    observation.payloadHash = payloadHash;

    if (!previous) {
      added.push(observation);
    } else if (previous.payloadHash !== payloadHash) {
      changed.push(observation);
    } else {
      unchanged.push(observation);
    }
  }

  for (const previous of previousItems) {
    if (!observedById.has(previous.externalItemId)) {
      const observation = {
        ...previous,
        availability: "unavailable",
      };
      unavailable.push({ ...observation, payloadHash: hashSourcePayload(observation) });
    }
  }

  return { added, changed, unchanged, unavailable };
}

export function hashSourcePayload(item) {
  return hashNormalizedPayload({
    externalItemId: item.externalItemId ?? null,
    externalParentId: item.externalParentId ?? null,
    itemKind: item.itemKind ?? null,
    sourceTitle: item.sourceTitle ?? null,
    sourceDescription: item.sourceDescription ?? "",
    sourceUrl: item.sourceUrl ?? null,
    publishedAt: item.publishedAt ?? null,
    durationSeconds: item.durationSeconds ?? null,
    officialAuthority: {
      status: item.officialAuthority?.status ?? null,
      authority: item.officialAuthority?.authority ?? null,
      url: item.officialAuthority?.url ?? null,
    },
    availability: normalizeAvailability(item.availability),
    embedCapability: normalizeDefault(item.embedCapability, "unknown"),
    classification: {
      label: item.classification?.classification ?? null,
      confidence: item.classification?.confidence ?? null,
      reasons: item.classification?.reasons ?? [],
    },
    // Version content/provenance, not retrieval clocks or review decisions.
    thumbnail: item.thumbnail ? {
      kind: item.thumbnail.kind ?? null,
      url: item.thumbnail.url ?? null,
      provider: item.thumbnail.provider ?? null,
      sourceId: item.thumbnail.sourceId ?? null,
      attribution: item.thumbnail.attribution ?? null,
      width: item.thumbnail.width ?? null,
      height: item.thumbnail.height ?? null,
    } : null,
  });
}

function normalizeAvailability(value) {
  // Match the existing candidate persistence default, not membership defaults.
  return normalizeDefault(value, "available");
}

function normalizeDefault(value, fallback) {
  return value === null || value === undefined || value === "" ? fallback : value;
}

export function hashNormalizedPayload(value) {
  return createHash("sha256").update(stableStringify(value)).digest("hex");
}

function stableStringify(value) {
  if (Array.isArray(value)) {
    return `[${value.map(stableStringify).join(",")}]`;
  }
  if (value && typeof value === "object") {
    return `{${Object.keys(value)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${stableStringify(value[key])}`)
      .join(",")}}`;
  }
  return JSON.stringify(value);
}
