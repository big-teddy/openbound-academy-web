import { getAdminAccess } from "@/lib/auth/admin-access";
import { readAdminObservability } from "@/lib/admin/observability-server";

export const dynamic = "force-dynamic";
function json(body: unknown, status: number) {
  return Response.json(body, { status, headers: { "Cache-Control": "private, no-store, max-age=0", Vary: "Cookie", "X-Content-Type-Options": "nosniff" } });
}
export async function GET(request: Request) {
  const access = await getAdminAccess();
  if (access.status !== "authorized") return json({ code: access.status === "signed-out" ? "authentication_required" : access.status === "forbidden" ? "forbidden" : "authentication_unavailable" }, access.status === "signed-out" ? 401 : access.status === "forbidden" ? 403 : 503);
  // The browser must still belong to the operator who opened the dashboard.
  // This header is a mismatch guard, not a source of identity or authorization.
  if (request.headers.get("X-Openbound-Operator") !== access.user.id) return json({ code: "forbidden" }, 403);
  const result = await readAdminObservability(access.user.id);
  return json(result, result.status === "ready" ? 200 : result.code === "forbidden" ? 403 : 503);
}
