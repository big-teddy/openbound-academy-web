import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";
import { getLocalHomeCatalog } from "../src/data/catalog.ts";
import * as newContent from "../src/data/new-content.ts";
import * as navigation from "../src/data/catalog-navigation.ts";
import * as studyFacts from "../src/data/course-study-facts.ts";
import * as courseLocalization from "../src/data/course-localization.ts";
import * as entryContext from "../src/data/course-entry-context.ts";

const jsx = (type, props, key) => ({ type, props, key });
const Fragment = Symbol("Fragment");
const source = readFileSync(new URL("../src/components/discovery/new-updated-experience.tsx", import.meta.url), "utf8");
const compiled = ts.transpileModule(`${source}\nexport { NewContentCard };`, {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX },
}).outputText;
const componentModule = { exports: {} };
const dependencies = {
  "react/jsx-runtime": { jsx, jsxs: jsx, Fragment },
  react: {
    useState: (initial) => [typeof initial === "function" ? initial() : initial, () => {}],
    useRef: (current) => ({ current }), useEffect: () => {},
  },
  "next/link": { __esModule: true, default: "a" },
  "@phosphor-icons/react": { ArrowRight: "svg", BookmarkSimple: "svg", Check: "svg" },
  "@/components/discovery/discovery-shell": { DiscoveryShell: ({ children }) => jsx("shell", { children }) },
  "@/components/media/course-thumbnail-image": { CourseThumbnailImage: (props) => jsx("thumbnail", props) },
  "@/components/ui/course-save-button": { CourseSaveButton: ({ label, saved, className, disabled, pending, onToggle }) => jsx("button", {
    type: "button", className, disabled, "aria-disabled": disabled || pending || undefined, "aria-busy": pending || undefined,
    "aria-pressed": saved, "aria-label": `${label} ${saved ? "저장 취소" : "저장"}`, onClick: onToggle,
  }) },
  "@/components/navigation/use-course-return-focus": { useCourseReturnFocus: () => {} },
  "@/data/catalog-navigation": navigation,
  "@/data/course-study-facts": studyFacts,
  "@/data/course-localization": courseLocalization,
  "@/data/new-content": newContent,
  "@/data/course-entry-context": entryContext,
  "@/lib/learning/use-saved-courses": {
    useSavedCourses: () => ({ savedIds: new Set(), ready: true, setCourseSaved: async () => ({ ok: true, synced: false }) }),
  },
};
vm.runInNewContext(compiled, {
  module: componentModule, exports: componentModule.exports,
  require: (name) => {
    assert.ok(Object.hasOwn(dependencies, name), `Unexpected component dependency: ${name}`);
    return dependencies[name];
  },
});

function expand(tree) {
  if (Array.isArray(tree)) return tree.map(expand);
  if (!tree || typeof tree !== "object") return tree;
  if (typeof tree.type === "function") return expand(tree.type(tree.props));
  return { ...tree, props: { ...tree.props, children: expand(tree.props?.children) } };
}
function find(tree, predicate) {
  if (Array.isArray(tree)) return tree.flatMap((child) => find(child, predicate));
  if (!tree || typeof tree !== "object") return [];
  return [...(predicate(tree) ? [tree] : []), ...find(tree.props?.children, predicate)];
}
function text(tree) {
  if (typeof tree === "string" || typeof tree === "number") return String(tree);
  if (Array.isArray(tree)) return tree.map(text).join("");
  return tree && typeof tree === "object" ? text(tree.props?.children) : "";
}
const withClass = (className) => (element) => element.props?.className?.split(" ").includes(className);
const articles = (tree) => find(tree, (element) => element.type === "article");
const links = (tree) => find(tree, (element) => element.type === "a");
const catalog = getLocalHomeCatalog();
const base = newContent.getNewContentEntries(catalog)[0];
const context = { kind: "new", label: "새 콘텐츠", href: "/new?scope=sessions" };
function card(entry = base, featured = false) {
  return expand(componentModule.exports.NewContentCard({
    entry, context, featured, saved: false, saveReady: true, pending: false, onSave: () => {},
  }));
}
function experience(data = catalog, scope = "all") {
  return expand(componentModule.exports.NewUpdatedExperience({ catalog: data, scope, viewer: { user: null } }));
}

test("featured and poster cards each expose one named restoration link, never duplicate art navigation", () => {
  for (const featured of [true, false]) {
    const tree = card(base, featured);
    assert.equal(articles(tree).length, 1);
    const targets = find(tree, (element) => element.props?.["data-course-return-focus"] === true);
    assert.equal(targets.length, 1);
    assert.equal(targets[0].type, "a");
    assert.equal(links(tree).length, 1);
    assert.equal(targets[0].props["aria-label"], `${courseLocalization.getCourseTitle(base.course)} 프로그램 살펴보기`);
    assert.notEqual(targets[0].props["aria-hidden"], true);
    assert.notEqual(targets[0].props.tabIndex, -1);
    assert.equal(find(tree, (element) => element.type === "thumbnail").length, 1);
    assert.equal(find(tree, withClass("new-content-save")).length, 1);
  }
});

test("rendered event eyebrows, headline and actions distinguish all five change semantics", () => {
  const cases = [
    ["new_to_openbound", "Openbound에 새로 추가", "프로그램 살펴보기", true],
    ["new_learning_object", "새로 공개된 강의", "프로그램 살펴보기", true],
    ["new_session", "새 회차 공개", "추가된 회차 보기", false],
    ["new_edition", "새 에디션 공개", "새 에디션 살펴보기", false],
    ["major_update", "학습 콘텐츠 업데이트", "업데이트 살펴보기", false],
  ];
  for (const [eventType, label, action, wholeCourse] of cases) {
    const entry = { ...base, event: { ...base.event, eventType, title: "확인된 변경 제목", targetLessonId: base.course.syllabus[0].id } };
    for (const featured of [true, false]) {
      const tree = card(entry, featured);
      const title = wholeCourse ? courseLocalization.getCourseTitle(base.course) : entry.event.title;
      const eyebrow = find(tree, withClass("new-content-event"))[0];
      assert.equal(text(eyebrow), featured ? `${label} · 2026년 8월` : label);
      assert.deepEqual(find(eyebrow, (element) => element.type === "time").map((time) => time.props.dateTime), featured ? ["2026-08"] : []);
      assert.equal(text(find(tree, (element) => element.type === (featured ? "h2" : "h3"))[0]), title);
      assert.equal(links(tree)[0].props["aria-label"], `${title} ${action}`);
      if (featured) assert.equal(text(find(tree, withClass("new-content-cta"))[0]), action);
    }
  }
});

test("source art uses only the observed thumbnail URL, with no guessed max-resolution substitution", () => {
  const original = {
    ...base.course,
    image: "https://i.ytimg.com/vi/source12345/maxresdefault.jpg",
    thumbnail: { ...base.course.thumbnail, kind: "youtube-original", sourceId: "source12345", url: "https://i.ytimg.com/vi/source12345/hqdefault.jpg" },
  };
  const editorial = { ...base.course, thumbnail: { kind: "editorial", url: "/images/algorithms-course.png", providerLabel: "Openbound", attribution: "Openbound Academy" } };
  for (const featured of [true, false]) {
    const sourceTree = card({ ...base, course: original }, featured);
    const editorialTree = card({ ...base, course: editorial }, featured);
    assert.equal(withClass("has-source-art")(articles(sourceTree)[0]), true);
    assert.equal(Boolean(withClass("has-source-art")(articles(editorialTree)[0])), false);
    assert.equal(find(sourceTree, (element) => element.type === "thumbnail")[0].props.thumbnail.url, original.thumbnail.url);
    assert.equal(find(editorialTree, (element) => element.type === "thumbnail")[0].props.thumbnail.url, editorial.thumbnail.url);
    assert.equal(find(sourceTree, withClass("new-content-scrim")).length, 0);
    assert.equal(find(editorialTree, withClass("new-content-scrim")).length, featured ? 1 : 0);
    assert.match(text(find(sourceTree, withClass("new-content-source"))[0]), new RegExp(original.courseCode.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
    assert.match(text(find(sourceTree, withClass("new-content-attribution"))[0]), /YouTube/);
  }
});

test("a valid scoped session renders a direct lesson link with the precise return placement", () => {
  const lesson = base.course.syllabus[0];
  const event = { ...base.event, id: "current-session", eventType: "new_session", targetLessonId: lesson.id };
  const tree = experience({ ...catalog, changeEvents: [event] }, "sessions");
  const article = articles(tree)[0];
  const link = links(article)[0];
  const url = new URL(link.props.href, "https://openbound.test");
  assert.equal(url.pathname, `/learn/${base.course.id}/${lesson.id}`);
  assert.equal(url.searchParams.get("from"), "new");
  assert.equal(url.searchParams.get("context"), "새 콘텐츠");
  assert.equal(url.searchParams.get("returnTo"), `/new?scope=sessions#${article.props.id}`);
  assert.equal(text(find(tree, withClass("new-content-event"))[0]), "새 회차 공개 · 2026년 8월");
  assert.ok(text(find(article, withClass("new-content-facts"))[0]).includes(courseLocalization.getCourseTitle(base.course)));
  assert.doesNotMatch(text(find(article, withClass("new-content-facts"))[0]), /6시간 35분/);
});

test("new programs distinguish partial coverage, verified runtime and missing prerequisites before selection", () => {
  const byId = (id) => catalog.courses.find(c => c.id === id);
  for (const featured of [true, false]) {
    const program = card(base, featured);
    const facts = find(program, withClass("new-content-facts"))[0];
    assert.match(text(facts), /전편 연결 · 7회차/);
    assert.equal(text(find(facts, withClass("new-content-runtime"))[0]), "영상 약 6시간 35분");
    assert.ok(links(program)[0].props["aria-describedby"]);
    const partial = card({ ...base, course: byId("harvard-gsd-public-programs-spring-2026") }, featured);
    assert.match(text(find(partial, withClass("new-content-facts"))[0]), /원본 일부 공개 · 19회차 연결/);
    assert.doesNotMatch(text(find(partial, withClass("new-content-facts"))[0]), /전편|시간/);
  }
  const oxford = card({ ...base, course: byId("oxford-general-philosophy") }, true);
  assert.match(text(find(oxford, withClass("new-content-prerequisite"))[0]), /공식 소개에 별도 명시 없음/);
  assert.match(links(oxford)[0].props["aria-label"], /강의 살펴보기$/);
});

test("unavailable session arrivals produce an intentional scoped empty state and active navigation", () => {
  const unavailable = { ...base.event, id: "removed-session", eventType: "new_session", targetLessonId: "no-longer-published" };
  const tree = experience({ ...catalog, changeEvents: [...catalog.changeEvents, unavailable] }, "sessions");
  assert.equal(articles(tree).length, 0);
  assert.match(text(find(tree, withClass("new-updated-empty"))[0]), /새 회차가 도착하면 여기서 만나보세요/);
  const active = links(tree).filter((link) => link.props["aria-current"] === "page");
  assert.equal(active.length, 1);
  assert.equal(active[0].props.href, "/new?scope=sessions");
  assert.equal(text(active[0]), "추가된 회차");
  assert.equal(links(find(tree, withClass("new-updated-empty"))[0])[0].props.href, "/new");
  const allEmpty = experience({ ...catalog, changeEvents: [] });
  assert.equal(find(allEmpty, withClass("new-updated-scopes")).length, 0);
  assert.equal(links(find(allEmpty, withClass("new-updated-empty"))[0])[0].props.href, "/search");
});

test("mixed change collections do not mislabel event months as registration months", () => {
  const current = { ...base.course, catalogBinding: { learningObjectId: 10, courseEditionId: 2026, courseRevisionId: 30 } };
  const changes = [
    { ...base.event, id: "featured", occurredAt: "2026-09-01T00:00:00Z", verifiedAt: "2026-10-15T00:00:00Z", sourcePublishedAt: "2018-04-15T00:00:00Z" },
    { ...base.event, id: "session", eventType: "new_session", targetLessonId: base.course.syllabus[0].id, occurredAt: "2026-08-28T03:00:00Z" },
    { ...base.event, id: "edition", eventType: "new_edition", courseEditionId: 2026, occurredAt: "2026-08-28T02:00:00Z" },
  ];
  const tree = experience({ ...catalog, courses: [current], changeEvents: changes });
  const featured = find(tree, withClass("new-content-feature"))[0];
  const eyebrow = find(featured, withClass("new-content-event"))[0];
  assert.match(text(featured), /추가일 2026-09-01 · 원본 공개일 2018-04-15/);
  assert.doesNotMatch(text(tree), /2026-10-15/);
  assert.match(text(articles(tree)[1]), /공개일 2026-08-28/);
  assert.equal(text(eyebrow), "Openbound에 새로 추가 · 2026년 9월");
  assert.equal(find(eyebrow, (element) => element.type === "time")[0].props.dateTime, "2026-09");
  const heading = find(tree, withClass("new-content-month-heading"))[0];
  assert.equal(text(find(heading, (element) => element.type === "h2")[0]), "2026년 8월");
  assert.match(text(heading), /새로 만나는 강의와 업데이트 · 2개/);
  assert.equal(find(heading, (element) => element.type === "time")[0].props.dateTime, "2026-08");
  assert.doesNotMatch(text(tree), /Openbound에 추가된 순서|2026년 8월 추가된 콘텐츠/);
  const basis = find(tree, withClass("new-content-context"))[0];
  assert.equal(basis.type, "details");
  assert.match(text(basis), /원본 공개일/);
});

test("archived edition and edition-bound update links do not render as the current course", () => {
  const current = { ...base.course, catalogBinding: { learningObjectId: 10, courseEditionId: 2026, courseRevisionId: 30 } };
  const changes = [
    { ...base.event, id: "older-edition", title: "지난 판 도착", eventType: "new_edition", courseEditionId: 2025 },
    { ...base.event, id: "older-update", title: "지난 판 수정", eventType: "major_update", courseEditionId: 2025 },
  ];
  const hidden = experience({ ...catalog, courses: [current], changeEvents: changes }, "updates");
  assert.equal(articles(hidden).length, 0);
  assert.equal(find(hidden, withClass("new-updated-empty")).length, 1);
  const active = experience({ ...catalog, courses: [current], changeEvents: [
    ...changes, { ...base.event, id: "current-update", title: "현재 판 수정", eventType: "major_update", courseEditionId: 2026 },
  ] }, "updates");
  assert.equal(articles(active).length, 1);
  const link = links(articles(active)[0])[0];
  assert.equal(link.props["aria-label"], "현재 판 수정 업데이트 살펴보기");
  assert.equal(new URL(link.props.href, "https://openbound.test").pathname, `/courses/${current.id}`);
});
