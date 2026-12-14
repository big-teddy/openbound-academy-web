import {
  limits,
  runP0DataApiInventory,
} from "../../gate-0/p0-data-api-inventory/contract.mjs";
import { isDeepStrictEqual } from "node:util";
import { classifySourceItem } from "./classify-source-item.mjs";
import {
  hashNormalizedPayload,
  hashSourcePayload,
} from "./reconcile-source-items.mjs";

export async function inspectYoutubeCollections(options) {
  const report = await runP0DataApiInventory(options);
  const contextByCollectionId = new Map(
    options.collections.map((collection) => [
      collection.collectionId,
      {
        sourcePolicyKey: collection.sourcePolicyKey ?? null,
        academicEdition: collection.academicEdition ?? null,
        officialAuthority: collection.officialAuthority
          ? {
              status: collection.officialAuthority.status,
              authority: collection.officialAuthority.authority ?? null,
              url: collection.officialAuthority.url ?? null,
            }
          : null,
      },
    ]),
  );

  return {
    ...report,
    collections: report.collections.map((collection) => ({
      ...collection,
      ...contextByCollectionId.get(collection.collectionId),
    })),
  };
}

export function projectInventoryToReviewCandidates(report) {
  const collections = [];

  for (const collection of report.collections ?? []) {
    if (
      collection.state !== "complete_for_endpoint" ||
      collection.commitEligible !== true ||
      !collection.snapshotCandidateHash
    ) {
      collections.push({
        collectionId: collection.collectionId,
        snapshotCandidateHash: null,
        persistenceEligible: false,
        holdReason: collection.safeReason ?? "incomplete_inventory",
        candidates: [],
      });
      continue;
    }

    const playlistCandidate = buildPlaylistCandidate(collection, report.generatedAt);
    const videoCandidates = (collection.capabilities ?? []).map((capability) =>
      buildVideoCandidate(collection, capability, report.generatedAt),
    );

    collections.push({
      collectionId: collection.collectionId,
      sourceKey: collection.sourceKey,
      sourcePolicyKey: collection.sourcePolicyKey ?? null,
      providerPlaylistId: collection.providerPlaylistId,
      snapshotCandidateHash: collection.snapshotCandidateHash,
      observedAt: collection.observedAt,
      refreshDueAt: collection.refreshDueAt,
      membershipCount: collection.memberships.length,
      persistenceEligible: true,
      activationEligible: false,
      publicationImpact: "none",
      homeImpact: "none",
      blockers: [...(collection.blockers ?? [])],
      candidates: [playlistCandidate, ...videoCandidates],
    });
  }

  return {
    schemaVersion: 1,
    generatedAt: report.generatedAt,
    sourceReportState: report.state,
    automaticActivation: false,
    automaticPublication: false,
    collections,
  };
}

export function buildYoutubePersistencePlan(report, reviewBundle) {
  if (
    report?.state !== "completed_with_holds" ||
    reviewBundle?.automaticActivation !== false ||
    reviewBundle?.automaticPublication !== false
  ) {
    return {
      schemaVersion: 1,
      persistenceEligible: false,
      holdReason: report?.state ?? "inventory_not_complete",
      payloads: [],
    };
  }

  // Membership hashes omit parent authority, classification and candidate metadata.
  // Reproduce the private projection before combining it with this observation.
  if (!Array.isArray(report.collections) || !report.collections.length ||
      new Set(report.collections.map((row) => row.collectionId)).size !== report.collections.length ||
      !isDeepStrictEqual(reviewBundle, projectInventoryToReviewCandidates(report))) {
    return { schemaVersion: 1, persistenceEligible: false, holdReason: "collection_projection_mismatch", payloads: [] };
  }
  const reviewByCollectionId = new Map(
    (reviewBundle.collections ?? []).map((collection) => [
      collection.collectionId,
      collection,
    ]),
  );
  const payloads = [];

  for (const collection of report.collections ?? []) {
    const reviewCollection = reviewByCollectionId.get(collection.collectionId);
    if (
      collection.state !== "complete_for_endpoint" ||
      collection.commitEligible !== true ||
      !reviewCollection?.persistenceEligible ||
      reviewCollection.snapshotCandidateHash !== collection.snapshotCandidateHash
    ) {
      return {
        schemaVersion: 1,
        persistenceEligible: false,
        holdReason: collection.safeReason ?? "collection_projection_mismatch",
        payloads: [],
      };
    }

    const capabilityByVideoId = new Map(
      (collection.capabilities ?? []).map((capability) => [
        capability.videoId,
        capability,
      ]),
    );
    const memberships = collection.memberships.map((membership) => {
      const capability = capabilityByVideoId.get(membership.videoId);
      const normalizedMembership = {
        membershipExternalId: membership.membershipId,
        itemExternalId: membership.videoId,
        position: membership.position,
        itemOwnerChannelId: membership.providerOwnerChannelId ?? null,
        itemAddedAt: membership.itemAddedAt ?? null,
        itemPublishedAt: membership.videoPublishedAt ?? null,
        availability: capability?.availability ?? "unknown",
        embedCapability: capability?.embedCapability ?? "unknown",
      };

      return {
        ...normalizedMembership,
        normalizedPayloadHash: hashNormalizedPayload(normalizedMembership),
      };
    });

    // Require the guarded server before a write, even against an old deployment.
    payloads.push({
      schemaVersion: 2,
      sourceConnectorKey: collection.sourceKey,
      sourcePolicyKey: collection.sourcePolicyKey,
      collectionExternalId: collection.collectionId,
      providerCollectionId: collection.providerPlaylistId,
      inventoryScope: collection.inventoryScope,
      snapshotHash: collection.snapshotCandidateHash,
      observedAt: collection.observedAt,
      refreshDueAt: collection.refreshDueAt,
      requestRegion: report.requestRegion,
      membershipCount: memberships.length,
      persistenceEligible: true,
      activationEligible: false,
      publicationImpact: "none",
      homeImpact: "none",
      memberships,
      candidates: reviewCollection.candidates,
    });
  }

  return {
    schemaVersion: 1,
    persistenceEligible: payloads.length > 0,
    holdReason: null,
    payloads,
  };
}

function buildPlaylistCandidate(collection, observedAt) {
  const title = collection.playlist?.title ?? "[YouTube playlist metadata unavailable]";
  const classification =
    collection.officialAuthority?.status === "verified" &&
    collection.officialAuthority.authority === "official_course_page"
      ? {
          classification: "course",
          confidence: 0.98,
          reasons: ["verified-official-course-authority", "ordered-playlist"],
          reviewState: "pending",
          publicationEligible: false,
        }
      : classifySourceItem({
          itemKind: "playlist",
          title,
          description: collection.playlist?.description ?? "",
          totalItems: collection.memberships.length,
        });
  const candidate = {
    externalItemId: `playlist:${collection.providerPlaylistId}`,
    externalParentId: null,
    itemKind: "playlist",
    sourceTitle: title,
    sourceDescription: collection.playlist?.description ?? "",
    sourceUrl: `https://www.youtube.com/playlist?list=${collection.providerPlaylistId}`,
    publishedAt: collection.playlist?.publishedAt ?? null,
    durationSeconds: null,
    thumbnail: null,
    observedAt,
    refreshDueAt: collection.refreshDueAt,
    officialAuthority: collection.officialAuthority ?? null,
    classification,
  };

  return finalizeCandidate(candidate);
}

function buildVideoCandidate(collection, capability, observedAt) {
  const title = capability.title ?? "[YouTube video metadata unavailable]";
  const durationSeconds = parseIsoDuration(capability.duration);
  const classification = capability.apiOmitted
    ? {
        classification: "review_required",
        confidence: 0,
        reasons: ["videos-list-omitted"],
        reviewState: "pending",
        publicationEligible: false,
      }
    : classifySourceItem({
        itemKind: "video",
        title,
        durationSeconds,
        parentTitle: collection.playlist?.title ?? "",
      });
  const candidate = {
    externalItemId: capability.videoId,
    externalParentId: `playlist:${collection.providerPlaylistId}`,
    itemKind: "video",
    sourceTitle: title,
    sourceDescription: "",
    sourceUrl: `https://www.youtube.com/watch?v=${capability.videoId}`,
    publishedAt: capability.publishedAt ?? null,
    durationSeconds,
    thumbnail: capability.apiOmitted
      ? null
      : {
          kind: "youtube_original",
          url: `https://i.ytimg.com/vi/${capability.videoId}/hqdefault.jpg`,
          provider: "youtube",
          width: 480,
          height: 360,
        },
    observedAt,
    refreshDueAt: collection.refreshDueAt,
    officialAuthority: collection.officialAuthority
      ? {
          status: collection.officialAuthority.status ?? null,
          authority: collection.officialAuthority.authority ?? null,
          url: collection.officialAuthority.url ?? null,
        }
      : null,
    availability: capability.availability,
    embedCapability: capability.embedCapability,
    classification,
  };

  return finalizeCandidate(candidate);
}

function finalizeCandidate(candidate) {
  return {
    ...candidate,
    payloadHash: hashSourcePayload(candidate),
    reviewState: "pending",
    publicationEligible: false,
  };
}

export function parseIsoDuration(value) {
  if (typeof value !== "string") return null;
  const match = value.match(
    /^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+(?:\.\d+)?)S)?)?$/,
  );
  if (!match) return null;
  const [, days = "0", hours = "0", minutes = "0", seconds = "0"] = match;
  return Math.round(
    Number(days) * 86_400 +
      Number(hours) * 3_600 +
      Number(minutes) * 60 +
      Number(seconds),
  );
}

export const youtubeInventoryLimits = limits;
