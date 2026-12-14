import type { Instrumentation } from "next";
import {
  requestEventFields,
  writeServerEvent,
} from "@/lib/observability/server-events";

export const onRequestError: Instrumentation.onRequestError = async (
  error,
  request,
  context,
) => {
  const digest =
    typeof error === "object" && error !== null && "digest" in error
      ? String(error.digest).slice(0, 160)
      : null;

  writeServerEvent("error", "request_unhandled_error", {
    ...requestEventFields({ method: request.method, path: request.path }),
    route: context.routePath,
    routeType: context.routeType,
    digest,
    errorType: error instanceof Error ? error.name : "UnknownError",
  });
};
