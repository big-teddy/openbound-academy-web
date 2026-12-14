import { NextResponse, type NextRequest } from "next/server";
import { normalizeReturnPath } from "@/lib/auth/return-path";
import { createClient } from "@/lib/supabase/server";
import { getAdminAccessForClient } from "@/lib/auth/admin-access";
import { getPostSignInPath } from "@/lib/auth/admin-policy";

export async function GET(request: NextRequest) {
  const url = new URL(request.url);
  const code = url.searchParams.get("code");
  const flowId = url.searchParams.get("sb_flow_id");
  const next = normalizeReturnPath(url.searchParams.get("next"));
  let destination = new URL(next, url.origin);
  const supabase = await createClient().catch(() => null);

  if (!supabase) {
    destination.searchParams.set("auth", "unavailable");
  } else if (!code) {
    destination.searchParams.set("auth", "failed");
  } else {
    try {
      const { error } = await supabase.auth.exchangeCodeForSession(
        code,
        flowId ? { flowId } : undefined,
      );
      if (error) {
        destination.searchParams.set("auth", "failed");
      } else {
        const access = await getAdminAccessForClient(supabase);
        destination = new URL(getPostSignInPath(next, access.status), url.origin);
        destination.searchParams.set("auth", access.status === "unavailable" ? "unavailable" : "success");
      }
    } catch {
      destination.searchParams.set("auth", "unavailable");
    }
  }

  const response = NextResponse.redirect(destination);
  response.headers.set("Cache-Control", "private, no-store, max-age=0");
  response.headers.set("Referrer-Policy", "no-referrer");
  return response;
}
