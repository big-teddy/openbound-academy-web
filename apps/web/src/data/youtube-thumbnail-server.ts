import "server-only";
import { unstable_cache } from "next/cache";
import { normalizeYoutubeThumbnailObservation, normalizeYoutubeVideoThumbnailObservation, type YoutubeThumbnailTarget } from "./youtube-thumbnail-refresh";

async function readJson(endpoint: URL, headers: Record<string, string> = {}) {
  const response = await fetch(endpoint, {
    cache: "no-store", redirect: "error", signal: AbortSignal.timeout(1200),
    headers: { Accept: "application/json", ...headers },
  });
  if (!response.ok) return null;
  const body = await response.text();
  return body.length <= 65536 ? JSON.parse(body) as unknown : null;
}

// This cache stores the actual observation time, not a new timestamp on cache
// hits. The request policy still rejects observations beyond their 30-day limit.
const readCachedYoutubeThumbnail = unstable_cache(
  async (videoId: string, authorUrl: string, channelId: string, attribution: string) => {
    const target = { videoId, authorUrl, channelId, attribution };
    const apiKey = process.env.YOUTUBE_API_KEY;
    if (apiKey) {
      const api = new URL("https://www.googleapis.com/youtube/v3/videos");
      api.searchParams.set("part", "snippet");
      api.searchParams.set("id", videoId);
      api.searchParams.set("fields", "items(id,snippet(channelId,thumbnails))");
      try {
        // Headers keep the server credential out of URLs, browser props and
        // ordinary request URL logs. No OAuth/user data is involved.
        const value = await readJson(api, { "X-Goog-Api-Key": apiKey });
        if (value !== null) return normalizeYoutubeVideoThumbnailObservation(target, value, Date.now());
      } catch { /* Public oEmbed is a credential-free recovery path. */ }
    }
    const endpoint = new URL("https://www.youtube.com/oembed");
    endpoint.searchParams.set("url", `https://www.youtube.com/watch?v=${videoId}`);
    endpoint.searchParams.set("format", "json");
    try {
      return normalizeYoutubeThumbnailObservation(target, await readJson(endpoint), Date.now());
    } catch {
      return null;
    }
  },
  ["openbound-youtube-thumbnail-observation-v2"],
  { revalidate: 3600, tags: ["youtube-thumbnails"] },
);

export function readPublishedYoutubeThumbnail(target: YoutubeThumbnailTarget) {
  return readCachedYoutubeThumbnail(target.videoId, target.authorUrl, target.channelId, target.attribution);
}
