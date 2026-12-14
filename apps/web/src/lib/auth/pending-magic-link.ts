"use client";

export const PENDING_MAGIC_LINK_KEY = "openbound.auth.magic-link:v1";
export const MAGIC_LINK_RESEND_DELAY_MS = 60_000;
export const MAGIC_LINK_ATTEMPT_TTL_MS = 60 * 60_000;

export type PendingMagicLinkAttempt = {
  version: 1;
  sentAt: number;
};

export function createPendingMagicLinkAttempt(
  now = Date.now(),
): PendingMagicLinkAttempt {
  return { version: 1, sentAt: now };
}

export function parsePendingMagicLinkAttempt(
  value: string | null,
  now = Date.now(),
): PendingMagicLinkAttempt | null {
  if (!value) return null;
  try {
    const parsed: unknown = JSON.parse(value);
    if (
      !parsed ||
      typeof parsed !== "object" ||
      !("version" in parsed) ||
      parsed.version !== 1 ||
      !("sentAt" in parsed) ||
      typeof parsed.sentAt !== "number" ||
      !Number.isFinite(parsed.sentAt) ||
      parsed.sentAt > now + MAGIC_LINK_RESEND_DELAY_MS ||
      now - parsed.sentAt >= MAGIC_LINK_ATTEMPT_TTL_MS
    ) {
      return null;
    }
    return { version: 1, sentAt: parsed.sentAt };
  } catch {
    return null;
  }
}

export function getMagicLinkResendDelay(
  attempt: PendingMagicLinkAttempt,
  now = Date.now(),
) {
  return Math.max(0, MAGIC_LINK_RESEND_DELAY_MS - (now - attempt.sentAt));
}

export function readPendingMagicLinkAttempt(now = Date.now()) {
  if (typeof window === "undefined") return null;
  try {
    const attempt = parsePendingMagicLinkAttempt(
      window.sessionStorage.getItem(PENDING_MAGIC_LINK_KEY),
      now,
    );
    if (!attempt) window.sessionStorage.removeItem(PENDING_MAGIC_LINK_KEY);
    return attempt;
  } catch {
    return null;
  }
}

export function writePendingMagicLinkAttempt(
  attempt: PendingMagicLinkAttempt,
) {
  if (typeof window === "undefined") return false;
  try {
    window.sessionStorage.setItem(
      PENDING_MAGIC_LINK_KEY,
      JSON.stringify(attempt),
    );
    return true;
  } catch {
    return false;
  }
}

export function clearPendingMagicLinkAttempt() {
  if (typeof window === "undefined") return false;
  try {
    window.sessionStorage.removeItem(PENDING_MAGIC_LINK_KEY);
    return true;
  } catch {
    return false;
  }
}
