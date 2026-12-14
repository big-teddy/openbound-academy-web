import { getDeploymentFingerprint } from "@/lib/observability/deployment-fingerprint";

export const dynamic = "force-dynamic";

export function GET() {
  return Response.json(
    {
      status: "ok",
      service: "openbound-web",
      environment:
        process.env.VERCEL_ENV ?? process.env.NODE_ENV ?? "development",
      deployment: process.env.VERCEL_GIT_COMMIT_SHA?.slice(0, 12) ?? null,
      deploymentFingerprint: getDeploymentFingerprint(),
      productionTarget: process.env.VERCEL_ENV === "production",
      checkedAt: new Date().toISOString(),
    },
    {
      headers: {
        "Cache-Control": "no-store, max-age=0",
        "X-Content-Type-Options": "nosniff",
      },
    },
  );
}
