import type { Course, CourseThumbnail, HomeCatalog } from "./catalog.ts";

export const YOUTUBE_THUMBNAIL_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;
const videoIdPattern = /^[A-Za-z0-9_-]{11}$/;

// Channel identities are reviewed source configuration, not inferred from an
// oEmbed response. New sources use the same rules once their identity is reviewed.
const mit = { authorUrl: "https://www.youtube.com/@mitocw", channelId: "UCEBb1b_L6zDS3xTUrIALZOw" };
const yale = { authorUrl: "https://www.youtube.com/@YaleCourses", channelId: "UC4EY_qnSeAP1xGsh61eOoJA" };
const stanford = { authorUrl: "https://www.youtube.com/@stanford", channelId: "UC-EnprmCZ3OXyAoG7vjVNCA" };
const reviewedAuthors = new Map([
  ["MIT OpenCourseWare", mit], ["Open Yale Courses", yale], ["YaleCourses", yale],
  ["Stanford Engineering Everywhere", stanford], ["Stanford", stanford],
]);

export type YoutubeThumbnailTarget = {
  videoId: string;
  authorUrl: string;
  channelId: string;
  attribution: string;
};

export function isMatchingYoutubeThumbnailUrl(value: string, videoId: string) {
  if (!videoIdPattern.test(videoId)) return false;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && url.hostname === "i.ytimg.com" &&
      !url.username && !url.password && !url.port && !url.search && !url.hash &&
      new RegExp(`^/vi/${videoId}/[A-Za-z0-9_-]+\\.(jpg|webp|png)$`).test(url.pathname);
  } catch {
    return false;
  }
}

export function isCurrentYoutubeThumbnail(thumbnail: CourseThumbnail, now: number) {
  const fetchedAt = Date.parse(thumbnail.fetchedAt ?? "");
  const dueAt = Date.parse(thumbnail.refreshDueAt ?? "");
  return thumbnail.kind === "youtube-original" && thumbnail.providerLabel === "YouTube" &&
    Boolean(thumbnail.attribution.trim()) && Boolean(thumbnail.sourceId) &&
    isMatchingYoutubeThumbnailUrl(thumbnail.url, thumbnail.sourceId ?? "") &&
    Number.isFinite(now) && Number.isFinite(fetchedAt) && Number.isFinite(dueAt) &&
    fetchedAt <= now && dueAt > fetchedAt && dueAt <= fetchedAt + YOUTUBE_THUMBNAIL_MAX_AGE_MS && now < dueAt;
}

export function getYoutubeThumbnailTarget(course: Course): YoutubeThumbnailTarget | null {
  const { thumbnail } = course;
  const author = reviewedAuthors.get(course.source);
  const videoId = thumbnail.sourceId;
  if (thumbnail.kind !== "youtube-original" || !author || !videoId || !videoIdPattern.test(videoId)) return null;
  // Only reobserve the exact video already bound to this published course.
  if (!course.syllabus.some((lesson) => lesson.availability === "official-source" &&
    lesson.playback.kind === "youtube" && lesson.playback.videoId === videoId)) return null;
  return { videoId, ...author, attribution: thumbnail.attribution || course.source };
}

/** Select only a size actually returned by videos.list, never a guessed URL. */
export function normalizeYoutubeVideoThumbnailObservation(
  target: YoutubeThumbnailTarget,
  value: unknown,
  observedAt: number,
): CourseThumbnail | null {
  if (!value || typeof value !== "object") return null;
  const items = (value as Record<string, unknown>).items;
  if (!Array.isArray(items)) return null;
  const matches = items.filter((item) => item && typeof item === "object" && item.id === target.videoId);
  if (matches.length !== 1) return null;
  const snippet = matches[0].snippet;
  if (!snippet || typeof snippet !== "object" || snippet.channelId !== target.channelId ||
    !snippet.thumbnails || typeof snippet.thumbnails !== "object") return null;
  for (const size of ["maxres", "standard", "high", "medium", "default"]) {
    const thumbnail = snippet.thumbnails[size];
    if (!thumbnail || typeof thumbnail !== "object") continue;
    const normalized = normalizeYoutubeThumbnailObservation(target, {
      type: "video", provider_name: "YouTube", author_url: target.authorUrl,
      thumbnail_url: thumbnail.url, thumbnail_width: thumbnail.width, thumbnail_height: thumbnail.height,
    }, observedAt);
    if (normalized) return normalized;
  }
  return null;
}

export function normalizeYoutubeThumbnailObservation(
  target: YoutubeThumbnailTarget,
  value: unknown,
  observedAt: number,
): CourseThumbnail | null {
  if (!value || typeof value !== "object" || !Number.isFinite(observedAt) ||
    !Number.isFinite(new Date(observedAt + YOUTUBE_THUMBNAIL_MAX_AGE_MS).valueOf())) return null;
  const response = value as Record<string, unknown>;
  const width = response.thumbnail_width;
  const height = response.thumbnail_height;
  if (response.type !== "video" || response.provider_name !== "YouTube" ||
    response.author_url !== target.authorUrl || typeof response.thumbnail_url !== "string" ||
    !isMatchingYoutubeThumbnailUrl(response.thumbnail_url, target.videoId) ||
    typeof width !== "number" || typeof height !== "number" ||
    !Number.isSafeInteger(width) || !Number.isSafeInteger(height) ||
    width < 1 || height < 1 || width > 4096 || height > 4096) return null;
  return {
    kind: "youtube-original", url: response.thumbnail_url, sourceId: target.videoId,
    providerLabel: "YouTube", attribution: target.attribution, width, height,
    fetchedAt: new Date(observedAt).toISOString(),
    refreshDueAt: new Date(observedAt + YOUTUBE_THUMBNAIL_MAX_AGE_MS).toISOString(),
  };
}

/** Metadata-only, immutable refresh. Never changes course facts or publication. */
// Covers the entire batch, not just the time allowed to start another request.
// The server adapter independently bounds fetches and caches actual responses.
const thumbnailBudgetMs = 750;

export async function refreshCatalogYoutubeThumbnails(
  catalog: HomeCatalog,
  read: (target: YoutubeThumbnailTarget) => Promise<CourseThumbnail | null>,
  now?: number,
): Promise<HomeCatalog> {
  const observations = new Map<string, CourseThumbnail>();
  const targets = new Map<string, YoutubeThumbnailTarget>();
  const keyFor = (target: YoutubeThumbnailTarget) => `${target.authorUrl}:${target.videoId}`;
  for (const course of [...catalog.courses, ...catalog.spotlights]) {
    if (isCurrentYoutubeThumbnail(course.thumbnail, now ?? Date.now())) continue;
    const target = getYoutubeThumbnailTarget(course);
    if (target) targets.set(keyFor(target), target);
  }
  const queue = [...targets.values()];
  if (!queue.length) return catalog;
  // Limit provider pressure without serializing the whole catalog. The server
  // adapter also applies a per-request timeout and persistent response cache.
  let next = 0;
  let closed = false;
  const deadline = Date.now() + thumbnailBudgetMs;
  const withinBudget = () => !closed && Date.now() < deadline;
  const worker = async () => {
    while (next < queue.length && withinBudget()) {
      const target = queue[next++];
      try {
        const observation = await read(target);
        if (withinBudget() && observation?.sourceId === target.videoId &&
            isCurrentYoutubeThumbnail(observation, now ?? Date.now())) {
          observations.set(keyFor(target), observation);
        }
      } catch { /* One provider failure must not discard another course's result. */ }
    }
  };
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const cutoff = new Promise<void>((resolve) => { timer = setTimeout(resolve, thumbnailBudgetMs); });
    await Promise.race([Promise.all(Array.from({ length: Math.min(6, queue.length) }, worker)), cutoff]);
  } finally {
    // Never let a late cache result alter this response or launch another batch.
    closed = true;
    clearTimeout(timer);
  }
  if (!observations.size) return catalog;
  const resolve = <T extends Course>(course: T): T => {
    if (isCurrentYoutubeThumbnail(course.thumbnail, now ?? Date.now())) return course;
    const target = getYoutubeThumbnailTarget(course);
    const thumbnail = target ? observations.get(keyFor(target)) : undefined;
    return thumbnail ? { ...course, thumbnail } : course;
  };
  return { ...catalog, courses: catalog.courses.map(resolve), spotlights: catalog.spotlights.map(resolve) };
}
