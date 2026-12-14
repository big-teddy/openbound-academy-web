export type CatalogUnavailableReason =
  | "missing_config"
  | "query_failed"
  | "query_timeout"
  | "invalid_syllabus"
  | "invalid_metadata"
  | "empty_catalog";

export type CatalogFailureDiagnostic = {
  projection: string;
  statusCode: number | null;
  providerCode: string | null;
};

/** An expected provider/publication failure, never a raw provider error. */
export class CatalogUnavailableError extends Error {
  readonly reason: CatalogUnavailableReason;
  readonly diagnostic: CatalogFailureDiagnostic | undefined;

  constructor(
    reason: CatalogUnavailableReason,
    diagnostic?: CatalogFailureDiagnostic,
  ) {
    super(`Published catalog unavailable: ${reason}`);
    this.name = "CatalogUnavailableError";
    this.reason = reason;
    // Retain only diagnostic identifiers. No cause, provider message, response
    // payload, URL, or credentials are carried across the cache boundary.
    this.diagnostic = diagnostic
      ? {
          projection: /^[a-z_]{1,64}$/.test(diagnostic.projection)
            ? diagnostic.projection
            : "unknown",
          statusCode:
            Number.isInteger(diagnostic.statusCode) &&
            diagnostic.statusCode !== null &&
            diagnostic.statusCode >= 0 &&
            diagnostic.statusCode <= 599
              ? diagnostic.statusCode
              : null,
          providerCode:
            diagnostic.providerCode !== null &&
            /^[A-Z0-9_]{1,32}$/.test(diagnostic.providerCode)
              ? diagnostic.providerCode
              : null,
        }
      : undefined;
  }
}

export const CATALOG_QUERY_TIMEOUT_MS = 8_000;

type CatalogDeadlineTimers = {
  setTimer?: (callback: () => void, delayMs: number) => ReturnType<typeof setTimeout>;
  clearTimer?: (timer: ReturnType<typeof setTimeout>) => void;
};

/** Bound the cache loader itself, even when a transport ignores cancellation. */
export async function readCatalogWithDeadline<T>(
  read: (signal: AbortSignal) => Promise<T>,
  { setTimer = setTimeout, clearTimer = clearTimeout }: CatalogDeadlineTimers = {},
): Promise<T> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimer(() => {
      // Settle the deadline before cancellation can reject a provider promise.
      reject(new CatalogUnavailableError("query_timeout"));
      controller.abort();
    }, CATALOG_QUERY_TIMEOUT_MS);
  });
  try {
    return await Promise.race([read(controller.signal), deadline]);
  } finally {
    if (timer !== undefined) clearTimer(timer);
  }
}

/** Call outside persistent caching; only the request may memoize a fallback. */
export async function readCatalogWithRecovery<T>(
  configured: boolean,
  readPublished: () => Promise<T>,
  getFallback: (error: CatalogUnavailableError) => T,
  onFallback?: (error: CatalogUnavailableError) => void,
): Promise<T> {
  if (!configured) {
    const error = new CatalogUnavailableError("missing_config");
    onFallback?.(error);
    return getFallback(error);
  }

  try {
    return await readPublished();
  } catch (error) {
    // Programming errors and Next/React control-flow errors are not outages.
    if (!(error instanceof CatalogUnavailableError)) throw error;
    onFallback?.(error);
    return getFallback(error);
  }
}
