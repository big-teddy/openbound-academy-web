import type {
  AcademicStage,
  CatalogChangeEvent,
  CatalogFormat,
  CompletenessStatus,
  Course,
  NormalizedCourseLevel,
  Subject,
  UniversitySummary,
} from "@/data/catalog";
import { getCourseSearchTitles, getCourseTitle } from "./course-localization.ts";
import { getCourseCoverage, getFullCourseRecordings, hasStudyRecording } from "./course-coverage.ts";
import { getCourseStudyFacts, isRegularStudyCourse } from "./course-study-facts.ts";
import { isCurrentCatalogChange, readDatedEventStamp } from "./catalog-change-evidence.ts";

export type PublishedSubject = Exclude<Subject, "전체">;

export const ALL_COURSES_HREF = "/browse?view=all";
export const ACADEMIC_COURSE_COLLECTION_FORMATS = "course,lecture_series";
export const RECENTLY_VERIFIED_COURSES_HREF =
  `${ALL_COURSES_HREF}&sort=recently-verified`;

/** URL-serializable, validated union of one or more learning levels. */
export type CatalogLevelFilter =
  | ""
  | NormalizedCourseLevel
  | `${NormalizedCourseLevel},${string}`;
export type CatalogFormatFilter = "" | CatalogFormat | `${CatalogFormat},${string}`;
export type CatalogSort = "best-match" | "recently-added" | "source-recent" | "recently-verified" | "title";

export type CatalogQueryState = {
  view: "" | "all";
  query: string;
  subject: string;
  university: string;
  stage: "" | Extract<AcademicStage, "undergraduate" | "graduate">;
  format: CatalogFormatFilter;
  level: CatalogLevelFilter;
  completeness: "" | CompletenessStatus;
  coverage: "" | "full";
  sort: CatalogSort;
};

type SearchParams = Record<string, string | string[] | undefined>;

function readParam(value: string | string[] | undefined) {
  return typeof value === "string" ? value : "";
}

export function buildCatalogScopeHref(
  path: string,
  params: Record<string, string | undefined>,
) {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value) query.set(key, value);
  }
  const search = query.toString();
  return search ? `${path}?${search}` : path;
}

export function getAcademicCollectionHref(
  stage: Extract<AcademicStage, "undergraduate" | "graduate">,
  collection: "primary" | "next-level" | "events",
) {
  if (collection === "events") {
    return buildCatalogScopeHref("/seminars", { view: "all", stage });
  }
  return buildCatalogScopeHref(`/${stage}`, {
    view: "all",
    format: ACADEMIC_COURSE_COLLECTION_FORMATS,
    ...(collection === "primary"
      ? { level: stage === "undergraduate" ? "introductory" : "advanced,mixed" }
      : stage === "undergraduate"
        ? { level: "intermediate,advanced" }
        : { completeness: "complete" }),
  });
}

/** Prefer a course the learner can follow from start to finish, without
 * advertising an empty view when this catalog has no fully linked option. */
export function getHomeStarterEntry(courses: readonly Course[]) {
  const introductory = courses.filter((course) =>
    course.academicStage === "undergraduate" &&
    course.normalizedLevel === "introductory" &&
    isRegularStudyCourse(course) && hasStudyRecording(course));
  if (introductory.some(hasFullCatalogPlayback)) {
    return {
      kind: "full" as const,
      href: buildCatalogScopeHref("/undergraduate", {
        view: "all", format: ACADEMIC_COURSE_COLLECTION_FORMATS, level: "introductory", coverage: "full",
      }),
    };
  }
  return introductory.length > 0
    ? { kind: "introductory" as const, href: getAcademicCollectionHref("undergraduate", "primary") }
    : { kind: "search" as const, href: "/search" };
}

export function readCatalogQueryState(params: SearchParams): CatalogQueryState {
  const view = readParam(params.view);
  const sort = readParam(params.sort);
  const stage = readParam(params.stage);
  const format = readParam(params.format);
  const level = readParam(params.level);
  const completeness = readParam(params.completeness);
  return {
    view: view === "all" ? "all" : "",
    query: readParam(params.q).slice(0, 160),
    subject: readParam(params.subject),
    university: readParam(params.university),
    stage:
      stage === "undergraduate" || stage === "graduate"
        ? stage
        : "",
    format: normalizeCatalogFormatFilter(format),
    level: normalizeCatalogLevelFilter(level),
    completeness: isCompletenessStatus(completeness) ? completeness : "",
    coverage: readParam(params.coverage) === "full" ? "full" : "",
    sort: sort === "recently-added" || sort === "source-recent" || sort === "recently-verified" || sort === "title"
      ? sort : "best-match",
  };
}

/** Change-event dates are evidence, not the age of a course or a verification date. */
export function sortCatalogCourses(
  courses: readonly Course[],
  { sort, query }: Pick<CatalogQueryState, "sort" | "query">,
  changeEvents: readonly CatalogChangeEvent[],
) {
  if (sort === "title") return courses.toSorted((a, b) => getCourseTitle(a).localeCompare(getCourseTitle(b), "ko"));
  if (sort === "recently-verified") return courses.toSorted((a, b) => b.lastVerified.localeCompare(a.lastVerified));
  if (sort === "best-match") {
    const scores = new Map(courses.map((course) => [course.id, scoreCourseForQuery(course, query)]));
    return courses.toSorted((a, b) => (scores.get(b.id) ?? 0) - (scores.get(a.id) ?? 0));
  }

  const coursesById = new Map(courses.map((course) => [course.id, course]));
  const timestamps = new Map<string, number>();
  for (const event of changeEvents) {
    const course = coursesById.get(event.courseId);
    if (!course || !isCurrentCatalogChange(course, event)) continue;
    const stamp = readDatedEventStamp(sort === "source-recent" ? event.sourcePublishedAt : event.occurredAt);
    if (stamp !== null && stamp > (timestamps.get(course.id) ?? -Infinity)) timestamps.set(course.id, stamp);
  }
  return courses.toSorted((a, b) => {
    const first = timestamps.get(a.id);
    const second = timestamps.get(b.id);
    if (first === undefined) return second === undefined ? 0 : 1;
    if (second === undefined) return -1;
    return second - first;
  });
}

export function getCatalogFormatLabel(format: CatalogFormat) {
  const labels: Record<CatalogFormat, string> = {
    course: "정규 강의",
    lecture_series: "강의 시리즈",
    seminar_series: "세미나 시리즈",
    special_lecture: "특별강연",
    workshop: "워크숍",
    conference: "콘퍼런스",
  };
  return labels[format];
}

const academicEventFormats = new Set<CatalogFormat>([
  "seminar_series",
  "special_lecture",
  "workshop",
  "conference",
]);

/** Unambiguous event formats only; content placement must use isAcademicEvent. */
export function isAcademicEventFormat(format: CatalogFormat) {
  return academicEventFormats.has(format);
}

/**
 * Format describes the container, not its purpose. Only reviewed public
 * programs enter the event channel when the format is ambiguous. Missing or
 * unknown context stays searchable but must never manufacture a seminar.
 * Degree stage is independent: a graduate seminar is still an event.
 */
export function isAcademicEvent(
  course: Pick<Course, "catalogFormat" | "lectureSeriesContext">,
) {
  return isAcademicEventFormat(course.catalogFormat) ||
    (course.catalogFormat === "lecture_series" &&
      course.lectureSeriesContext === "public-program");
}

/** A directory reached from a degree tab counts its courses, just like the
 * tab itself. The all-stage directory also includes public programs. */
export function matchesDirectoryStage(course: Course, stage: CatalogQueryState["stage"]) {
  return !stage || (course.academicStage === stage && !isAcademicEvent(course) && hasStudyRecording(course));
}

function isCatalogFormat(value: string): value is CatalogFormat {
  return [
    "course",
    "lecture_series",
    "seminar_series",
    "special_lecture",
    "workshop",
    "conference",
  ].includes(value);
}

export function normalizeCatalogFormatFilter(value: string): CatalogFormatFilter {
  if (!value) return "";
  const values = value.split(",").map((format) => format.trim());
  if (values.length > 6 || !values.every(isCatalogFormat)) return "";
  return Array.from(new Set(values)).join(",") as CatalogFormatFilter;
}

export function getCatalogFormatFilterLabel(value: CatalogFormatFilter) {
  return normalizeCatalogFormatFilter(value).split(",").filter(isCatalogFormat)
    .map(getCatalogFormatLabel).join(" · ");
}

function isNormalizedCourseLevel(value: string): value is NormalizedCourseLevel {
  return [
    "introductory",
    "intermediate",
    "advanced",
    "mixed",
    "unknown",
  ].includes(value);
}

export function normalizeCatalogLevelFilter(value: string): CatalogLevelFilter {
  if (!value) return "";
  const values = value.split(",").map((level) => level.trim());
  // An invalid member invalidates the scope, rather than silently narrowing it.
  if (values.length > 5 || !values.every(isNormalizedCourseLevel)) return "";
  const levels = Array.from(new Set(values));
  return levels.join(",") as CatalogLevelFilter;
}

export function getCatalogLevelFilterLabel(value: CatalogLevelFilter) {
  const normalized = normalizeCatalogLevelFilter(value);
  return normalized.split(",").filter(isNormalizedCourseLevel)
    .map(getNormalizedLevelLabel).join(" · ");
}

export function courseMatchesLevelFilter(course: Course, value: CatalogLevelFilter) {
  return !value || value.split(",").includes(course.normalizedLevel);
}

export function hasCatalogComparisonCriteria(state: CatalogQueryState) {
  return Boolean(
    state.view === "all" || state.query || state.subject || state.university ||
    state.stage || state.format || state.level || state.completeness || state.coverage ||
    state.sort !== "best-match",
  );
}

export type CatalogSearchPath =
  | "/search" | "/browse" | "/seminars" | "/undergraduate" | "/graduate" | "/new"
  | `/subjects/${string}` | `/universities/${string}`;

/** Query edits retain the destination and all existing scope criteria. */
export function buildSearchQueryHref(
  search: string,
  query: string,
  path: CatalogSearchPath = "/search",
) {
  const params = new URLSearchParams(search);
  const term = query.trim().slice(0, 160);
  if (term) params.set("q", term);
  else params.delete("q");
  const next = params.toString();
  return next ? `${path}?${next}` : path;
}

export type CatalogFacet = "subject" | "university" | "stage" | "format" | "level" | "completeness";

/** The detail badge and this filter use the same required-recording contract. */
export function hasFullCatalogPlayback(course: Course) {
  return getFullCourseRecordings(course) !== null;
}

export function courseMatchesCatalogState(
  course: Course,
  state: CatalogQueryState,
  omitFacet?: CatalogFacet,
) {
  if (omitFacet !== "subject" && state.subject && course.subject !== state.subject) return false;
  if (omitFacet !== "university" && state.university && course.university !== state.university) return false;
  if (omitFacet !== "stage" && state.stage && course.academicStage !== state.stage) return false;
  if (omitFacet !== "format" && state.format && !state.format.split(",").includes(course.catalogFormat)) return false;
  if (omitFacet !== "level" && !courseMatchesLevelFilter(course, state.level)) return false;
  if (omitFacet !== "completeness" && state.completeness && course.completenessStatus !== state.completeness) return false;
  if (state.coverage === "full" && !hasFullCatalogPlayback(course)) return false;
  return courseMatchesQuery(course, state.query);
}

/**
 * Each facet keeps the other criteria but omits itself, so available choices can
 * broaden that dimension. Callers pass their fixed degree/event route scope.
 */
export function getCatalogFacetOptions(
  courses: Course[],
  state: CatalogQueryState,
) {
  const queryMatches = courses.filter((course) => courseMatchesQuery(course, state.query));
  const facetState = { ...state, query: "" };
  const values = <T>(facet: CatalogFacet, read: (course: Course) => T) =>
    Array.from(new Set(queryMatches.filter((course) => courseMatchesCatalogState(course, facetState, facet)).map(read)));
  return {
    universities: values("university", (course) => course.university),
    subjects: values("subject", (course) => course.subject),
    formats: values("format", (course) => course.catalogFormat).toSorted(),
    levels: values("level", (course) => course.normalizedLevel).toSorted(),
    completeness: values("completeness", (course) => course.completenessStatus).toSorted(),
  };
}

function isCompletenessStatus(value: string): value is CompletenessStatus {
  return ["complete", "representative", "partial", "unknown"].includes(value);
}

export function getAcademicStageLabel(stage: AcademicStage) {
  const labels: Record<AcademicStage, string> = {
    undergraduate: "학부과정",
    graduate: "대학원과정",
    professional: "전문과정",
    public: "일반 공개",
    unknown: "학사 단계 미표기",
  };
  return labels[stage];
}

export function getNormalizedLevelLabel(level: NormalizedCourseLevel) {
  const labels: Record<NormalizedCourseLevel, string> = {
    introductory: "입문",
    intermediate: "중급",
    advanced: "고급",
    mixed: "혼합 수준",
    unknown: "난이도 미표기",
  };
  return labels[level];
}

export function getCompletenessStatusLabel(status: CompletenessStatus) {
  const labels: Record<CompletenessStatus, string> = {
    complete: "원본 완결",
    representative: "원본 대표 구성",
    partial: "원본 일부 공개",
    unknown: "원본 편성 확인 중",
  };
  return labels[status];
}

export function getCourseEditionLabel(edition: string) {
  const normalized = edition.trim();
  if (!normalized || normalized.toLocaleLowerCase("en") === "edition date not listed") {
    return "강의 시기 미표기";
  }

  return normalized
    .replace(/\bSpring (\d{4})\b/g, "$1 봄학기")
    .replace(/\bSummer (\d{4})\b/g, "$1 여름학기")
    .replace(/\bFall (\d{4})\b/g, "$1 가을학기")
    .replace(/\bWinter (\d{4})\b/g, "$1 겨울학기")
    .replace(/\bMichaelmas (\d{4})\b/g, "$1 가을학기")
    .replace(/\bvideo recorded\b/gi, "영상 녹화");
}

/** Era of the original course, not the date this catalog added it. */
export function getCourseCardEditionLabel(course: Course) {
  const [edition, recording] = course.edition.split("·").map((part) => part.trim());
  const years = edition.match(/\b(?:19|20)\d{2}\b/g) ?? [];
  const recordingYear = recording?.match(/video recorded\s+\w+\s+((?:19|20)\d{2})/i)?.[1];
  const editionNoun = course.catalogFormat === "course"
    ? "과정" : isAcademicEvent(course) ? "프로그램" : "강의";
  return years.length === 1
    ? `${years[0]} ${editionNoun}${recordingYear ? ` · ${recordingYear} 촬영` : ""}`
    : getCourseEditionLabel(course.edition);
}

/** Compact discovery context; never substitutes verification or ingestion dates. */
export function getCourseCardMeta(course: Course) {
  const { studyRecordingCount: recordingLinkCount, sourceCount, sourceCountUnit, sourceCountLabel } = getCourseCoverage(course);
  const study = getCourseStudyFacts(course);
  const coverageLabel = study.reviewCount ? "본강 여부 확인 필요"
    : course.releaseStatus === "ongoing" ? study.coverageLabel
    : course.segmentReview && study.isFullyLinked ? `분할 영상 ${recordingLinkCount}편 전체`
    : (study.introductionOnly
    ? "소개 영상만 연결"
    : sourceCountUnit === "item"
      ? `${recordingLinkCount}강 연결 · 원본 ${sourceCountLabel}`
      : study.isFullyLinked
        ? `${course.lessons}강 전체`
        : recordingLinkCount === sourceCount ? `영상 ${recordingLinkCount}편 연결`
          : `${recordingLinkCount}/${sourceCount}강 연결`);
  return `${getCourseCardEditionLabel(course)} · ${coverageLabel}`;
}

export const subjectDirectory = [
  {
    name: "컴퓨터과학",
    slug: "computer-science",
    description: "계산, 알고리즘, 시스템과 지능을 연구하는 학문",
    subfields: ["프로그래밍", "알고리즘", "인공지능", "시스템"],
  },
  {
    name: "수학",
    slug: "mathematics",
    description: "패턴과 구조를 논리적으로 설명하는 학문",
    subfields: ["미적분", "선형대수", "확률", "이산수학"],
  },
  {
    name: "물리학",
    slug: "physics",
    description: "자연을 지배하는 원리와 현상을 탐구하는 학문",
    subfields: ["역학", "전자기학", "양자물리", "천체물리"],
  },
  {
    name: "심리학",
    slug: "psychology",
    description: "마음과 행동을 관찰하고 설명하는 학문",
    subfields: ["인지", "발달", "사회심리", "신경과학"],
  },
  {
    name: "철학",
    slug: "philosophy",
    description: "지식, 존재와 좋은 삶의 근거를 묻는 학문",
    subfields: ["인식론", "윤리학", "마음철학", "논리학"],
  },
  {
    name: "경영학",
    slug: "business",
    description: "조직, 시장과 사회를 이끄는 의사결정과 리더십을 연구하는 학문",
    subfields: ["리더십", "조직행동", "전략", "사회혁신"],
  },
  {
    name: "경제학",
    slug: "economics",
    description: "선택, 시장과 제도의 작동 방식을 연구하는 학문",
    subfields: ["미시경제", "거시경제", "금융", "정치경제"],
  },
  {
    name: "건축·디자인",
    slug: "architecture-design",
    description: "공간, 도시와 시각 문화를 사회·환경·기술의 관점에서 설계하는 학문",
    subfields: ["건축", "도시", "조경", "디자인 문화"],
  },
  {
    name: "데이터과학",
    slug: "data-science",
    description: "데이터를 수집하고 분석해 복잡한 현상에서 의미를 찾는 학문",
    subfields: ["데이터 분석", "멀티모달", "시각화", "디지털 인문학"],
  },
  {
    name: "환경·정책",
    slug: "environment-policy",
    description: "환경 문제를 과학, 법과 공공 정책의 관점에서 탐구하는 분야",
    subfields: ["환경법", "환경정치", "환경보건", "공공 정책"],
  },
] as const satisfies ReadonlyArray<{
  name: PublishedSubject;
  slug: string;
  description: string;
  subfields: readonly string[];
}>;

const universitySlugs = {
  MIT: "mit",
  Yale: "yale",
  Stanford: "stanford",
  Oxford: "oxford",
  Harvard: "harvard",
  Cambridge: "cambridge",
  "UC Berkeley": "uc-berkeley",
} as const;

export function getSubjectEntryBySlug(slug: string) {
  return subjectDirectory.find((entry) => entry.slug === slug);
}

export function getSubjectEntryByName(name: string) {
  return subjectDirectory.find((entry) => entry.name === name);
}

export function getUniversitySlug(shortName: string) {
  return universitySlugs[shortName as keyof typeof universitySlugs] ??
    normalizeSearchValue(shortName).replace(/\s+/g, "-");
}

export function getUniversityBySlug(
  universities: UniversitySummary[],
  slug: string,
) {
  return universities.find(
    (university) => getUniversitySlug(university.shortName) === slug,
  );
}

export function normalizeSearchValue(value: string) {
  return value.normalize("NFKC").trim().toLocaleLowerCase("ko");
}

// Search vocabulary belongs to the institution, not its individual programs.
// Exact canonical keys prevent one school's aliases leaking into another.
const universitySearchAliases = new Map<string, readonly string[]>([
  ["mit", ["Massachusetts Institute of Technology", "매사추세츠공과대학교", "매사추세츠 공과대학교", "매사추세츠 공대"]],
  ["yale", ["예일", "예일대학교", "예일 대학교"]],
  ["stanford", ["스탠퍼드", "스탠퍼드대학교", "스탠퍼드 대학교", "스탠포드", "스탠포드대학교", "스탠포드 대학교"]],
  ["oxford", ["옥스퍼드", "옥스퍼드대학교", "옥스퍼드 대학교"]],
  ["harvard", ["하버드", "하버드대학교", "하버드 대학교"]],
  ["cambridge", ["케임브리지", "케임브리지대학교", "케임브리지 대학교", "캠브리지", "캠브리지대학교", "캠브리지 대학교"]],
  ["uc berkeley", ["버클리", "UC 버클리", "UC버클리", "캘리포니아대학교 버클리", "캘리포니아 대학교 버클리"]],
]);

function getUniversitySearchAliases(shortName: string) {
  return universitySearchAliases.get(normalizeSearchValue(shortName)) ?? [];
}

export function getUniversitySearchText(
  university: Pick<UniversitySummary, "shortName" | "name" | "source">,
) {
  return [
    university.shortName,
    university.name,
    university.source,
    ...getUniversitySearchAliases(university.shortName),
  ].join(" ");
}

export function universityMatchesQuery(
  university: Pick<UniversitySummary, "shortName" | "name" | "source">,
  query: string,
) {
  const normalized = normalizeSearchValue(query);
  if (!normalized) return true;
  const haystack = normalizeSearchValue(getUniversitySearchText(university));
  return normalized.split(/\s+/u).every((token) => haystack.includes(token));
}

/**
 * Reviewed equivalents, not broader/related subjects. The private markers keep
 * multiword concepts conjunctive as a unit ("machine" in one field plus
 * "learning" in another must not manufacture machine learning). Latin words
 * and abbreviations require full Unicode word boundaries: HTML is not ML,
 * financial is not AI. Korean endings remain searchable without stemming.
 */
const topicSearchVocabulary = [
  {
    marker: "\uE0000\uE001",
    pattern: /(?<![\p{L}\p{N}_])(?:machine[\s\p{Pd}]+learning|ml)(?![\p{L}\p{N}_])|머신\s*러닝|기계\s*학습/gu,
  },
  {
    marker: "\uE0001\uE001",
    pattern: /(?<![\p{L}\p{N}_])linear[\s\p{Pd}]+algebra(?![\p{L}\p{N}_])|선형\s*대수학?/gu,
  },
  {
    marker: "\uE0002\uE001",
    pattern: /(?<![\p{L}\p{N}_])data[\s\p{Pd}]+analysis(?![\p{L}\p{N}_])|데이터\s*분석/gu,
  },
  {
    marker: "\uE0003\uE001",
    pattern: /(?<![\p{L}\p{N}_])(?:artificial[\s\p{Pd}]+intelligence|ai)(?![\p{L}\p{N}_])|인공\s*지능/gu,
  },
] as const;

function normalizeTopicSearchValue(
  value: string,
  replaceConcept?: (marker: string, literal: string) => string,
) {
  let normalized = normalizeSearchValue(value);
  for (const { marker, pattern } of topicSearchVocabulary) {
    normalized = normalized.replace(pattern, (literal) => replaceConcept?.(marker, literal) ?? marker);
  }
  return normalized;
}

function getCourseQueryTerms(query: string) {
  const concepts: Array<{ placeholder: string; marker: string; literal: string }> = [];
  const tokenized = normalizeTopicSearchValue(query, (marker, literal) => {
    const placeholder = `\uE002${concepts.length}\uE003`;
    concepts.push({ placeholder, marker, literal });
    return placeholder;
  });
  return tokenized.split(/\s+/u).map((token) => {
    const value = concepts.reduce((term, concept) => term.replaceAll(concept.placeholder, concept.marker), token);
    const literal = concepts.reduce((term, concept) => term.replaceAll(concept.placeholder, concept.literal), token);
    const hasConcept = value !== token;
    const escapedLiteral = literal.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/gu, "\\s+");
    return {
      value,
      literal,
      // Only the actual typed spelling can match an identity field. A source
      // named "ML" must not become a machine-learning course for Korean input.
      literalIdentity: hasConcept
        ? new RegExp(`(?<![\\p{L}\\p{N}_])${escapedLiteral}(?![\\p{L}\\p{N}_])`, "u")
        : undefined,
      codeAlias: hasConcept && /^(?:ai|ml)$/u.test(literal) ? literal : undefined,
    };
  });
}

function matchesLiteralCodeAlias(code: string, alias: string) {
  return code.startsWith(alias) && !/^\p{L}/u.test(code.slice(alias.length));
}

function isExactCourseCode(code: string, query: string) {
  if (!code || !query) return false;
  if (code === query) return true;
  // `CS 229` and `CS229` are common ways of typing the same exact code.
  // Do not remove delimiters in codes such as MIT's `6.1200J`.
  const spaced = /^[a-z]{1,8}\s*\d{2,5}[a-z]?$/u;
  return spaced.test(code) && spaced.test(query) && code.replace(/\s+/gu, "") === query.replace(/\s+/gu, "");
}

function queryContainsWholeCode(code: string, words: string[]) {
  return words.some((word, i) => isExactCourseCode(code, word)
    || (i + 1 < words.length && isExactCourseCode(code, word + " " + words[i + 1])));
}

// Accept an unspaced rendering of a complete Korean title, not fragments
// assembled from a title, a lesson, or unrelated metadata.
function compactKoreanTitles(titles: readonly string[]) {
  return titles.map(normalizeSearchValue)
    .filter((title) => /^[가-힣]+(?:\s+[가-힣]+)+$/u.test(title))
    .map((title) => title.replace(/\s+/gu, ""));
}

export function courseMatchesQuery(
  course: Course,
  query: string,
  additionalFields: readonly string[] = [],
) {
  const literalQuery = normalizeSearchValue(query);
  if (!literalQuery) return true;
  // A literal course code keeps its identity even if it is also a topic alias.
  const code = normalizeSearchValue(course.courseCode);
  if (isExactCourseCode(code, literalQuery)) return true;
  const terms = getCourseQueryTerms(query);
  const titles = getCourseSearchTitles(course);
  const compactTitles = compactKoreanTitles(titles);
  const identityFields = [
    course.courseCode, course.university, course.universityOfficialName ?? "", ...getUniversitySearchAliases(course.university),
    course.source, ...course.instructors,
  ].map(normalizeSearchValue);

  const haystack = normalizeSearchValue(
    [
      // Normalize each topical field separately, never across field boundaries.
      ...[...titles, course.subject, course.description, ...additionalFields]
        .flatMap((field) => [field, normalizeTopicSearchValue(field)]),
      ...identityFields,
      getCatalogFormatLabel(course.catalogFormat),
      getAcademicStageLabel(course.academicStage),
      getNormalizedLevelLabel(course.normalizedLevel),
      getCompletenessStatusLabel(course.completenessStatus),
    ].join(" "),
  );
  // Learners naturally combine university, topic, instructor and course code.
  // Keep tokens conjunctive, but allow them to occur in different fields.
  return terms.every((term) => haystack.includes(term.value)
    || isExactCourseCode(code, term.value)
    || compactTitles.includes(term.literal)
    || (term.literalIdentity && identityFields.some((field) => term.literalIdentity?.test(field)))
    || (term.codeAlias && matchesLiteralCodeAlias(code, term.codeAlias)));
}

export function scoreCourseForQuery(course: Course, query: string) {
  const literalQuery = normalizeSearchValue(query);
  if (!literalQuery) return 0;

  const code = normalizeSearchValue(course.courseCode);
  if (isExactCourseCode(code, literalQuery)) return 100;
  if (!courseMatchesQuery(course, query)) return 0;

  const normalized = normalizeTopicSearchValue(query);
  const searchTitles = getCourseSearchTitles(course);
  const titles = searchTitles
    .flatMap((title) => [normalizeSearchValue(title), normalizeTopicSearchValue(title)]);
  const compactTitles = compactKoreanTitles(searchTitles);
  if (titles.includes(normalized) || compactTitles.includes(literalQuery)) return 90;
  if (queryContainsWholeCode(code, literalQuery.split(/\s+/u))) return 85;
  if (/^(?:ai|ml)$/u.test(literalQuery)
    ? matchesLiteralCodeAlias(code, literalQuery)
    : code.startsWith(literalQuery)) return 70;
  if (titles.some((title) => title.startsWith(normalized))) return 60;
  if (titles.some((title) => title.includes(normalized))) return 55;
  if (normalizeSearchValue(course.subject) === normalized) return 50;
  if (normalizeSearchValue(course.university) === normalized) return 45;
  const tokens = normalized.split(/\s+/u);
  const normalizedCompactTitles = compactTitles.map((title) => normalizeTopicSearchValue(title));
  const titleTokens = tokens.filter((token) => titles.some((title) => title.includes(token)) || normalizedCompactTitles.includes(token));
  const phrase = titleTokens.join(" ");
  const phraseBonus = titleTokens.length > 1 && titles.some((title) => title.includes(phrase)) ? 12 : 0;
  return 10 + titleTokens.length * 4 + phraseBonus;
}

export function isCompleteCourse(course: Course) {
  return !course.releaseStatus && course.completenessStatus === "complete";
}
