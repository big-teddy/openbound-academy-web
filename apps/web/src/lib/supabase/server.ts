import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";
import { cache } from "react";
import { getSupabasePublicConfig } from "./config";
import type { Database } from "./database.types";
import { hasTrustedAdminRole } from "@/lib/auth/admin-policy";
import {
  DEFAULT_OPENBOUND_THEME,
  normalizeOpenboundTheme,
  type OpenboundTheme,
} from "@/lib/theme";

export type AccountPreferences = {
  displayName: string | null;
  theme: OpenboundTheme;
  reducedMotion: boolean | null;
  reducedTransparency: boolean | null;
  increasedContrast: boolean | null;
  accountStatus: string;
};

export async function createClient() {
  const config = getSupabasePublicConfig();
  if (!config) return null;

  const cookieStore = await cookies();

  return createServerClient<Database>(config.url, config.publishableKey, {
    cookies: {
      getAll() {
        return cookieStore.getAll();
      },
      setAll(cookiesToSet, _headers) {
        void _headers;
        try {
          cookiesToSet.forEach(({ name, value, options }) =>
            cookieStore.set(name, value, options),
          );
        } catch {
          // Server Components cannot write cookies. The proxy refreshes sessions.
        }
      },
    },
  });
}

export const getViewer = cache(async () => {
  const supabase = await createClient();
  if (!supabase) {
    return {
      configured: false as const,
      user: null,
      preferences: null,
    };
  }

  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return {
      configured: true as const,
      user: null,
      preferences: null,
    };
  }

  const { data: profile, error: profileError } = await supabase
    .from("profiles")
    .select(
      "display_name, theme_preference, reduced_motion_override, reduced_transparency_override, increased_contrast_override, account_status",
    )
    .eq("user_id", user.id)
    .maybeSingle();

  const preferences: AccountPreferences = {
    displayName: profile?.display_name ?? null,
    theme:
      normalizeOpenboundTheme(profile?.theme_preference) ??
      DEFAULT_OPENBOUND_THEME,
    reducedMotion: profile?.reduced_motion_override ?? null,
    reducedTransparency: profile?.reduced_transparency_override ?? null,
    increasedContrast: profile?.increased_contrast_override ?? null,
    accountStatus: profile?.account_status ?? "active",
  };

  return {
    configured: true as const,
    user: {
      id: user.id,
      email: user.email ?? null,
      displayName:
        preferences.displayName ??
        (typeof user.user_metadata?.full_name === "string"
          ? user.user_metadata.full_name
          : null),
      isAdmin: !profileError && profile?.account_status === "active" && hasTrustedAdminRole(user),
    },
    preferences,
  };
});
