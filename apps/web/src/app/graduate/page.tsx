import type { Metadata } from "next";
import { catalogSearchMetadata } from "@/lib/search-indexing";
import { CatalogBrowser } from "@/components/discovery/catalog-browser";
import { getPublishedCatalog } from "@/data/catalog-server";
import { readCatalogQueryState } from "@/data/catalog-navigation";
import { getViewer } from "@/lib/supabase/server";

export async function generateMetadata(): Promise<Metadata> {
  return {
    title: "대학원 강의",
    ...catalogSearchMetadata("/graduate", await getPublishedCatalog()),
    description: "대학원이 공개한 심화·연구 중심 공식 강의를 탐색합니다.",
  };
}

export default async function GraduatePage({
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
      mode="graduate"
      catalog={catalog}
      viewer={viewer}
      state={{ ...state, stage: "" }}
      path="/graduate"
      title={state.query ? `“${state.query}” 대학원 강의 검색 결과` : "대학원 강의"}
      description="대학원 강의를 주제와 난이도로 찾아보세요. 모든 회차가 연결된 과정은 ‘전편만’으로 모아볼 수 있습니다."
    />
  );
}
