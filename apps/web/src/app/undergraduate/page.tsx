import type { Metadata } from "next";
import { catalogSearchMetadata } from "@/lib/search-indexing";
import { CatalogBrowser } from "@/components/discovery/catalog-browser";
import { getPublishedCatalog } from "@/data/catalog-server";
import { readCatalogQueryState } from "@/data/catalog-navigation";
import { getViewer } from "@/lib/supabase/server";

export async function generateMetadata(): Promise<Metadata> {
  return {
    title: "학부 강의",
    ...catalogSearchMetadata("/undergraduate", await getPublishedCatalog()),
    description: "대학이 학부 수준으로 공개한 공식 강의를 전공과 수준에 따라 탐색합니다.",
  };
}

export default async function UndergraduatePage({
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
      mode="undergraduate"
      catalog={catalog}
      viewer={viewer}
      state={{ ...state, stage: "" }}
      path="/undergraduate"
      title={state.query ? `“${state.query}” 학부 강의 검색 결과` : "학부 강의"}
      description="학부 강의를 주제와 난이도로 찾아보세요. 모든 회차를 여기서 보려면 ‘전편만’을 선택하세요."
    />
  );
}
