import type { Metadata } from "next";
import { CatalogBrowser } from "@/components/discovery/catalog-browser";
import { SearchLanding } from "@/components/discovery/search-landing";
import { getPublishedCatalog } from "@/data/catalog-server";
import { hasCatalogComparisonCriteria, readCatalogQueryState } from "@/data/catalog-navigation";
import { getViewer } from "@/lib/supabase/server";

export const metadata: Metadata = {
  title: "통합 검색",
  robots: { index: false, follow: true },
  description: "대학 공식 강의, 세미나, 전공과 대학 통합 검색 결과로 이동합니다.",
};

export default async function SearchPage({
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
  if (!hasCatalogComparisonCriteria(state)) {
    return <SearchLanding catalog={catalog} viewer={viewer} />;
  }

  return (
    <CatalogBrowser
      mode="browse"
      catalog={catalog}
      viewer={viewer}
      state={state}
      path="/search"
      title={state.query ? `“${state.query}” 검색 결과` : "선택한 조건의 강의"}
      description={state.query ? "강의, 세미나와 연결된 전공·대학·교수자를 함께 찾았습니다." : "검색어 없이도 선택한 대학, 전공과 수준 범위에서 강의를 비교할 수 있습니다."}
    />
  );
}
