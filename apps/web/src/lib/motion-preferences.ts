/** Account preference and OS accessibility setting both request less motion. */
export function shouldReduceMotion(accountPreference: boolean, systemPreference: boolean) {
  return accountPreference || systemPreference;
}

export function prefersReducedMotion() {
  const accountPreference = typeof document !== "undefined" &&
    document.documentElement.dataset.reduceMotion === "true";
  const systemPreference = typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  return shouldReduceMotion(accountPreference, systemPreference);
}
