import type { MetadataRoute } from "next";
import {
  getUniversitySlug,
  subjectDirectory,
} from "@/data/catalog-navigation";
import { getConfirmedPublishedCatalog } from "@/data/catalog-server";
import { getIndexingOrigin } from "@/lib/search-indexing";

export const dynamic = "force-dynamic";

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const siteUrl = getIndexingOrigin();
  if (!siteUrl) return [];
  const catalog = await getConfirmedPublishedCatalog();
  const page = (path: string) => ({ url: siteUrl + path });
  const information = [
    "/about", "/accessibility", "/contact", "/copyright", "/privacy", "/terms",
  ].map(page);
  if (catalog?.source !== "supabase" || catalog.localPreview || !catalog.courses.length) return information;
  return [
    ...["", "/browse", "/graduate", "/new", "/seminars", "/subjects", "/undergraduate", "/universities"].map(page),
    ...information,
    ...catalog.courses.map((course) => ({
      url: `${siteUrl}/courses/${encodeURIComponent(course.id)}`,
      lastModified: course.lastVerified,
    })),
    ...subjectDirectory
      .filter((subject) => catalog.subjects.includes(subject.name))
      .map((subject) => ({ url: `${siteUrl}/subjects/${subject.slug}` })),
    ...catalog.universities.map((university) => ({
      url: `${siteUrl}/universities/${getUniversitySlug(university.shortName)}`,
    })),
  ];
}
