import type { Metadata } from "next";
import { catalogSearchMetadata } from "@/lib/search-indexing";
import { notFound } from "next/navigation";
import { DiscoveryShell } from "@/components/discovery/discovery-shell";
import { CatalogBrowser } from "@/components/discovery/catalog-browser";
import { getPublishedCatalog } from "@/data/catalog-server";
import {
  getSubjectEntryBySlug,
  readCatalogQueryState,
} from "@/data/catalog-navigation";
import { getViewer } from "@/lib/supabase/server";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ subjectSlug: string }>;
}): Promise<Metadata> {
  const { subjectSlug } = await params;
  const subject = getSubjectEntryBySlug(subjectSlug);
  if (!subject) return {};
  const catalog = await getPublishedCatalog();
  if (catalog.source === "unavailable" || !catalog.courses.length) return { title: "강의 목록 안내", robots: { index: false, follow: false } };
  if (!catalog.subjects.includes(subject.name)) return {};
  return {
    title: `${subject.name} 공개강의`,
    description: subject.description,
    ...catalogSearchMetadata(`/subjects/${encodeURIComponent(subject.slug)}`, catalog),
  };
}

export default async function SubjectPage({
  params,
  searchParams,
}: {
  params: Promise<{ subjectSlug: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const [{ subjectSlug }, queryParams, viewer, catalog] = await Promise.all([
    params,
    searchParams,
    getViewer(),
    getPublishedCatalog(),
  ]);
  const subject = getSubjectEntryBySlug(subjectSlug);
  if (catalog.source === "unavailable" || !catalog.courses.length) {
    return <DiscoveryShell viewer={viewer} catalog={catalog}>{null}</DiscoveryShell>;
  }
  if (!subject || !catalog.subjects.includes(subject.name)) notFound();
  const state = { ...readCatalogQueryState(queryParams), subject: subject.name };

  return (
    <CatalogBrowser
      mode="subject"
      catalog={catalog}
      viewer={viewer}
      state={state}
      path={`/subjects/${subject.slug}`}
      title={subject.name}
      description={`${subject.description}. 추천 시작점과 학습 수준을 확인한 뒤 대학별 공식 강의를 비교하세요.`}
    />
  );
}
