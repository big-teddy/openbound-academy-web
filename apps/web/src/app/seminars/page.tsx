import type { Metadata } from "next";
import { catalogSearchMetadata } from "@/lib/search-indexing";
import { CatalogBrowser } from "@/components/discovery/catalog-browser";
import { readCatalogQueryState } from "@/data/catalog-navigation";
import { getPublishedCatalog } from "@/data/catalog-server";
import { getViewer } from "@/lib/supabase/server";

export async function generateMetadata(): Promise<Metadata> {
  return {
    ...catalogSearchMetadata("/seminars", await getPublishedCatalog()),
    title: "세미나·특강",
    description: "대학과 대학원이 공식 공개한 세미나, 공개강연, 워크숍과 콘퍼런스를 탐색합니다.",
  };
}

export default async function SeminarsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const [params, viewer, catalog] = await Promise.all([
    searchParams,
    getViewer(),
    getPublishedCatalog(),
  ]);
  const state = readCatalogQueryState(params);

  return (
    <CatalogBrowser
      mode="seminar"
      catalog={catalog}
      viewer={viewer}
      state={state}
      path="/seminars"
      title={state.query ? `“${state.query}” 세미나·특강 검색 결과` : "세미나·특강"}
      description="정규 교과목과 분리해, 대학 공식 세미나·공개강연·워크숍·콘퍼런스를 주제와 대학별로 살펴봅니다."
    />
  );
}
