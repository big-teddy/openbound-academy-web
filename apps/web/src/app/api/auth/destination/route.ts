import { getAdminAccess } from "@/lib/auth/admin-access";

export const dynamic = "force-dynamic";

export async function GET() {
  const access = await getAdminAccess();
  const headers = {
    "Cache-Control": "private, no-store, max-age=0",
    "Vary": "Cookie",
    "X-Content-Type-Options": "nosniff",
  };
  if (access.status === "signed-out") {
    return Response.json({ code: "authentication_required" }, { status: 401, headers });
  }
  if (access.status === "unavailable") {
    return Response.json({ code: "role_check_unavailable" }, { status: 503, headers });
  }
  return Response.json({
    destination: access.status === "authorized" ? "/admin" : null,
    userId: access.status === "authorized" ? access.user.id : access.userId,
  }, { headers });
}
