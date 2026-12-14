import type { Metadata } from "next";
import { catalogSearchMetadata } from "@/lib/search-indexing";
import { CatalogDirectory } from "@/components/discovery/catalog-directory";
import { readCatalogQueryState } from "@/data/catalog-navigation";
import { getPublishedCatalog } from "@/data/catalog-server";
import { getViewer } from "@/lib/supabase/server";

export async function generateMetadata(): Promise<Metadata> {
  return {
    ...catalogSearchMetadata("/universities", await getPublishedCatalog()),
    title: "대학별 공개강의",
    description: "대학과 대학원이 직접 운영하는 공식 공개교육 프로그램을 둘러봅니다.",
  };
}

export default async function UniversitiesPage({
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
      mode="universities"
      catalog={catalog}
      viewer={viewer}
      stage={stage}
    />
  );
}
