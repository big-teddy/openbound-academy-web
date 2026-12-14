import type { Course, HomeCatalog } from "./catalog.ts";
import { getCourseKoreanTitle, getCourseTitle } from "./course-localization.ts";
import { courseMatchesQuery } from "./catalog-navigation.ts";

export type AdminCatalogCheck = "all" | "translation" | "coverage";
export type AdminCatalogFilter = { query: string; university: string; check: AdminCatalogCheck };
export type AdminCatalogBasePath = "/admin" | "/admin/preview";

function first(value: string | string[] | undefined) {
  return typeof value === "string" ? value : "";
}

export function readAdminCatalogFilter(params: Record<string, string | string[] | undefined>): AdminCatalogFilter {
  const check = first(params.check);
  return {
    query: first(params.q).trim().slice(0, 160),
    university: first(params.university).trim().slice(0, 160),
    check: check === "translation" || check === "coverage" ? check : "all",
  };
}

/** A course title, repeated query value, or unknown ID cannot select a review. */
export function readAdminSelectedCourseId(params: Record<string, string | string[] | undefined>) {
  return first(params.course).trim().slice(0, 160);
}

export function getAdminSelectedCourse(
  catalog: HomeCatalog,
  params: Record<string, string | string[] | undefined>,
): Course | null {
  const id = readAdminSelectedCourseId(params);
  return id ? catalog.courses.find((course) => course.id === id) ?? null : null;
}

function adminFilterSearchParams(filter: AdminCatalogFilter) {
  const normalized = readAdminCatalogFilter({ q: filter.query, university: filter.university, check: filter.check });
  const params = new URLSearchParams();
  if (normalized.query) params.set("q", normalized.query);
  if (normalized.university) params.set("university", normalized.university);
  if (normalized.check !== "all") params.set("check", normalized.check);
  return params;
}

function adminCatalogPath(basePath: AdminCatalogBasePath) {
  // Keep the navigation same-origin even if an untyped caller supplies a URL.
  return basePath === "/admin/preview" ? "/admin/preview" : "/admin";
}

export function getAdminCourseReviewHref(
  filter: AdminCatalogFilter,
  courseId: string,
  basePath: AdminCatalogBasePath = "/admin",
) {
  const params = adminFilterSearchParams(filter);
  const selectedId = readAdminSelectedCourseId({ course: courseId });
  if (selectedId) params.set("course", selectedId);
  const query = params.toString();
  return `${adminCatalogPath(basePath)}${query ? `?${query}` : ""}#course-review`;
}

export function getAdminCatalogReturnHref(
  filter: AdminCatalogFilter,
  basePath: AdminCatalogBasePath = "/admin",
) {
  const query = adminFilterSearchParams(filter).toString();
  return `${adminCatalogPath(basePath)}${query ? `?${query}` : ""}#catalog`;
}

export function hasUnconnectedLectures(course: Course) {
  return course.lessons > course.syllabus.length;
}

export function getAdminCatalogSummary(catalog: HomeCatalog) {
  return {
    total: catalog.courses.length,
    translated: catalog.courses.filter((course) => getCourseKoreanTitle(course) !== null).length,
    incomplete: catalog.courses.filter(hasUnconnectedLectures).length,
    universities: new Set(catalog.courses.map((course) => course.university)).size,
  };
}

export function filterAdminCatalog(catalog: HomeCatalog, filter: AdminCatalogFilter) {
  return catalog.courses.filter((course) => {
    if (filter.university && course.university !== filter.university) return false;
    if (!courseMatchesQuery(course, filter.query)) return false;
    if (filter.check === "translation") return getCourseKoreanTitle(course) === null;
    if (filter.check === "coverage") return hasUnconnectedLectures(course);
    return true;
  }).toSorted((left, right) => getCourseTitle(left).localeCompare(getCourseTitle(right), "ko"));
}
