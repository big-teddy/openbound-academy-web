import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";
import { getLocalQaCatalog } from "../src/data/local-qa-catalog.ts";
import { firstSixOxfordRows, oxford2018Id } from "./fixtures/oxford-2018-inventory.mjs";
import { getLocalHomeCatalog } from "../src/data/catalog.ts";
import * as catalogNavigation from "../src/data/catalog-navigation.ts";
import * as courseLocalization from "../src/data/course-localization.ts";
import * as catalogCollections from "../src/data/catalog-collections.ts";
import * as courseEntryContext from "../src/data/course-entry-context.ts";
import * as homeSpotlight from "../src/data/home-spotlight.ts";
import * as courseCoverage from "../src/data/course-coverage.ts";
import * as courseStudyFacts from "../src/data/course-study-facts.ts";
import * as newContent from "../src/data/new-content.ts";
import {
  buildSearchQueryHref,
  courseMatchesCatalogState,
  courseMatchesQuery,
  getAcademicCollectionHref,
  getCatalogFacetOptions,
  getCatalogFormatFilterLabel,
  getCatalogLevelFilterLabel,
  getHomeStarterEntry,
  hasCatalogComparisonCriteria,
  isAcademicEvent,
  isAcademicEventFormat,
  readCatalogQueryState,
  scoreCourseForQuery,
} from "../src/data/catalog-navigation.ts";
import { buildCatalogReturnPath } from "../src/data/course-entry-context.ts";
import { prefersReducedMotion, shouldReduceMotion } from "../src/lib/motion-preferences.ts";

const catalog = getLocalHomeCatalog();
const stateFromHref = (href) => readCatalogQueryState(Object.fromEntries(new URL(href, "https://openbound.test").searchParams));
const results = (state, candidates = catalog.courses) => candidates.filter((course) => courseMatchesCatalogState(course, state));

test("channel study choice places a real first lecture before introductions without dropping any course", () => {
  const byId = (id) => catalog.courses.find((course) => course.id === id);
  const complete = byId("oxford-general-philosophy");
  const noPrerequisites = byId("yale-psyc-110");
  const withPrerequisites = byId("mit-18-06");
  const introduction = byId("mit-8-01sc");
  const unlinked = { ...noPrerequisites, id: "unlinked", syllabus: [] };
  const advanced = { ...withPrerequisites, id: "advanced", normalizedLevel: "advanced" };
  const sameFit = { ...complete, id: "same-fit" };
  const original = [unlinked, introduction, advanced, withPrerequisites, noPrerequisites, sameFit, complete];
  assert.deepEqual(catalogCollections.orderUndergraduateChoices(original), [
    sameFit, complete, noPrerequisites, withPrerequisites, advanced, introduction, unlinked,
  ]);
  assert.equal(original[0], unlinked);
  assert.equal(original.at(-1), complete);
});

test("compound queries AND university, subject, English title, Korean topic and instructor tokens", () => {
  for (const query of ["MIT 선형대수", "MIT Linear Algebra", "MIT Gilbert Strang", "  ＭＩＴ  linear   algebra  ", "선형대수 MIT"]) {
    assert.deepEqual(catalog.courses.filter((course) => courseMatchesQuery(course, query)).map((course) => course.id), ["mit-18-06"], query);
  }
  assert.ok(results(readCatalogQueryState({ q: "MIT 컴퓨터과학" })).every((course) => course.university === "MIT" && course.subject === "컴퓨터과학"));
  assert.equal(results(readCatalogQueryState({ q: "MIT Yale 선형대수" })).length, 0);
});

test("exact titles and title phrases outrank incidental metadata without weakening AND semantics", () => {
  const algebra = catalog.courses.find((course) => course.id === "mit-18-06");
  const incidental = { ...algebra, id: "incidental", title: "Another subject", description: "An introduction to linear algebra" };
  const scrambled = { ...algebra, id: "scrambled", title: "Algebra and Linear Methods" };
  assert.equal(scoreCourseForQuery(algebra, "18.06"), 100);
  assert.equal(scoreCourseForQuery(algebra, "Linear Algebra"), 90);
  assert.ok(scoreCourseForQuery(algebra, "MIT Linear Algebra") > scoreCourseForQuery(incidental, "MIT Linear Algebra"));
  assert.ok(scoreCourseForQuery(algebra, "MIT Linear Algebra") > scoreCourseForQuery(scrambled, "MIT Linear Algebra"));
  assert.equal(scoreCourseForQuery(algebra, "Yale Linear Algebra"), 0);
});

test("query refinement and clearing change only q, preserving known and future scope params", () => {
  const original = "q=MIT&university=MIT&subject=수학&stage=undergraduate&level=introductory&format=course&completeness=complete&sort=title&view=all&future=saved-scope";
  const changed = new URL(buildSearchQueryHref(original, "Linear Algebra"), "https://openbound.test");
  const before = new URLSearchParams(original);
  assert.equal(changed.searchParams.get("q"), "Linear Algebra");
  for (const [key, value] of before) {
    if (key !== "q") assert.equal(changed.searchParams.get(key), value);
  }
  const cleared = buildSearchQueryHref(original, "   ");
  assert.equal(new URL(cleared, "https://openbound.test").searchParams.has("q"), false);
  assert.equal(hasCatalogComparisonCriteria(stateFromHref(cleared)), true);
  assert.deepEqual(results(stateFromHref(cleared)).map((course) => course.id), ["mit-18-06"]);
  assert.equal(buildSearchQueryHref("q=MIT", ""), "/search");
  assert.equal(hasCatalogComparisonCriteria(readCatalogQueryState({})), false);
  for (const params of [{ university: "MIT" }, { subject: "수학" }, { level: "introductory" }, { view: "all" }, { sort: "title" }]) {
    assert.equal(hasCatalogComparisonCriteria(readCatalogQueryState(params)), true);
  }
});

const jsx = (type, props, key) => ({ type, props, key });
const browserModule = { exports: {} };
const browserContext = vm.createContext({ module: browserModule, exports: browserModule.exports, URLSearchParams });
const component = (name) => ({ [name]: () => null })[name];
let browserSearchParams = "";
const browserPushes = [];
browserContext.require = (name) => {
  if (name === "react/jsx-runtime") return { jsx, jsxs: jsx };
  if (name === "react") return {
    useCallback: (callback) => callback, useMemo: (callback) => callback(),
    useRef: (current) => ({ current }), useEffect() {},
    useState: (initial) => [initial, () => undefined],
  };
  if (name === "next/link") return { __esModule: true, default: component("Link") };
  if (name === "next/navigation") return {
    useRouter: () => ({ push: (href) => browserPushes.push(href) }),
    useSearchParams: () => new URLSearchParams(browserSearchParams),
  };
  if (name === "@phosphor-icons/react") return new Proxy({}, { get: (_, key) => component(String(key)) });
  if (name === "@/data/catalog-navigation") return catalogNavigation;
  if (name === "@/data/course-localization") return courseLocalization;
  if (name === "@/data/course-entry-context") return courseEntryContext;
  if (name === "@/data/catalog-collections") return catalogCollections;
  if (name === "@/data/course-coverage") return courseCoverage;
  if (name === "@/lib/learning/use-saved-courses") return { useSavedCourses: () => ({ savedIds: new Set(), ready: true, setCourseSaved() {} }) };
  if (name === "@/components/navigation/use-course-return-focus") return { useCourseReturnFocus() {} };
  return new Proxy({}, { get: (_, key) => component(String(key)) });
};
vm.runInContext(ts.transpileModule(readFileSync(new URL(
  "../src/components/discovery/catalog-browser.tsx", import.meta.url,
), "utf8"), {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX },
}).outputText, browserContext);

function findElements(tree, predicate) {
  if (!tree || typeof tree !== "object") return [];
  return [
    ...(predicate(tree) ? [tree] : []),
    ...[tree.props?.children].flat(Infinity).flatMap((child) => findElements(child, predicate)),
  ];
}

function textContent(tree) {
  if (typeof tree === "string" || typeof tree === "number") return String(tree);
  if (!tree || typeof tree !== "object") return "";
  return [tree.props?.children].flat(Infinity).map(textContent).join("");
}

function browserContents(shell) {
  const children = shell.props.children;
  return typeof children === "function" ? children(() => undefined) : children;
}

const searchFieldSource = ts.transpileModule(readFileSync(new URL(
  "../src/components/discovery/course-search-field.tsx", import.meta.url,
), "utf8"), {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX },
}).outputText;

function createSearchFieldHarness(props, search = "") {
  const state = [];
  const refs = [];
  let refCursor = 0;
  const pushes = [];
  const remembered = [];
  let cursor = 0;
  let focusCount = 0;
  let prevented = 0;
  const fieldModule = { exports: {} };
  vm.runInNewContext(searchFieldSource, {
    module: fieldModule, exports: fieldModule.exports,
    require: (name) => {
      if (name === "react/jsx-runtime") return { jsx, jsxs: jsx };
      if (name === "react") return {
        useRef: (initial) => refs[refCursor++] ??= { current: initial === null ? { focus: () => { focusCount += 1; } } : initial },
        useState: (initial) => {
          const index = cursor++;
          if (!(index in state)) state[index] = initial;
          return [state[index], (next) => { state[index] = typeof next === "function" ? next(state[index]) : next; }];
        },
        useTransition: () => [false, (callback) => callback()],
      };
      if (name === "next/navigation") return {
        useRouter: () => ({ push: (href) => pushes.push(href) }),
        useSearchParams: () => new URLSearchParams(search),
      };
      if (name === "@/data/catalog-navigation") return catalogNavigation;
      if (name === "@/lib/recent-course-searches") return {
        COURSE_SEARCH_QUERY_LIMIT: 160,
        rememberRecentCourseSearch: (query) => { remembered.push(query); },
      };
      if (name === "@phosphor-icons/react") return new Proxy({}, { get: (_, key) => component(String(key)) });
      throw new Error(`Unexpected search field dependency: ${name}`);
    },
  });
  const render = () => {
    cursor = 0;
    refCursor = 0;
    return fieldModule.exports.CourseSearchField(props);
  };
  const input = (tree = render()) => findElements(tree, (element) => element.type === "input")[0];
  const edit = (query) => {
    input().props.onChange({ target: { value: query } });
    return render();
  };
  const submit = () => render().props.onSubmit({ preventDefault() { prevented += 1; } });
  const clear = () => {
    const button = findElements(render(), (element) => element.type === "button" && element.props.className === "search-field-clear")[0];
    assert.ok(button, "A populated search has an explicit clear control");
    button.props.onClick();
    return render();
  };
  return { render, input, edit, submit, clear, pushes, remembered, get focusCount() { return focusCount; }, get prevented() { return prevented; } };
}

test("the actual scoped search field edits, submits and clears only its query, never its path or selected criteria", () => {
  const routes = ["/browse", "/undergraduate", "/graduate", "/seminars", "/new", "/subjects/mathematics", "/universities/mit"];
  const search = "q=Gilbert&stage=undergraduate&university=MIT&subject=수학&level=introductory&format=course&completeness=complete&sort=title&view=all&future=first&future=second";
  for (const path of routes) {
    const harness = createSearchFieldHarness({ initialQuery: "Gilbert", results: true, path, scopeLabel: "선택한 강의" }, search);
    assert.equal(harness.render().props.role, "search", path);
    assert.equal(harness.input().props["aria-label"], "선택한 강의에서 검색", path);
    assert.equal(harness.input().props.autoFocus, false, path);
    harness.edit("  Linear Algebra  ");
    assert.deepEqual(harness.pushes, [], "Editing the field must not navigate before submission");
    harness.submit();
    assert.equal(harness.prevented, 1, path);
    assert.deepEqual(harness.remembered, ["Linear Algebra"], path);
    const refined = new URL(harness.pushes[0], "https://openbound.test");
    assert.equal(refined.pathname, path);
    assert.equal(refined.searchParams.get("q"), "Linear Algebra");
    for (const key of new Set(new URLSearchParams(search).keys())) {
      if (key !== "q") assert.deepEqual(refined.searchParams.getAll(key), new URLSearchParams(search).getAll(key), `${path}/${key}`);
    }
    harness.clear();
    assert.equal(harness.input().props.value, "", path);
    assert.equal(harness.focusCount, 1, "Clear keeps keyboard focus in the search field");
    assert.equal(harness.pushes.length, 2, "Clearing an applied query updates its results immediately");
    assert.equal(findElements(harness.render(), (element) => element.type === "button" && element.props.type === "submit")[0].props.disabled, false, "An existing query can be cleared through submission");
    harness.submit();
    const cleared = new URL(harness.pushes[1], "https://openbound.test");
    assert.equal(cleared.pathname, path);
    assert.equal(cleared.searchParams.has("q"), false);
    for (const key of new Set(new URLSearchParams(search).keys())) {
      if (key !== "q") assert.deepEqual(cleared.searchParams.getAll(key), new URLSearchParams(search).getAll(key), `${path}/${key}`);
    }
    assert.deepEqual(harness.remembered, ["Linear Algebra"], "Clearing is not remembered as a new search");
  }
});

test("clearing an unsubmitted search draft never navigates or writes an empty history entry", () => {
  const harness = createSearchFieldHarness({ initialQuery: "", results: false });
  harness.edit("물리");
  harness.clear();
  assert.equal(harness.input().props.value, "");
  assert.equal(harness.focusCount, 1);
  assert.deepEqual(harness.pushes, []);
  assert.deepEqual(harness.remembered, []);
});

test("universal search remains explicitly global, with no invented stage or scoped label", () => {
  const harness = createSearchFieldHarness({ initialQuery: "", results: false });
  assert.equal(harness.input().props["aria-label"], "Openbound 통합 검색");
  assert.equal(harness.input().props.placeholder, "강의명·과목 번호·전공·대학");
  assert.equal(harness.input().props.autoFocus, true);
  assert.equal(findElements(harness.render(), (element) => element.type === "button" && element.props.type === "submit")[0].props.disabled, true);
  harness.edit("컴퓨터과학");
  harness.submit();
  const destination = new URL(harness.pushes[0], "https://openbound.test");
  assert.equal(destination.pathname, "/search");
  assert.deepEqual([...destination.searchParams], [["q", "컴퓨터과학"]]);
});

test("page search permits IME confirmation without navigating, then submits the finished query once", () => {
  const h = createSearchFieldHarness({ results: true });
  h.edit("선형대수");
  for (const nativeEvent of [{ isComposing: true, keyCode: 13 }, { isComposing: false, keyCode: 229 }]) {
    h.input().props.onKeyDown({ key: "Enter", nativeEvent });
    h.submit();
    h.input().props.onKeyUp({ key: "Enter" });
  }
  assert.deepEqual(h.pushes, []);
  h.input().props.onKeyDown({ key: "Enter", nativeEvent: { isComposing: false, keyCode: 13 } });
  h.submit();
  assert.deepEqual(h.remembered, ["선형대수"]);
  assert.equal(h.pushes.length, 1);
});

test("scoped comparisons mount a labelled inline field and preserve the destination kind in queried course entries", () => {
  const base = catalog.courses.find((course) => course.id === "mit-18-06");
  const cases = [
    ["undergraduate", "/undergraduate", "undergraduate", "학부 강의", base, {}],
    ["graduate", "/graduate", "graduate", "대학원 강의", { ...base, academicStage: "graduate" }, {}],
    ["seminar", "/seminars", "seminars", "세미나·특강", { ...base, catalogFormat: "conference" }, {}],
    ["subject", "/subjects/mathematics", "subject", "수학", base, { subject: "수학" }],
    ["university", "/universities/mit", "university", "MIT", base, { university: "MIT" }],
    ["new", "/new", "new", "새 콘텐츠", base, {}],
  ];
  try {
    for (const [mode, path, kind, title, course, patch] of cases) {
      browserSearchParams = "q=Linear&view=all";
      const rendered = browserContents(browserModule.exports.CatalogBrowser({
        mode, path, title: "‘Linear’ 검색 결과", catalog: { ...catalog, courses: [course] },
        viewer: { user: null, configured: false }, description: "", state: readCatalogQueryState({ q: "Linear", view: "all", ...patch }),
      }));
      const fields = findElements(rendered, (element) => element.type?.name === "CourseSearchField");
      assert.equal(fields.length, 1, path);
      assert.equal(fields[0].props.path, path);
      assert.equal(fields[0].props.scopeLabel, title);
      assert.equal(fields[0].props.scopeLabel.includes("검색 결과"), false, "Result-heading copy must not become the search scope label");
      assert.equal(fields[0].props.results, true);
      const cards = findElements(rendered, (element) => element.type?.name === "CatalogCourseCard");
      assert.equal(cards.length, 1, path);
      const destination = new URL(cards[0].props.href, "https://openbound.test");
      assert.equal(destination.searchParams.get("from"), kind, path);
      const returned = new URL(destination.searchParams.get("returnTo"), "https://openbound.test");
      assert.equal(returned.pathname, path);
      assert.equal(returned.searchParams.get("q"), "Linear");
    }
  } finally {
    browserSearchParams = "";
  }
});

test("results query-clear and filter-clear retain their route and unknown URL criteria", () => {
  const query = "q=Gilbert&stage=undergraduate&university=MIT&subject=수학&level=introductory&format=course&completeness=complete&sort=title&view=all&future=first&future=second";
  try {
    for (const [mode, path] of [["browse", "/search"], ["undergraduate", "/undergraduate"], ["subject", "/subjects/mathematics"]]) {
      browserSearchParams = query;
      browserPushes.length = 0;
      const rendered = browserContents(browserModule.exports.CatalogBrowser({
        mode, path, title: "선택한 강의", catalog, viewer: { user: null, configured: false }, description: "",
        state: readCatalogQueryState(Object.fromEntries(new URLSearchParams(query))),
      }));
      const [field] = findElements(rendered, (element) => element.type?.name === "CourseSearchField");
      const search = createSearchFieldHarness(field.props, query);
      search.clear();
      const cleared = new URL(search.pushes[0], "https://openbound.test");
      assert.equal(cleared.pathname, path);
      assert.equal(cleared.searchParams.has("q"), false);
      for (const key of ["stage", "university", "level", "format", "completeness", "sort", "view", "future"]) {
        assert.deepEqual(cleared.searchParams.getAll(key), new URLSearchParams(query).getAll(key), `${path}/${key}`);
      }
      const clearFilters = findElements(rendered, (element) => element.type === "button" && textContent(element) === "필터 모두 지우기")[0];
      assert.ok(clearFilters, path);
      clearFilters.props.onClick();
      const broadened = new URL(browserPushes[0], "https://openbound.test");
      assert.equal(broadened.pathname, path);
      assert.equal(broadened.searchParams.get("q"), "Gilbert");
      assert.equal(broadened.searchParams.get("view"), "all");
      assert.deepEqual(broadened.searchParams.getAll("future"), ["first", "second"]);
      for (const key of ["stage", "university", "level", "format", "completeness", "sort"]) assert.equal(broadened.searchParams.has(key), false, `${path}/${key}`);
    }
  } finally {
    browserSearchParams = "";
    browserPushes.length = 0;
  }
});

test("empty scoped results offer a real query-preserving global escape, never a silent scope change", () => {
  const algebra = catalog.courses.find((course) => course.id === "mit-18-06");
  const cases = [
    ["graduate", "/graduate", { view: "all", q: "선형대수" }],
    ["university", "/universities/oxford", { view: "all", q: "MIT Linear Algebra", university: "Oxford" }],
    ["subject", "/subjects/physics", { view: "all", q: "Linear Algebra", subject: "물리학" }],
    ["browse", "/search", { q: "Linear Algebra", stage: "graduate", level: "advanced" }],
    ["seminar", "/seminars", { view: "all", q: "Linear Algebra" }],
  ];
  try {
    for (const [mode, path, params] of cases) {
      browserSearchParams = new URLSearchParams(params).toString();
      browserPushes.length = 0;
      const tree = browserContents(browserModule.exports.CatalogBrowser({
        mode, path, title: "검색 결과", catalog: { ...catalog, courses: [algebra] },
        viewer: { user: null, configured: false }, description: "", state: readCatalogQueryState(params),
      }));
      const links = findElements(tree, element => element.props?.className === "catalog-broader-search");
      assert.equal(links.length, 1, path);
      const link = links[0];
      const target = new URL(link.props.href, "https://openbound.test");
      assert.equal(target.pathname, "/search");
      assert.deepEqual([...target.searchParams], [["q", params.q]], "only an explicit global escape drops the selected scope");
      assert.ok(textContent(link).includes("1개"));
      assert.ok(textContent(tree).includes("전체 공개강의에는 같은 검색어와 일치"));
      assert.equal(findElements(tree, element => element.type?.name === "CatalogCourseCard").length, 0);
      assert.deepEqual(browserPushes, [], "finding broader matches must not navigate without a user action");
    }
  } finally { browserSearchParams = ""; }
});

test("a global escape is absent when nothing matches anywhere or results already exist in this scope", () => {
  for (const params of [{ q: "zzzz-no-course-exists", view: "all" }, { q: "Linear Algebra", view: "all" }]) {
    const tree = browserContents(browserModule.exports.CatalogBrowser({
      mode: "browse", path: "/search", title: "검색 결과", catalog,
      viewer: { user: null, configured: false }, description: "", state: readCatalogQueryState(params),
    }));
    assert.equal(findElements(tree, element => element.props?.className === "catalog-broader-search").length, 0);
  }
});

test("related degree subjects and institutions never lead to empty destinations in the selected stage", () => {
  const algebra = catalog.courses.find((course) => course.id === "mit-18-06");
  const oxford = catalog.courses.find((course) => course.id === "oxford-general-philosophy");
  for (const query of ["선형대수", "Oxford"]) {
    const tree = browserContents(browserModule.exports.CatalogBrowser({
      mode: "graduate", path: "/graduate", title: "대학원 검색 결과", catalog: { ...catalog, courses: [algebra, oxford] },
      viewer: { user: null, configured: false }, description: "", state: readCatalogQueryState({ q: query, view: "all" }),
    }));
    assert.equal(findElements(tree, element => element.props?.className?.startsWith("identity-match-strip")).length, 0, query);
  }
  const available = browserContents(browserModule.exports.CatalogBrowser({
    mode: "undergraduate", path: "/undergraduate", title: "학부 검색 결과", catalog: { ...catalog, courses: [algebra, oxford] },
    viewer: { user: null, configured: false }, description: "", state: readCatalogQueryState({ q: "선형대수", view: "all" }),
  }));
  assert.ok(findElements(available, element => element.type?.name === "Link")
    .some(link => link.props.href === "/subjects/mathematics?stage=undergraduate"));
});

const editorialModule = { exports: {} };
vm.runInNewContext(ts.transpileModule(readFileSync(new URL(
  "../src/components/discovery/catalog-editorial.tsx", import.meta.url,
), "utf8"), {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX },
}).outputText, {
  module: editorialModule, exports: editorialModule.exports,
  require: (name) => {
    if (name === "react/jsx-runtime") return { jsx, jsxs: jsx };
    if (name === "react") return {
      useCallback: (callback) => callback, useEffect() {}, useRef: (current) => ({ current }),
      useState: (initial) => [typeof initial === "function" ? initial() : initial, () => undefined],
    };
    if (name === "next/link") return { __esModule: true, default: component("Link") };
    if (name === "next/image") return { __esModule: true, default: component("Image") };
    if (name === "@/data/catalog-navigation") return catalogNavigation;
    if (name === "@/data/catalog-collections") return catalogCollections;
    if (name === "@/data/course-localization") return courseLocalization;
    if (name === "@/data/course-entry-context") return courseEntryContext;
    if (name === "@/data/course-study-facts") return courseStudyFacts;
    if (name === "@/data/course-coverage") return courseCoverage;
    if (name === "@/data/home-spotlight") return homeSpotlight;
    if (name === "@/lib/motion-preferences") return { prefersReducedMotion: () => false };
    if (name === "@phosphor-icons/react" || name === "@/components/media/course-thumbnail-image" || name === "@/components/ui/course-save-button") {
      return new Proxy({}, { get: (_, key) => component(String(key)) });
    }
    throw new Error(`Unexpected editorial dependency: ${name}`);
  },
});

function channelPage(mode, source = catalog, params = {}) {
  const title = { undergraduate: "학부 강의", graduate: "대학원 강의", seminar: "세미나·특강" }[mode];
  return browserContents(browserModule.exports.CatalogBrowser({
    mode, title, catalog: source, description: "", path: mode === "seminar" ? "/seminars" : "/" + mode,
    state: readCatalogQueryState(params), viewer: { user: null, configured: false },
  }));
}

const channelCourses = (tree) => findElements(tree, e => e.type?.name === "CatalogCourseCard").map(e => e.props.course);
const channelLinks = (tree) => findElements(tree, e => e.type?.name === "Link").map(e => e.props.href);

test("degree and seminar defaults compare the same real classes as all links, without a second lead", () => {
  for (const mode of ["undergraduate", "graduate", "seminar"]) {
    const tree = channelPage(mode);
    const listed = channelCourses(tree);
    assert.equal(findElements(tree, e => e.type?.name === "FeaturedCourseCarousel").length, 0);
    assert.equal(findElements(tree, e => e.type === "h1").length, 1);
    assert.deepEqual(listed, channelCourses(channelPage(mode, catalog, { view: "all" })));
    assert.deepEqual(new Set(listed), new Set(catalog.courses.filter(course =>
      (mode === "seminar" ? isAcademicEvent(course) : course.academicStage === mode && !isAcademicEvent(course)) &&
      courseCoverage.hasStudyRecording(course))));
    assert.ok(listed.length > 1);
    if (mode !== "seminar") for (const dir of ["subjects","universities"]) assert.ok(channelLinks(tree).includes("/" + dir + "?stage=" + mode));
  }
});

test("a single academic series cannot manufacture a public event or a false filter error", () => {
  const oxford = catalog.courses.find(c => c.id === "oxford-general-philosophy");
  const tree = channelPage("seminar", { ...catalog, courses: [oxford] });
  assert.match(textContent(tree), /세미나·특강을 준비하고 있습니다/);
  assert.deepEqual(channelCourses(tree), []);
  assert.deepEqual(channelLinks(tree), ["/search"]);
});

test("graduate public programs stay discoverable before the seminar list without inflating course counts", () => {
  const event = { ...catalog.courses.find(c => c.lectureSeriesContext === "public-program"), academicStage: "graduate" };
  const other = catalog.courses.find(c => c.catalogFormat === "workshop");
  const scoped = { ...catalog, courses: [event, other] };
  const degree = channelPage("graduate", scoped);
  assert.deepEqual(channelCourses(degree), []);
  assert.ok(channelLinks(degree).includes("/seminars?stage=graduate"));
  const seminar = channelPage("seminar", scoped, { stage: "graduate" });
  const controls = findElements(seminar,e=>e.props?.["aria-label"]==="세미나와 학술행사 세부 탐색" || e.type?.name==="CatalogCourseCard");
  assert.equal(controls[0].type,"nav");
  assert.ok(channelLinks(controls[0]).some(href => href.includes("stage=graduate") && href.includes("format=lecture_series")));
  assert.deepEqual(channelCourses(seminar), [event, other]);
});

test("intro-only videos remain searchable; optional material and stale spotlights cannot substitute for lectures", () => {
  const reference = catalog.courses.find(c => c.id === "mit-8-01sc");
  const current = catalog.courses.find(c => c.id === "stanford-cs229");
  const optional = { ...current, id: "optional", syllabus: current.syllabus.map(row => ({ ...row, optional: true })) };
  const source = { ...catalog, courses: [reference, current, optional], spotlights: [{ ...current, syllabus: [] }] };
  assert.deepEqual(channelCourses(channelPage("undergraduate", source)), []);
  assert.equal(channelCourses(channelPage("undergraduate", source, { q: "8.01SC" }))[0], reference);
  assert.deepEqual(channelCourses(channelPage("graduate", source)), [current]);
});

test("seminar channel puts format and university first while preserving an active difficulty and program scope", () => {
  const program = catalog.courses.find((course) => course.id === "harvard-gsd-public-programs-spring-2026");
  const regular = { ...program, id: "regular", catalogFormat: "course" };
  const state = readCatalogQueryState({ view: "all", level: "mixed" });
  const tree = browserContents(browserModule.exports.CatalogBrowser({
    mode: "seminar", path: "/seminars", title: "세미나·특강", catalog: { ...catalog, courses: [regular, program] },
    viewer: { user: null, configured: false }, description: "", state,
  }));
  const [filters] = findElements(tree, (entry) => entry.props?.["aria-label"] === "주제와 학습 조건");
  assert.ok(filters);
  assert.match(textContent(filters), /주제/);
  assert.equal(findElements(filters, (entry) => entry.type?.name === "CatalogDifficultySelect").length, 0);
  assert.equal(findElements(filters, (entry) => entry.type?.name === "CatalogFormatSelect").length, 1);
  assert.equal(findElements(filters, (entry) => entry.type?.name === "CatalogUniversitySelect").length, 1);
  assert.equal(findElements(tree, (entry) => entry.props?.["aria-label"] === `${getCatalogLevelFilterLabel(state.level)} 필터 제거`).length, 1);
  assert.deepEqual(findElements(tree, (entry) => entry.type?.name === "CatalogCourseCard").map((entry) => entry.props.course.id), [program.id]);
});

test("degree collections retain separate academic and public-program destinations through drill-down", () => {
  const input = { catalog, stage: "graduate", savedIds: new Set(), onToggleSaved() {} };
  const stanford = editorialModule.exports.UniversityEditorialLanding({ ...input, universityName: "Stanford" });
  const cards = findElements(stanford, e => e.type?.name === "CollectionFeaturedCourse");
  assert.deepEqual(cards.map(e => e.props.course.id), ["stanford-cs229"]);
  assert.match(textContent(stanford), /대학원과정 · 1개 강의/);
  const eventLink = (tree) =>
    findElements(tree, e => e.type?.name === "Link" && e.props.href.startsWith("/seminars?"))[0]?.props.href ??
    findElements(tree, e => e.type?.name === "CatalogLensEmptyState")[0]?.props.eventsHref;
  const universityScope = new URL(eventLink(stanford), "https://openbound.test").searchParams;
  assert.equal(universityScope.get("university"), "Stanford");
  assert.equal(universityScope.get("stage"), "graduate");
  const field = editorialModule.exports.SubjectEditorialLanding({ ...input, subject: "경영학" });
  assert.equal(findElements(field, e => e.type?.name === "CollectionFeaturedCourse").length, 0);
  const subjectScope = new URL(eventLink(field), "https://openbound.test").searchParams;
  assert.equal(subjectScope.get("subject"), "경영학");
  assert.equal(subjectScope.get("stage"), "graduate");
  const physics = editorialModule.exports.SubjectEditorialLanding({ ...input, stage:"undergraduate", subject:"물리학" });
  assert.equal(findElements(physics, e => e.type?.name === "CollectionFeaturedCourse")[0].props.course.id, "yale-phys-200");
});

test("university first look compacts only when a distinct regular course can be shown beside the feature", () => {
  const qa = getLocalQaCatalog();
  const render = (universityName, stage = "") =>
    editorialModule.exports.UniversityEditorialLanding({
      catalog: qa, stage, universityName, savedIds: new Set(), onToggleSaved() {},
    });
  const children = (tree, name) => findElements(tree, (e) => e.type?.name === name);
  for (const name of ["MIT", "Yale", "Stanford"]) {
    const tree = render(name);
    const [feature] = children(tree, "CollectionFeaturedCourse");
    const [alternatives] = children(tree, "UniversityCourseAlternatives");
    assert.equal(feature.props.compact, true, name);
    assert.ok(alternatives.props.courses.length > 0, name);
    assert.ok(alternatives.props.courses.every((course) =>
      course.university === name && course.id !== feature.props.course.id && !isAcademicEvent(course)), name);
  }
  for (const [name, stage] of [["Harvard", ""], ["Stanford", "graduate"]]) {
    const tree = render(name, stage);
    assert.equal(children(tree, "CollectionFeaturedCourse").length, 1, name);
    assert.equal(children(tree, "UniversityCourseAlternatives").length, 0, name);
  }
});

test("degree collection comparison counts the directory inventory and does not advertise other universities' topics", () => {
  const compare = (params) => browserContents(browserModule.exports.CatalogBrowser({
    mode:"university", path:"/universities/stanford", title:"Stanford University", description:"",
    viewer:{user:null,configured:false}, catalog, state:readCatalogQueryState({university:"Stanford",view:"all",...params}),
  }));
  const degree = compare({stage:"graduate"});
  const ids = tree => findElements(tree, e=>e.type?.name === "CatalogCourseCard").map(e=>e.props.course.id);
  assert.deepEqual(ids(degree), ["stanford-cs229"]);
  const topics = tree => findElements(tree, e=>e.props?.className === "catalog-filter-controls catalog-primary-filters")[0];
  const options = tree => findElements(topics(tree), e=>e.type === "option").map(e=>e.props.value);
  assert.deepEqual(options(degree), ["","컴퓨터과학"]);
  assert.equal(ids(compare({})).length, 2);
  const invalid = compare({stage:"graduate",subject:"물리학"});
  assert.deepEqual(ids(invalid), []);
  assert.ok(findElements(topics(invalid), e=>e.type === "option" && e.props.value === "물리학" && e.props.disabled).length);
});

test("featured artwork uses a local backdrop or a preserved source frame, never a raw remote backdrop", () => {
  const course = catalog.courses.find(c => c.id === "oxford-general-philosophy");
  const raw = "https://i.ytimg.com/vi/YzdxbWqtiYg/maxresdefault.jpg";
  const approved = { ...course.thumbnail, kind:"youtube-original", url:"https://i.ytimg.com/vi/YzdxbWqtiYg/hqdefault.jpg", attribution:"MIT OpenCourseWare" };
  const local = "/images/philosophy-course.png";
  function render(image, thumbnail) {
    const tree = editorialModule.exports.CatalogEditorialLanding({
      catalog:{...catalog, courses:[{...course,image,thumbnail}], spotlights:[]},
      savedIds:new Set(), onToggleSaved(){},
    });
    const [feature] = findElements(tree, e=>e.type?.name === "FeaturedCourseCarousel");
    return feature.type(feature.props);
  }
  const original = render(raw, approved);
  const [frame] = findElements(original, e=>e.type?.name === "CourseThumbnailImage");
  assert.equal(frame.props.thumbnail, approved);
  assert.equal(frame.props.style.objectFit, "contain");
  assert.equal(findElements(original, e=>e.type?.name === "Image" || e.props?.className === "catalog-feature-scrim").length, 0);
  assert.match(textContent(original), /YouTube · MIT OpenCourseWare/);
  for (const [image, thumb] of [[local,approved],[raw,{ ...approved, kind:"editorial", url:local }]]) {
    const result = render(image,thumb);
    assert.deepEqual(findElements(result, e=>e.type?.name === "Image").map(e=>e.props.src), [local]);
    assert.equal(findElements(result, e=>e.type?.name === "CourseThumbnailImage").length, 0);
  }
});

test("an institution scoped seminar collection offers only topics that exist without becoming a degree directory", () => {
  const state = readCatalogQueryState({ view:"all", stage:"graduate", university:"Stanford" });
  const render = state => browserContents(browserModule.exports.CatalogBrowser({
    mode:"seminar", path:"/seminars", title:"세미나·특강", description:"", viewer:{user:null,configured:false}, catalog, state,
  }));
  const tree = render(state);
  const [primary] = findElements(tree, e=>e.props?.className === "catalog-filter-controls catalog-primary-filters");
  assert.deepEqual(findElements(primary, e=>e.type === "option").map(e=>e.props.value), ["","경영학"]);
  const [match] = findElements(render({...state,query:"경영학"}), e=>e.type?.name === "Link" && textContent(e).includes("전공"));
  const url = new URL(match.props.href, "https://openbound.test");
  assert.equal(url.pathname, "/seminars");
  assert.equal(url.searchParams.get("subject"), "경영학");
  assert.equal(url.searchParams.get("university"), "Stanford");
  assert.equal(url.searchParams.get("stage"), "graduate");
});

test("academic and seminar result toolbars show every applied filter without a second live announcement", () => {
  const render = (mode, path, params) => browserContents(browserModule.exports.CatalogBrowser({
    mode, path, title:"", description:"", viewer:{user:null,configured:false},
    catalog, state:readCatalogQueryState({ view:"all", ...params }),
  }));
  const summaryOf = e => e.props?.className === "catalog-filter-summary";
  for (const [mode, path, filters, expected] of [
    ["undergraduate", "/undergraduate", { subject:"수학", level:"introductory", coverage:"full" }, ["수학", "입문", "전편만"]],
    ["graduate", "/graduate", { university:"Stanford", level:"advanced" }, ["Stanford", "고급"]],
    ["seminar", "/seminars", { subject:"경영학", format:"workshop", university:"Stanford" }, ["경영학", "워크숍", "Stanford"]],
  ]) {
    const tree = render(mode, path, filters);
    const [toolbar] = findElements(tree, e => e.props?.["aria-label"] === "강의 필터와 정렬");
    const [summary] = findElements(toolbar, summaryOf);
    for (const label of expected) assert.ok(textContent(summary).includes(label), mode + " shows " + label);
    const [live] = findElements(toolbar, e => e.props?.role === "status");
    assert.equal(findElements(live, summaryOf).length, 0);
    assert.equal(findElements(render(mode, path, {}), summaryOf).length, 0);
  }
  assert.equal(findElements(render("new", "/new", { university:"Stanford" }), summaryOf).length, 0);
});

const globalSearchSource = ts.transpileModule(readFileSync(new URL(
  "../src/components/discovery/global-course-search.tsx", import.meta.url,
), "utf8"), {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX },
}).outputText;

function createGlobalSearchHarness(searchCatalog = catalog, recentTerms = [], dom = {}) {
  const state = [];
  const refs = [];
  const effects = [];
  const pendingEffects = [];
  const layoutEffects = [];
  const pushes = [];
  const remembered = [];
  const closeRestoreSuppressions = [];
  const listeners = new Map();
  const historyWindow = {
    location: new URL("/", searchOrigin),
    addEventListener(name, listener) {
      const registered = listeners.get(name) ?? new Set();
      registered.add(listener);
      listeners.set(name, registered);
    },
    removeEventListener(name, listener) { listeners.get(name)?.delete(listener); },
  };
  let cursor = 0;
  let refCursor = 0;
  let effectCursor = 0;
  let open = true;
  let closes = 0;
  let dialogOptions;
  const onClose = () => {
    closes += 1;
    closeRestoreSuppressions.push(dialogOptions?.shouldRestoreFocus?.() === false);
  };
  const dialogRefs = { backdropRef: { current: null }, dialogRef: { current: null } };
  const globalModule = { exports: {} };
  const context = vm.createContext({ module: globalModule, exports: globalModule.exports, URL, URLSearchParams, window: historyWindow, ...dom });
  context.require = (name) => {
    if (name === "react/jsx-runtime") return { jsx, jsxs: jsx };
    if (name === "react") return {
      useCallback: (callback) => callback,
      useMemo: (callback) => callback(),
      useSyncExternalStore: (_subscribe, getSnapshot) => getSnapshot(),
      useRef: (current) => {
        const index = refCursor++;
        return refs[index] ??= { current };
      },
      useEffect: (callback, deps) => {
        const index = effectCursor++;
        const prior = effects[index];
        if (deps && prior?.deps?.length === deps.length && deps.every((value, i) => Object.is(value, prior.deps[i]))) return;
        pendingEffects.push(() => {
          prior?.cleanup?.();
          effects[index] = { deps, cleanup: callback() };
        });
      },
      useLayoutEffect: (callback) => { layoutEffects.push(callback); },
      useState: (initial) => {
        const index = cursor++;
        if (!(index in state)) state[index] = typeof initial === "function" ? initial() : initial;
        return [state[index], (next) => { state[index] = typeof next === "function" ? next(state[index]) : next; }];
      },
    };
    if (name === "next/link") return { __esModule: true, default: component("Link") };
    if (name === "next/navigation") return { useRouter: () => ({ push: (href) => pushes.push(href) }) };
    if (name === "@phosphor-icons/react") return new Proxy({}, { get: (_, key) => component(String(key)) });
    if (name === "@/data/catalog-navigation") return catalogNavigation;
    if (name === "@/data/course-entry-context") return courseEntryContext;
    if (name === "@/data/course-localization") return courseLocalization;
    if (name === "@/data/course-study-facts") return courseStudyFacts;
    if (name === "@/data/new-content") return newContent;
    if (name === "@/components/ui/use-accessible-dialog") return {
      useAccessibleDialog: (options) => { dialogOptions = options; return dialogRefs; },
    };
    if (name === "@/lib/recent-course-searches") return {
      COURSE_SEARCH_QUERY_LIMIT: 160,
      readRecentCourseSearches: () => recentTerms,
      clearRecentCourseSearches: () => (recentTerms = []),
      rememberRecentCourseSearch: (query) => { remembered.push(query); return recentTerms = [query]; },
    };
    return new Proxy({}, { get: (_, key) => component(String(key)) });
  };
  vm.runInContext(globalSearchSource, context);
  const render = () => {
    cursor = 0;
    refCursor = 0;
    effectCursor = 0;
    layoutEffects.length = 0;
    const tree = globalModule.exports.GlobalCourseSearch({ open, catalog: searchCatalog, onClose });
    for (const run of pendingEffects.splice(0)) run();
    return tree;
  };
  const input = (tree = render()) => findElements(tree, (element) => element.type === "input")[0];
  const search = (query) => {
    input().props.onChange({ target: { value: query } });
    return render();
  };
  return {
    render, input, search, pushes, remembered, closeRestoreSuppressions,
    replaceCatalog(next) { searchCatalog = next; return render(); },
    setLocation(href) { historyWindow.location = new URL(href, searchOrigin); },
    setOpen(next) { open = next; return render(); },
    dismissFromDialog() { dialogOptions.onClose(); },
    dispatchWindow(name, fields = {}) { for (const listener of listeners.get(name) ?? []) listener({ type: name, ...fields }); },
    windowListenerCount(name) { return listeners.get(name)?.size ?? 0; },
    flushLayoutEffects() { for (const run of layoutEffects.splice(0)) run(); },
    get closes() { return closes; },
  };
}

test("quick search exposes linked study depth, prerequisites and media language before opening a course", () => {
  const course = catalog.courses.find((item) => item.id === "mit-6-006");
  const rendered = createGlobalSearchHarness({ ...catalog, courses: [course] }).search(course.courseCode);
  const [card] = findElements(rendered, (node) =>
    node.props?.["data-quick-search-result"] === "true" && node.props?.href?.startsWith(`/courses/${course.id}?`));
  assert.ok(card);
  const { coverageLabel, prerequisiteLabel, audioLabel, captionsLabel } = courseStudyFacts.getCourseStudyFacts(course);
  for (const label of [coverageLabel, prerequisiteLabel, audioLabel, captionsLabel]) {
    assert.ok(textContent(card).includes(label), label);
  }
  assert.doesNotMatch(textContent(card), /원본 완결/);
});

const nuclearPhysics = catalog.courses.find((course) => course.id === "mit-8-701");

test("quick search distinguishes a catalog outage from a real zero count and retains the query", () => {
  const empty = { ...catalog, source: "unavailable", courses: [], subjects: [], universities: [], spotlights: [], changeEvents: [] };
  const view = createGlobalSearchHarness(empty);
  for (const tree of [view.render(), view.search("선형대수")]) {
    assert.equal(findElements(tree, node => node.props?.role === "status").length, 1);
    assert.equal(view.input(tree).props["aria-describedby"], "global-search-catalog-status");
    assert.match(textContent(tree), /목록을 불러올 수 없습니다/);
    assert.doesNotMatch(textContent(tree), /빠른 결과 0개|일치하는 결과가 없습니다|0개 콘텐츠/);
  }
  assert.match(textContent(view.replaceCatalog({ ...empty, source: "supabase" })), /검색할 수 있는 공개 강의가 없습니다/);
  assert.equal(view.input().props.value, "선형대수");
  assert.match(textContent(view.replaceCatalog(catalog)), /빠른 결과/);
  for (const query of ["", "선형대수"]) {
    const retry = createGlobalSearchHarness(empty);
    const tree = retry.search(query);
    const button = findElements(tree, node => node.props?.className === "search-view-all")[0];
    button.props.onClick();
    assert.deepEqual(retry.pushes, [query ? "/search?q=" + encodeURIComponent(query) : "/search"]);
  }
});

test("quick result announcement counts keyboard destinations, not additional catalog matches", () => {
  const base = catalog.courses.find((course) => course.id === "mit-6-006");
  const courses = Array.from({ length: 8 }, (_, i) => ({ ...base, id: "qa-comp-sci-" + i }));
  const view = createGlobalSearchHarness({ ...catalog, courses });
  const tree = view.search("MIT");
  const rows = findElements(tree, node => node.props?.["data-quick-search-result"] === "true");
  assert.equal(rows.filter(row => row.props.href.startsWith("/courses/")).length, 4);
  const status = findElements(tree, node => node.props?.role === "status")[0];
  assert.equal(textContent(status), "빠른 결과 " + rows.length + "개");
  assert.match(textContent(view.search("qa-missing-lesson-1111")), /빠른 결과 0개/);
});
const feynman = nuclearPhysics.syllabus.find((lecture) => lecture.id === "lecture-1-2");
const searchOrigin = "https://openbound.test";

function resultLinks(tree, pathPrefix) {
  return findElements(tree, (element) => element.type?.name === "Link" &&
    typeof element.props.href === "string" && new URL(element.props.href, searchOrigin).pathname.startsWith(pathPrefix));
}

function renderSearchPage(params, path = "/search") {
  const originalSearchParams = browserSearchParams;
  try {
    browserSearchParams = new URLSearchParams(params).toString();
    return browserContents(browserModule.exports.CatalogBrowser({
      mode: "browse", catalog, viewer: { user: null, configured: false },
      state: readCatalogQueryState(params), path, title: "검색 결과", description: "",
    }));
  } finally {
    browserSearchParams = originalSearchParams;
  }
}

function activateSearchResult(link, currentHref) {
  const originalWindow = globalThis.window;
  const history = [];
  globalThis.window = {
    location: new URL(currentHref, searchOrigin),
    history: { state: null, replaceState(_state, _title, href) { history.push(href); } },
    sessionStorage: { setItem() {} },
    scrollY: 240, innerWidth: 1440,
  };
  try {
    link.props.onClick({ button: 0, currentTarget: { href: new URL(link.props.href, searchOrigin).href } });
    return history;
  } finally {
    if (originalWindow === undefined) delete globalThis.window;
    else globalThis.window = originalWindow;
  }
}

test("direct lecture-only titles do not appear in quick search or the full course catalog", () => {
  const searchCatalog = { ...catalog, courses: [nuclearPhysics] };
  const query = feynman.title;
  assert.equal(resultLinks(createGlobalSearchHarness(searchCatalog).search(query), "/learn/").length, 0);
  const tree = renderSearchPage({ q: query, university: "MIT" });
  assert.equal(resultLinks(tree, "/learn/").length, 0);
  const [empty] = findElements(tree, (element) => element.props?.className === "catalog-empty-state");
  assert.ok(empty);
});

test("quick search keeps an exact course code without a duplicate direct lecture result", () => {
  const course = catalog.courses.find((item) => item.id === "mit-18-06");
  const sample = { ...nuclearPhysics, syllabus: [{ ...feynman, title: course.courseCode }] };
  const tree = createGlobalSearchHarness({ ...catalog, courses: [sample, course] }).search(course.courseCode);
  const hits = resultLinks(tree, "/").map((link) => new URL(link.props.href, searchOrigin).pathname)
    .filter((path) => path.startsWith("/courses/") || path.startsWith("/learn/"));
  assert.deepEqual(hits, [`/courses/${course.id}`]);
});

function mixedQuickSearchCatalog() {
  const course = catalog.courses.find((item) => item.id === "mit-18-06");
  const seminar = { ...nuclearPhysics, title: "Linear Models Seminar", catalogFormat: "conference" };
  const related = { ...seminar, description: `${course.courseCode} follow-up` };
  return { course, related, searchCatalog: { ...catalog, courses: [related, course], subjects: ["전체"], universities: [] } };
}

function createQuickSearchFocusFixture(searchCatalog) {
  const doc = { activeElement: null, hasFocus: () => true };
  let dialogProps;
  class Element {
    constructor(tagName, props = {}) {
      this.tagName = tagName.toUpperCase();
      this.nodeName = this.tagName;
      this.props = props;
      this.ownerDocument = doc;
      this.isConnected = true;
      this.tabIndex = 0;
    }
    focus() {
      doc.activeElement = this;
      dialogProps?.onFocusCapture?.({ target: this, currentTarget: dialog });
    }
    hasAttribute(name) { return this.props[name] != null; }
    getAttribute(name) { return this.hasAttribute(name) ? String(this.props[name]) : null; }
    getClientRects() { return this.isConnected ? [{}] : []; }
    matches(selector) {
      return (!selector.startsWith("a") || this.tagName === "A") &&
        (!selector.includes("[href]") || this.hasAttribute("href")) &&
        (!selector.includes("data-quick-search-result") || this.hasAttribute("data-quick-search-result"));
    }
    closest(selector) { return this.matches(selector) ? this : null; }
  }
  const harness = createGlobalSearchHarness(searchCatalog, [], { document: doc, Element, HTMLElement: Element, HTMLAnchorElement: Element });
  const dialog = new Element("section");
  const input = new Element("input");
  const closeButton = new Element("button");
  const body = new Element("body");
  doc.body = body;
  doc.activeElement = input;
  let links = [];
  dialog.querySelectorAll = (selector) => links.filter((link) => link.matches(selector));
  dialog.contains = (node) => node === dialog || node === input || node === closeButton || links.includes(node);
  const bind = (tree, beforeLayout) => {
    const [section] = findElements(tree, (node) => node.props?.role === "dialog");
    dialogProps = section.props;
    section.props.ref.current = dialog;
    const [inputNode] = findElements(tree, (node) => node.type === "input");
    input.props = inputNode.props;
    inputNode.props.ref.current = input;
    const previousByHref = new Map(links.map((link) => [link.props.href, link]));
    const nextLinks = resultLinks(tree, "/").map((link) => {
      const element = previousByHref.get(link.props.href) ?? new Element("a");
      element.props = link.props;
      return element;
    });
    for (const previous of links) if (!nextLinks.includes(previous)) previous.isConnected = false;
    if (links.includes(doc.activeElement) && !nextLinks.includes(doc.activeElement)) doc.activeElement = body;
    links = nextLinks;
    beforeLayout?.();
    harness.flushLayoutEffects();
  };
  const press = (key, overrides = {}) => {
    let prevented = 0;
    const event = {
      key, target: doc.activeElement, currentTarget: dialog,
      nativeEvent: { isComposing: false, keyCode: 0 }, ...overrides,
      preventDefault() { prevented += 1; this.defaultPrevented = true; },
    };
    if (event.target === input) input.props.onKeyDown?.(event);
    dialogProps.onKeyDown?.(event);
    return prevented;
  };
  return {
    doc, input, closeButton, press,
    search(query) { bind(harness.search(query)); },
    replaceCatalog(next, beforeLayout) { bind(harness.replaceCatalog(next), beforeLayout); },
    get links() { return links; },
    pushes: harness.pushes,
  };
}

test("quick search arrow keys focus mixed results in order without replacing native Enter", () => {
  const { course, related, searchCatalog } = mixedQuickSearchCatalog();
  const h = createQuickSearchFocusFixture(searchCatalog);
  h.search(course.courseCode);
  const first = h.links.find((link) => link.props.href.startsWith(`/courses/${course.id}?`));
  const last = h.links.find((link) => link.props.href.startsWith(`/courses/${related.id}?`));
  assert.ok(first && last);
  assert.equal(h.input.props["aria-describedby"], "global-search-keyboard-hint");
  assert.equal(first.props["aria-describedby"], "search-courses-heading");
  assert.equal(last.props["aria-describedby"], "search-seminars-heading");
  for (const guard of [{ altKey: true }, { shiftKey: true }, { ctrlKey: true }, { metaKey: true },
    { defaultPrevented: true }, { nativeEvent: { isComposing: true } }, { nativeEvent: { keyCode: 229 } }]) {
    assert.equal(h.press("ArrowDown", guard), 0);
    assert.equal(h.doc.activeElement, h.input);
  }
  assert.equal(h.press("ArrowDown"), 1);
  assert.equal(h.doc.activeElement, first);
  assert.equal(h.press("ArrowDown"), 1);
  assert.equal(h.doc.activeElement, last);
  h.press("ArrowDown");
  assert.equal(h.doc.activeElement, last, "last row does not wrap or jump to All Results");
  assert.equal(h.press("Enter"), 0, "the focused anchor keeps its native activation");
  assert.deepEqual(h.pushes, []);
  assert.equal(h.press("ArrowUp"), 1);
  assert.equal(h.doc.activeElement, first);
  assert.equal(h.press("ArrowUp"), 1);
  assert.equal(h.doc.activeElement, h.input);
  assert.equal(h.press("ArrowUp"), 1);
  assert.equal(h.doc.activeElement, last);
  h.input.focus();
  h.search(related.title);
  assert.equal(last.isConnected, false, "the previous result is not an active destination after changing the query");
  assert.equal(h.doc.activeElement, h.input);
  assert.equal(h.press("ArrowDown"), 1);
  const next = new URL(h.doc.activeElement.props.href, searchOrigin);
  assert.equal(next.pathname, `/courses/${related.id}`);
  assert.equal(new URL(next.searchParams.get("returnTo"), searchOrigin).searchParams.get("q"), related.title);
  assert.equal(h.press("Enter"), 0, "Enter stays with the new anchor, not the previous result or the input");
  assert.deepEqual(h.pushes, []);
  h.input.focus();
  h.search(course.courseCode);
  assert.equal(h.press("Enter"), 1);
  assert.deepEqual(h.pushes, [`/search?q=${course.courseCode}`]);
});

test("quick search restores input only if focus was lost with a detached result", () => {
  const { course, related, searchCatalog } = mixedQuickSearchCatalog();
  const h = createQuickSearchFocusFixture(searchCatalog);
  h.search(course.courseCode);
  const seminar = h.links.find((link) => link.props.href.startsWith(`/courses/${related.id}?`));
  seminar.focus();
  h.replaceCatalog({ ...searchCatalog, courses: [...searchCatalog.courses] });
  assert.equal(h.doc.activeElement, seminar, "an unchanged result retains focus across refresh");
  h.replaceCatalog({ ...searchCatalog, courses: [course] });
  assert.equal(h.doc.activeElement, h.input, "removed result must not leave keyboard focus on document.body");

  h.links.find((link) => link.props.href.startsWith(`/courses/${course.id}?`)).focus();
  h.replaceCatalog({ ...searchCatalog, courses: [] }, () => h.closeButton.focus());
  assert.equal(h.doc.activeElement, h.closeButton, "a newly focused control must keep its focus");
  h.input.focus();
  h.search("");
  assert.equal(h.press("ArrowDown"), 0, "empty-state shortcuts are not search results");
  assert.equal(h.doc.activeElement, h.input);
});

test("a course result in quick search keeps the page beneath it in native history", () => {
  const { course, searchCatalog } = mixedQuickSearchCatalog();
  const h = createGlobalSearchHarness(searchCatalog);
  const [link] = resultLinks(h.search(course.courseCode), `/courses/${course.id}`);
  assert.ok(link);
  const href = new URL(link.props.href, searchOrigin);
  const returned = new URL(href.searchParams.get("returnTo"), searchOrigin);
  assert.equal(returned.pathname, "/search");
  assert.equal(returned.searchParams.get("q"), course.courseCode);
  assert.equal(returned.hash, `#${courseEntryContext.courseReturnAnchorId(course.id, "results")}`);
  assert.deepEqual(activateSearchResult(link, "/graduate"), [], "the underlying route must not be replaced with search");
  assert.equal(h.closes, 1);
  assert.deepEqual(h.remembered, [course.courseCode]);
});

for (const kind of ["course", "seminar", "form"]) {
  test(`quick search ${kind} navigation does not restore focus to the old opener`, () => {
    const { course, related, searchCatalog } = mixedQuickSearchCatalog();
    const h = createGlobalSearchHarness(searchCatalog);
    const tree = h.search(course.courseCode);
    if (kind === "form") {
      const [form] = findElements(tree, (element) => element.type === "form" && element.props.role === "search");
      form.props.onSubmit({ preventDefault() {} });
      assert.deepEqual(h.pushes, [`/search?q=${course.courseCode}`]);
    } else {
      const [link] = resultLinks(tree, `/courses/${kind === "course" ? course.id : related.id}`);
      assert.ok(link);
      assert.deepEqual(activateSearchResult(link, "/graduate"), []);
    }
    assert.equal(h.closes, 1);
    assert.deepEqual(h.closeRestoreSuppressions, [true]);

    h.setOpen(false);
    h.setOpen(true);
    h.flushLayoutEffects();
    h.dismissFromDialog();
    assert.deepEqual(h.closeRestoreSuppressions, [true, false], "reopening does not suppress ordinary Escape dismissal");
  });
}

test("ordinary quick search dismissal retains opener restoration", () => {
  const h = createGlobalSearchHarness();
  const tree = h.search("MIT");
  const [close] = findElements(tree, (element) => element.props?.["aria-label"] === "검색 닫기");
  close.props.onClick();
  assert.deepEqual(h.closeRestoreSuppressions, [false]);
  assert.deepEqual(h.pushes, []);
});

test("a same-address search or shortcut keeps opener restoration", () => {
  const h = createGlobalSearchHarness();
  h.setLocation("/search?q=Feynman+Diagram");
  const tree = h.search("Feynman Diagram");
  const [form] = findElements(tree, (element) => element.type === "form" && element.props.role === "search");
  form.props.onSubmit({ preventDefault() {} });
  assert.deepEqual(h.closeRestoreSuppressions, [false]);
  assert.deepEqual(h.pushes, ["/search?q=Feynman%20Diagram"], "the requested refresh is still allowed");

  const shortcut = createGlobalSearchHarness();
  shortcut.setLocation("/universities");
  const [link] = resultLinks(shortcut.render(), "/universities").filter((row) => row.props.href === "/universities");
  assert.ok(link);
  activateSearchResult(link, "/universities");
  assert.deepEqual(shortcut.closeRestoreSuppressions, [false]);
});

for (const [name, fields] of [["popstate", {}], ["pageshow", { persisted: true }]]) {
  test(`an open quick search dismisses on ${name} navigation and cleans up listeners`, () => {
    const h = createGlobalSearchHarness();
    h.search("MIT");
    h.dispatchWindow("pageshow", { persisted: false });
    assert.equal(h.closes, 0, "an ordinary page show is not a history restoration");
    assert.equal(h.input().props.value, "MIT");
    h.dispatchWindow(name, fields);
    assert.equal(h.closes, 1, "the restored page must not keep the transient overlay");
    assert.equal(h.input().props.value, "");
    assert.deepEqual(h.closeRestoreSuppressions, [true]);
    assert.equal(h.windowListenerCount("popstate"), 1);
    assert.equal(h.windowListenerCount("pageshow"), 1);
    assert.equal(h.setOpen(false), null);
    assert.equal(h.windowListenerCount("popstate"), 0);
    assert.equal(h.windowListenerCount("pageshow"), 0);
    h.dispatchWindow(name, fields);
    assert.equal(h.closes, 1);
    assert.deepEqual(h.pushes, []);
  });
}

test("clearing the dialog query returns focus to the persistent search input", () => {
  const harness = createGlobalSearchHarness();
  const tree = harness.search("MIT");
  let focused = 0;
  harness.input(tree).props.ref.current = { focus() { focused += 1; } };
  const clear = findElements(tree, (element) => element.props?.["aria-label"] === "검색어 지우기")[0];
  clear.props.onClick();
  assert.equal(focused, 1);
  assert.equal(harness.input().props.value, "");
  assert.equal(harness.closes, 0);
  assert.deepEqual(harness.pushes, []);
});

test("clearing recent history returns focus before its own button disappears", () => {
  const harness = createGlobalSearchHarness(catalog, ["MIT"]);
  const tree = harness.render();
  let focused = 0;
  harness.input(tree).props.ref.current = { focus() { focused += 1; } };
  const clear = findElements(tree, (element) => element.type === "button" && textContent(element) === "모두 지우기")[0];
  clear.props.onClick();
  assert.equal(focused, 1);
  assert.equal(findElements(harness.render(), (element) => element.type === "button" && textContent(element) === "모두 지우기").length, 0);
  assert.equal(harness.closes, 0);
});

test("global search lets IME confirm composition before executing one normal Enter submission", () => {
  const harness = createGlobalSearchHarness();
  const tree = harness.search("선형대수");
  const input = harness.input(tree);
  let prevented = 0;
  for (const nativeEvent of [{ isComposing: true, keyCode: 13 }, { isComposing: false, keyCode: 229 }]) {
    input.props.onKeyDown({ key: "Enter", nativeEvent, preventDefault() { prevented += 1; } });
  }
  assert.equal(prevented, 0);
  assert.deepEqual(harness.pushes, []);
  assert.deepEqual(harness.remembered, []);
  assert.equal(harness.closes, 0);
  assert.equal(harness.input().props.value, "선형대수");

  input.props.onKeyDown({ key: "Enter", nativeEvent: { isComposing: false, keyCode: 13 }, preventDefault() { prevented += 1; } });
  assert.equal(prevented, 1);
  assert.deepEqual(harness.pushes, [`/search?q=${encodeURIComponent("선형대수")}`]);
  assert.deepEqual(harness.remembered, ["선형대수"]);
  assert.equal(harness.closes, 1);
  assert.equal(harness.input().props.value, "");
});

test("academic-event classification requires program purpose, not a lecture-series format or public audience", () => {
  for (const format of ["course", "lecture_series", "seminar_series", "special_lecture", "workshop", "conference"]) {
    const explicitEvent = ["seminar_series", "special_lecture", "workshop", "conference"].includes(format);
    assert.equal(isAcademicEventFormat(format), explicitEvent, format);
    for (const stage of ["undergraduate", "graduate", "professional", "public", "unknown"]) {
      for (const purpose of [undefined, "academic-course", "public-program", "unknown"]) {
        const course = { ...catalog.courses[0], catalogFormat: format, academicStage: stage };
        if (purpose !== undefined) course.lectureSeriesContext = purpose;
        else delete course.lectureSeriesContext;
        assert.equal(isAcademicEvent(course), explicitEvent || (format === "lecture_series" && purpose === "public-program"), `${format}/${stage}/${purpose}`);
      }
    }
  }
});

test("global search groups program purpose consistently with the seminar destination", () => {
  const cases = [
    ["course", undefined, false],
    ["lecture_series", undefined, false],
    ["lecture_series", "unknown", false],
    ["lecture_series", "academic-course", false],
    ["lecture_series", "public-program", true],
    ["seminar_series", undefined, true],
    ["special_lecture", undefined, true],
    ["workshop", undefined, true],
    ["conference", undefined, true],
  ];
  for (const [format, purpose, academicEvent] of cases) {
    const course = { ...catalog.courses[0], id: `format-${format}-${purpose}`, title: "Grouping contract", catalogFormat: format, academicStage: "public" };
    if (purpose !== undefined) course.lectureSeriesContext = purpose;
    else delete course.lectureSeriesContext;
    const harness = createGlobalSearchHarness({ ...catalog, courses: [course], subjects: ["전체"], universities: [] });
    const tree = harness.search("Grouping contract");
    for (const [heading, expected] of [["search-courses-heading", !academicEvent], ["search-seminars-heading", academicEvent]]) {
      const sections = findElements(tree, (element) => element.type === "section" && element.props["aria-labelledby"] === heading);
      assert.equal(sections.length, Number(expected), `${format}/${purpose}: ${heading}`);
      if (expected) assert.equal(findElements(sections[0], (element) => element.type?.name === "Link" && element.props.href.startsWith("/courses/")).length, 1);
    }
  }
  const harness = createGlobalSearchHarness();
  const seminarLink = findElements(harness.render(), (element) => element.type?.name === "Link" && element.props.href === "/seminars")[0];
  const count = catalog.courses.filter(isAcademicEvent).length;
  assert.ok(textContent(seminarLink).includes(`${count}개 콘텐츠`));
});

test("global search submits an interest query without requiring or inventing a degree stage", () => {
  const shared = { ...catalog.courses[0], title: "Universal interest", subject: "컴퓨터과학", catalogFormat: "course" };
  const searchCatalog = { ...catalog, courses: [
    { ...shared, id: "introductory-learning", academicStage: "undergraduate" },
    { ...shared, id: "research-learning", academicStage: "graduate" },
    { ...shared, id: "public-learning", academicStage: "public" },
  ], subjects: ["전체"], universities: [] };
  const harness = createGlobalSearchHarness(searchCatalog);
  const tree = harness.search("Universal interest");
  const courseSection = findElements(tree, (element) => element.type === "section" && element.props["aria-labelledby"] === "search-courses-heading")[0];
  assert.equal(findElements(courseSection, (element) => element.type?.name === "Link" && element.props.href.startsWith("/courses/")).length, 3);
  assert.equal(findElements(tree, (element) => element.type === "select").length, 0);
  harness.input(tree).props.onKeyDown({ key: "Enter", nativeEvent: { isComposing: false, keyCode: 13 }, preventDefault() {} });
  assert.equal(harness.pushes.length, 1);
  const destination = new URL(harness.pushes[0], "https://openbound.test");
  assert.equal(destination.pathname, "/search");
  assert.equal(destination.searchParams.get("q"), "Universal interest");
  assert.equal(destination.searchParams.has("stage"), false);
});

test("instructor refinement counts only the chosen scope and preserves all selected URL conditions", () => {
  const base = catalog.courses.find((course) => course.id === "mit-18-06");
  const searchCatalog = { ...catalog, courses: [
    base,
    { ...base, id: "other-university", university: "Yale" },
    { ...base, id: "other-subject", subject: "컴퓨터과학" },
    { ...base, id: "other-stage", academicStage: "graduate" },
    { ...base, id: "other-level", normalizedLevel: "advanced" },
    { ...base, id: "other-format", catalogFormat: "conference" },
    { ...base, id: "other-completeness", completenessStatus: "partial" },
  ] };
  browserSearchParams = "q=Gilbert&university=MIT&subject=수학&stage=undergraduate&level=introductory&format=course&completeness=complete&sort=title&view=all&future=saved-scope";
  try {
    const state = readCatalogQueryState(Object.fromEntries(new URLSearchParams(browserSearchParams)));
    const shell = browserModule.exports.CatalogBrowser({
      mode: "browse", catalog: searchCatalog, viewer: { user: null, configured: false }, state,
      path: "/search", title: "검색 결과", description: "",
    });
    const rendered = browserContents(shell);
    const matches = findElements(rendered, (element) => element.type?.name === "Link" && textContent(element).includes("Gilbert Strang"));
    assert.equal(matches.length, 1);
    assert.ok(textContent(matches[0]).includes("교수자 · 1개 강의"));
    const destination = new URL(matches[0].props.href, "https://openbound.test");
    assert.equal(destination.pathname, "/search");
    assert.equal(destination.searchParams.get("q"), "Gilbert Strang");
    for (const [key, value] of new URLSearchParams(browserSearchParams)) {
      if (key !== "q") assert.equal(destination.searchParams.get(key), value, key);
    }
    assert.deepEqual(results(stateFromHref(destination.href), searchCatalog.courses).map((course) => course.id), [base.id]);
  } finally {
    browserSearchParams = "";
  }
});

test("an empty instructor scope offers no link that silently widens the learner's selection", () => {
  browserSearchParams = "q=Gilbert&university=Yale";
  try {
    const shell = browserModule.exports.CatalogBrowser({
      mode: "browse", catalog, viewer: { user: null, configured: false },
      state: readCatalogQueryState({ q: "Gilbert", university: "Yale" }),
      path: "/search", title: "검색 결과", description: "",
    });
    const rendered = browserContents(shell);
    assert.equal(findElements(rendered, (element) => element.type?.name === "CatalogCourseCard").length, 0);
    assert.equal(findElements(rendered, (element) => element.type?.name === "Link" && textContent(element).includes("Gilbert Strang")).length, 0);
  } finally {
    browserSearchParams = "";
  }
});

test("instructor navigation retains implicit degree, subject, university and event route scopes", () => {
  const base = catalog.courses.find((course) => course.id === "mit-18-06");
  const cases = [
    { mode: "undergraduate", path: "/undergraduate", course: base, patch: {}, expected: { stage: "undergraduate" } },
    { mode: "graduate", path: "/graduate", course: { ...base, academicStage: "graduate" }, patch: {}, expected: { stage: "graduate" } },
    { mode: "subject", path: "/subjects/mathematics", course: base, patch: { subject: base.subject }, expected: { subject: base.subject } },
    { mode: "university", path: "/universities/mit", course: base, patch: { university: base.university }, expected: { university: base.university } },
    { mode: "seminar", path: "/seminars", course: { ...base, catalogFormat: "conference" }, patch: {}, expected: { view: "all" } },
  ];
  browserSearchParams = "q=Gilbert";
  try {
    for (const entry of cases) {
      const shell = browserModule.exports.CatalogBrowser({
        mode: entry.mode, catalog: { ...catalog, courses: [entry.course] }, viewer: { user: null, configured: false },
        state: { ...readCatalogQueryState({ q: "Gilbert" }), ...entry.patch },
        path: entry.path, title: "검색 결과", description: "",
      });
      const rendered = browserContents(shell);
      const link = findElements(rendered, (element) => element.type?.name === "Link" && textContent(element).includes("Gilbert Strang"))[0];
      assert.ok(link, entry.mode);
      const destination = new URL(link.props.href, "https://openbound.test");
      assert.equal(destination.pathname, ["undergraduate", "graduate", "seminar"].includes(entry.mode) ? entry.path : "/search", entry.mode);
      for (const [key, value] of Object.entries(entry.expected)) assert.equal(destination.searchParams.get(key), value, entry.mode);
      if (["undergraduate", "graduate", "seminar"].includes(entry.mode)) {
        assert.equal(destination.searchParams.get("view"), "all");
        assert.equal(destination.searchParams.has("format"), false);
      }
    }
  } finally {
    browserSearchParams = "";
  }
});

test("degree whole-catalog and primary expansions cannot reintroduce public programs from the same academic stage", () => {
  const base = catalog.courses.find((course) => course.id === "mit-18-06");
  for (const stage of ["undergraduate", "graduate"]) {
    const academic = { ...base, id: `${stage}-academic-series`, catalogFormat: "lecture_series", lectureSeriesContext: "academic-course", academicStage: stage, normalizedLevel: stage === "graduate" ? "advanced" : "introductory" };
    const program = { ...academic, id: `${stage}-public-program`, lectureSeriesContext: "public-program" };
    const seminar = { ...academic, id: `${stage}-explicit-seminar`, catalogFormat: "seminar_series" };
    const searchCatalog = { ...catalog, courses: [academic, program, seminar] };
    for (const href of [`/${stage}?view=all`, getAcademicCollectionHref(stage, "primary")]) {
      const shell = browserModule.exports.CatalogBrowser({
        mode: stage, catalog: searchCatalog, viewer: { user: null, configured: false },
        state: stateFromHref(href), path: `/${stage}`, title: "강의", description: "",
      });
      const rendered = browserContents(shell);
      const cards = findElements(rendered, (element) => element.type?.name === "CatalogCourseCard");
      assert.deepEqual(cards.map((element) => element.props.course.id), [academic.id], href);
    }
  }
});

test("degree instructor refinement keeps the academic route, excludes same-stage events and preserves selected and future criteria", () => {
  const base = catalog.courses.find((course) => course.id === "mit-18-06");
  try {
    for (const stage of ["undergraduate", "graduate"]) {
      const academic = { ...base, id: `${stage}-academic`, academicStage: stage, catalogFormat: "lecture_series", lectureSeriesContext: "academic-course" };
      const program = { ...academic, id: `${stage}-event`, lectureSeriesContext: "public-program" };
      const searchCatalog = { ...catalog, courses: [academic, program] };
      browserSearchParams = `q=Gilbert&university=MIT&subject=수학&format=lecture_series&sort=title&future=kept-${stage}`;
      const shell = browserModule.exports.CatalogBrowser({
        mode: stage, catalog: searchCatalog, viewer: { user: null, configured: false },
        state: readCatalogQueryState(Object.fromEntries(new URLSearchParams(browserSearchParams))),
        path: `/${stage}`, title: "강의", description: "",
      });
      const rendered = browserContents(shell);
      const instructor = findElements(rendered, (element) => element.type?.name === "Link" && textContent(element).includes("Gilbert Strang"))[0];
      assert.ok(textContent(instructor).includes("교수자 · 1개 강의"), stage);
      const destination = new URL(instructor.props.href, "https://openbound.test");
      assert.equal(destination.pathname, `/${stage}`);
      assert.equal(destination.searchParams.get("view"), "all");
      assert.equal(destination.searchParams.get("stage"), stage);
      assert.equal(destination.searchParams.get("q"), "Gilbert Strang");
      for (const [key, value] of new URLSearchParams(browserSearchParams)) {
        if (key !== "q") assert.equal(destination.searchParams.get(key), value, `${stage}/${key}`);
      }
      const refined = browserContents(browserModule.exports.CatalogBrowser({
        mode: stage, catalog: searchCatalog, viewer: { user: null, configured: false },
        state: stateFromHref(destination.href), path: `/${stage}`, title: "강의", description: "",
      }));
      assert.deepEqual(findElements(refined, (element) => element.type?.name === "CatalogCourseCard").map((element) => element.props.course.id), [academic.id]);
    }
  } finally {
    browserSearchParams = "";
  }
});

test("global-search degree destination counts exclude same-stage public programs and explicit events", () => {
  const base = catalog.courses.find((course) => course.id === "mit-18-06");
  const items = ["undergraduate", "graduate"].flatMap((stage) => {
    const academic = { ...base, id: `${stage}-course`, academicStage: stage, catalogFormat: "lecture_series", lectureSeriesContext: "academic-course" };
    return [academic, { ...academic, id: `${stage}-program`, lectureSeriesContext: "public-program" }, { ...academic, id: `${stage}-seminar`, catalogFormat: "seminar_series" }];
  });
  const tree = createGlobalSearchHarness({ ...catalog, courses: items }).render();
  for (const stage of ["undergraduate", "graduate"]) {
    const link = findElements(tree, (element) => element.type?.name === "Link" && element.props.href === `/${stage}`)[0];
    assert.ok(link, stage);
    assert.ok(textContent(link).includes("1개 강의"), stage);
  }
  const events = findElements(tree, (element) => element.type?.name === "Link" && element.props.href === "/seminars")[0];
  assert.ok(textContent(events).includes("4개 콘텐츠"));
});

test("seminar instructor refinement retains purpose scope without widening to a lecture-series format union", () => {
  const base = catalog.courses.find((course) => course.id === "mit-18-06");
  const academic = { ...base, id: "same-instructor-course", catalogFormat: "lecture_series", academicStage: "graduate", lectureSeriesContext: "academic-course" };
  const program = { ...academic, id: "same-instructor-program", lectureSeriesContext: "public-program" };
  const candidates = { ...catalog, courses: [academic, program] };
  browserSearchParams = "q=Gilbert&stage=graduate&university=MIT&subject=수학&level=introductory&format=lecture_series&sort=title&view=all&future=kept";
  try {
    const state = readCatalogQueryState(Object.fromEntries(new URLSearchParams(browserSearchParams)));
    const shell = browserModule.exports.CatalogBrowser({
      mode: "seminar", catalog: candidates, viewer: { user: null, configured: false }, state,
      path: "/seminars", title: "세미나·특강", description: "",
    });
    const rendered = browserContents(shell);
    const cards = findElements(rendered, (element) => element.type?.name === "CatalogCourseCard");
    assert.deepEqual(cards.map((element) => element.props.course.id), [program.id]);
    const instructor = findElements(rendered, (element) => element.type?.name === "Link" && textContent(element).includes("Gilbert Strang"))[0];
    assert.ok(textContent(instructor).includes("교수자 · 1개 강의"));
    const destination = new URL(instructor.props.href, "https://openbound.test");
    assert.equal(destination.pathname, "/seminars");
    assert.equal(destination.searchParams.get("q"), "Gilbert Strang");
    for (const [key, value] of new URLSearchParams(browserSearchParams)) {
      if (key !== "q") assert.equal(destination.searchParams.get(key), value, key);
    }
    assert.deepEqual(results(stateFromHref(destination.href), candidates.courses.filter(isAcademicEvent)).map((course) => course.id), [program.id]);
  } finally {
    browserSearchParams = "";
  }
});

test("Oxford academic teaching remains reachable from degree, subject, university and universal search, never seminar results", () => {
  const oxford = catalog.courses.find((course) => course.id === "oxford-general-philosophy");
  assert.equal(oxford.lectureSeriesContext, "academic-course");
  assert.equal(isAcademicEvent(oxford), false);
  const scoped = { ...catalog, courses: [oxford] };
  for (const [mode, path, patch, expected] of [
    ["undergraduate", "/undergraduate", {}, true],
    ["subject", "/subjects/philosophy", { subject: oxford.subject }, true],
    ["university", "/universities/oxford", { university: oxford.university }, true],
    ["browse", "/search", {}, true],
    ["seminar", "/seminars", {}, false],
  ]) {
    const state = readCatalogQueryState({ q: "General Philosophy", view: "all", ...patch });
    const shell = browserModule.exports.CatalogBrowser({
      mode, catalog: scoped, viewer: { user: null, configured: false }, state, path, title: "검색 결과", description: "",
    });
    const rendered = browserContents(shell);
    const cards = findElements(rendered, (element) => element.type?.name === "CatalogCourseCard");
    assert.deepEqual(cards.map((element) => element.props.course.id), expected ? [oxford.id] : [], `${mode}: ${path}`);
  }
});

test("search results keep their destination navigation and detail context even with an empty query", () => {
  for (const query of ["", "MIT"]) {
    const state = readCatalogQueryState({ q: query, university: "MIT", level: "introductory" });
    const shell = browserModule.exports.CatalogBrowser({
      mode: "browse", catalog, viewer: { user: null, configured: false }, state,
      path: "/search", title: "선택한 조건의 강의", description: "",
    });
    const rendered = browserContents(shell);
    assert.equal(findElements(rendered, (element) => element.type?.name === "CatalogLocalNavigation").length, 0);
    assert.equal(findElements(rendered, (element) => element.type?.name === "CatalogStageNavigation").length, 0);
    const cards = findElements(rendered, (element) => element.type?.name === "CatalogCourseCard");
    assert.ok(cards.length > 0);
    for (const card of cards) {
      const href = new URL(card.props.href, "https://openbound.test");
      assert.equal(href.searchParams.get("from"), "search");
      assert.equal(href.searchParams.get("context"), query || "선택한 조건의 강의");
      const returned = new URL(href.searchParams.get("returnTo"), "https://openbound.test");
      assert.equal(returned.pathname, "/search");
      assert.equal(returned.searchParams.get("university"), "MIT");
      assert.equal(returned.searchParams.get("level"), "introductory");
    }
  }
  const shell = browserModule.exports.CatalogBrowser({
    mode: "browse", catalog, viewer: { user: null, configured: false },
    state: readCatalogQueryState({ view: "all" }), path: "/browse", title: "전체 강의", description: "",
  });
  const rendered = browserContents(shell);
  // Browse keeps the same local navigation in recommendation and full-list modes.
  const [local] = findElements(rendered, (element) => element.type?.name === "CatalogLocalNavigation");
  assert.equal(local.props.active, "all");
  assert.equal(local.props.rootPath, "/browse");
  assert.equal(new URL(local.props.activeHref, "https://openbound.test").searchParams.get("view"), "all");
  assert.equal(findElements(rendered, (element) => element.type?.name === "CatalogStageNavigation").length, 1);
});

test("zero results keep query and filter recovery separate without inventing a filter conflict",()=>{
  const shell=browserModule.exports.CatalogBrowser({mode:"browse",catalog,viewer:{user:null,configured:false},state:readCatalogQueryState({q:"존재하지않는강의xyz",university:"Yale"}),path:"/search",title:"검색 결과",description:""});
  const rendered=browserContents(shell);
  const message=findElements(rendered,element=>element.type==="section" && element.props.className==="catalog-empty-state")[0];
  assert.ok(message);
  const buttons=findElements(message,element=>element.type==="button");
  assert.deepEqual(buttons.map(element=>textContent(element)),["검색어 수정","Yale 제거"]);
  const [field] = findElements(rendered, element => element.type?.name === "CourseSearchField");
  const calls = [];
  field.props.fieldRef.current = { focus: () => calls.push("focus"), select: () => calls.push("select") };
  buttons[0].props.onClick();
  assert.deepEqual(calls, ["focus", "select"]);
  assert.equal(field.props.initialQuery, "존재하지않는강의xyz");
  const [sort] = findElements(rendered, element => element.type === "select" && element.props.value === "best-match");
  assert.ok(sort, "Sorting keeps its place when no results match");
  assert.equal(sort.props.disabled, true, "Do not offer an ineffective default sort");
  assert.doesNotMatch(textContent(message),/서로 겹치지/);
});

test("empty results prefer a single filter relaxation that restores matches", () => {
  const state = readCatalogQueryState({ subject: "심리학", university: "MIT", level: "introductory" });
  assert.equal(results(state).length, 0);
  assert.equal(results({ ...state, level: "" }).length, 0);
  assert.equal(results({ ...state, university: "" }).length, 1);
  assert.ok(results({ ...state, subject: "" }).length > results({ ...state, university: "" }).length);
  const shell = browserModule.exports.CatalogBrowser({
    mode: "browse", catalog, viewer: { user: null, configured: false },
    state, path: "/search", title: "검색 결과", description: "",
  });
  const message = findElements(browserContents(shell), (element) =>
    element.type === "section" && element.props.className === "catalog-empty-state")[0];
  const buttons = findElements(message, (element) => element.type === "button");
  assert.deepEqual(buttons.map((element) => textContent(element)), ["심리학 제거", "모든 필터 지우기"]);
});

test("recommended relaxation changes only one criterion after explicit activation", () => {
  const query = "subject=심리학&university=MIT&level=introductory&sort=title&view=all&future=first&future=second";
  const state = readCatalogQueryState(Object.fromEntries(new URLSearchParams(query)));
  try {
    browserSearchParams = query;
    browserPushes.length = 0;
    const tree = browserContents(browserModule.exports.CatalogBrowser({
      mode: "browse", catalog, viewer: { user: null, configured: false },
      state, path: "/search", title: "검색 결과", description: "",
    }));
    assert.deepEqual(browserPushes, [], "A recommendation alone must not change the URL");
    const button = findElements(tree, (element) => element.type === "button" && textContent(element) === "심리학 제거")[0];
    assert.ok(button);
    button.props.onClick();
    assert.equal(browserPushes.length, 1);
    const destination = new URL(browserPushes[0], "https://openbound.test");
    assert.equal(destination.pathname, "/search");
    assert.equal(destination.searchParams.has("subject"), false);
    for (const key of ["university", "level", "sort", "view", "future"]) {
      assert.deepEqual(destination.searchParams.getAll(key), new URLSearchParams(query).getAll(key));
    }
    assert.ok(results(stateFromHref(destination.href)).length > 0);
    assert.equal(state.subject, "심리학", "The original filter state remains unchanged");
  } finally {
    browserSearchParams = "";
    browserPushes.length = 0;
  }
});

test("multi-level and format scopes survive parsing, filtering and course return navigation", () => {
  const href = getAcademicCollectionHref("undergraduate", "next-level");
  const state = stateFromHref(href);
  assert.equal(state.level, "intermediate,advanced");
  assert.equal(state.format, "course,lecture_series");
  assert.equal(getCatalogLevelFilterLabel(state.level), "중급 · 고급");
  assert.equal(getCatalogFormatFilterLabel(state.format), "정규 강의 · 강의 시리즈");
  const candidates = catalog.courses.filter((course) => course.academicStage === "undergraduate");
  const expected = candidates.filter((course) => ["intermediate", "advanced"].includes(course.normalizedLevel) && ["course", "lecture_series"].includes(course.catalogFormat));
  assert.deepEqual(results(state, candidates), expected);
  assert.ok(results(state, candidates).every((course) => course.normalizedLevel !== "introductory"));
  const returned = stateFromHref(buildCatalogReturnPath("/undergraduate", state));
  assert.deepEqual(returned, state);
  assert.equal(readCatalogQueryState({ level: "intermediate,advanced,arbitrary" }).level, "");
  assert.equal(readCatalogQueryState({ format: "course,arbitrary" }).format, "");
  assert.equal(readCatalogQueryState({ level: "intermediate, intermediate, advanced" }).level, "intermediate,advanced");
});

test("Home offers a full entry only for actually available beginner academic courses", () => {
  const pilot = getLocalQaCatalog("current");
  const entry = getHomeStarterEntry(pilot.courses);
  const state = stateFromHref(entry.href);
  assert.equal(entry.kind, "full");
  assert.equal(state.coverage, "full");
  assert.equal(state.level, "introductory");
  const undergraduates = pilot.courses.filter((course) => course.academicStage === "undergraduate" && !isAcademicEvent(course));
  const fullIds = (items) => results(state, items).map(({ id }) => id).sort();
  assert.deepEqual(fullIds(undergraduates), ["mit-6-100l", oxford2018Id, "yale-evst-255"]);
  assert.deepEqual(fullIds(firstSixOxfordRows(undergraduates)), ["mit-6-100l", "yale-evst-255"]);
  assert.deepEqual(stateFromHref(buildCatalogReturnPath("/undergraduate", state)), state);

  const sample = pilot.courses.find(({ id }) => id === "mit-6-100l");
  const fallback = getHomeStarterEntry([
    ...firstSixOxfordRows(catalog.courses),
    { ...sample, academicStage: "graduate" },
    { ...sample, normalizedLevel: "intermediate" },
    { ...sample, catalogFormat: "lecture_series", lectureSeriesContext: "public-program" },
  ]);
  assert.deepEqual(fallback, { kind: "introductory", href: getAcademicCollectionHref("undergraduate", "primary") });
  assert.deepEqual(getHomeStarterEntry([]), { kind: "search", href: "/search" });
});

test("the full undergraduate starter scope keeps advanced controls closed without hiding the active format", () => {
  const pilot = getLocalQaCatalog("current");
  const state = stateFromHref(getHomeStarterEntry(pilot.courses).href);
  const render = (state) => browserContents(browserModule.exports.CatalogBrowser({
    mode: "undergraduate", catalog: pilot, viewer: { user: null, configured: false },
    state, path: "/undergraduate", title: "학부 강의", description: "",
  }));
  const filterToggle = (tree) => findElements(tree, (element) =>
    element.type === "button" && element.props["aria-controls"] === "catalog-filter-panel")[0];
  const tree = render(state);
  assert.equal(filterToggle(tree).props["aria-expanded"], false);
  assert.ok(findElements(tree, (el) => el.props["aria-label"] === "정규 강의 · 강의 시리즈 필터 제거").length);
  assert.equal(filterToggle(render({ ...state, university: "Yale" })).props["aria-expanded"], true);
  assert.equal(filterToggle(render({ ...state, coverage: "" })).props["aria-expanded"], true);
});

test("graduate primary expansion retains mixed level academic courses, not mixed-level events", () => {
  const base = catalog.courses.find((course) => course.academicStage === "graduate" && course.catalogFormat === "course");
  const candidates = [
    { ...base, id: "advanced", normalizedLevel: "advanced" },
    { ...base, id: "mixed", normalizedLevel: "mixed" },
    { ...base, id: "mixed-workshop", normalizedLevel: "mixed", catalogFormat: "workshop" },
    { ...base, id: "intro", normalizedLevel: "introductory" },
  ];
  assert.deepEqual(results(stateFromHref(getAcademicCollectionHref("graduate", "primary")), candidates).map((course) => course.id), ["advanced", "mixed"]);
});

test("degree-specific seminar expansion preserves the academic stage and permits explicit broadening", () => {
  const events = catalog.courses.filter(isAcademicEvent);
  for (const stage of ["undergraduate", "graduate"]) {
    const href = getAcademicCollectionHref(stage, "events");
    assert.equal(new URL(href, "https://openbound.test").pathname, "/seminars");
    const state = stateFromHref(href);
    assert.equal(state.stage, stage);
    assert.equal(state.view, "all");
    assert.deepEqual(results(state, events), events.filter((course) => course.academicStage === stage));
    const broadened = stateFromHref(buildCatalogReturnPath("/seminars", { ...state, stage: "" }));
    assert.deepEqual(results(broadened, events), events);
  }
});

test("facets expose choices available in degree, subject and university context, excluding only their own criterion", () => {
  const graduate = catalog.courses.filter((course) => course.academicStage === "graduate");
  const facets = getCatalogFacetOptions(graduate, readCatalogQueryState({ university: "MIT", subject: "컴퓨터과학" }));
  assert.deepEqual(facets.universities.toSorted(), ["MIT", "Stanford"]);
  assert.deepEqual(facets.subjects.toSorted(), [...new Set(graduate.filter((course) => course.university === "MIT").map((course) => course.subject))].toSorted());
  assert.deepEqual(facets.formats, ["course"]);
  assert.deepEqual(facets.levels, ["advanced"]);
  assert.equal(facets.universities.includes("Yale"), false);
  assert.equal(facets.formats.includes("conference"), false);
  const exact = readCatalogQueryState({ q: "MIT 선형대수", university: "MIT" });
  assert.deepEqual(getCatalogFacetOptions(catalog.courses, exact).subjects, ["수학"]);
});

test("an empty selected scope is never silently widened, and removing it explicitly restores results", () => {
  const graduate = catalog.courses.filter((course) => course.academicStage === "graduate");
  const state = readCatalogQueryState({ university: "Yale" });
  assert.equal(results(state, graduate).length, 0);
  const facets = getCatalogFacetOptions(graduate, state);
  assert.equal(facets.universities.includes("Yale"), false);
  assert.deepEqual(facets.universities.toSorted(), [...new Set(graduate.map((course) => course.university))].toSorted());
  assert.equal(state.university, "Yale");
  assert.equal(results({ ...state, university: "" }, graduate).length, graduate.length);
});

test("reduced motion respects either account or OS preference and is safe without browser globals", () => {
  for (const account of [false, true]) {
    for (const system of [false, true]) assert.equal(shouldReduceMotion(account, system), account || system);
  }
  const documentDescriptor = Object.getOwnPropertyDescriptor(globalThis, "document");
  const windowDescriptor = Object.getOwnPropertyDescriptor(globalThis, "window");
  try {
    delete globalThis.document;
    delete globalThis.window;
    assert.equal(prefersReducedMotion(), false);
    for (const account of [false, true]) {
      for (const system of [false, true]) {
        globalThis.document = { documentElement: { dataset: { reduceMotion: String(account) } } };
        globalThis.window = { matchMedia: (query) => {
          assert.equal(query, "(prefers-reduced-motion: reduce)");
          return { matches: system };
        } };
        assert.equal(prefersReducedMotion(), account || system);
      }
    }
  } finally {
    if (documentDescriptor) Object.defineProperty(globalThis, "document", documentDescriptor);
    else delete globalThis.document;
    if (windowDescriptor) Object.defineProperty(globalThis, "window", windowDescriptor);
    else delete globalThis.window;
  }
});
