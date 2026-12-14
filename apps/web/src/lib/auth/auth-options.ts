import {
  getSupabasePublicConfig,
  type SupabasePublicConfig,
} from "../supabase/config.ts";

const SETTINGS_TIMEOUT_MS = 8_000;
const SETTINGS_CACHE_MS = 5 * 60_000;

export function getEmailAuthOptions(): {
  mode: "magic_link" | "otp";
  otpLength: number;
} {
  const configuredLength = process.env.NEXT_PUBLIC_OPENBOUND_EMAIL_OTP_LENGTH ?? "";
  const length = /^\d+$/.test(configuredLength) ? Number(configuredLength) : NaN;
  return {
    mode: process.env.NEXT_PUBLIC_OPENBOUND_EMAIL_AUTH_MODE === "otp" ? "otp" : "magic_link",
    otpLength: Number.isInteger(length) && length >= 6 && length <= 10 ? length : 6,
  };
}

function parseSafeHttpUrl(value: string): URL | null {
  if (value !== value.trim() || /[\u0000-\u0020\u007f\\]/.test(value)) return null;
  try {
    const url = new URL(value);
    if (url.username || url.password) return null;
    const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
    return url.protocol === "https:" || (url.protocol === "http:" && loopback) ? url : null;
  } catch {
    return null;
  }
}

type GoogleAvailabilityDependencies = {
  getConfig?: () => SupabasePublicConfig | null;
  fetcher?: typeof fetch;
  now?: () => number;
  setTimer?: (callback: () => void, delay: number) => ReturnType<typeof setTimeout>;
  clearTimer?: (timer: ReturnType<typeof setTimeout>) => void;
};

/** Each reader owns its cache; injected transport and clocks keep tests offline. */
export function createGoogleSignInAvailabilityReader({
  getConfig = getSupabasePublicConfig,
  fetcher = (...args) => fetch(...args),
  now = Date.now,
  setTimer = (callback, delay) => setTimeout(callback, delay),
  clearTimer = (timer) => clearTimeout(timer),
}: GoogleAvailabilityDependencies = {}): () => Promise<boolean | null> {
  let cached: { key: string; value: boolean; expiresAt: number } | null = null;

  return async () => {
    const config = getConfig();
    if (!config?.publishableKey) return null;
    const base = parseSafeHttpUrl(config.url);
    if (!base || base.pathname !== "/" || base.search || base.hash) return null;
    const key = JSON.stringify([base.origin, config.publishableKey]);
    if (cached?.key === key && now() < cached.expiresAt) return cached.value;

    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const timeout = new Promise<never>((_, reject) => {
        timer = setTimer(() => {
          controller.abort();
          reject(new Error("Auth settings request timed out."));
        }, SETTINGS_TIMEOUT_MS);
      });
      const request = (async () => {
        const response = await fetcher(new URL("/auth/v1/settings", base.origin), {
          method: "GET",
          headers: { apikey: config.publishableKey },
          signal: controller.signal,
          credentials: "omit",
          cache: "no-store",
          redirect: "error",
        });
        if (!response.ok) return null;
        const settings: unknown = await response.json();
        if (!settings || typeof settings !== "object" || !("external" in settings)) return null;
        const external = settings.external;
        if (!external || typeof external !== "object" || !("google" in external)) return null;
        return external.google === true;
      })();
      const available = await Promise.race([request, timeout]);
      if (available !== null) {
        cached = { key, value: available, expiresAt: now() + SETTINGS_CACHE_MS };
      }
      return available;
    } catch {
      return null;
    } finally {
      if (timer !== undefined) clearTimer(timer);
    }
  };
}

const readGoogleAvailability = createGoogleSignInAvailabilityReader();

export function getGoogleSignInAvailability(): Promise<boolean | null> {
  return readGoogleAvailability();
}

/** Permit only the authorize request this app creates, not a provider-supplied redirect. */
export function validateGoogleAuthorizationUrl(
  value: string | null,
  supabaseUrl: string,
  callbackUrl: string,
): string | null {
  if (!value) return null;
  const base = parseSafeHttpUrl(supabaseUrl);
  const callback = parseSafeHttpUrl(callbackUrl);
  const authorization = parseSafeHttpUrl(value);
  if (!base || !callback || !authorization || base.pathname !== "/" || base.search || base.hash) return null;
  if (authorization.origin !== base.origin || authorization.pathname !== "/auth/v1/authorize" || authorization.hash) return null;

  const params = authorization.searchParams;
  const allowed = new Set([
    "provider", "redirect_to", "code_challenge", "code_challenge_method",
    "prompt", "skip_http_redirect",
  ]);
  for (const key of params.keys()) {
    if (!allowed.has(key) || params.getAll(key).length !== 1) return null;
  }
  if (params.get("provider") !== "google" || params.get("redirect_to") !== callbackUrl) return null;
  if (params.has("prompt") && params.get("prompt") !== "select_account") return null;
  if (params.has("skip_http_redirect") && params.get("skip_http_redirect") !== "true") return null;
  const challenge = params.get("code_challenge");
  const method = params.get("code_challenge_method");
  if (challenge !== null || method !== null) {
    if (!challenge || !/^[A-Za-z0-9_-]{43}$/.test(challenge) || method !== "s256") return null;
  }
  return authorization.toString();
}
