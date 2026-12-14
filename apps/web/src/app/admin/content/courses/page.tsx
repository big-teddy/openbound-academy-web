import type { Metadata } from "next";
import { AdminAccessScreen } from "@/components/admin/admin-access-screen";
import { AdminOperationsDashboard } from "@/components/admin/admin-operations-dashboard";
import { getAdminAccess } from "@/lib/auth/admin-access";
import { isAdminPreviewEnabled } from "@/lib/admin/preview-policy";
import "../../admin.css";

export const metadata: Metadata = {
  title: "관리 공간",
  description: "Openbound Academy 콘텐츠 운영·검수·게시 대시보드입니다.",
  robots: { index: false, follow: false },
};
export const dynamic = "force-dynamic";
export const revalidate = 0;

export default async function AdminPage() {
  const access = await getAdminAccess();
  if (access.status !== "authorized") {
    return <AdminAccessScreen status={access.status} configured={access.configured} showPreview={isAdminPreviewEnabled()} />;
  }
  return <AdminOperationsDashboard user={access.user} mode="live" />;
}
