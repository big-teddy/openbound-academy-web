const CATALOG_PATHS = new Set([
  "/search", "/browse", "/undergraduate", "/graduate", "/seminars",
]);
const DIRECTORY_PATHS = new Set(["/subjects", "/universities"]);
const ACCOUNT_PATHS = new Set(["/account", "/my-learning"]);
const SLUG_PATTERN = /^[a-z0-9]+(?:[-_][a-z0-9]+)*$/;
const CONTROL_CHARACTERS = /[\u0000-\u001f\u007f]/;
const CATALOG_ENUMS: Record<string, readonly string[]> = {
  view: ["all"],
  stage: ["undergraduate", "graduate"],
  format: ["course", "lecture_series", "seminar_series", "special_lecture", "workshop", "conference"],
  level: ["introductory", "intermediate", "advanced", "mixed", "unknown"],
  completeness: ["complete", "representative", "partial", "unknown"],
  sort: ["best-match", "recently-added", "source-recent", "recently-verified", "title"],
};

function readSingleParam(params: URLSearchParams, key: string) {
  const values = params.getAll(key);
  return values.length === 1 ? values[0] : null;
}

function isSlug(value: string) {
  return value.length <= 128 && SLUG_PATTERN.test(value);
}

function addEnumParam(
  destination: URLSearchParams,
  source: URLSearchParams,
  key: string,
  allowed: readonly string[],
) {
  const value = readSingleParam(source, key);
  if (value && allowed.includes(value)) destination.set(key, value);
}

function addEnumScopeParam(
  destination: URLSearchParams,
  source: URLSearchParams,
  key: string,
  allowed: readonly string[],
) {
  const value = readSingleParam(source, key);
  if (!value) return;
  const members = value.split(",").map((member) => member.trim());
  if (members.length > allowed.length || !members.every((member) => allowed.includes(member))) return;
  destination.set(key, Array.from(new Set(members)).join(","));
}

function normalizeDiscoveryQuery(pathname: string, source: URLSearchParams) {
  const query = new URLSearchParams();
  if (pathname === "/") {
    const featured = readSingleParam(source, "featured");
    if (featured && isSlug(featured)) query.set("featured", featured);
  } else if (pathname === "/new") {
    addEnumParam(query, source, "scope", ["all", "courses", "sessions", "updates"]);
  } else if (DIRECTORY_PATHS.has(pathname)) {
    addEnumParam(query, source, "stage", CATALOG_ENUMS.stage);
  } else {
    for (const key of ["q", "subject", "university"]) {
      const value = readSingleParam(source, key);
      if (value && !CONTROL_CHARACTERS.test(value)) {
        query.set(key, value.slice(0, 160));
      }
    }
    for (const [key, allowed] of Object.entries(CATALOG_ENUMS)) {
      if (key === "format" || key === "level") addEnumScopeParam(query, source, key, allowed);
      else addEnumParam(query, source, key, allowed);
    }
  }
  const search = query.toString();
  return `${pathname}${search ? `?${search}` : ""}`;
}

export function normalizeReturnPath(value: string | null | undefined) {
  if (!value || value === "/") return "/";
  if (
    !value.startsWith("/") ||
    value.startsWith("//") ||
    value.includes("\\") ||
    CONTROL_CHARACTERS.test(value)
  ) {
    return "/";
  }

  let parsed: URL;
  try {
    // URL parsing removes dot segments, so reject traversal before parsing.
    const decodedPath = decodeURIComponent(value.split(/[?#]/, 1)[0]);
    if (
      decodedPath.includes("\\") || CONTROL_CHARACTERS.test(decodedPath) ||
      decodedPath.split("/").some((segment) => segment === "." || segment === "..")
    ) {
      return "/";
    }
    parsed = new URL(value, "https://openbound.local");
  } catch {
    return "/";
  }
  if (parsed.origin !== "https://openbound.local") return "/";

  // Allow only the guarded admin entry, never arbitrary administrative/API
  // paths or role-like query flags. Authorization still happens on the server.
  if (parsed.pathname === "/admin") return "/admin";

  const segments = parsed.pathname.split("/").slice(1);
  const catalogDetail = segments.length === 2 &&
    (segments[0] === "subjects" || segments[0] === "universities") &&
    isSlug(segments[1]);
  if (parsed.pathname === "/" || parsed.pathname === "/new" ||
    CATALOG_PATHS.has(parsed.pathname) || DIRECTORY_PATHS.has(parsed.pathname) ||
    catalogDetail) {
    return normalizeDiscoveryQuery(parsed.pathname, parsed.searchParams);
  }

  // Keep the existing learning and account context, including returnTo links.
  const courseDetail = segments.length === 2 && segments[0] === "courses" &&
    isSlug(segments[1]);
  const lesson = segments.length === 3 && segments[0] === "learn" &&
    isSlug(segments[1]) && isSlug(segments[2]);
  if (ACCOUNT_PATHS.has(parsed.pathname) || courseDetail || lesson) {
    return `${parsed.pathname}${parsed.search}`;
  }

  return "/";
}
