const YOUTUBE_THUMBNAIL_HOST = "i.ytimg.com";
const YOUTUBE_VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;
const MAX_METADATA_AGE_DAYS = 30;

export function normalizeYoutubeOEmbed({
  videoId,
  response,
  fetchedAt,
  source,
}) {
  if (!YOUTUBE_VIDEO_ID.test(videoId)) {
    throw new Error("Invalid YouTube video id.");
  }

  if (
    !source?.allowedAuthorUrls?.length ||
    !source.allowedAuthorUrls.includes(response.author_url)
  ) {
    throw new Error("oEmbed author is not an approved official source.");
  }

  const thumbnailUrl = new URL(response.thumbnail_url);
  if (
    thumbnailUrl.protocol !== "https:" ||
    thumbnailUrl.hostname !== YOUTUBE_THUMBNAIL_HOST ||
    !thumbnailUrl.pathname.startsWith(`/vi/${videoId}/`)
  ) {
    throw new Error("oEmbed thumbnail does not match the requested video.");
  }

  const observedAt = new Date(fetchedAt);
  if (Number.isNaN(observedAt.valueOf())) {
    throw new Error("Invalid oEmbed fetch timestamp.");
  }

  const refreshDueAt = new Date(observedAt);
  refreshDueAt.setUTCDate(refreshDueAt.getUTCDate() + MAX_METADATA_AGE_DAYS);

  return {
    externalItemId: videoId,
    itemKind: "video",
    sourceTitle: response.title,
    sourceUrl: `https://www.youtube.com/watch?v=${videoId}`,
    authorName: response.author_name,
    authorUrl: response.author_url,
    thumbnail: {
      kind: "youtube_original",
      url: thumbnailUrl.toString(),
      provider: "youtube",
      attribution: source.attribution ?? response.author_name,
      width: response.thumbnail_width,
      height: response.thumbnail_height,
      fetchedAt: observedAt.toISOString(),
      refreshDueAt: refreshDueAt.toISOString(),
    },
  };
}

export const youtubeMetadataPolicy = Object.freeze({
  maximumAgeDays: MAX_METADATA_AGE_DAYS,
  thumbnailHost: YOUTUBE_THUMBNAIL_HOST,
  preserveOriginalFrame: true,
  autoPublish: false,
});
