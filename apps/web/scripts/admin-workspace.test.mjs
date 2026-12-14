import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";
import { getLocalHomeCatalog } from "../src/data/catalog.ts";
import * as navigation from "../src/data/catalog-navigation.ts";
import * as localization from "../src/data/course-localization.ts";
import * as adminCatalog from "../src/data/admin-catalog.ts";

const catalog = getLocalHomeCatalog();
const course = (id) => {
  const item = catalog.courses.find((candidate) => candidate.id === id);
  assert.ok(item, `Fixture must include ${id}`);
  return item;
};
const mechanics = course("mit-8-01sc");
const algebra = course("mit-18-06");
const unreviewed = {
  ...algebra, id: "unreviewed-topic", title: "Unreviewed Topic", lessons: algebra.syllabus.length,
  description: "An unreviewed topic.", subject: "컴퓨터과학", university: "Yale", source: "Open Yale Courses",
  lastVerified: "not-a-date",
};
const stale = {
  ...course("stanford-cs229"), title: "Machine Learning: revised", description: "A revised course overview.",
};
const fixtureCatalog = { ...catalog, courses: [mechanics, algebra, unreviewed, stale] };
const filter = (params = {}) => adminCatalog.readAdminCatalogFilter(params);
const ids = (items) => items.map((item) => item.id).sort();
const viewer = { id: "verified-admin", email: null, displayName: "운영 담당자" };

test("admin filters accept only bounded query strings and supported read-only checks", () => {
  assert.deepEqual(filter({ q: "  MIT 선형대수  ", university: "  MIT  ", check: "coverage" }), {
    query: "MIT 선형대수", university: "MIT", check: "coverage",
  });
  assert.deepEqual(filter({ q: ["first", "second"], university: ["MIT"], check: "publish" }), {
    query: "", university: "", check: "all",
  });
  assert.equal(filter({ q: "x".repeat(400), university: "x".repeat(400) }).query.length, 160);
  assert.equal(filter({ q: "x".repeat(400), university: "x".repeat(400) }).university.length, 160);
  assert.equal(filter({ check: "translation" }).check, "translation");
  assert.equal(filter({ check: "thumbnail" }).check, "all", "Presentation fallbacks cannot prove raw thumbnail review state");
});

test("admin title search finds both reviewed Korean and original course names", () => {
  for (const query of ["선형대수학", "Linear Algebra", "MIT 선형대수"]) {
    assert.deepEqual(ids(adminCatalog.filterAdminCatalog(fixtureCatalog, filter({ q: query }))), [algebra.id], query);
  }
  assert.deepEqual(ids(adminCatalog.filterAdminCatalog(fixtureCatalog, filter({ q: "고전역학" }))), [mechanics.id]);
});

test("admin query, exact institution and check criteria stay conjunctive", () => {
  assert.deepEqual(ids(adminCatalog.filterAdminCatalog(fixtureCatalog, filter({ university: "MIT", check: "coverage" }))), [algebra.id, mechanics.id].sort());
  assert.deepEqual(ids(adminCatalog.filterAdminCatalog(fixtureCatalog, filter({ q: "선형대수", university: "Yale" }))), []);
  assert.deepEqual(ids(adminCatalog.filterAdminCatalog(fixtureCatalog, filter({ q: "MIT Yale 선형대수" }))), []);
  assert.deepEqual(ids(adminCatalog.filterAdminCatalog(fixtureCatalog, filter({ university: "MIT", check: "translation" }))), []);
  assert.deepEqual(ids(adminCatalog.filterAdminCatalog(fixtureCatalog, filter({ university: "Unknown University" }))), []);
});

test("translation review catches unknown courses and stale source titles without inventing translations", () => {
  assert.deepEqual(ids(adminCatalog.filterAdminCatalog(fixtureCatalog, filter({ check: "translation" }))), [stale.id, unreviewed.id].sort());
  assert.deepEqual(ids(adminCatalog.filterAdminCatalog(fixtureCatalog, filter({ university: "Yale", check: "translation" }))), [unreviewed.id]);
  assert.equal(localization.getCourseKoreanTitle(stale), null);
  assert.equal(localization.getCourseTitle(stale), stale.title);
});

test("admin coverage compares connected path length with the official count, not completion labels", () => {
  const sixOfTwenty = { ...mechanics, lessons: 20, syllabus: mechanics.syllabus.slice(0, 6), completenessStatus: "complete" };
  const sixOfSix = { ...sixOfTwenty, lessons: 6 };
  assert.equal(adminCatalog.hasUnconnectedLectures(sixOfTwenty), true);
  assert.equal(adminCatalog.hasUnconnectedLectures(sixOfSix), false);
  assert.equal(adminCatalog.hasUnconnectedLectures({ ...sixOfSix, lessons: 4 }), false, "An over-connected path must not be called unconnected");
  assert.equal(adminCatalog.hasUnconnectedLectures({ ...sixOfSix, syllabus: [] }), true);
});

test("summary counts derive from actual items and do not mutate or promote fallback data", () => {
  const before = JSON.stringify(fixtureCatalog);
  const expected = { total: 4, translated: 2, incomplete: 3, universities: 3 };
  assert.deepEqual(adminCatalog.getAdminCatalogSummary(fixtureCatalog), expected);
  assert.deepEqual(adminCatalog.getAdminCatalogSummary({ ...fixtureCatalog, source: "supabase" }), expected);
  assert.deepEqual(adminCatalog.getAdminCatalogSummary({ ...fixtureCatalog, courses: [] }), {
    total: 0, translated: 0, incomplete: 0, universities: 0,
  });
  adminCatalog.filterAdminCatalog(fixtureCatalog, filter());
  assert.equal(JSON.stringify(fixtureCatalog), before);
});

const jsx = (type, props, key) => ({ type, props, key });
const Link = () => null;
const AuthSheet = () => null;
function loadTsx(path, requireModule) {
  const loadedModule = { exports: {} };
  vm.runInNewContext(ts.transpileModule(readFileSync(new URL(path, import.meta.url), "utf8"), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX },
  }).outputText, {
    module: loadedModule, exports: loadedModule.exports,
    require: (name) => {
      if (name === "react/jsx-runtime") return { jsx, jsxs: jsx };
      if (name === "next/link") return { __esModule: true, default: Link };
      return requireModule(name);
    },
  });
  return loadedModule.exports;
}
function elements(tree, predicate) {
  if (Array.isArray(tree)) return tree.flatMap((child) => elements(child, predicate));
  if (!tree || typeof tree !== "object") return [];
  return [...(predicate(tree) ? [tree] : []), ...elements(tree.props?.children, predicate)];
}
function text(tree) {
  if (Array.isArray(tree)) return tree.map(text).join("");
  if (tree === null || tree === undefined || typeof tree === "boolean") return "";
  if (typeof tree !== "object") return String(tree);
  return text(tree.props?.children);
}
const workspaceModule = loadTsx("../src/components/admin/admin-workspace.tsx", (name) => {
  if (name === "@/data/catalog-navigation") return navigation;
  if (name === "@/data/course-localization") return localization;
  if (name === "@/data/admin-catalog") return adminCatalog;
  throw new Error(`Unexpected workspace dependency: ${name}`);
});
const renderWorkspace = (overrides = {}) => workspaceModule.AdminWorkspace({ catalog: fixtureCatalog, user: viewer, params: {}, ...overrides });

test("actual admin workspace renders Korean names beside canonical originals and source counts", () => {
  const tree = renderWorkspace({ params: { q: "선형대수" } });
  const rows = elements(tree, (element) => element.type === "tbody")[0].props.children;
  assert.equal(rows.length, 1);
  assert.match(text(rows[0]), /선형대수학Linear Algebra18\.06/);
  assert.match(text(rows[0]), new RegExp(`${algebra.syllabus.length} / ${algebra.lessons}`));
  assert.equal(elements(rows[0], (element) => element.props?.lang === "en")[0].props.children, "Linear Algebra");
  assert.equal(elements(rows[0], (element) => element.type === Link && element.props["aria-label"] === "선형대수학 학습자 화면 확인")[0].props.href, "/courses/mit-18-06");
});

test("actual workspace flags invalid verification dates instead of fabricating a valid date", () => {
  const tree = renderWorkspace({ params: { q: "Unreviewed Topic" } });
  const rows = elements(tree, (element) => element.type === "tbody")[0].props.children;
  assert.equal(rows.length, 1);
  assert.match(text(rows[0]), /한국어 제목 미검토/);
  assert.match(text(rows[0]), /확인 필요/);
  assert.doesNotMatch(text(rows[0]), /Invalid Date|NaN/);
});

test("fallback workspace visibly distinguishes preview numbers from operational status, including zero", () => {
  for (const courses of [fixtureCatalog.courses, []]) {
    const tree = renderWorkspace({ catalog: { ...fixtureCatalog, source: "local-fixture", courses } });
    assert.match(text(tree), /현재 목록은 로컬 대체 데이터입니다/);
    assert.match(text(tree), /운영 카탈로그의 실제 현황으로 판단하지 마세요/);
    assert.equal(elements(tree, (element) => element.type === "dl")[0].props["aria-label"], "대체 데이터 현황");
    assert.match(text(tree), /미리보기 강의/);
    assert.doesNotMatch(text(tree), /모두 정상|문제가 없습니다|정상 연결/);
  }
  const live = renderWorkspace({ catalog: { ...fixtureCatalog, source: "supabase" } });
  assert.equal(elements(live, (element) => element.props?.className === "admin-data-warning").length, 0);
  assert.equal(elements(live, (element) => element.type === "dl")[0].props["aria-label"], "현재 카탈로그 현황");
});

test("actual workspace has only a GET filter form and does not expose publishing or rights mutations", () => {
  const tree = renderWorkspace();
  const forms = elements(tree, (element) => element.type === "form");
  assert.equal(forms.length, 1);
  assert.equal(forms[0].props.method, "get");
  assert.equal(forms[0].props.action, "/admin#catalog");
  assert.deepEqual(elements(tree, (element) => element.type === "input").map((element) => element.props.name), ["q"]);
  assert.deepEqual(elements(tree, (element) => element.type === "button").map((element) => text(element)), ["적용"]);
  assert.match(text(tree), /조회·점검 전용/);
  assert.match(text(tree), /강의 수정·게시·계정 권한 변경은 실행하지 않습니다/);
  assert.equal(elements(tree, (element) => element.type === Link && /thumbnail/.test(element.props.href ?? "")).length, 0);
});

test("empty filtered workspace offers an explicit reset without widening the selected filter silently", () => {
  const tree = renderWorkspace({ params: { q: "선형대수", university: "Yale", check: "coverage" } });
  assert.match(text(tree), /조건에 맞는 강의가 없습니다/);
  assert.equal(elements(tree, (element) => element.type === "input" && element.props.name === "q")[0].props.defaultValue, "선형대수");
  assert.equal(elements(tree, (element) => element.type === "select" && element.props.name === "university")[0].props.defaultValue, "Yale");
  assert.equal(elements(tree, (element) => element.type === "tbody")[0].props.children.length, 0);
  assert.equal(elements(tree, (element) => element.type === Link && text(element) === "전체 목록 보기")[0].props.href, "/admin#catalog");
});

test("unknown institution filters stay visible instead of appearing to select all institutions", () => {
  const unknown = "Unknown University";
  const tree = renderWorkspace({ params: { university: unknown } });
  const select = elements(tree, (element) => element.type === "select" && element.props.name === "university")[0];
  const options = elements(select, (element) => element.type === "option");
  assert.equal(select.props.defaultValue, unknown);
  assert.equal(options.filter((option) => option.props.value === unknown).length, 1);
  assert.equal(text(options.find((option) => option.props.value === unknown)), `${unknown} · 현재 목록에 없음`);
  assert.equal(options.filter((option) => option.props.value === "").length, 1);
  assert.equal(elements(tree, (element) => element.type === "tbody")[0].props.children.length, 0);
  assert.match(text(tree), /조건에 맞는 강의가 없습니다/);
});

test("known and empty institution selections do not add duplicate or unavailable options", () => {
  const expectedValues = ["", ...new Set(fixtureCatalog.courses.map((item) => item.university))].sort();
  for (const university of ["MIT", ""]) {
    const tree = renderWorkspace({ params: { university } });
    const select = elements(tree, (element) => element.type === "select" && element.props.name === "university")[0];
    const options = elements(select, (element) => element.type === "option");
    const values = options.map((option) => option.props.value);
    assert.equal(select.props.defaultValue, university);
    assert.deepEqual(values.toSorted(), expectedValues);
    assert.equal(new Set(values).size, values.length);
    assert.doesNotMatch(text(select), /현재 목록에 없음/);
  }
});

test("filter form keys follow only the normalized URL tuple and change for each applied condition", () => {
  const formFor = (params) => elements(renderWorkspace({ params }), (element) => element.type === "form")[0];
  const baseline = formFor({ q: "  선형대수  ", university: " MIT ", check: "all" });
  assert.equal(baseline.key, JSON.stringify(["선형대수", "MIT", "all"]));
  assert.equal(formFor({ check: "unsupported", university: "MIT", q: "선형대수", ignored: "value" }).key, baseline.key);
  assert.equal(formFor({ q: "x".repeat(200), university: "MIT" }).key, formFor({ q: "x".repeat(160), university: "MIT" }).key);
  for (const params of [
    { q: "고전역학", university: "MIT", check: "all" },
    { q: "선형대수", university: "Yale", check: "all" },
    { q: "선형대수", university: "MIT", check: "coverage" },
    {},
  ]) {
    assert.notEqual(formFor(params).key, baseline.key);
  }
  assert.notEqual(formFor({ q: "a|b", university: "c" }).key, formFor({ q: "a", university: "b|c" }).key);
  assert.equal(elements(baseline, (element) => element.type === "input")[0].props.defaultValue, "선형대수");
  assert.deepEqual(elements(baseline, (element) => element.type === "select").map((element) => element.props.defaultValue), ["MIT", "all"]);
});

let gateStates = [];
let gateCursor = 0;
const gateModule = loadTsx("../src/components/admin/admin-access-screen.tsx", (name) => {
  if (name === "@/components/auth/auth-sheet") return { AuthSheet };
  if (name === "react") return { useState: (initial) => {
    const index = gateCursor++;
    if (!(index in gateStates)) gateStates[index] = initial;
    return [gateStates[index], (next) => { gateStates[index] = typeof next === "function" ? next(gateStates[index]) : next; }];
  } };
  if (name === "@phosphor-icons/react") return { LockKey: () => null, ArrowRight: () => null };
  throw new Error(`Unexpected access-screen dependency: ${name}`);
});
function renderGate(props, reset = true) {
  if (reset) gateStates = [];
  gateCursor = 0;
  return gateModule.AdminAccessScreen(props);
}

test("guest admin gate opens and closes the ordinary auth sheet only when login is configured", () => {
  const props = { status: "signed-out", configured: true };
  let tree = renderGate(props);
  assert.match(text(tree), /관리자 계정으로 로그인하세요/);
  assert.match(text(tree), /일반 학습은 로그인 없이 계속/);
  assert.equal(elements(tree, (element) => element.type === AuthSheet)[0].props.open, false);
  elements(tree, (element) => element.type === "button" && text(element) === "관리자 로그인")[0].props.onClick();
  tree = renderGate(props, false);
  const auth = elements(tree, (element) => element.type === AuthSheet)[0];
  assert.equal(auth.props.open, true);
  assert.equal(auth.props.viewer, null);
  assert.equal(auth.props.purpose, "admin", "The admin entry must explain its distinct purpose without granting access");
  auth.props.onClose();
  assert.equal(elements(renderGate(props, false), (element) => element.type === AuthSheet)[0].props.open, false);
});

test("forbidden and unavailable gates never expose a misleading login or data-mutation action", () => {
  const forbidden = renderGate({ status: "forbidden", configured: true });
  assert.match(text(forbidden), /관리자 권한이 없는 계정/);
  assert.equal(elements(forbidden, (element) => element.type === "button").length, 0);
  assert.equal(elements(forbidden, (element) => element.type === Link && text(element) === "내 계정 확인")[0].props.href, "/account?section=overview");
  const unavailable = renderGate({ status: "unavailable", configured: false });
  assert.match(text(unavailable), /인증 연결이 준비되지 않았습니다/);
  assert.equal(elements(unavailable, (element) => element.type === "button").length, 0);
  assert.equal(elements(unavailable, (element) => element.type === "a" && element.props.href === "/admin").length, 0);
  assert.equal(elements(unavailable, (element) => element.type === AuthSheet)[0].props.configured, false);
  const retryable = renderGate({ status: "unavailable", configured: true });
  assert.equal(elements(retryable, (element) => element.type === "a" && text(element) === "연결 다시 확인")[0].props.href, "/admin");
});

const AdminAccessScreen = () => null;
const AdminOperationsDashboard = () => null;
let accessState = { status: "signed-out", configured: true };
let catalogCalls = 0;
const pageModule = loadTsx("../src/app/admin/content/courses/page.tsx", (name) => {
  if (name === "@/components/admin/admin-access-screen") return { AdminAccessScreen };
  if (name === "@/components/admin/admin-operations-dashboard") return { AdminOperationsDashboard };
  if (name === "@/lib/auth/admin-access") return { getAdminAccess: async () => accessState };
  if (name === "@/lib/admin/preview-policy") return { isAdminPreviewEnabled: () => false };
  if (name === "@/data/catalog-server") return { getPublishedCatalog: async () => { catalogCalls++; return fixtureCatalog; } };
  if (name === "../../admin.css") return {};
  throw new Error(`Unexpected admin-page dependency: ${name}`);
});

test("actual admin route does not load catalog data or await search params before authorization", async () => {
  for (const state of [
    { status: "signed-out", configured: true },
    { status: "forbidden", configured: true },
    { status: "unavailable", configured: true },
    { status: "unavailable", configured: false },
  ]) {
    accessState = state;
    catalogCalls = 0;
    const searchParams = { then() { assert.fail("Unauthorized requests must not inspect catalog filter params"); } };
    const tree = await pageModule.default({ searchParams });
    assert.equal(tree.type, AdminAccessScreen);
    assert.equal(tree.props.status, state.status);
    assert.equal(tree.props.configured, state.configured);
    assert.equal(catalogCalls, 0);
  }
});

test("authorized route passes verified identity and never serializes the learner fallback into live operations", async () => {
  accessState = { status: "authorized", configured: true, user: viewer };
  catalogCalls = 0;
  const params = { q: "고전역학", university: "MIT", check: "coverage" };
  const tree = await pageModule.default({ searchParams: Promise.resolve(params) });
  assert.equal(catalogCalls, 0);
  assert.equal(tree.type, AdminOperationsDashboard);
  assert.equal(tree.props.catalog, undefined);
  assert.equal(tree.props.user, viewer);
  assert.equal(tree.props.params, undefined);
  assert.equal(tree.props.mode, "live");
});
