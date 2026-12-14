import { notFound } from "next/navigation";
import { isAdminPreviewEnabled } from "@/lib/admin/preview-policy";
import { AdminObservabilityDashboard } from "@/components/admin/admin-observability-dashboard";
import { parseAdminObservabilitySnapshot } from "@/data/admin-observability";
import type { AdminSection } from "@/components/admin/admin-frame";
export const dynamic = "force-dynamic";
export const revalidate = 0;
export default async function PreviewWorkspace({ params }: { params: Promise<{ workspace: string[] }> }) {
  if (!isAdminPreviewEnabled()) notFound();
  const { workspace: path } = await params;
  let section: AdminSection;
  let channelId: string | undefined;
  if (path.length === 1 && path[0] === "analytics") section = "metrics";
  else if (path.length === 2 && path[0] === "sources" && path[1] === "runs") section = "runs";
  else if ((path.length === 2 || path.length === 3) && path[0] === "sources" && path[1] === "channels") { section = path.length === 3 ? "channel" : "channels"; channelId = path[2]; }
  else notFound();
  const snapshot = parseAdminObservabilitySnapshot((await import("@/data/admin-preview-entry")).default);
  return <AdminObservabilityDashboard initial={snapshot ? { status: "ready", snapshot } : { status: "unavailable", code: "storage_unavailable" }} mode="preview" section={section} channelId={channelId} environment="개발 DB" />;
}
