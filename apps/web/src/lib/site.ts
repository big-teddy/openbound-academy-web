import { readPublicCanonicalOrigin } from "./public-canonical-origin.mjs";

const DEFAULT_LOCAL_SITE_URL = "http://localhost:3000";

function normalizedUrl(value: string | undefined) {
  const candidate = value?.trim();
  if (!candidate) return null;

  try {
    const url = new URL(candidate);
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    return url.origin;
  } catch {
    return null;
  }
}

function normalizedEmail(value: string | undefined) {
  const candidate = value?.trim().toLowerCase();
  if (!candidate || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(candidate)) {
    return null;
  }
  return candidate;
}

export const OPENBOUND_POLICY_VERSION = "2026-09-02";

export function getSiteUrl() {
  return normalizedUrl(process.env.NEXT_PUBLIC_SITE_URL) ?? DEFAULT_LOCAL_SITE_URL;
}

export function getPublicSiteConfig() {
  const publicOrigin = readPublicCanonicalOrigin(process.env.NEXT_PUBLIC_SITE_URL);
  return {
    url: publicOrigin ?? getSiteUrl(),
    isComplete: Boolean(publicOrigin),
  };
}

export function getPublicOperatorConfig() {
  const operatorName = process.env.NEXT_PUBLIC_OPENBOUND_OPERATOR_NAME?.trim() || null;
  const contactEmail = normalizedEmail(
    process.env.NEXT_PUBLIC_OPENBOUND_CONTACT_EMAIL,
  );

  return {
    operatorName,
    contactEmail,
    contactHref: contactEmail ? `mailto:${contactEmail}` : "/contact",
    isComplete: Boolean(operatorName && contactEmail),
  };
}

export function getTurnstileSiteKey() {
  return process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY?.trim() || null;
}
