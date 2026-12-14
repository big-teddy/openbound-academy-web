import type { AcademicStage, CatalogChangeEvent } from "@/data/catalog";
import type { CatalogQueryState } from "@/data/catalog-navigation";
import { rememberCourseReturnPosition } from "../lib/course-return-position.ts";
import { learningCardReturnState } from "../lib/course-control-return.ts";
export { courseDetailReturnHref, forgetCourseDetailReturn, jumpToLibraryCourseOutline, readLearningCardReturn, rememberCourseDetailReturn, restoreCourseDetailReturn } from "../lib/course-control-return.ts";

export type CourseEntryContext = {
  kind: "home" | "courses" | "undergraduate" | "graduate" | "new" | "search" | "subject" | "university" | "seminars" | "learning";
  label: string;
  href: string;
};

export function getCourseEntryGlobalSection(
  kind: CourseEntryContext["kind"],
  href = "",
) {
  if (
    kind === "undergraduate" ||
    kind === "graduate" ||
    kind === "seminars" ||
    kind === "new" ||
    kind === "learning"
  ) {
    return kind;
  }
  if (kind === "home") return "home";
  if ((kind === "subject" || kind === "university") && href.startsWith("/") && !href.startsWith("//")) {
    try {
      const url = new URL(href, "https://openbound.invalid");
      const prefix = kind === "subject" ? "/subjects/" : "/universities/";
      const stage = url.searchParams.get("stage");
      if (url.pathname.startsWith(prefix) && (stage === "undergraduate" || stage === "graduate")) return stage;
    } catch {
      // Invalid return paths must not change the selected global destination.
    }
  }
  return "search";
}

export function isCourseEntryContextCompatibleWithStage(
  context: CourseEntryContext,
  academicStage: AcademicStage,
) {
  const section = getCourseEntryGlobalSection(context.kind, context.href);
  if (section === "undergraduate") {
    return academicStage === "undergraduate";
  }
  if (section === "graduate") return academicStage === "graduate";
  return true;
}

const allowedKinds = new Set<CourseEntryContext["kind"]>([
  "home",
  "courses",
  "undergraduate",
  "graduate",
  "new",
  "search",
  "subject",
  "university",
  "seminars",
  "learning",
]);

export function buildCatalogReturnPath(
  path: string,
  state: CatalogQueryState,
) {
  const params = new URLSearchParams();
  if (state.view) params.set("view", state.view);
  if (state.query) params.set("q", state.query);
  if (state.subject) params.set("subject", state.subject);
  if (state.university) params.set("university", state.university);
  if (state.stage) params.set("stage", state.stage);
  if (state.format) params.set("format", state.format);
  if (state.level) params.set("level", state.level);
  if (state.completeness) params.set("completeness", state.completeness);
  if (state.coverage === "full") params.set("coverage", state.coverage);
  if (state.sort !== "best-match") params.set("sort", state.sort);
  const query = params.toString();
  return query ? `${path}?${query}` : path;
}

export function buildCourseDetailHref(
  courseId: string,
  context: CourseEntryContext,
) {
  const params = new URLSearchParams({
    from: context.kind,
    context: context.label,
    returnTo: context.href,
  });
  return `/courses/${courseId}?${params.toString()}`;
}

export function buildLearningHref(
  courseId: string,
  lessonId: string,
  context: CourseEntryContext,
) {
  const params = new URLSearchParams({
    from: context.kind,
    context: context.label,
    returnTo: context.href,
  });
  return `/learn/${courseId}/${lessonId}?${params.toString()}`;
}

export function buildCatalogChangeHref(
  courseId: string,
  event: Pick<CatalogChangeEvent, "eventType" | "targetLessonId">,
  context: CourseEntryContext,
) {
  if (event.eventType === "new_session" && event.targetLessonId) {
    return buildLearningHref(courseId, event.targetLessonId, context);
  }
  return buildCourseDetailHref(courseId, context);
}

type SameTabNavigationActivation = {
  defaultPrevented?: boolean;
  button?: number;
  metaKey?: boolean;
  ctrlKey?: boolean;
  shiftKey?: boolean;
  altKey?: boolean;
  currentTarget?: {
    target?: string;
    hasAttribute?: (name: string) => boolean;
    getAttribute?: (name: string) => string | null;
  };
};

export function isSameTabCourseNavigation(activation?: SameTabNavigationActivation, link = activation?.currentTarget) {
  if (!activation) return true;
  return !activation.defaultPrevented &&
    (activation.button === undefined || activation.button === 0) &&
    !activation.metaKey &&
    !activation.ctrlKey &&
    !activation.shiftKey &&
    !activation.altKey &&
    (!link?.target || link.target === "_self") &&
    !link?.hasAttribute?.("download");
}

/**
 * Preserve the anchored listing entry before a same-tab course navigation.
 * Native Back then returns to the exact occurrence instead of an unanchored page.
 */
export function prepareCourseEntryNavigation(
  destinationHref: string,
  activation?: SameTabNavigationActivation,
) {
  if (typeof window === "undefined" || !isSameTabCourseNavigation(activation)) {
    return false;
  }

  try {
    const destination = new URL(destinationHref, window.location.origin);
    const returnTo = destination.searchParams.get("returnTo");
    if (!returnTo?.startsWith("/") || returnTo.startsWith("//")) return false;
    rememberCourseReturnPosition(returnTo);
    const state = learningCardReturnState(returnTo, activation?.currentTarget?.getAttribute?.("data-course-return-action"));
    window.history.replaceState(state, "", returnTo);
    return true;
  } catch {
    // History restoration is progressive enhancement; navigation must continue.
    return false;
  }
}

export function withCourseReturnAnchor(
  context: CourseEntryContext,
  courseId: string,
  placementId: string,
): CourseEntryContext {
  return {
    ...context,
    href: `${context.href.split("#", 1)[0]}#${courseReturnAnchorId(courseId, placementId)}`,
  };
}

export function withPlacementReturnAnchor(
  context: CourseEntryContext,
  placementId: string,
): CourseEntryContext {
  return {
    ...context,
    href: `${context.href.split("#", 1)[0]}#${placementReturnAnchorId(placementId)}`,
  };
}

function toAnchorToken(value: string) {
  const normalized = value.normalize("NFKC").trim().toLocaleLowerCase("en");
  const token = Array.from(normalized, (character) =>
    /^[a-z0-9_-]$/.test(character)
      ? character
      : `-${character.codePointAt(0)?.toString(16) ?? "item"}-`,
  )
    .join("")
    .replace(/-+/g, "-")
    .replace(/^-+|-+$/g, "");

  return token || "item";
}

export function courseReturnAnchorId(courseId: string, placementId: string) {
  return `course-${toAnchorToken(placementId)}-${toAnchorToken(courseId)}`;
}

export function placementReturnAnchorId(placementId: string) {
  return `course-${toAnchorToken(placementId)}-placement`;
}

export function readCourseEntryContext(
  params: Record<string, string | string[] | undefined>,
): CourseEntryContext | null {
  const kind = typeof params.from === "string" ? params.from : "";
  const label = typeof params.context === "string" ? params.context.slice(0, 80) : "";
  const href = typeof params.returnTo === "string" ? params.returnTo : "";

  if (
    !allowedKinds.has(kind as CourseEntryContext["kind"]) ||
    !label ||
    !href.startsWith("/") ||
    href.startsWith("//")
  ) {
    return null;
  }

  return {
    kind: kind as CourseEntryContext["kind"],
    label,
    href,
  };
}
