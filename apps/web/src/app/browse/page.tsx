import type { Metadata } from "next";
import { catalogSearchMetadata } from "@/lib/search-indexing";
import { CatalogBrowser } from "@/components/discovery/catalog-browser";
import { getPublishedCatalog } from "@/data/catalog-server";
import { readCatalogQueryState } from "@/data/catalog-navigation";
import { getViewer } from "@/lib/supabase/server";

export async function generateMetadata(): Promise<Metadata> {
  return {
    ...catalogSearchMetadata("/browse", await getPublishedCatalog()),
    title: "강의",
    description: "대학과 대학원이 공식 공개한 강의를 학사 단계, 전공, 대학과 수준별로 탐색합니다.",
  };
}

export default async function BrowsePage({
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
  const stageTitle = state.view === "all"
    ? "전체 강의"
    : state.stage === "undergraduate"
    ? "학부과정"
    : state.stage === "graduate"
      ? "대학원과정"
      : "강의 둘러보기";
  const stageDescription = state.view === "all"
    ? "모든 공식 공개강의를 한곳에서 비교하고 필요한 조건만 선택하세요."
    : state.stage === "undergraduate"
    ? "대학이 학부 수준으로 공개한 강의를 전공, 대학과 난이도로 비교해 보세요."
    : state.stage === "graduate"
      ? "대학원 수준으로 확인된 강의와 심화 학습 자료를 공식 출처에 근거해 비교합니다."
      : "대학과 대학원이 직접 공개한 강의를 전공, 대학, 학업 단계와 난이도로 비교해 보세요.";

  return (
    <CatalogBrowser
      mode="browse"
      catalog={catalog}
      viewer={viewer}
      state={state}
      path="/browse"
      title={state.query ? `“${state.query}” 검색 결과` : stageTitle}
      description={state.query
        ? "검색 결과를 비교하고 학업 단계, 전공, 대학과 난이도로 범위를 조정할 수 있습니다."
        : stageDescription}
    />
  );
}
