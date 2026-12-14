"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import {
  ArrowRight,
  Check,
  FunnelSimple,
  MagnifyingGlass,
  ShieldCheck,
  WarningCircle,
  X,
} from "@phosphor-icons/react";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { NavigationSelectionIndicator } from "@/components/ui/navigation-selection-indicator";
import { CatalogCourseCard } from "@/components/discovery/catalog-course-card";
import { CourseSearchField } from "@/components/discovery/course-search-field";
import {
  CatalogEditorialLanding,
  CatalogLocalNavigation,
  SubjectEditorialLanding,
  UniversityEditorialLanding,
} from "@/components/discovery/catalog-editorial";
import {
  DiscoveryShell,
  type DiscoveryViewer,
} from "@/components/discovery/discovery-shell";
import type { HomeCatalog } from "@/data/catalog";
import { orderUndergraduateChoices } from "@/data/catalog-collections";
import { hasStudyRecording } from "@/data/course-coverage";
import {
  ACADEMIC_COURSE_COLLECTION_FORMATS,
  ALL_COURSES_HREF,
  buildCatalogScopeHref,
  buildSearchQueryHref,
  type CatalogQueryState,
  type CatalogSearchPath,
  courseMatchesCatalogState,
  getAcademicStageLabel,
  getCatalogFormatLabel,
  getCatalogFormatFilterLabel,
  getCompletenessStatusLabel,
  getCatalogFacetOptions,
  getCatalogLevelFilterLabel,
  getNormalizedLevelLabel,
  getSubjectEntryByName,
  getUniversitySlug,
  isAcademicEvent,
  matchesDirectoryStage,
  hasCatalogComparisonCriteria,
  normalizeSearchValue,
  scoreCourseForQuery,
  sortCatalogCourses,
  universityMatchesQuery,
} from "@/data/catalog-navigation";
import {
  buildCatalogReturnPath,
  buildCourseDetailHref,
  type CourseEntryContext,
  withCourseReturnAnchor,
} from "@/data/course-entry-context";
import { useSavedCourses } from "@/lib/learning/use-saved-courses";
import { useCourseReturnFocus } from "@/components/navigation/use-course-return-focus";
import { readCourseReturnFiltersOpen } from "@/lib/course-return-position";

type CatalogMode = "browse" | "undergraduate" | "graduate" | "new" | "subject" | "university" | "seminar";

const catalogStages = [
  { value: "", label: "전체" },
  { value: "undergraduate", label: "학부과정" },
  { value: "graduate", label: "대학원과정" },
] as const;

const difficultyOrder = ["introductory", "intermediate", "advanced", "mixed", "unknown"] as const;

function CatalogDifficultySelect({ state, facets, navigate }: {
  state: CatalogQueryState;
  facets: ReturnType<typeof getCatalogFacetOptions>;
  navigate: (patch: Partial<CatalogQueryState>) => void;
}) {
  const options = difficultyOrder.filter((level) => facets.levels.includes(level));
  const selectedLevels = state.level ? state.level.split(",") : [];
  const hasAvailableLevel = options.some((level) => selectedLevels.includes(level));
  return (
    <label>
      <span>난이도</span>
      <select name="level" value={state.level} onChange={(event) => navigate({ level: event.target.value as CatalogQueryState["level"] })}>
        <option value="">모든 난이도</option>
        {state.level && !options.some((level) => level === state.level) ? (
          <option value={state.level} disabled={!hasAvailableLevel}>
            {getCatalogLevelFilterLabel(state.level)}{hasAvailableLevel ? "" : " (현재 범위에 없음)"}
          </option>
        ) : null}
        {options.map((level) => <option value={level} key={level}>{getNormalizedLevelLabel(level)}</option>)}
      </select>
    </label>
  );
}

function CatalogStageNavigation({
  path,
  state,
  catalog,
}: {
  path: CatalogSearchPath;
  state: CatalogQueryState;
  catalog: HomeCatalog;
}) {
  const stageBaseCourses = catalog.courses.filter((course) => courseMatchesCatalogState(course, state, "stage"));
  const availableStages = catalogStages.map((stage) => ({
    ...stage,
    count: stage.value
      ? stageBaseCourses.filter((course) => course.academicStage === stage.value).length
      : stageBaseCourses.length,
  })).filter((stage) =>
    !stage.value || stage.value === state.stage || (stage.count > 0 && stage.count < stageBaseCourses.length),
  );
  // No duplicate "All 1 / Undergraduate 1" or dead-end "Graduate 0" choices.
  // An explicitly selected empty scope remains visible, with All as a way back.
  if (availableStages.length < 2) return null;

  return (
    <nav className="catalog-stage-navigation" aria-label="학사 단계">
      <NavigationSelectionIndicator activeKey={state.stage || "all"} variant="underline" />
      {availableStages.map((stage) => {
        const count = stage.count;
        const active = state.stage === stage.value;
        return (
          <Link
            prefetch={false}
            href={buildCatalogReturnPath(path, { ...state, stage: stage.value })}
            className={active ? "is-active" : ""}
            aria-current={active ? "page" : undefined}
            key={stage.value || "all"}
          >
            <span>{stage.label}</span>
            <small>{count}</small>
          </Link>
        );
      })}
    </nav>
  );
}

type CatalogFacetSelectProps = {
  state: CatalogQueryState;
  facets: ReturnType<typeof getCatalogFacetOptions>;
  navigate: (patch: Partial<CatalogQueryState>) => void;
};

function CatalogUniversitySelect({ catalog, state, facets, navigate }: CatalogFacetSelectProps & { catalog: HomeCatalog }) {
  return (
    <label>
      <span>대학</span>
      <select name="university" value={state.university} onChange={(event) => navigate({ university: event.target.value })}>
        <option value="">모든 대학</option>
        {state.university && !facets.universities.includes(state.university) ? <option value={state.university} disabled>{state.university} (현재 범위에 없음)</option> : null}
        {catalog.universities.filter((university) => facets.universities.includes(university.shortName)).map((university) => (
          <option value={university.shortName} key={university.shortName}>{university.name}</option>
        ))}
      </select>
    </label>
  );
}

function CatalogFormatSelect({ state, facets, navigate }: CatalogFacetSelectProps) {
  const selectedFormats = state.format ? state.format.split(",") : [];
  const formatScopeAvailable = selectedFormats.some((format) => facets.formats.includes(format as HomeCatalog["courses"][number]["catalogFormat"]));
  return (
    <label>
      <span>형식</span>
      <select name="format" value={state.format} onChange={(event) => navigate({ format: event.target.value as CatalogQueryState["format"] })}>
        <option value="">모든 형식</option>
        {state.format && (selectedFormats.length > 1 || !formatScopeAvailable) ? <option value={state.format} disabled={!formatScopeAvailable}>{getCatalogFormatFilterLabel(state.format)}{formatScopeAvailable ? "" : " (현재 범위에 없음)"}</option> : null}
        {facets.formats.map((format) => <option value={format} key={format}>{getCatalogFormatLabel(format)}</option>)}
      </select>
    </label>
  );
}

function CatalogFilterControls({
  mode,
  catalog,
  state,
  facets,
  navigate,
  showLearningFilters,
  compact = false,
  seminarCoverage,
}: {
  mode: CatalogMode;
  catalog: HomeCatalog;
  state: CatalogQueryState;
  facets: ReturnType<typeof getCatalogFacetOptions>;
  navigate: (patch: Partial<CatalogQueryState>) => void;
  showLearningFilters: boolean;
  compact?: boolean;
  seminarCoverage?: ReactNode;
}) {
  return (
    <div className={compact ? "catalog-filter-controls is-compact" : "catalog-filter-controls"}>
      {mode !== "university" && mode !== "seminar" ? (
        <CatalogUniversitySelect catalog={catalog} state={state} facets={facets} navigate={navigate} />
      ) : null}
      {!showLearningFilters && mode !== "subject" ? (
        <label>
          <span>주제</span>
          <select name="subject" value={state.subject} onChange={(event) => navigate({ subject: event.target.value })}>
            <option value="">모든 주제</option>
            {state.subject && !facets.subjects.includes(state.subject as HomeCatalog["courses"][number]["subject"]) ? <option value={state.subject} disabled>{state.subject} (현재 범위에 없음)</option> : null}
            {facets.subjects.map((subject) => (
              <option value={subject} key={subject}>{subject}</option>
            ))}
          </select>
        </label>
      ) : null}
      {mode !== "seminar" ? <CatalogFormatSelect state={state} facets={facets} navigate={navigate} /> : null}
      {!showLearningFilters || mode === "seminar" ? <CatalogDifficultySelect state={state} facets={facets} navigate={navigate} /> : null}
      {seminarCoverage}
      <label>
        <span>원본 완결성</span>
        <select
          name="completeness"
          aria-describedby="catalog-completeness-help"
          value={state.completeness}
          onChange={(event) => navigate({
            completeness: event.target.value as CatalogQueryState["completeness"],
          })}
        >
          <option value="">모든 원본 완결성</option>
          {state.completeness && !facets.completeness.includes(state.completeness) ? <option value={state.completeness} disabled>{getCompletenessStatusLabel(state.completeness)} (현재 범위에 없음)</option> : null}
          {facets.completeness.map((status) => (
            <option value={status} key={status}>
              {getCompletenessStatusLabel(status)}
            </option>
          ))}
        </select>
      </label>
    </div>
  );
}

export function CatalogBrowser({
  mode,
  catalog,
  viewer,
  state,
  path,
  title,
  description,
}: {
  mode: CatalogMode;
  catalog: HomeCatalog;
  viewer: DiscoveryViewer;
  state: CatalogQueryState;
  path: CatalogSearchPath;
  title: string;
  description: string;
}) {
  const router = useRouter();
  const search = useSearchParams().toString();
  const isSearchResults = path === "/search";
  const seminarMode = mode === "seminar";
  const degreeMode = mode === "undergraduate" || mode === "graduate";
  const channel = degreeMode || seminarMode;
  const studyOnly = (channel || ((mode === "subject" || mode === "university") && state.stage)) && !state.query.trim();
  const showLearningFilters = mode !== "new";
  const showTopicPicker = showLearningFilters && mode !== "subject";
  const fullCoverageControl = useRef<HTMLButtonElement>(null);
  const filterToggle = useRef<HTMLButtonElement>(null);
  const searchField = useRef<HTMLInputElement>(null);
  const [notice, setNotice] = useState<{ message: string; tone: "success" | "error" } | null>(null);
  const pendingSaves = useRef(new Set<string>());
  const [returnNotice, setReturnNotice] = useState<"restored" | "missing" | null>(null);
  // A starter collection's regular-course scope is already shown in the
  // active filter row. Lead with results, not the advanced controls.
  const starterFormat = mode === "undergraduate" && state.view === "all" &&
    state.level === "introductory" && state.coverage === "full" && state.format === ACADEMIC_COURSE_COLLECTION_FORMATS;
  const [filtersOpen, setFiltersOpen] = useState(Boolean(
    (!showTopicPicker && mode !== "subject" && state.subject) ||
    (mode !== "university" && !seminarMode && state.university) ||
    (!seminarMode && state.format && !starterFormat) ||
    ((!showLearningFilters || seminarMode) && state.level) ||
    state.completeness,
  ));
  const { savedIds, ready: saveReady, setCourseSaved } = useSavedCourses(viewer.user?.id ?? null);

  useEffect(() => {
    const frame = window.requestAnimationFrame(() => {
      const restored = readCourseReturnFiltersOpen();
      if (restored !== null) setFiltersOpen(restored);
    });
    return () => window.cancelAnimationFrame(frame);
  }, [path, search]);

  useEffect(() => {
    if (!notice) return;
    const timeout = window.setTimeout(() => setNotice(null), 6000);
    return () => window.clearTimeout(timeout);
  }, [notice]);

  const announceCourseReturn = useCallback(() => {
    setReturnNotice("restored");
  }, []);
  const returnPath = buildCatalogReturnPath(path, {
    ...state,
    subject: mode === "subject" ? "" : state.subject,
    university: mode === "university" ? "" : state.university,
  });
  const resultsTitle = useRef<HTMLHeadingElement>(null);
  const announceMissingResult = useCallback(() => {
    if (!resultsTitle.current) return;
    resultsTitle.current.scrollIntoView({ block: "center", behavior: "instant" });
    resultsTitle.current.focus({ preventScroll: true });
    setReturnNotice("missing");
  }, []);
  useCourseReturnFocus(announceCourseReturn, true, returnPath, announceMissingResult);
  useEffect(() => {
    if (!returnNotice) return;
    const timer = window.setTimeout(() => setReturnNotice(null), 7000);
    return () => window.clearTimeout(timer);
  }, [returnNotice]);

  const scopeCourses = useMemo(() => catalog.courses.filter((course) => {
      // Keep reference-only entries reachable by search and direct links.
      if (studyOnly && !hasStudyRecording(course)) return false;
      if (mode === "undergraduate" && (course.academicStage !== "undergraduate" || isAcademicEvent(course))) return false;
      if (mode === "graduate" && (course.academicStage !== "graduate" || isAcademicEvent(course))) return false;
      if (mode === "seminar" && !isAcademicEvent(course)) return false;
      if ((mode === "university" || mode === "subject") && state.stage && isAcademicEvent(course)) return false;
      return true;
    }), [catalog.courses, mode, state.stage, studyOnly]);
  const courses = useMemo(() => {
    const filtered = scopeCourses.filter((course) => courseMatchesCatalogState(course, state));
    if (mode === "undergraduate" && state.sort === "best-match" && !state.query) {
      return orderUndergraduateChoices(filtered);
    }
    return sortCatalogCourses(filtered, state, catalog.changeEvents);
  }, [catalog.changeEvents, mode, scopeCourses, state]);
  const sortHelp = state.sort === "recently-added"
    ? "Openbound에 추가되거나 업데이트된 날짜 기준입니다. 날짜를 확인할 수 없는 강의는 뒤에 표시합니다."
    : state.sort === "source-recent"
      ? "공식 제공처에서 과정이나 회차가 공개된 날짜 기준입니다. 날짜를 확인할 수 없는 강의는 뒤에 표시합니다."
      : null;

  const resultCount = courses.length;
  const sortUnavailable = resultCount < 2 && state.sort === "best-match";
  const facets = useMemo(() => getCatalogFacetOptions(scopeCourses, state), [scopeCourses, state]);
  const availableTopics = useMemo(() => mode === "university" || state.university
    ? new Set(facets.subjects)
    : new Set(scopeCourses.filter((course) => !state.stage || course.academicStage === state.stage).map((course) => course.subject)),
  [facets.subjects, mode, scopeCourses, state.stage, state.university]);
  const directoryStage = mode === "undergraduate"
    ? "undergraduate"
    : mode === "graduate"
      ? "graduate"
      : state.stage;
  const broaderSearchCount = useMemo(() => {
    if (resultCount || !state.query.trim()) return 0;
    return catalog.courses.filter((course) => scoreCourseForQuery(course, state.query) > 0).length;
  }, [catalog.courses, resultCount, state.query]);

  const identityMatches = useMemo(() => {
    const query = normalizeSearchValue(state.query);
    if (!query) return [];
    const directoryCourses = catalog.courses.filter((course) => matchesDirectoryStage(course, directoryStage));
    const withoutQuery = { ...state, query: "" };
    const subjectsInScope = mode === "seminar"
      ? scopeCourses.filter((course) => courseMatchesCatalogState(course, withoutQuery, "subject")) : directoryCourses;
    const universitiesInScope = mode === "seminar"
      ? scopeCourses.filter((course) => courseMatchesCatalogState(course, withoutQuery, "university")) : directoryCourses;
    const subjectMatches = catalog.subjects.flatMap((subject) => {
      if (subject === "전체") return [];
      const entry = getSubjectEntryByName(subject);
      if (!entry || !normalizeSearchValue(`${subject} ${entry.subfields.join(" ")}`).includes(query) ||
        !subjectsInScope.some((course) => course.subject === subject)) return [];
      return [{
        href: mode === "seminar" ? buildCatalogReturnPath("/seminars", { ...state, view: "all", query: "", subject })
          : buildCatalogScopeHref(`/subjects/${entry.slug}`, { stage: directoryStage }),
        label: subject,
        meta: "전공",
      }];
    });
    const universityMatches = catalog.universities.flatMap((university) => {
      if (!universityMatchesQuery(university, query) ||
        !universitiesInScope.some((course) => course.university === university.shortName)) return [];
      return [{
        href: mode === "seminar" ? buildCatalogReturnPath("/seminars", { ...state, view: "all", query: "", university: university.shortName })
          : buildCatalogScopeHref(`/universities/${getUniversitySlug(university.shortName)}`, { stage: directoryStage }),
        label: university.name,
        meta: "대학 · 공식 프로그램",
      }];
    });
    const instructorScope = scopeCourses.filter((course) =>
      courseMatchesCatalogState(course, withoutQuery),
    );
    const instructorParams = new URLSearchParams(search);
    new URLSearchParams(buildCatalogReturnPath("/search", { ...state, stage: directoryStage }).split("?")[1])
      .forEach((value, key) => instructorParams.set(key, value));
    // Purpose belongs to the destination, not just its format/stage filters.
    // Refining by instructor must retain that destination and URL criteria.
    const instructorPath = mode === "seminar" ? "/seminars"
      : mode === "undergraduate" ? "/undergraduate"
        : mode === "graduate" ? "/graduate" : "/search";
    if (instructorPath !== "/search") instructorParams.set("view", "all");
    const instructorMatches = Array.from(
      instructorScope.reduce((matches, course) => {
        course.instructors.forEach((instructor) => {
          if (!normalizeSearchValue(instructor).includes(query)) return;
          const key = normalizeSearchValue(instructor);
          const current = matches.get(key);
          matches.set(key, {
            href: buildSearchQueryHref(
              instructorParams.toString(), instructor,
              instructorPath,
            ),
            label: instructor,
            meta: `교수자 · ${(current?.count ?? 0) + 1}개 강의`,
            count: (current?.count ?? 0) + 1,
          });
        });
        return matches;
      }, new Map<string, { href: string; label: string; meta: string; count: number }>()),
    ).map(([, match]) => ({ href: match.href, label: match.label, meta: match.meta }));
    return [...subjectMatches, ...universityMatches, ...instructorMatches].slice(0, 5);
  }, [
    catalog.courses,
    catalog.subjects,
    catalog.universities,
    directoryStage,
    mode,
    scopeCourses,
    search,
    state,
  ]);

  const navigate = (patch: Partial<CatalogQueryState>) => {
    const next = { ...state, ...patch };
    const params = new URLSearchParams(search);
    // Refining or clearing known criteria must not discard future URL state.
    for (const key of ["view", "q", "subject", "university", "stage", "format", "level", "completeness", "coverage", "sort"]) {
      params.delete(key);
    }
    if (next.view) params.set("view", next.view);
    if (next.query) params.set("q", next.query);
    if (mode !== "subject" && next.subject) params.set("subject", next.subject);
    if (mode !== "university" && next.university) params.set("university", next.university);
    if (next.stage) params.set("stage", next.stage);
    if (next.format) params.set("format", next.format);
    if (next.level) params.set("level", next.level);
    if (next.completeness) params.set("completeness", next.completeness);
    if (next.coverage === "full") params.set("coverage", next.coverage);
    if (next.sort !== "best-match") params.set("sort", next.sort);
    const nextSearch = params.toString();
    if (nextSearch !== search) router.push(nextSearch ? `${path}?${nextSearch}` : path, { scroll: false });
  };

  const removeFilters = (patch: Partial<CatalogQueryState>, target = filterToggle.current) => {
    // A chip or empty-state action can unmount when its filter is removed.
    // Move focus onto a control that survives the resulting update.
    target?.focus();
    navigate(patch);
  };

  const clearFilters = () => {
    removeFilters({
      subject: mode === "subject" ? state.subject : "",
      university: mode === "university" ? state.university : "",
      stage: "",
      format: "",
      level: "",
      completeness: "",
      coverage: "",
      sort: mode === "new" ? "recently-verified" : "best-match",
    });
  };

  const editSearch = () => {
    searchField.current?.focus();
    searchField.current?.select();
  };

  const toggleSaved = async (course: HomeCatalog["courses"][number]) => {
    if (!saveReady || pendingSaves.current.has(course.id)) return;
    pendingSaves.current.add(course.id);
    const shouldSave = !savedIds.has(course.id);
    try {
      const result = await setCourseSaved(course.id, shouldSave);
      if (!result.ok) {
        setNotice({ message: "저장 상태를 반영하지 못했습니다. 다시 시도해주세요.", tone: "error" });
        return;
      }
      setNotice({ message: shouldSave ? (result.synced ? "계정의 내 학습에 저장했습니다." : "이 기기에 저장했습니다.") : "저장 목록에서 제거했습니다.", tone: "success" });
    } catch {
      setNotice({ message: "저장 상태를 확인하지 못했습니다. 다시 시도해주세요.", tone: "error" });
    } finally {
      pendingSaves.current.delete(course.id);
    }
  };

  const saveNotice = notice ? <div className="toast" role="status">
    {notice.tone === "error" ? <WarningCircle weight="bold" aria-hidden="true" /> : <Check weight="bold" aria-hidden="true" />}
    {notice.message}
  </div> : null;

  const activeFilters: Array<{
    key: string;
    label: string;
    clear: Partial<CatalogQueryState>;
  }> = [
    ...(state.stage
      ? [{ key: "stage", label: getAcademicStageLabel(state.stage), clear: { stage: "" as const } }]
      : []),
    ...(mode !== "subject" && state.subject
      ? [{ key: "subject", label: state.subject, clear: { subject: "" } }]
      : []),
    ...(mode !== "university" && state.university
      ? [{ key: "university", label: state.university, clear: { university: "" } }]
      : []),
    ...(state.level
      ? [{ key: "level", label: getCatalogLevelFilterLabel(state.level), clear: { level: "" as const } }]
      : []),
    ...(state.format
      ? [{ key: "format", label: getCatalogFormatFilterLabel(state.format), clear: { format: "" as const } }]
      : []),
    ...(state.completeness
      ? [{ key: "completeness", label: getCompletenessStatusLabel(state.completeness), clear: { completeness: "" as const } }]
      : []),
    ...(state.coverage === "full"
      ? [{ key: "coverage", label: "전편만", clear: { coverage: "" as const } }]
      : []),
  ];
  const extraFilters = seminarMode
    ? activeFilters.filter(({ key }) => key !== "subject" && key !== "format" && key !== "university")
    : showLearningFilters
      ? activeFilters.filter(({ key }) => key !== "level" && key !== "coverage" && !(key === "subject" && showTopicPicker))
      : activeFilters;
  const stickyFilterSummary = mode === "undergraduate" || mode === "graduate" || seminarMode
    ? activeFilters.map(({ label }) => label).join(" · ")
    : "";
  const showSavedShortcut = saveReady && savedIds.size > 0;
  const coverageControl = (
    <>
      <button type="button" className="catalog-full-coverage" ref={fullCoverageControl}
        aria-pressed={state.coverage === "full"} aria-describedby="catalog-full-coverage-help"
        onClick={() => navigate({ coverage: state.coverage === "full" ? "" : "full" })}>
        <Check aria-hidden="true" className="catalog-coverage-mark" /> 전편만
      </button>
      <span id="catalog-full-coverage-help" className="sr-only">이 플랫폼에 모든 강의 회차가 연결된 과정만 표시합니다.</span>
    </>
  );
  const removeCoverage = () => {
    removeFilters({ coverage: "" }, fullCoverageControl.current ?? filterToggle.current);
  };
  // Prefer one relaxation that actually restores results. The last listed
  // criterion is only a fallback when no single change can recover a match.
  let lastActiveFilter = activeFilters.at(-1);
  if (resultCount === 0) {
    let recoveredCount = 0;
    for (const filter of [...activeFilters].reverse()) {
      const relaxed = { ...state, ...filter.clear };
      const count = scopeCourses.filter((course) => courseMatchesCatalogState(course, relaxed)).length;
      if (count > recoveredCount) {
        recoveredCount = count;
        lastActiveFilter = filter;
      }
    }
  }
  const scopedStageLabel = state.stage ? getAcademicStageLabel(state.stage) : "";
  const collectionLabel = `${mode === "subject" ? state.subject : state.university}${scopedStageLabel ? ` · ${scopedStageLabel}` : ""}`;
  const isCollection = mode === "subject" || mode === "university";
  const searchScopeLabel = isCollection ? collectionLabel
    : mode === "undergraduate" ? "학부 강의"
      : mode === "graduate" ? "대학원 강의"
        : mode === "seminar" ? "세미나·특강"
          : mode === "new" ? "새 콘텐츠" : "전체 강의";
  const entryContext: CourseEntryContext = isSearchResults
    ? { kind: "search", label: state.query || "선택한 조건의 강의", href: returnPath }
    : mode === "subject"
      ? { kind: "subject", label: collectionLabel, href: returnPath }
      : mode === "university"
        ? { kind: "university", label: collectionLabel, href: returnPath }
        : mode === "undergraduate"
          ? { kind: "undergraduate", label: "학부 강의", href: returnPath }
          : mode === "graduate"
            ? { kind: "graduate", label: "대학원 강의", href: returnPath }
        : mode === "seminar"
          ? { kind: "seminars", label: "세미나·특강", href: returnPath }
          : mode === "new"
            ? { kind: "new", label: "새 강의", href: returnPath }
            : state.query
              ? { kind: "search", label: state.query, href: returnPath }
              : { kind: "courses", label: "전체 강의", href: returnPath };

  const comparisonRequested = hasCatalogComparisonCriteria({
    ...state,
    subject: mode === "subject" ? "" : state.subject,
    university: mode === "university" ? "" : state.university,
    stage: mode === "subject" || mode === "university" ? "" : state.stage,
  });
  if (mode === "browse" && !comparisonRequested) {
    return (
      <DiscoveryShell viewer={viewer} catalog={catalog} active="search">
        <CatalogEditorialLanding catalog={catalog} savedIds={savedIds} onToggleSaved={toggleSaved} />
        {saveNotice}
      </DiscoveryShell>
    );
  }

  const formatShortcuts = seminarMode ? Array.from(new Set(scopeCourses.map((course) => course.catalogFormat))) : [];
  const canRemoveCoverage = state.coverage === "full" && !resultCount &&
    scopeCourses.some((course) => courseMatchesCatalogState(course, { ...state, coverage: "" }));
  const choiceLabel = [state.subject, state.level && getCatalogLevelFilterLabel(state.level)].filter(Boolean).join(" · ");
  const emptyChannel = channel && !state.query && !scopeCourses.length;

  if (mode === "subject" && !comparisonRequested) {
    return (
      <DiscoveryShell viewer={viewer} catalog={catalog} active={state.stage || "search"}>
        <SubjectEditorialLanding
          catalog={catalog}
          subject={state.subject}
          stage={state.stage}
          savedIds={savedIds}
          onToggleSaved={toggleSaved}
        />
        {saveNotice}
      </DiscoveryShell>
    );
  }

  if (mode === "university" && !comparisonRequested) {
    return (
      <DiscoveryShell viewer={viewer} catalog={catalog} active={state.stage || "search"}>
        <UniversityEditorialLanding
          catalog={catalog}
          universityName={state.university}
          stage={state.stage}
          savedIds={savedIds}
          onToggleSaved={toggleSaved}
        />
        {saveNotice}
      </DiscoveryShell>
    );
  }

  return (
    <DiscoveryShell
      viewer={viewer}
      catalog={catalog}
      active={
        mode === "undergraduate"
          ? "undergraduate"
          : mode === "graduate"
            ? "graduate"
            : mode === "seminar"
              ? "seminars"
              : isCollection ? state.stage || "search" : "search"
      }
    >
        <>
          <main id="main-content" className={`discovery-main${isSearchResults ? " is-search-destination" : ""}${channel ? " is-study-channel" : ""}`}>
        <header className={`discovery-header is-comparison${isSearchResults ? " is-search-results" : path === "/browse" ? " is-course-catalog" : ""}`}>
          {!isSearchResults && mode !== "browse" && !channel ? (
            <nav className="discovery-breadcrumb" aria-label="현재 위치">
              {isCollection ? <>
                <Link prefetch={false} href={state.stage ? `/${state.stage}` : "/search"}>{scopedStageLabel || "검색"}</Link>
                <span>/</span>
                <Link prefetch={false} href={buildCatalogScopeHref(path, { stage: state.stage })}>{title}</Link>
                <span aria-hidden="true">/</span> <span aria-current="page">전체 강의</span>
              </> : <>
                <Link prefetch={false} href="/">홈</Link> <span>/</span> <Link prefetch={false} href="/browse">강의</Link>
                <span>/</span> {title}
              </>}
            </nav>
          ) : null}
          {isSearchResults ? <CourseSearchField initialQuery={state.query} fieldRef={searchField} results /> : null}
          <h1 ref={resultsTitle} tabIndex={-1}>{title}</h1>
          {degreeMode ? (
            <nav className="academic-channel-links" aria-label={`${searchScopeLabel} 세부 탐색`}>
              <Link prefetch={false} href={`/subjects?stage=${mode}`}>전공별</Link>
              <Link prefetch={false} href={`/universities?stage=${mode}`}>대학별</Link>
              {catalog.courses.some((course) => course.academicStage === mode && isAcademicEvent(course) && hasStudyRecording(course)) ? (
                <Link prefetch={false} href={`/seminars?stage=${mode}`}>관련 특강 <ArrowRight aria-hidden="true" /></Link>
              ) : null}
            </nav>
          ) : null}
          {seminarMode && formatShortcuts.length > 1 ? (
            <nav className="academic-channel-links" aria-label="세미나와 학술행사 세부 탐색">
              <Link prefetch={false} scroll={false} aria-current={!state.format ? "true" : undefined}
                href={buildCatalogReturnPath(path, { ...state, format: "" })}>전체</Link>
              {formatShortcuts.map((format) => (
                <Link prefetch={false} key={format} scroll={false} aria-current={state.format === format ? "true" : undefined}
                  href={buildCatalogReturnPath(path, { ...state, format })}>
                  {getCatalogFormatLabel(format)}
                </Link>
              ))}
            </nav>
          ) : null}
          {!isSearchResults && !channel ? <p>{isCollection ? `${collectionLabel}의 공개 강의를 한눈에 비교하세요.` : description}</p> : null}
          {!isSearchResults && mode === "browse" ? <CatalogLocalNavigation active="all" stage={state.stage} activeHref={returnPath} rootPath="/browse" /> : null}
          {!isSearchResults && !channel ? <CourseSearchField
            key={path}
            initialQuery={state.query}
            path={path}
            fieldRef={searchField}
            scopeLabel={searchScopeLabel}
            results
          /> : null}
          {!isSearchResults && (mode === "browse" || mode === "new") ? (
            <CatalogStageNavigation path={path} state={state} catalog={catalog} />
          ) : null}
        </header>

        {identityMatches.length ? (
          <section
            className={`identity-match-strip${isSearchResults ? " is-search-context" : ""}`}
            aria-labelledby="identity-match-heading"
          >
            <div>
              <p>정확한 탐색 항목</p>
              <h2 id="identity-match-heading">관련 항목</h2>
            </div>
            {identityMatches.map((match) => (
              <Link prefetch={false} href={match.href} key={match.href}>
                <span>{match.meta}</span><strong>{match.label}</strong>{!isSearchResults ? <ArrowRight weight="bold" /> : null}
              </Link>
            ))}
          </section>
        ) : null}

        {showLearningFilters ? (
          <section className="catalog-filter-controls catalog-primary-filters" data-filter-layout={seminarMode ? "seminar" : undefined} aria-label="주제와 학습 조건">
            {channel ? <CourseSearchField
              key={path}
              initialQuery={state.query}
              path={path}
              fieldRef={searchField}
              scopeLabel={searchScopeLabel}
              queryPlaceholder={seminarMode ? "프로그램·특강명 또는 발표자" : undefined}
              results
            /> : null}
            {showTopicPicker ? <label>
              <span>주제</span>
              <select name="subject" value={state.subject} onChange={(event) => navigate({ subject: event.target.value })}>
                <option value="">모든 주제</option>
                {state.subject && !availableTopics.has(state.subject as HomeCatalog["courses"][number]["subject"]) ? <option value={state.subject} disabled>{state.subject} (현재 범위에 없음)</option> : null}
                {catalog.subjects.filter((subject) => subject !== "전체" && availableTopics.has(subject)).map((subject) => (
                  <option value={subject} key={subject}>{subject}</option>
                ))}
              </select>
            </label> : null}
            {seminarMode ? <>
              {formatShortcuts.length < 2 || (state.format && !formatShortcuts.some((format) => format === state.format)) ?
                <CatalogFormatSelect state={state} facets={facets} navigate={navigate} /> : null}
              <CatalogUniversitySelect catalog={catalog} state={state} facets={facets} navigate={navigate} />
            </> : <>
              <CatalogDifficultySelect state={state} facets={facets} navigate={navigate} />
              {coverageControl}
            </>}
          </section>
        ) : null}

        <section className={stickyFilterSummary ? "catalog-toolbar has-filter-summary" : "catalog-toolbar"}
          data-saved-shortcut={showSavedShortcut || undefined} aria-label="강의 필터와 정렬">
          <div className="catalog-toolbar-context">
            <div className="catalog-toolbar-title">
              <div className="catalog-result-count" role="status" aria-live="polite">
                <strong>{seminarMode ? "세미나·특강" : "강의"} {resultCount}개</strong>
              </div>
              {showSavedShortcut ? (
                <Link className="journey-saved-link" href="/my-learning?tab=saved" prefetch={false}>저장 목록 보기</Link>
              ) : null}
            </div>
            {stickyFilterSummary ? (
              <p className="catalog-filter-summary"><span>적용 중:</span> {stickyFilterSummary}</p>
            ) : null}
          </div>
          <div className="catalog-toolbar-actions">
            <button
              ref={filterToggle}
              className="catalog-filter-toggle is-count-compact"
              type="button"
              onClick={() => setFiltersOpen((current) => !current)}
              aria-expanded={filtersOpen}
              aria-controls="catalog-filter-panel"
            >
              <FunnelSimple weight="regular" aria-hidden="true" /> {showLearningFilters ? "추가 필터" : "필터"} {extraFilters.length ? `· ${extraFilters.length}` : ""}
            </button>
            <label>
              <span className={isSearchResults ? "sr-only" : undefined}>정렬</span>
              <select name="sort" value={state.sort} disabled={sortUnavailable} aria-describedby={sortHelp ? "catalog-sort-help" : undefined}
                onChange={(event) => navigate({ sort: event.target.value as CatalogQueryState["sort"] })}>
                <option value="best-match">
                  {state.query ? "가장 관련 있는 순" : "추천 순"}
                </option>
                <option value="recently-added">최근 추가·업데이트순</option>
                <option value="source-recent">원본 최신 공개순</option>
                {state.sort === "recently-verified" ? <option value="recently-verified">최근 검수 순</option> : null}
                <option value="title">제목 순</option>
              </select>
            </label>
          </div>
        </section>
        {sortHelp ? <p id="catalog-sort-help" className="catalog-note">{sortHelp}</p> : null}

        {extraFilters.length ? (
          <div className="active-filter-row" role="group" aria-label="적용된 필터">
            {extraFilters.map((filter) => (
              <button
                className="active-filter-chip"
                type="button"
                onClick={() => removeFilters(filter.clear)}
                aria-label={`${filter.label} 필터 제거`}
                key={filter.key}
              >
                <span>{filter.label}</span><X weight="bold" />
              </button>
            ))}
            <button type="button" onClick={clearFilters}>필터 모두 지우기</button>
          </div>
        ) : null}

        {filtersOpen ? (
          <section id="catalog-filter-panel" className="catalog-compact-filters is-count-compact" aria-label="결과 좁히기">
            <CatalogFilterControls mode={mode} catalog={catalog} state={state} facets={facets} navigate={navigate} showLearningFilters={showLearningFilters} seminarCoverage={seminarMode ? coverageControl : undefined} compact />
            <p className="catalog-facet-help"><ShieldCheck weight="fill" aria-hidden="true" /> 대학 공식 출처만 표시합니다. <span id="catalog-completeness-help">원본 완결성은 공식 과정의 완결 여부이며, 여기서 학습 가능한 회차 수와는 다를 수 있습니다.</span></p>
          </section>
        ) : null}

        <div className="catalog-layout is-count-compact">
          <div>
            {courses.length ? (
              <div className={`catalog-result-grid${courses.length <= 5 ? " is-sparse" : ""}`}>
                {courses.map((course, index) => (
                  <CatalogCourseCard
                    course={course}
                    href={buildCourseDetailHref(
                      course.id,
                      withCourseReturnAnchor(entryContext, course.id, "results"),
                    )}
                    saved={savedIds.has(course.id)}
                    onToggleSaved={toggleSaved}
                    placementId="results"
                    eager={index < 3}
                    saveReady={saveReady}
                    key={course.id}
                  />
                ))}
              </div>
            ) : emptyChannel ? (
              <section className="catalog-empty-state">
                <h2>{seminarMode ? "세미나·특강을 준비하고 있습니다" : "강의를 준비하고 있습니다"}</h2>
                <p>현재 이 목록에서 바로 들을 수 있는 {seminarMode ? "프로그램" : "강의"}가 없습니다.</p>
                <Link prefetch={false} href="/search">전체 강의 검색</Link>
              </section>
            ) : (
              <section className="catalog-empty-state">
                <MagnifyingGlass aria-hidden="true" />
                <h2>{canRemoveCoverage ? `${choiceLabel || "현재 조건"}에 맞는 전편 연결 강의가 없습니다` : broaderSearchCount ? "이 범위에는 일치하는 강의가 없습니다" : state.query ? "검색어와 일치하는 강의가 없습니다" : "조건에 맞는 강의가 없습니다"}</h2>
                <p>{canRemoveCoverage ? "전편 조건을 해제하면 현재 주제와 난이도를 유지하면서 일부 회차가 연결된 강의도 볼 수 있습니다." : broaderSearchCount
                  ? `${isSearchResults ? "현재 검색 조건" : searchScopeLabel}에서는 찾지 못했지만, 전체 공개강의에는 같은 검색어와 일치하는 콘텐츠가 있습니다.`
                  : state.query && activeFilters.length ? "검색어와 선택한 조건에 맞는 강의를 찾지 못했습니다. 검색어를 바꾸거나 조건을 넓혀보세요." : state.query ? "다른 검색어로 찾아보거나 전공·대학별 강의를 살펴보세요." : "선택한 조건에 맞는 강의가 없습니다. 조건을 하나씩 넓혀보세요."}</p>
                <div className="catalog-empty-actions">
                  {canRemoveCoverage ? <button type="button" onClick={removeCoverage}>전편만 해제</button> : null}
                  {broaderSearchCount ? (
                    <Link prefetch={false} href={buildSearchQueryHref("", state.query)} className="catalog-broader-search">
                      전체에서 찾기 <span>{broaderSearchCount}개</span><ArrowRight aria-hidden="true" />
                    </Link>
                  ) : null}
                  {state.query ? (
                    <button className={broaderSearchCount ? "is-secondary" : undefined} type="button" onClick={editSearch}>검색어 수정</button>
                  ) : lastActiveFilter && !canRemoveCoverage ? (
                    <button type="button" onClick={() => removeFilters(lastActiveFilter.clear)}>
                      {lastActiveFilter.label} 제거
                    </button>
                  ) : null}
                  {state.query && lastActiveFilter && lastActiveFilter.key !== "coverage" ? <button className="is-secondary" type="button" onClick={() => removeFilters(lastActiveFilter.clear)}>{lastActiveFilter.label} 제거</button> : null}
                  {activeFilters.length > 1 ? (
                    <button className="is-secondary" type="button" onClick={clearFilters}>모든 필터 지우기</button>
                  ) : !activeFilters.length && !broaderSearchCount ? (
                    <Link prefetch={false} className={state.query ? "is-secondary" : undefined} href={ALL_COURSES_HREF}>전체 강의 보기</Link>
                  ) : null}
                </div>
              </section>
            )}
          </div>
        </div>
          </main>
          {returnNotice && !notice ? (
            <span className={returnNotice === "missing" ? "toast" : "sr-only"} role="status" aria-live="polite">
              {returnNotice === "missing" ? "이전에 보던 강의가 현재 결과에 없어 목록으로 돌아왔습니다." : "이전에 보던 강의 위치로 돌아왔습니다."}
            </span>
          ) : null}
          {saveNotice}
        </>
    </DiscoveryShell>
  );
}
