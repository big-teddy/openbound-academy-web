import { createHash } from "node:crypto";

export function getDeploymentFingerprint(): string | null {
  const id = process.env.VERCEL_DEPLOYMENT_ID;
  if (!id || !/^dpl_[A-Za-z0-9]{8,128}$/.test(id)) return null;
  return createHash("sha256").update(id).digest("hex");
}
