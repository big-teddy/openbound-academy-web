import { AdminObservabilityPage } from "@/components/admin/admin-observability-page";
export const dynamic = "force-dynamic";
export const revalidate = 0;
export default async function ChannelPage({ params }: { params: Promise<{ channelId: string }> }) {
  return <AdminObservabilityPage section="channel" channelId={(await params).channelId} />;
}
