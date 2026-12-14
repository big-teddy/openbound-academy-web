const RETURN_POSITION_KEY = "openbound.course-return-position:v1";

function sameListing(current: URL, target: URL) {
  const a = new URLSearchParams(current.search);
  const b = new URLSearchParams(target.search);
  a.sort();
  b.sort();
  return current.origin === target.origin && current.pathname === target.pathname && a.toString() === b.toString();
}

/** Keep one tab-local viewport snapshot, never a cross-page navigation override. */
export function rememberCourseReturnPosition(returnTo: string): boolean {
  if (typeof window === "undefined") return false;
  try {
    const current = new URL(window.location.href);
    const target = new URL(returnTo, current.origin);
    if (!sameListing(current, target) || !target.hash.startsWith("#course-") ||
      !Number.isFinite(window.scrollY) || window.scrollY < 0 ||
      !Number.isFinite(window.innerWidth) || window.innerWidth <= 0) return false;
    window.sessionStorage.setItem(RETURN_POSITION_KEY, JSON.stringify({
      version: 1, path: `${target.pathname}${target.search}${target.hash}`,
      top: Math.floor(window.scrollY), width: window.innerWidth,
      filtersOpen: typeof document !== "undefined"
        ? document.querySelector(".catalog-filter-toggle")?.getAttribute("aria-expanded")
        : undefined,
    }));
    return true;
  } catch {
    return false;
  }
}

/** Restore the explicit panel choice only on an exact course-list return. */
export function readCourseReturnFiltersOpen(): boolean | null {
  if (typeof window === "undefined") return null;
  try {
    const record: unknown = JSON.parse(window.sessionStorage.getItem(RETURN_POSITION_KEY) ?? "null");
    if (!record || typeof record !== "object") return null;
    const value = record as Record<string, unknown>;
    const current = new URL(window.location.href);
    if (value.version !== 1 || value.path !== `${current.pathname}${current.search}${current.hash}` ||
      !current.hash.startsWith("#course-")) return null;
    return value.filtersOpen === "true" ? true : value.filtersOpen === "false" ? false : null;
  } catch {
    return null;
  }
}

export function readCourseReturnPosition(): number | null {
  if (typeof window === "undefined") return null;
  try {
    const record: unknown = JSON.parse(window.sessionStorage.getItem(RETURN_POSITION_KEY) ?? "null");
    if (!record || typeof record !== "object") return null;
    const value = record as Record<string, unknown>;
    const current = new URL(window.location.href);
    if (value.version !== 1 || value.path !== `${current.pathname}${current.search}${current.hash}` ||
      !current.hash.startsWith("#course-") || value.width !== window.innerWidth ||
      !Number.isSafeInteger(value.top) || Number(value.top) < 0) return null;
    return Number(value.top);
  } catch {
    return null;
  }
}
