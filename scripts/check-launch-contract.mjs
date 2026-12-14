import { readFile } from "node:fs/promises";

const root = new URL("../", import.meta.url);
const read = (path) => readFile(new URL(path, root), "utf8");

const [
  nextConfig,
  rootLayout,
  authSheet,
  accountControls,
  deleteRoute,
  exportRoute,
  readinessRoute,
  migration,
  robots,
  sitemap,
  launchRunbook,
] = await Promise.all([
  read("apps/web/next.config.ts"),
  read("apps/web/src/app/layout.tsx"),
  read("apps/web/src/components/auth/auth-sheet.tsx"),
  read("apps/web/src/components/account/account-data-controls.tsx"),
  read("apps/web/src/app/api/account/delete/route.ts"),
  read("apps/web/src/app/api/account/export/route.ts"),
  read("apps/web/src/app/api/ready/route.ts"),
  read("supabase/migrations/20260901151702_harden_account_lifecycle_requests.sql"),
  read("apps/web/src/app/robots.ts"),
  read("apps/web/src/app/sitemap.ts"),
  read("docs/67-public-launch-p0-runbook.md"),
]);

const routeFiles = [
  "about",
  "accessibility",
  "contact",
  "copyright",
  "privacy",
  "terms",
].map((route) => `apps/web/src/app/${route}/page.tsx`);

const assertions = [
  {
    name: "every public trust route exists",
    ok: (await Promise.all(routeFiles.map((path) => read(path).then(Boolean)))).every(Boolean),
  },
  {
    name: "the operating boundary is globally visible",
    ok: rootLayout.includes("<SiteFooter />") && rootLayout.includes("metadataBase"),
  },
  {
    name: "baseline browser security headers are configured",
    ok: [
      "Content-Security-Policy",
      "Strict-Transport-Security",
      "Referrer-Policy",
      "X-Content-Type-Options",
      "Permissions-Policy",
    ].every((header) => nextConfig.includes(header)),
  },
  {
    name: "authentication sends an abuse-protection token and exposes policy links",
    ok:
      authSheet.includes("captchaToken: captchaToken ?? undefined") &&
      authSheet.includes('href="/privacy"') &&
      authSheet.includes('href="/terms"'),
  },
  {
    name: "account reauthentication uses the same abuse-protection boundary",
    ok:
      accountControls.includes('action="account_reauthentication"') &&
      accountControls.includes("captchaToken: captchaToken ?? undefined"),
  },
  {
    name: "account mutations require client idempotency keys",
    ok:
      accountControls.includes('"Idempotency-Key"') &&
      deleteRoute.includes("readIdempotencyKey(request)") &&
      exportRoute.includes("readIdempotencyKey(request)"),
  },
  {
    name: "account export and deletion pass through private lifecycle receipts",
    ok:
      deleteRoute.includes('"begin_account_deletion"') &&
      deleteRoute.includes('"finish_account_deletion"') &&
      exportRoute.includes('"begin_account_export"') &&
      exportRoute.includes('"finish_account_export"'),
  },
  {
    name: "account lifecycle RPCs remain service-role-only",
    ok:
      migration.includes("from public, anon, authenticated;") &&
      [
        "begin_account_export",
        "finish_account_export",
        "begin_account_deletion",
        "advance_account_deletion",
        "finish_account_deletion",
      ].every((name) =>
        migration.includes(`grant execute on function public.${name}`),
      ),
  },
  {
    name: "readiness fails closed on public identity, database, and auth protection",
    ok:
      readinessRoute.includes("operator.isComplete") &&
      readinessRoute.includes("site.isComplete") &&
      readinessRoute.includes("catalogDatabase") &&
      readinessRoute.includes("authAbuseProtectionConfigured") &&
      readinessRoute.includes("accountWorkerConfigured") &&
      readinessRoute.includes("status: ready ? 200 : 503"),
  },
  {
    name: "private and transient routes are excluded from indexing",
    ok:
      ["/account", "/api/", "/auth/", "/learn/", "/my-learning", "/search"].every(
        (route) => robots.includes(`"${route}"`),
      ),
  },
  {
    name: "the sitemap derives course and directory URLs from the published catalog",
    ok:
      sitemap.includes("getConfirmedPublishedCatalog") &&
      sitemap.includes('dynamic = "force-dynamic"') &&
      sitemap.includes("catalog.courses.map") &&
      sitemap.includes("catalog.universities.map"),
  },
  {
    name: "preview deployment pins its target and skips production aliases",
    ok:
      launchRunbook.includes(
        "vercel deploy --yes --target=preview --skip-domain",
      ) &&
      launchRunbook.includes("target` is `preview") &&
      launchRunbook.includes("no production aliases"),
  },
];

for (const assertion of assertions) {
  console.log(`${assertion.ok ? "PASS" : "FAIL"} ${assertion.name}`);
}

const failed = assertions.filter((assertion) => !assertion.ok);
if (failed.length) {
  throw new Error(`${failed.length} launch contract assertion(s) failed.`);
}

console.log(`PASS ${assertions.length}/${assertions.length} launch contract assertions`);
