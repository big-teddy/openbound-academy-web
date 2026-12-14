/**
 * Presentation-only previews are available in a local development server.
 * Never use a URL query, cookie, account claim, or optional feature flag to
 * turn a production request into an unauthenticated administrator request.
 */
export function isAdminPreviewEnabled(environment: string | undefined = process.env.NODE_ENV) {
  return environment === "development";
}
