/** Authentication errors only; an RLS/permission 403 is not a session expiry. */
export function isLearningAuthError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const value = error as { status?: unknown; code?: unknown; name?: unknown };
  if (value.status === 403 || value.status === 429 || value.status === 0 ||
    (typeof value.status === "number" && value.status >= 500)) return false;
  return value.status === 401 || value.name === "AuthSessionMissingError" ||
    value.code === "PGRST301" || value.code === "PGRST303" ||
    value.code === "refresh_token_not_found" || value.code === "refresh_token_already_used";
}

export const CHECK_LEARNING_SESSION_EVENT = "openbound:check-learning-session";
