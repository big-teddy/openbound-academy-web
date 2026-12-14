import "server-only";
import { parseAdminObservabilitySnapshot, type AdminObservabilityResult } from "@/data/admin-observability";
import { createClient } from "@/lib/supabase/server";

/** Actor ID must come from fresh getAdminAccess(), never request input. No shared cache. */
export async function readAdminObservability(actorId: string): Promise<AdminObservabilityResult> {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(actorId)) return { status: "unavailable", code: "forbidden" };
  try {
    // Ordinary cookie-bound session: reporting never needs a service-role key.
    // The DB additionally binds actor_id to auth.uid() and checks the current role.
    const client = await createClient();
    if (!client) return { status: "unavailable", code: "setup_required" };
    const { data, error } = await client.rpc("read_admin_operational_overview", { actor_id: actorId });
    if (error) {
      const code = error.code === "42501" ? "forbidden" : ["PGRST202", "42883", "42P01"].includes(error.code ?? "") ? "setup_required" : error.message === "capacity_limit" ? "capacity_limit" : "storage_unavailable";
      return { status: "unavailable", code };
    }
    const snapshot = parseAdminObservabilitySnapshot(data);
    return snapshot ? { status: "ready", snapshot } : { status: "unavailable", code: "storage_unavailable" };
  } catch { return { status: "unavailable", code: "storage_unavailable" }; }
}

export function operationalEnvironment() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL || "";
  const ref = process.env.OPENBOUND_DEVELOPMENT_PROJECT_REF;
  if (!ref || !/^[a-z]{20}$/.test(ref)) return "연결 DB";
  const origin = `https://${ref}.supabase.co`;
  return url === origin || url === `${origin}/` ? "개발 DB" : "연결 DB";
}
