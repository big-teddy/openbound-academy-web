import { AdminObservabilityPage } from "@/components/admin/admin-observability-page";
export const dynamic = "force-dynamic";
export const revalidate = 0;
export default function AnalyticsPage() { return <AdminObservabilityPage section="metrics" />; }
