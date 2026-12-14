import type { Metadata } from "next";
import { catalogSearchMetadata } from "@/lib/search-indexing";
import { HomeExperience } from "@/components/home/home-experience";
import { getPublishedCatalog } from "@/data/catalog-server";
import { getDeploymentFingerprint } from "@/lib/observability/deployment-fingerprint";
import { getViewer } from "@/lib/supabase/server";

export async function generateMetadata(): Promise<Metadata> {
  return {
    ...catalogSearchMetadata("/", await getPublishedCatalog()),
  };
}

export default async function Home() {
  const [viewer, catalog] = await Promise.all([
    getViewer(),
    getPublishedCatalog(),
  ]);

  return <HomeExperience viewer={viewer} catalog={catalog} deploymentFingerprint={getDeploymentFingerprint()} />;
}
