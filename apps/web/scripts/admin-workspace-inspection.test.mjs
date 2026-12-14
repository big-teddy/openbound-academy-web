import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";
import { getLocalHomeCatalog } from "../src/data/catalog.ts";
import * as adminCatalog from "../src/data/admin-catalog.ts";
import * as localization from "../src/data/course-localization.ts";
import * as navigation from "../src/data/catalog-navigation.ts";

const catalog = getLocalHomeCatalog();
const algebra = catalog.courses.find((course) => course.id === "mit-18-06");
const mechanics = catalog.courses.find((course) => course.id === "mit-8-01sc");
assert.ok(algebra);
assert.ok(mechanics);
assert.equal(algebra.syllabus.length, 6);
assert.equal(algebra.lessons, 35);
const fixtureCatalog = { ...catalog, courses: [algebra, mechanics] };
const user = { id: "authorized-admin", email: null, displayName: "승인된 운영자" };
const Link = () => null;
const jsx = (type, props, key) => ({ type, props, key });
const loadedModule = { exports: {} };
vm.runInNewContext(ts.transpileModule(readFileSync(new URL("../src/components/admin/admin-workspace.tsx", import.meta.url), "utf8"), {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX },
}).outputText, {
  module: loadedModule,
  exports: loadedModule.exports,
  require: (name) => {
    if (name === "react/jsx-runtime") return { jsx, jsxs: jsx };
    if (name === "next/link") return { __esModule: true, default: Link };
    if (name === "@/data/admin-catalog") return adminCatalog;
    if (name === "@/data/course-localization") return localization;
    if (name === "@/data/catalog-navigation") return navigation;
    throw new Error(`Unexpected admin inspection dependency: ${name}`);
  },
});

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
const render = (overrides = {}) => loadedModule.exports.AdminWorkspace({ catalog: fixtureCatalog, user, params: {}, ...overrides });
const selected = (overrides = {}) => render({ params: { course: algebra.id }, ...overrides });
const reviewSection = (tree) => elements(tree, (element) => element.props?.id === "course-review")[0];
const links = (tree) => elements(tree, (element) => element.type === "a" || element.type === Link);
const asUrl = (href) => new URL(href, "https://openbound.example");

test("selected course review uses a focusable labelled section, not a tab panel or modal", () => {
  const section = reviewSection(selected());
  assert.ok(section);
  assert.equal(section.type, "section");
  assert.equal(section.props.tabIndex, -1);
  assert.equal(section.props["aria-labelledby"], "admin-course-review-title");
  assert.equal(section.props.role, undefined);
  assert.equal(section.props["aria-modal"], undefined);
  assert.equal(elements(section, (element) => element.props?.role === "tabpanel" || element.props?.role === "dialog").length, 0);
});

test("actual review presents Korean title with its original, source identity and connected versus official counts", () => {
  const section = reviewSection(selected());
  const presentation = localization.getCourseTitlePresentation(algebra);
  const heading = elements(section, (element) => element.type === "h2")[0];
  assert.equal(text(heading), presentation.title);
  assert.equal(elements(section, (element) => element.props?.lang === "en")[0].props.children, presentation.originalTitle);
  assert.match(text(section), /Openbound 한국어 번역/);
  assert.match(text(section), /MIT · 18\.06/);
  assert.match(text(section), /현재 연결 \/ 원본 전체6개 \/ 35개 회차/);
  assert.match(text(section), /공식 제공처MIT OpenCourseWare/);
  assert.ok(text(section).includes(algebra.description));
  const sourceLink = links(section).find((element) => text(element).startsWith("공식 출처 확인"));
  assert.equal(sourceLink.type, "a");
  assert.equal(sourceLink.props.href, algebra.sourceUrl);
  assert.equal(sourceLink.props.target, "_blank");
  assert.equal(sourceLink.props.rel, "noreferrer");
  assert.match(text(sourceLink), /새 탭에서 열림/);
  assert.equal(links(section).find((element) => text(element) === "학습자 화면 확인").props.href, "/courses/mit-18-06");
});

test("syllabus inspection uses native disclosure and lists only currently connected original lessons", () => {
  const section = reviewSection(selected());
  const disclosure = elements(section, (element) => element.type === "details")[0];
  assert.ok(disclosure);
  assert.equal(disclosure.props.open, undefined);
  assert.equal(text(elements(disclosure, (element) => element.type === "summary")[0]), "현재 연결된 목차 6개 확인");
  const lessons = elements(disclosure, (element) => element.type === "li");
  assert.equal(lessons.length, algebra.syllabus.length);
  assert.deepEqual(lessons.map((element) => text(elements(element, (candidate) => candidate.type === "strong")[0])), algebra.syllabus.map((lesson) => lesson.title));
  assert.deepEqual(lessons.map((element) => text(elements(element, (candidate) => candidate.type === "span")[0])), algebra.syllabus.map((lesson) => lesson.sourceLabel));
  assert.match(text(disclosure), /현재 연결된 회차이며, 공식 출처의 전체 목차와는 다를 수 있습니다/);
  assert.equal(elements(disclosure, (element) => element.props?.role === "tab" || element.props?.onClick).length, 0);
});

test("review entry and native catalog return preserve the applied filters and course identity", () => {
  const params = { q: "선형대수학", university: "MIT", check: "coverage", course: algebra.id };
  const tree = render({ params });
  const reviewLink = links(tree).find((element) => element.props["aria-label"] === "선형대수학 관리 상세 검토");
  assert.equal(reviewLink.type, "a");
  assert.equal(reviewLink.props.onClick, undefined);
  const destination = asUrl(reviewLink.props.href);
  assert.equal(destination.pathname, "/admin");
  assert.equal(destination.hash, "#course-review");
  assert.deepEqual([...destination.searchParams], [["q", "선형대수학"], ["university", "MIT"], ["check", "coverage"], ["course", algebra.id]]);
  const back = links(reviewSection(tree)).find((element) => text(element) === "목록으로 돌아가기");
  assert.equal(back.type, "a");
  assert.equal(back.props.onClick, undefined);
  const returnUrl = asUrl(back.props.href);
  assert.equal(returnUrl.pathname, "/admin");
  assert.equal(returnUrl.hash, "#catalog");
  assert.deepEqual([...returnUrl.searchParams], [["q", "선형대수학"], ["university", "MIT"], ["check", "coverage"]]);
  const returnTarget = elements(tree, (element) => element.props?.id === "catalog")[0];
  assert.equal(returnTarget.props.tabIndex, -1);
  assert.equal(returnTarget.props["aria-labelledby"], "admin-catalog-heading");
  const selectedRows = elements(tree, (element) => element.type === "tr" && element.props.className === "admin-row-selected");
  assert.equal(selectedRows.length, 1);
  assert.match(text(selectedRows[0]), /선형대수학Linear Algebra/);
});

test("unknown selected IDs produce an explicit empty review while keeping the filtered list and return path", () => {
  const params = { course: "unknown-course&role=admin#injected", q: "고전역학", university: "MIT", check: "coverage" };
  const tree = render({ params });
  const section = reviewSection(tree);
  assert.ok(section);
  assert.equal(section.type, "section");
  assert.equal(section.props.tabIndex, -1);
  assert.match(text(section), /선택한 강의를 찾을 수 없습니다/);
  assert.match(text(section), /현재 카탈로그에 없는 과정입니다\. 검색 조건은 유지되어 있습니다/);
  assert.doesNotMatch(text(section), /unknown-course|role=admin|injected/);
  assert.equal(elements(section, (element) => element.type === "details").length, 0);
  const back = asUrl(links(section).find((element) => text(element) === "현재 조건의 목록으로 돌아가기").props.href);
  assert.equal(back.pathname, "/admin");
  assert.equal(back.hash, "#catalog");
  assert.equal(back.searchParams.get("q"), "고전역학");
  assert.equal(back.searchParams.get("university"), "MIT");
  assert.equal(back.searchParams.get("check"), "coverage");
  assert.equal(back.searchParams.has("course"), false);
  const rows = elements(tree, (element) => element.type === "tbody")[0].props.children;
  assert.equal(rows.length, 1);
  assert.match(text(rows[0]), /고전역학/);
  assert.equal(elements(tree, (element) => element.props?.className === "admin-row-selected").length, 0);
});

test("absent or repeated selected IDs do not open a misleading inspection section", () => {
  for (const course of [undefined, "", "   ", [algebra.id], [algebra.id, mechanics.id]]) {
    assert.equal(reviewSection(render({ params: { course } })), undefined);
  }
  const byTitle = reviewSection(render({ params: { course: algebra.title } }));
  assert.match(text(byTitle), /선택한 강의를 찾을 수 없습니다/);
});

test("preview forms, resets, check queues, review links and return links remain on the preview route", () => {
  const tree = render({ preview: true, params: { q: "선형대수학", university: "MIT", check: "coverage", course: algebra.id } });
  const form = elements(tree, (element) => element.type === "form")[0];
  assert.equal(form.props.action, "/admin/preview#catalog");
  assert.equal(form.props.method, "get");
  const allLinks = links(tree);
  const reset = allLinks.find((element) => text(element) === "초기화");
  assert.equal(reset.props.href, "/admin/preview#catalog");
  const review = allLinks.find((element) => element.props["aria-label"] === "선형대수학 관리 상세 검토");
  assert.equal(review.type, "a");
  assert.equal(asUrl(review.props.href).pathname, "/admin/preview");
  assert.equal(asUrl(review.props.href).searchParams.get("course"), algebra.id);
  const back = allLinks.find((element) => text(element) === "목록으로 돌아가기");
  assert.equal(asUrl(back.props.href).pathname, "/admin/preview");
  const checks = elements(tree, (element) => element.props?.className === "admin-check-list")[0];
  assert.deepEqual(links(checks).map((element) => element.props.href), ["/admin/preview?check=translation#catalog", "/admin/preview?check=coverage#catalog"]);
  for (const link of allLinks.filter((element) => element.props.href.startsWith("/admin"))) {
    if (text(link) === "관리자 로그인") assert.equal(link.props.href, "/admin");
    else assert.equal(asUrl(link.props.href).pathname, "/admin/preview", text(link));
  }
  const empty = render({ preview: true, params: { q: "missing-result", course: "unknown-course" } });
  assert.equal(links(empty).find((element) => text(element) === "전체 목록 보기").props.href, "/admin/preview#catalog");
  assert.equal(asUrl(links(reviewSection(empty)).find((element) => text(element) === "현재 조건의 목록으로 돌아가기").props.href).pathname, "/admin/preview");
});

test("intentional preview notice is not presented as a remote outage or an authorized operating identity", () => {
  const tree = render({ preview: true });
  assert.equal(elements(tree, (element) => element.props?.className === "admin-preview-notice").length, 1);
  assert.equal(elements(tree, (element) => element.props?.className === "admin-data-warning").length, 0);
  assert.match(text(tree), /로컬 관리자 화면 미리보기/);
  assert.match(text(tree), /실제 강의 수정·게시·관리자 권한 변경은 실행하지 않습니다/);
  assert.match(text(tree), /화면 미리보기/);
  assert.doesNotMatch(text(tree), /승인된 운영자|운영 데이터 연결을 먼저 확인|연결을 복구한 뒤/);
  assert.equal(elements(tree, (element) => element.type === "dl")[0].props["aria-label"], "미리보기 샘플 현황");
  assert.match(text(elements(tree, (element) => element.type === "caption")[0]), /미리보기 샘플 카탈로그/);
  assert.equal(elements(tree, (element) => element.type === "form" && element.props.method !== "get").length, 0);
  assert.deepEqual(elements(tree, (element) => element.type === "button").map(text), ["적용"]);
});

test("default operating mode retains its protected workspace navigation and honest fallback warning", () => {
  const live = render({ catalog: { ...fixtureCatalog, source: "supabase" } });
  assert.equal(elements(live, (element) => element.props?.className === "admin-preview-notice").length, 0);
  assert.equal(elements(live, (element) => element.props?.className === "admin-data-warning").length, 0);
  assert.match(text(live), /승인된 운영자/);
  assert.equal(elements(live, (element) => element.type === "form")[0].props.action, "/admin#catalog");
  assert.equal(links(live).find((element) => text(element) === "계정 설정").props.href, "/account?section=overview");
  assert.equal(elements(live, (element) => element.type === "dl")[0].props["aria-label"], "현재 카탈로그 현황");
  const fallback = render();
  assert.equal(elements(fallback, (element) => element.props?.className === "admin-data-warning").length, 1);
  assert.equal(elements(fallback, (element) => element.props?.className === "admin-preview-notice").length, 0);
  assert.match(text(fallback), /운영 카탈로그의 실제 현황으로 판단하지 마세요/);
});

test("unreviewed names and zero connected lessons remain explicit rather than claiming a complete course", () => {
  const course = { ...algebra, id: "unreviewed-course", title: "Source Original Name", syllabus: [] };
  const tree = render({ catalog: { ...fixtureCatalog, courses: [course] }, params: { course: course.id } });
  const section = reviewSection(tree);
  assert.equal(text(elements(section, (element) => element.type === "h2")[0]), course.title);
  assert.match(text(section), /한국어 제목 미검토/);
  assert.equal(elements(section, (element) => element.props?.lang === "en").length, 0);
  assert.match(text(section), /0개 \/ 35개 회차/);
  const disclosure = elements(section, (element) => element.type === "details")[0];
  assert.equal(text(elements(disclosure, (element) => element.type === "summary")[0]), "현재 연결된 목차 0개 확인");
  assert.match(text(disclosure), /아직 연결된 회차가 없습니다/);
  assert.equal(elements(disclosure, (element) => element.type === "li").length, 0);
});
