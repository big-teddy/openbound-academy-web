// These bookmarks belong to individual Back entries, never to a learner record
// or a shareable URL. In particular the detail and the library are two entries.
const cardKey = "openboundLearningCardReturn";
const detailKey = "openboundDetailControlReturn";
type DetailControl = "entry" | "replay" | "outline" | "related";
// Each visit may restore focus once. A primary action and a row can share a URL.
const handledDetailLinks = new WeakSet<HTMLAnchorElement>();
type CardAction = "art" | "title" | "details" | "primary";

function isCardAction(value: unknown): value is CardAction {
  return value === "art" || value === "title" || value === "details" || value === "primary";
}

/** Build the state for the listing's existing anchored replaceState, not another navigation. */
export function learningCardReturnState(returnTo: string, action?: string | null) {
  const state = window.history.state;
  if (!isCardAction(action) || window.location.pathname !== "/my-learning") return state;
  const target = new URL(returnTo, window.location.href);
  if (target.pathname !== window.location.pathname || target.origin !== window.location.origin ||
    target.search !== window.location.search || !target.hash.startsWith("#course-learning-")) return state;
  const expanded = document.querySelector(".my-learning-filter-toggle")?.getAttribute("aria-expanded");
  return { ...state, [cardKey]: { page: target.href, action, expanded: expanded === "true" } };
}

export function readLearningCardReturn(): { action: CardAction; expanded: boolean } | null {
  if (typeof window === "undefined") return null;
  const marker = window.history.state?.[cardKey];
  return marker && marker.page === window.location.href && isCardAction(marker.action) && typeof marker.expanded === "boolean"
    ? { action: marker.action, expanded: marker.expanded } : null;
}

export function rememberCourseDetailReturn(control: DetailControl, link: HTMLAnchorElement | null) {
  if (!link || typeof window === "undefined") return;
  try {
    // Back/Forward within this document can revisit the entry; a fresh load must not autofocus.
    const target = { control, page: window.location.href, lesson: link.href, documentStart: window.performance.timeOrigin };
    window.history.replaceState({ ...window.history.state, [detailKey]: target }, "");
  } catch { /* Restricted history must never prevent normal navigation. */ }
}

/** Another same-tab link replaces the last outgoing control for this history entry. */
export function forgetCourseDetailReturn() {
  if (typeof window === "undefined") return;
  if (!window.history.state?.[detailKey]) return;
  try {
    const state = { ...window.history.state };
    delete state[detailKey];
    window.history.replaceState(state, "");
  } catch { /* Native navigation remains available. */ }
}

export function courseDetailReturnHref(control: DetailControl): string | null {
  if (typeof window === "undefined") return null;
  const marker = window.history.state?.[detailKey];
  return marker?.control === control && marker.page === window.location.href &&
    marker.documentStart === window.performance.timeOrigin && typeof marker.lesson === "string"
    ? marker.lesson : null;
}

/** A jump within the library's detail page must not insert a stop between the course and its card. */
export function jumpToLibraryCourseOutline(): boolean {
  if (typeof window === "undefined" || typeof document === "undefined") return false;
  const section = document.getElementById("syllabus");
  if (!section) return false;
  try {
    const state = { ...window.history.state };
    delete state[detailKey];
    window.history.replaceState(state, "", "#syllabus");
  } catch { return false; } // Keep the native anchor when history writes are restricted.
  section.focus({ preventScroll: true });
  section.scrollIntoView({ block: "start" });
  return true;
}

export function restoreCourseDetailReturn(control: DetailControl, link: HTMLAnchorElement | null) {
  if (!link || typeof window === "undefined") return;
  const matches = () => courseDetailReturnHref(control) === link.href && !handledDetailLinks.has(link);
  if (!matches()) return;
  let settled = 0;
  const frame = window.requestAnimationFrame(() => {
    settled = window.requestAnimationFrame(() => {
      if (!link.isConnected || !matches()) return;
      handledDetailLinks.add(link);
      const active = document.activeElement;
      if (!active || active === document.body || active === link.closest("main") || active === link ||
        (control === "outline" && active === link.closest("section"))) {
        link.focus({ preventScroll: true });
        link.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "instant" });
      }
    });
  });
  return () => {
    window.cancelAnimationFrame(frame);
    window.cancelAnimationFrame(settled);
    handledDetailLinks.delete(link);
  };
}
