import {
  LOCAL_LEARNER_OWNER_KEY, LOCAL_NOTES_KEY_PREFIX, LOCAL_PROGRESS_KEY, LOCAL_SAVED_COURSES_KEY, LOCAL_VIDEO_PROGRESS_KEY,
} from "./local-learner-data.ts";

/** Refresh on real lifecycle/storage events, without polling or touching the
 * current media position, input draft, or an in-flight account request. */
export function subscribeToDeviceLearningChanges(
  refresh: () => void,
  options: { onActivate?: () => void } = {},
) {
  if (typeof window === "undefined" || typeof document === "undefined") return () => {};
  let frame = 0;
  const schedule = () => {
    window.cancelAnimationFrame(frame);
    frame = window.requestAnimationFrame(refresh);
  };
  const onActivate = () => {
    // Claim explicit activation now, not in a delayed frame that could run after
    // a newer selection in another tab. Only projection reads are coalesced.
    if (document.visibilityState === "visible") options.onActivate?.();
    schedule();
  };
  const onPageShow = (event: PageTransitionEvent) => {
    // An initial load finishing late is not a new learner action.
    if (event?.persisted) onActivate();
    else schedule();
  };
  const onStorage = (event: StorageEvent) => {
    if (event.key === null || event.key === LOCAL_PROGRESS_KEY || event.key === LOCAL_VIDEO_PROGRESS_KEY || event.key === LOCAL_SAVED_COURSES_KEY
      || event.key === LOCAL_LEARNER_OWNER_KEY || event.key?.startsWith(LOCAL_NOTES_KEY_PREFIX)) schedule();
  };
  const onVisibility = () => { if (document.visibilityState === "visible") onActivate(); };
  window.addEventListener("storage", onStorage);
  window.addEventListener("focus", onActivate);
  window.addEventListener("pageshow", onPageShow);
  document.addEventListener("visibilitychange", onVisibility);
  return () => {
    window.cancelAnimationFrame(frame);
    window.removeEventListener("storage", onStorage);
    window.removeEventListener("focus", onActivate);
    window.removeEventListener("pageshow", onPageShow);
    document.removeEventListener("visibilitychange", onVisibility);
  };
}
