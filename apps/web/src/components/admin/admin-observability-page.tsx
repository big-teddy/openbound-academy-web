import "server-only";
import { AdminAccessScreen } from "./admin-access-screen";
import { AdminObservabilityDashboard } from "./admin-observability-dashboard";
import type { AdminSection } from "./admin-frame";
import { getAdminAccess } from "@/lib/auth/admin-access";
import { readAdminObservability, operationalEnvironment } from "@/lib/admin/observability-server";
import { isAdminPreviewEnabled } from "@/lib/admin/preview-policy";
export async function AdminObservabilityPage({ section, channelId }: { section: AdminSection; channelId?: string }) {
  const access = await getAdminAccess();
  if (access.status !== "authorized") return <AdminAccessScreen status={access.status} configured={access.configured} showPreview={isAdminPreviewEnabled()} />;
  const initial = await readAdminObservability(access.user.id);
  return <AdminObservabilityDashboard key={`${access.user.id}:${initial.status === "ready" ? initial.snapshot.snapshotAt : initial.code}`} initial={initial} section={section} channelId={channelId} mode="live" operatorId={access.user.id} environment={operationalEnvironment()} />;
}
