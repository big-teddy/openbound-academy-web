/**
 * Only apply this policy to a user returned by the Auth server's getUser().
 * This is not a session/JWT decoder and must never authorize browser input.
 * Catalog curator roles belong to a separate approval registry.
 */
export function hasTrustedAdminRole(value: unknown, now = Date.now()) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const user = value as Record<string, unknown>;
  if (typeof user.id !== "string" || !user.id || user.is_anonymous === true) return false;
  if (user.deleted_at != null) return false;
  if (user.banned_until != null) {
    if (typeof user.banned_until !== "string") return false;
    const bannedUntil = Date.parse(user.banned_until);
    if (!Number.isFinite(bannedUntil) || bannedUntil > now) return false;
  }
  const metadata = user.app_metadata;
  return Boolean(metadata && typeof metadata === "object" && !Array.isArray(metadata)
    && (metadata as Record<string, unknown>).openbound_role === "admin");
}

export function isAdminPath(pathname: string) {
  return pathname === "/admin" || pathname.startsWith("/admin/");
}

/** requestedPath must already have passed normalizeReturnPath(). */
export function getPostSignInPath(
  requestedPath: string,
  status: "authorized" | "signed-out" | "forbidden" | "unavailable",
) {
  if (status === "authorized") return "/admin";
  if (isAdminPath(requestedPath.split("?", 1)[0])) {
    // A role-check outage must remain visible on the guarded admin entry.
    return status === "unavailable" ? "/admin" : "/my-learning";
  }
  return requestedPath;
}
