const RECENT_SEARCHES_KEY = "openbound:recent-course-searches";
const RECENT_SEARCH_LIMIT = 4;
const RECENT_SEARCHES_EVENT = "openbound:recent-searches-changed";
export const COURSE_SEARCH_QUERY_LIMIT = 160;
const EMPTY_RECENT_SEARCHES: string[] = [];

let cachedRaw: string | null = null;
let cachedSearches: string[] = EMPTY_RECENT_SEARCHES;

function normalizeSearchValue(value: string) {
  return value.normalize("NFKC").trim().toLocaleLowerCase("ko");
}

function sanitizeSearches(value: unknown) {
  return Array.isArray(value)
    ? value
        .filter((item): item is string => typeof item === "string")
        .map((item) => item.trim().slice(0, COURSE_SEARCH_QUERY_LIMIT))
        .filter(Boolean)
        .slice(0, RECENT_SEARCH_LIMIT)
    : EMPTY_RECENT_SEARCHES;
}

export function readRecentCourseSearches() {
  if (typeof window === "undefined") return EMPTY_RECENT_SEARCHES;

  try {
    const raw = window.localStorage.getItem(RECENT_SEARCHES_KEY) ?? "[]";
    if (raw === cachedRaw) return cachedSearches;
    cachedRaw = raw;
    cachedSearches = sanitizeSearches(JSON.parse(raw));
  } catch {
    // Keep the in-memory history when storage is unavailable or malformed.
  }

  return cachedSearches;
}

export function subscribeRecentCourseSearches(onStoreChange: () => void) {
  window.addEventListener(RECENT_SEARCHES_EVENT, onStoreChange);
  window.addEventListener("storage", onStoreChange);
  return () => {
    window.removeEventListener(RECENT_SEARCHES_EVENT, onStoreChange);
    window.removeEventListener("storage", onStoreChange);
  };
}

function notifyRecentCourseSearchesChanged() {
  window.dispatchEvent(new Event(RECENT_SEARCHES_EVENT));
}

export function rememberRecentCourseSearch(term: string) {
  const trimmedTerm = term.trim().slice(0, COURSE_SEARCH_QUERY_LIMIT);
  if (!trimmedTerm) return readRecentCourseSearches();

  const next = [
    trimmedTerm,
    ...readRecentCourseSearches().filter(
      (item) => normalizeSearchValue(item) !== normalizeSearchValue(trimmedTerm),
    ),
  ].slice(0, RECENT_SEARCH_LIMIT);

  cachedSearches = next;
  cachedRaw = JSON.stringify(next);
  try {
    window.localStorage.setItem(RECENT_SEARCHES_KEY, cachedRaw);
  } catch {
    // Search history is optional; navigation must still complete.
  }
  notifyRecentCourseSearchesChanged();
  return next;
}

export function clearRecentCourseSearches() {
  cachedSearches = EMPTY_RECENT_SEARCHES;
  cachedRaw = "[]";
  try {
    window.localStorage.removeItem(RECENT_SEARCHES_KEY);
  } catch {
    // Clearing optional device history must not break the search surface.
  }
  notifyRecentCourseSearchesChanged();
  return cachedSearches;
}
