const RECENT_AUTH_WINDOW_MS = 15 * 60 * 1000;
const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function isSameOriginAccountRequest(request: Request) {
  const origin = request.headers.get("origin");
  if (!origin) return false;

  try {
    return new URL(origin).origin === new URL(request.url).origin;
  } catch {
    return false;
  }
}

export function hasRecentAuthentication(
  lastSignInAt: string | null | undefined,
  now = Date.now(),
) {
  if (!lastSignInAt) return false;
  const signedInAt = Date.parse(lastSignInAt);
  return Number.isFinite(signedInAt) &&
    now - signedInAt >= 0 &&
    now - signedInAt <= RECENT_AUTH_WINDOW_MS;
}

export function readIdempotencyKey(request: Request) {
  const value = request.headers.get("idempotency-key")?.trim();
  return value && UUID_PATTERN.test(value) ? value : null;
}

export function noStoreJson(body: unknown, status = 200) {
  return Response.json(body, {
    status,
    headers: {
      "Cache-Control": "no-store, private",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
