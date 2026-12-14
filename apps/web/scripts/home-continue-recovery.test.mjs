import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";
import { withLocalOutlineReview } from "../src/data/local-outline-review.ts";
import * as outline from "../src/data/course-outline.ts";

import { getLocalHomeCatalog } from "../src/data/catalog.ts";
import * as collections from "../src/data/catalog-collections.ts";
import * as navigation from "../src/data/catalog-navigation.ts";
import * as entry from "../src/data/course-entry-context.ts";
import * as localization from "../src/data/course-localization.ts";
import * as studyFacts from "../src/data/course-study-facts.ts";
import * as coverage from "../src/data/course-coverage.ts";
import * as homeSpotlight from "../src/data/home-spotlight.ts";
import * as progressModel from "../src/lib/learning/learning-progress-model.ts";

const origin = "https://openbound.invalid";
const jsx = (type, props, key) => ({ type, props, key });
const noop = () => {};
const placeholder = (name) => ({ [name]: () => null })[name];
const widget = (name) => ({ [name]: placeholder(name) });

function load(path, dependencies) {
  const exports = {};
  const { outputText } = ts.transpileModule(readFileSync(new URL(`../src/${path}`, import.meta.url), "utf8"), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX },
  });
  vm.runInNewContext(outputText, {
    exports,
    getComputedStyle: () => ({ paddingLeft: "18px" }),
    require(name) {
      assert.ok(Object.hasOwn(dependencies, name), `Unexpected import ${name} in ${path}`);
      return dependencies[name];
    },
  }, { filename: path });
  return exports;
}

function find(tree, predicate) {
  if (Array.isArray(tree)) return tree.flatMap((node) => find(node, predicate));
  if (!tree || typeof tree !== "object") return [];
  return [...(predicate(tree) ? [tree] : []), ...find(tree.props?.children, predicate)];
}

function one(tree, predicate, label) {
  const matches = find(tree, predicate);
  assert.equal(matches.length, 1, label);
  return matches[0];
}

function renderContinue({ catalog, inProgress, viewerId, inspectTrack }) {
  const shared = {
    react: {
      useCallback: (fn) => fn, useMemo: (calculate) => calculate(), useEffect: noop,
      useRef: (current) => ({ current }), useState: (initial) => [initial, () => assert.fail("unexpected state change")],
    },
    "react/jsx-runtime": { jsx, jsxs: jsx },
    "next/link": { __esModule: true, default: "a" },
    "@phosphor-icons/react": new Proxy({}, { get: (_, name) => placeholder(String(name)) }),
    "@/data/catalog-collections": collections,
    "@/data/catalog-navigation": navigation,
    "@/data/course-entry-context": entry,
    "@/data/course-localization": localization,
    "@/data/course-study-facts": studyFacts,
    "@/data/course-coverage": coverage,
    "@/data/course-outline": outline,
    "@/data/home-spotlight": homeSpotlight,
  };
  const editorial = load("components/discovery/catalog-editorial.tsx", {
    ...shared, "next/image": { __esModule: true, default: "img" },
    "@/components/media/course-thumbnail-image": widget("CourseThumbnailImage"),
    "@/components/ui/course-save-button": widget("CourseSaveButton"),
    "@/lib/motion-preferences": { prefersReducedMotion: () => false },
  });
  const { HomeExperience } = load("components/home/home-experience.tsx", {
    ...shared, "next/navigation": { useSearchParams: () => new URLSearchParams() },
    "@/components/discovery/catalog-editorial": editorial,
    "@/components/home/home-spotlight": widget("HomeSpotlight"),
    "@/components/auth/auth-sheet": widget("AuthSheet"),
    "@/components/discovery/global-course-search": widget("GlobalCourseSearch"),
    "@/components/discovery/catalog-connection-notice": widget("CatalogConnectionNotice"),
    "@/components/navigation/discovery-top-shell": widget("DiscoveryTopShell"),
    "@/components/navigation/use-course-return-focus": { useCourseReturnFocus: noop },
    "@/components/navigation/use-global-search-shortcut": { useGlobalSearchShortcut: noop },
    "@/lib/learning/learning-progress-model": progressModel,
    "@/lib/learning/use-my-learning": { useMyLearning(owner, courses) {
      assert.equal(owner, viewerId);
      assert.equal(courses, catalog.courses, "keep the selected viewer's current catalog/revision projection");
      return { snapshot: { inProgress, completed: [], saved: [] } };
    } },
    "@/lib/learning/use-saved-courses": { useSavedCourses: () => ({ savedIds: new Set(), ready: true,
      setCourseSaved: () => assert.fail("rendering the resume rail must not write") }) },
  });
  const tree = HomeExperience({ catalog, viewer: { configured: Boolean(viewerId), user: viewerId ? { id: viewerId } : null } });
  const resume = one(tree, (node) => node.type === editorial.EditorialRail && node.props.variant === "continue", "home resume rail");
  const rail = resume.type(resume.props);
  if (inspectTrack) inspectTrack(one(rail, node => node.props?.className === "editorial-rail-track", "course rail"));
  return find(rail, (node) => node.type?.name === "EditorialCourseTile").map((tile) => tile.type(tile.props));
}

const base = getLocalHomeCatalog();
const course = base.courses.find(({ id }) => id === "mit-8-01sc");
const [prior, alternative] = course.syllabus;
const anchored = entry.withCourseReturnAnchor({ kind: "home", label: "이어 학습하기", href: "/" }, course.id, "rail-home-이어 학습하기");

function renderCard(syllabus, viewerId, { projectedCourse = course, positionSeconds = 82 } = {}) {
  const current = { ...course, syllabus };
  const catalog = { ...base, courses: base.courses.map((item) => item.id === course.id ? current : item) };
  // A cached reading can retain older availability while the public catalog has
  // already changed. The test does not alter that record or grant a new viewer scope.
  const item = Object.freeze({ course: projectedCourse, lessonId: prior.id, lessonTitle: prior.title,
    progressPercent: 20, positionSeconds, storageScope: viewerId ? "account" : "device" });
  const [article, ...rest] = renderContinue({ catalog, inProgress: [item], viewerId });
  assert.ok(article);
  assert.deepEqual(rest, []);
  const link = one(article, (node) => node.props?.className === "editorial-course-art", "resume card action");
  assert.equal(link.props["data-course-return-focus"], true, "return focus targets the original link, not the card");
  const url = new URL(link.props.href, origin);
  assert.equal(url.searchParams.get("returnTo"), `/#${article.props.id}`);
  assert.deepEqual(entry.readCourseEntryContext(Object.fromEntries(url.searchParams)), anchored);
  assert.equal(item.positionSeconds, positionSeconds);
  const context = one(article, (node) => node.props?.className === "editorial-course-context", "visible card context");
  assert.ok(link.props["aria-describedby"].split(" ").includes(context.props.id));
  return { article, link, url, metadata: context.props.children[1].props.children };
}

test("mixed outline: home names the first class, leaving saved positions and existing purposes intact", () => {
  const catalog = withLocalOutlineReview(base);
  const current = catalog.courses.find(c => c.id === course.id);
  for (const [id, position, copy, action] of [
    ["lesson-0-1", 0, /본강 시작 · 0\.1강/, /본강 시작 · 0\.1강$/],
    ["week-2", 43, /0:43부터 이어보기 · 2주차 소개/, /이어서 학습$/],
    ["lesson-0-1", 12, /0:12부터 이어보기/, /이어서 학습$/],
  ]) {
    const lesson = current.syllabus.find(row => row.id === id);
    const item = { course:current, lessonId:id, lessonTitle:lesson.title, positionSeconds:position, progressPercent:0,
      completedCount:0, storageScope:"device" };
    const [article] = renderContinue({ catalog, inProgress:[item], viewerId:null });
    const link=one(article,node=>node.props?.className==="editorial-course-art","action");
    const context=one(article,node=>node.props?.className==="editorial-course-context","visible metadata");
    assert.match(context.props.children[1].props.children, copy);
    assert.match(link.props["aria-label"], action);
    assert.ok(new URL(link.props.href, origin).pathname.endsWith("/"+id));
  }
});

test("keyboard focus reveals clipped rail tiles without moving a visible tile or a pointer target", () => {
  const moves=[];
  const track={getBoundingClientRect:()=>({left:10,right:730}),scrollBy:({left,behavior})=>moves.push([left,behavior])};
  renderContinue({catalog:base,viewerId:null,inProgress:[{course, lessonId:prior.id, lessonTitle:prior.title, positionSeconds:37, progressPercent:10, storageScope:"device"}],
    inspectTrack:({props})=>{
      const focus=(left,keyboard=true)=>props.onFocus({currentTarget:track,target:{
        matches:selector=>keyboard && selector===":focus-visible",
        closest:()=>({parentElement:track,getBoundingClientRect:()=>({left,right:left+284})}),
      }});
      focus(26); focus(330); focus(632,false); focus(632); focus(-274);
    }});
  assert.deepEqual(moves,[[604,"instant"],[-302,"instant"]]);
  const css=readFileSync(new URL("../src/styles/interface-flow.css",import.meta.url),"utf8");
  assert.ok(css.includes(".catalog-toolbar:has(~ .catalog-layout .catalog-result-card :focus-visible)"));
  for(const scope of [".catalog-result-card",".editorial-rail-track"]) {
    const block=css.split(scope+" :is(a, button) {")[1]?.split("}")[0];
    assert.match(block,/scroll-margin-block-start:\s*[1-9][0-9]*rem/);
  }
});

test("home sends a currently unavailable resume to the existing course detail, not either learning room", () => {
  assert.equal(prior.availability, "official-source", "the retained record has old playable metadata");
  assert.equal(alternative.availability, "official-source");
  const { article, link, url, metadata } = renderCard([{ ...prior, availability: "temporarily-unavailable" }, ...course.syllabus.slice(1)], "fixture-learner");
  assert.equal(`${url.pathname}${url.search}${url.hash}`, entry.buildCourseDetailHref(course.id, anchored));
  assert.ok(find(article, (node) => typeof node.props?.children === "string" && node.props.children.includes("현재 재생 불가")).length);
  assert.ok(!link.props["aria-label"].includes("이어서 학습"), "the accessible action must not promise playback");
  assert.equal(metadata, `현재 재생 불가 · ${prior.title}`);
});

test("home labels the current video's own checkpoint using the same clock format as My Learning", () => {
  const checkpoints = {
    positionSecondsByLesson: { [prior.id]: 91 },
    youtubePositionsByLesson: { [prior.id]: { [prior.playback.videoId]: 51, [alternative.playback.videoId]: 11 } },
  };
  for (const [lesson, expected] of [[prior, "0:51"], [{ ...prior, playback: alternative.playback }, "0:11"]]) {
    const syllabus = [lesson, ...course.syllabus.slice(1)];
    const positionSeconds = progressModel.getDevicePlaybackPosition(lesson, checkpoints);
    const { link, metadata } = renderCard(syllabus, null, { projectedCourse: { ...course, syllabus }, positionSeconds });
    assert.equal(metadata, `${expected}부터 이어보기 · 20% 완료 · ${prior.title}`);
    assert.equal(link.props.href, entry.buildLearningHref(course.id, prior.id, anchored));
    assert.ok(link.props["aria-label"].endsWith("이어서 학습"));
  }
});

test("home does not advertise a clock from stale or nonplayable media, or a position below the resume threshold", () => {
  const fallback = `20% 완료 · ${prior.title}`;
  const replacementSyllabus = [{ ...prior, playback: alternative.playback }, ...course.syllabus.slice(1)];
  const externalSyllabus = [{ ...prior, playback: { ...prior.playback, kind: "external" } }, ...course.syllabus.slice(1)];
  assert.equal(renderCard(replacementSyllabus, "fixture-learner", { positionSeconds: 51 }).metadata, fallback);
  const external = renderCard(externalSyllabus, null);
  assert.equal(external.metadata, `공식 출처에서 재생 · ${fallback}`);
  assert.equal(external.link.props.href, entry.buildLearningHref(course.id, prior.id, anchored));
  assert.ok(external.link.props["aria-label"].endsWith("공식 출처 안내 보기"));
  assert.equal(renderCard(course.syllabus.slice(1), null).metadata, fallback);
  for (const positionSeconds of [0, 4, Number.NaN, Number.POSITIVE_INFINITY]) {
    assert.equal(renderCard(course.syllabus, null, { positionSeconds }).metadata, fallback);
  }
});

test("home keeps the same linked room for an available resume and a stale missing entry", () => {
  const cases = [course.syllabus, course.syllabus.slice(1)];
  for (const syllabus of cases) {
    const { link } = renderCard(syllabus, null);
    assert.equal(link.props.href, entry.buildLearningHref(course.id, prior.id, anchored));
    assert.ok(link.props["aria-label"].endsWith("이어서 학습"));
  }
});
