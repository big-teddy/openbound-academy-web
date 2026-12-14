import type { Metadata } from "next";
import { catalogSearchMetadata } from "@/lib/search-indexing";
import {
  NewUpdatedExperience,
  type NewUpdatedScope,
} from "@/components/discovery/new-updated-experience";
import { getPublishedCatalog } from "@/data/catalog-server";
import { getViewer } from "@/lib/supabase/server";

export async function generateMetadata(): Promise<Metadata> {
  return {
    ...catalogSearchMetadata("/new", await getPublishedCatalog()),
    title: "새 콘텐츠",
    description:
      "Openbound에 새로 등록된 과정과 공식 출처에서 확인된 새 회차와 주요 업데이트를 살펴봅니다.",
  };
}

function readScope(value: string | string[] | undefined): NewUpdatedScope {
  if (
    value === "courses" ||
    value === "sessions" ||
    value === "updates"
  ) {
    return value;
  }
  return "all";
}

export default async function NewCoursesPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const [params, viewer, catalog] = await Promise.all([
    searchParams,
    getViewer(),
    getPublishedCatalog(),
  ]);

  return (
    <NewUpdatedExperience
      catalog={catalog}
      viewer={viewer}
      scope={readScope(params.scope)}
    />
  );
}
