import { createBrowserClient } from "@supabase/ssr";
import { getSupabasePublicConfig } from "./config";
import type { Database } from "./database.types";

export function createClient() {
  const config = getSupabasePublicConfig();
  if (!config) return null;

  return createBrowserClient<Database>(config.url, config.publishableKey);
}
