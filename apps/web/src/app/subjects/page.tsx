import type { Metadata } from "next";
import { catalogSearchMetadata } from "@/lib/search-indexing";
import { CatalogDirectory } from "@/components/discovery/catalog-directory";
import { readCatalogQueryState } from "@/data/catalog-navigation";
import { getPublishedCatalog } from "@/data/catalog-server";
import { getViewer } from "@/lib/supabase/server";

export async function generateMetadata(): Promise<Metadata> {
  return {
    ...catalogSearchMetadata("/subjects", await getPublishedCatalog()),
    title: "전공별 공개강의",
    description: "여러 대학의 공식 공개강의를 전공과 세부 분야별로 둘러봅니다.",
  };
}

export default async function SubjectsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const [params, viewer, catalog] = await Promise.all([
    searchParams,
    getViewer(),
    getPublishedCatalog(),
  ]);
  const { stage } = readCatalogQueryState(params);
  return (
    <CatalogDirectory
      mode="subjects"
      catalog={catalog}
      viewer={viewer}
      stage={stage}
    />
  );
}
