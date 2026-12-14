export const LEARNING_SESSION_RESUMED_EVENT = "openbound:learning-session-resumed";

/** One root subscription: lifecycle signals may arrive together after sleep.
 * A lightweight visible-only clock detects OS sleep without a visibility event;
 * it never polls Auth or learning data while the user is actively studying. */
export function subscribeToForegroundReturn(check: () => void) {
  if (typeof window === "undefined" || typeof document === "undefined") return () => {};
  let lastSignal = Number.NEGATIVE_INFINITY;
  let lastTick = Date.now();
  let timer: number | undefined;
  const foreground = () => {
    if (document.visibilityState !== "visible" || window.navigator.onLine === false) return;
    const now = Date.now();
    if (now >= lastSignal && now - lastSignal < 1_000) return;
    lastSignal = now;
    check();
  };
  const startClock = () => {
    if (timer !== undefined) window.clearInterval(timer);
    lastTick = Date.now();
    if (document.visibilityState !== "visible") return;
    timer = window.setInterval(() => {
      const now = Date.now();
      if (now - lastTick > 60_000 || now < lastTick) foreground();
      lastTick = now;
    }, 30_000);
  };
  const visibility = () => { startClock(); foreground(); };
  const pageShow = (event: PageTransitionEvent) => { if (event.persisted) { startClock(); foreground(); } };
  startClock();
  window.addEventListener("focus", foreground);
  window.addEventListener("online", foreground);
  window.addEventListener("pageshow", pageShow);
  document.addEventListener("visibilitychange", visibility);
  document.addEventListener("resume", foreground);
  return () => {
    if (timer !== undefined) window.clearInterval(timer);
    window.removeEventListener("focus", foreground);
    window.removeEventListener("online", foreground);
    window.removeEventListener("pageshow", pageShow);
    document.removeEventListener("visibilitychange", visibility);
    document.removeEventListener("resume", foreground);
  };
}

export function notifyLearningSessionResumed(viewerId: string | null) {
  window.dispatchEvent(new CustomEvent(LEARNING_SESSION_RESUMED_EVENT, { detail: { viewerId } }));
}

/** A resume signal is a read-only refresh hint, never permission to replay a
 * mutation. Scope it to the mounted account; the API still enforces RLS. */
export function subscribeToLearningSessionResume(viewerId: string | null, refresh: () => void) {
  const listener = (event: Event) => {
    if ((event as CustomEvent<{ viewerId: string | null }>).detail?.viewerId === viewerId) refresh();
  };
  window.addEventListener(LEARNING_SESSION_RESUMED_EVENT, listener);
  return () => window.removeEventListener(LEARNING_SESSION_RESUMED_EVENT, listener);
}
