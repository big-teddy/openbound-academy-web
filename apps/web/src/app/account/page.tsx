import type { Metadata } from "next";
import { AccountExperience } from "@/components/account/account-experience";
import { getPublishedCatalog } from "@/data/catalog-server";
import { getViewer } from "@/lib/supabase/server";

export const metadata: Metadata = {
  title: "계정",
  description: "Openbound 계정, 접근성 설정, 세션과 개인 데이터 경계를 관리합니다.",
  robots: { index: false, follow: false },
};

export const dynamic = "force-dynamic";
export const revalidate = 0;

export default async function AccountPage() {
  const [viewer, catalog] = await Promise.all([
    getViewer(),
    getPublishedCatalog(),
  ]);
  return <AccountExperience viewer={viewer} catalog={catalog} />;
}
