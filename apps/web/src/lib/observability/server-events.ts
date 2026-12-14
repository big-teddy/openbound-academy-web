type ServerEventLevel = "info" | "warn" | "error";

type ServerEventFields = Record<
  string,
  string | number | boolean | null | undefined
>;

function normalizedPath(value: string | undefined) {
  if (!value) return undefined;
  try {
    return new URL(value, "https://openbound.invalid").pathname;
  } catch {
    return undefined;
  }
}
export function writeServerEvent(
  level: ServerEventLevel,
  event: string,
  fields: ServerEventFields = {},
) {
  const payload = {
    timestamp: new Date().toISOString(),
    service: "openbound-web",
    environment:
      process.env.VERCEL_ENV ?? process.env.NODE_ENV ?? "development",
    deployment: process.env.VERCEL_GIT_COMMIT_SHA?.slice(0, 12) ?? null,
    event,
    ...fields,
  };

  console[level](JSON.stringify(payload));
}

export function requestEventFields({
  method,
  path,
  requestId,
}: {
  method?: string;
  path?: string;
  requestId?: string | null;
}) {
  return {
    method: method?.slice(0, 12),
    path: normalizedPath(path),
    requestId: requestId?.slice(0, 80) ?? undefined,
  };
}
