import type { Metadata } from "next";
import { catalogSearchMetadata } from "@/lib/search-indexing";
import { notFound } from "next/navigation";
import { DiscoveryShell } from "@/components/discovery/discovery-shell";
import { CatalogBrowser } from "@/components/discovery/catalog-browser";
import { getPublishedCatalog } from "@/data/catalog-server";
import {
  getUniversityBySlug,
  getUniversitySlug,
  readCatalogQueryState,
} from "@/data/catalog-navigation";
import { getViewer } from "@/lib/supabase/server";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ universitySlug: string }>;
}): Promise<Metadata> {
  const [{ universitySlug }, catalog] = await Promise.all([params, getPublishedCatalog()]);
  const university = getUniversityBySlug(catalog.universities, universitySlug);
  if (catalog.source === "unavailable" || !catalog.courses.length) return { title: "강의 목록 안내", robots: { index: false, follow: false } };
  if (!university) return {};
  return {
    title: `${university.name} 공개강의`,
    description: `${university.source}에서 공개한 검증된 강의를 둘러봅니다.`,
    ...catalogSearchMetadata(`/universities/${getUniversitySlug(university.shortName)}`, catalog),
  };
}

export default async function UniversityPage({
  params,
  searchParams,
}: {
  params: Promise<{ universitySlug: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const [{ universitySlug }, queryParams, viewer, catalog] = await Promise.all([
    params,
    searchParams,
    getViewer(),
    getPublishedCatalog(),
  ]);
  const university = getUniversityBySlug(catalog.universities, universitySlug);
  if (catalog.source === "unavailable" || !catalog.courses.length) {
    return <DiscoveryShell viewer={viewer} catalog={catalog}>{null}</DiscoveryShell>;
  }
  if (!university) notFound();
  const state = {
    ...readCatalogQueryState(queryParams),
    university: university.shortName,
  };

  return (
    <CatalogBrowser
      mode="university"
      catalog={catalog}
      viewer={viewer}
      state={state}
      path={`/universities/${universitySlug}`}
      title={university.name}
      description={`${university.source}에서 제공하는 전공 범위와 원본에서 전체 편성이 공개된 과정을 먼저 확인하고 강의를 비교하세요.`}
    />
  );
}
