/**
 * Launch configuration accepts an exact, non-local HTTPS origin.
 * This is deliberately stricter than the link base used in development.
 * @param {string | undefined} value
 * @returns {string | null}
 */
export function readPublicCanonicalOrigin(value) {
  const raw = value?.trim();
  if (!raw) return null;
  try {
    const url = new URL(raw);
    const hostname = url.hostname;
    // URL normalizes IPv4 spellings and encloses IPv6 literals in brackets.
    const ipLiteral = hostname.startsWith("[") || /^\d+(?:\.\d+){3}$/.test(hostname);
    if (url.protocol !== "https:" || url.port || !hostname.includes(".") ||
        hostname.endsWith(".") || hostname.endsWith(".localhost") || hostname.endsWith(".local") ||
        ipLiteral || (raw !== url.origin && raw !== `${url.origin}/`)) return null;
    return url.origin;
  } catch {
    return null;
  }
}
