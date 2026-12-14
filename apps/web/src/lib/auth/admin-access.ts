import "server-only";
import { createClient } from "@/lib/supabase/server";
import { hasTrustedAdminRole } from "./admin-policy";

export type AdminViewer = {
  id: string;
  email: string | null;
  displayName: string | null;
};

export type AdminAccess =
  | { status: "authorized"; configured: true; user: AdminViewer }
  | { status: "signed-out"; configured: true }
  | { status: "forbidden"; configured: true; userId: string }
  | { status: "unavailable"; configured: boolean };

type AuthClient = NonNullable<Awaited<ReturnType<typeof createClient>>>;

function isMissingSession(error: { name?: string; code?: string; status?: number }) {
  return error.name === "AuthSessionMissingError" || error.status === 401
    || error.status === 403 || error.code === "session_not_found"
    || error.code === "refresh_token_not_found" || error.code === "refresh_token_already_used";
}

/**
 * Read-only, fail-closed admin entry check. It deliberately uses the ordinary
 * cookie-bound client, not the privileged account-lifecycle admin client.
 * No shared cache: role revocation is checked against Auth on each request.
 */
export async function getAdminAccessForClient(supabase: AuthClient | null): Promise<AdminAccess> {
  if (!supabase) return { status: "unavailable", configured: false };
  try {
    const { data, error } = await supabase.auth.getUser();
    if (error) return {
      status: isMissingSession(error) ? "signed-out" : "unavailable",
      configured: true,
    };
    const user = data.user;
    if (!user) return { status: "signed-out", configured: true };
    if (!hasTrustedAdminRole(user)) return { status: "forbidden", configured: true, userId: user.id };

    const profile = await supabase.from("profiles")
      .select("display_name, account_status")
      .eq("user_id", user.id)
      .maybeSingle();
    if (profile.error || !profile.data) return { status: "unavailable", configured: true };
    if (profile.data.account_status !== "active") return { status: "forbidden", configured: true, userId: user.id };

    return {
      status: "authorized", configured: true,
      user: {
        id: user.id,
        email: user.email ?? null,
        displayName: profile.data.display_name ?? null,
      },
    };
  } catch {
    return { status: "unavailable", configured: true };
  }
}

export async function getAdminAccess(): Promise<AdminAccess> {
  try {
    return await getAdminAccessForClient(await createClient());
  } catch {
    return { status: "unavailable", configured: true };
  }
}
