import { notFound } from "next/navigation";
import { isAdminPreviewEnabled } from "@/lib/admin/preview-policy";
import { AdminObservabilityDashboard } from "@/components/admin/admin-observability-dashboard";
import { parseAdminObservabilitySnapshot } from "@/data/admin-observability";
export const dynamic = "force-dynamic";
export const revalidate = 0;
export default async function AdminPreviewPage() {
  if (!isAdminPreviewEnabled()) notFound();
  const snapshot = parseAdminObservabilitySnapshot((await import("@/data/admin-preview-entry")).default);
  return <AdminObservabilityDashboard initial={snapshot ? { status: "ready", snapshot } : { status: "unavailable", code: "storage_unavailable" }} mode="preview" section="overview" environment="개발 DB" />;
}
