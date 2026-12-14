import { createClient } from "@supabase/supabase-js";
import { getConfirmedHomeFeature } from "@/data/catalog-server";
import { getDeploymentFingerprint } from "@/lib/observability/deployment-fingerprint";
import {
  getPublicOperatorConfig,
  getPublicSiteConfig,
  getTurnstileSiteKey,
} from "@/lib/site";
import { getSupabasePublicConfig } from "@/lib/supabase/config";
import type { Database } from "@/lib/supabase/database.types";

export const dynamic = "force-dynamic";

export async function GET() {
  const operator = getPublicOperatorConfig();
  const site = getPublicSiteConfig();
  const supabaseConfig = getSupabasePublicConfig();
  const authAbuseProtectionConfigured = Boolean(getTurnstileSiteKey());
  const accountWorkerConfigured = Boolean(
    process.env.SUPABASE_SECRET_KEY?.trim() ||
    process.env.SUPABASE_SERVICE_ROLE_KEY?.trim(),
  );
  let catalogDatabase = false;
  let publication: Awaited<ReturnType<typeof getConfirmedHomeFeature>> = null;

  if (supabaseConfig) {
    const supabase = createClient<Database>(
      supabaseConfig.url,
      supabaseConfig.publishableKey,
      {
        auth: { autoRefreshToken: false, detectSessionInUrl: false, persistSession: false },
        global: { fetch: (input, init) => fetch(input, { ...init, cache: "no-store" }) },
      },
    );
    // A healthy cached page must not hide a current DB outage or an empty
    // publication. Conversely, a reachable table does not mean Home has data.
    const [{ data, error }, feature] = await Promise.all([
      supabase
        .from("learning_objects")
        .select("id")
        .eq("status", "published")
        .limit(1)
        .abortSignal(AbortSignal.timeout(3500)),
      getConfirmedHomeFeature(),
    ]);
    catalogDatabase = !error;
    if (catalogDatabase && data?.length) publication = feature;
  }

  const checks = {
    publicIdentity: operator.isComplete,
    publicUrl: site.isComplete,
    supabaseConfiguration: Boolean(supabaseConfig),
    catalogDatabase,
    publishedCatalog: publication !== null,
    authAbuseProtection: authAbuseProtectionConfigured,
    accountWorker: accountWorkerConfigured,
  };
  const ready = Object.values(checks).every(Boolean);

  return Response.json(
    {
      status: ready ? "ready" : "not_ready",
      checks,
      featuredCourse: publication?.featuredCourse ?? null,
      firstLaunchStarter: publication?.firstLaunchStarter === true,
      deploymentFingerprint: getDeploymentFingerprint(),
      canonicalOrigin: site.isComplete ? site.url : null,
      checkedAt: new Date().toISOString(),
    },
    {
      status: ready ? 200 : 503,
      headers: {
        "Cache-Control": "no-store, max-age=0",
        "X-Content-Type-Options": "nosniff",
      },
    },
  );
}
