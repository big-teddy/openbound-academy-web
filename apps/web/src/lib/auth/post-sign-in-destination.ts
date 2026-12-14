export type PostSignInDestination = "admin" | "learner" | "unavailable";

/** Navigation hint only. The /admin Server Component reauthorizes access. */
export async function readPostSignInDestination(
  expectedUserId: string,
  signal?: AbortSignal,
): Promise<PostSignInDestination> {
  const request = new AbortController();
  const abort = () => request.abort();
  const timeout = setTimeout(abort, 5000);
  signal?.addEventListener("abort", abort, { once: true });
  if (signal?.aborted) request.abort();
  try {
    const response = await fetch("/api/auth/destination", {
      cache: "no-store", credentials: "same-origin", signal: request.signal,
    });
    if (!response.ok) return "unavailable";
    const data: unknown = await response.json();
    if (!data || typeof data !== "object" || Array.isArray(data)) return "unavailable";
    const result = data as Record<string, unknown>;
    if (result.userId !== expectedUserId) return "unavailable";
    if (result.destination === "/admin") return "admin";
    return result.destination === null ? "learner" : "unavailable";
  } catch {
    return "unavailable";
  } finally {
    clearTimeout(timeout);
    signal?.removeEventListener("abort", abort);
  }
}
