import type { Course, CourseThumbnail, HomeCatalog } from "./catalog";
import { isCurrentYoutubeThumbnail } from "./youtube-thumbnail-refresh.ts";

const editorialAssets = new Set([
  "/images/mechanics-spotlight.png",
  "/images/algorithms-course.png",
  "/images/psychology-course.png",
  "/images/philosophy-course.png",
]);

// These reviewed courses use remote Course.image artwork. Never reuse that
// external URL as an expiry fallback, and never change the wide artwork itself.
const editorialImageByCourseId: Readonly<Record<string, string>> = {
  "mit-14-310x": "/images/philosophy-course.png",
  "mit-6-s897": "/images/algorithms-course.png",
  "mit-8-701": "/images/mechanics-spotlight.png",
  "stanford-gsb-leadership-divisive-times-2026": "/images/psychology-course.png",
  "cambridge-sfx-symposium-2025": "/images/mechanics-spotlight.png",
  "harvard-gsd-public-programs-spring-2026": "/images/philosophy-course.png",
  "berkeley-cultural-analytics-workshop-week-2026": "/images/algorithms-course.png",
};

export function resolveCourseThumbnail(
  course: Pick<Course, "id" | "image" | "thumbnail">,
  now = Date.now(),
): CourseThumbnail {
  const thumbnail = course.thumbnail;
  if (thumbnail.kind !== "youtube-original") return thumbnail;
  if (isCurrentYoutubeThumbnail(thumbnail, now)) return thumbnail;

  const mappedImage = Object.hasOwn(editorialImageByCourseId, course.id)
    ? editorialImageByCourseId[course.id]
    : undefined;

  return {
    kind: "editorial",
    url: editorialAssets.has(course.image)
      ? course.image
      : mappedImage ?? "/images/philosophy-course.png",
    providerLabel: "Openbound",
    attribution: "Openbound Academy",
  };
}

/** Gate every server read, including cache hits/recovery, without mutating it. */
export function applyCatalogThumbnailPolicy(catalog: HomeCatalog, now = Date.now()): HomeCatalog {
  const resolve = <T extends Course>(course: T): T => {
    const thumbnail = resolveCourseThumbnail(course, now);
    return thumbnail === course.thumbnail ? course : { ...course, thumbnail };
  };
  const courses = catalog.courses.map(resolve);
  const spotlights = catalog.spotlights.map(resolve);
  const unchanged = courses.every((course, index) => course === catalog.courses[index]) &&
    spotlights.every((spotlight, index) => spotlight === catalog.spotlights[index]);
  return unchanged ? catalog : { ...catalog, courses, spotlights };
}
