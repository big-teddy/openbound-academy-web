import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";
import { getHomeSpotlightHref, getHomeSpotlightIndex } from "../src/data/home-spotlight.ts";
import * as homeSpotlight from "../src/data/home-spotlight.ts";
import * as courseEntryContext from "../src/data/course-entry-context.ts";
import * as courseLocalization from "../src/data/course-localization.ts";
import { getLocalHomeCatalog } from "../src/data/catalog.ts";

test("featured return paths retain the selected course, not just the home position", () => {
  for (const id of ["mit-6-006", "yale-psyc-110", "oxford-general-philosophy"]) {
    const url = new URL(getHomeSpotlightHref(id), "https://openbound.invalid");
    assert.equal(url.pathname, `/courses/${id}`);
    const back = new URL(url.searchParams.get("returnTo"), url.origin);
    assert.equal(back.pathname, "/");
    assert.equal(back.searchParams.get("featured"), id);
    assert.equal(back.hash, "#course-featured-home-placement");
  }
});

test("unknown or withdrawn spotlight selections fall back to a valid first item", () => {
  const courses = [{ id: "first" }, { id: "second" }];
  assert.equal(getHomeSpotlightIndex(courses, "second"), 1);
  for (const id of [undefined, "missing", "//external.invalid"]) assert.equal(getHomeSpotlightIndex(courses, id), 0);
  assert.equal(getHomeSpotlightIndex([], "second"), 0);
});

test("home recommendations retain their approved immersive composition and accessible controls", () => {
  const source = readFileSync(new URL("../src/components/home/home-spotlight.tsx", import.meta.url), "utf8");
  assert.match(source, /src=\{course.image\}/);
  assert.match(source, /className="spotlight-copy"/);
  assert.match(source, /className="spotlight-vignette"/);
  assert.match(source, /className="spotlight-controls"/);
  assert.doesNotMatch(source, /home-feature/);
  assert.match(source, /hasEditorialArt \? <>/);
  assert.match(source, /aria-hidden=\{!active\} inert=\{!active\}/);
  assert.match(source, /<Link href=\{href\}/);
  assert.match(source, /aria-pressed=\{saved\}/);
  assert.match(source, /disabled=\{!saveReady \|\| pendingIds.has\(course.id\)\}/);
  assert.doesNotMatch(source, /setInterval|setTimeout/);
  const home = readFileSync(new URL("../src/components/home/home-experience.tsx", import.meta.url), "utf8");
  assert.match(home, /useSearchParams\(\).get\("featured"\)/);
  assert.match(home, /HomeSpotlight key=\{initialSpotlightId/);
});

test("home hero remains edge-to-edge with overlay copy, lateral arrows and bottom indicators", () => {
  const css = readFileSync(new URL("../src/styles/design-system-v2.css", import.meta.url), "utf8");
  assert.match(css, /\.home-experience \.spotlight-stage \{[^}]*min-height: clamp\(600px, 72vh, 660px\)/);
  assert.match(css, /\.home-experience \.spotlight-slide \{[^}]*grid-area: 1 \/ 1 \/ -1 \/ -1/);
  assert.match(css, /\.home-experience \.spotlight-copy \{[^}]*grid-row: copy-start \/ copy-end/);
  assert.doesNotMatch(css, /\.spotlight:has\(\.is-source-frame\.is-active\)/);
  assert.match(css, /\.spotlight-controls > button:first-child \{\s*left: var\(--spotlight-arrow-edge\)/);
  assert.match(css, /\.spotlight-controls > button:last-child \{\s*right: var\(--spotlight-arrow-edge\)/);
  assert.match(css, /\.home-experience \.spotlight-dots \{\s*left: 50%;\s*bottom: 5px/);
  assert.doesNotMatch(css, /\.home-feature-slide/);
});

test("the home hero preserves reviewed titles and describes only the selected return target", () => {
  const jsx = (type, props, key) => ({ type, props, key });
  const componentModule = { exports: {} };
  const dependencies = {
    "react/jsx-runtime": { jsx, jsxs: jsx },
    react: {
      useId: () => "spotlight-test",
      useState: (initial) => [typeof initial === "function" ? initial() : initial, () => undefined],
    },
    "next/link": { __esModule: true, default: "a" },
    "next/image": { __esModule: true, default: "img" },
    "@/components/media/course-thumbnail-image": { CourseThumbnailImage: "source-thumb" },
    "@phosphor-icons/react": new Proxy({}, { get: (_, key) => String(key) }),
    "@/data/course-localization": courseLocalization,
    "@/data/course-entry-context": courseEntryContext,
    "@/data/course-study-facts": { getCourseStudyFacts: (course) => ({
      coverageLabel: course.id === "mit-8-01sc" ? "일부 연결" : "전편 연결",
      durationLabel: course.id === "mit-8-01sc" ? null : "약 73분",
      prerequisiteLabel: `선수 지식: ${course.prerequisites}`,
      audioLabel: "영어 음성",
      captionsLabel: "자막 미확인",
    }) },
    "@/data/home-spotlight": homeSpotlight,
  };
  vm.runInNewContext(ts.transpileModule(readFileSync(new URL(
    "../src/components/home/home-spotlight.tsx", import.meta.url,
  ), "utf8"), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX },
  }).outputText, {
    module: componentModule, exports: componentModule.exports,
    require: (name) => {
      assert.ok(Object.hasOwn(dependencies, name), `Unexpected home hero dependency: ${name}`);
      return dependencies[name];
    },
  });
  const find = (tree, predicate) => {
    if (!tree || typeof tree !== "object") return [];
    return [...(predicate(tree) ? [tree] : []), ...[tree.props?.children].flat(Infinity).flatMap((child) => find(child, predicate))];
  };
  const mechanics = getLocalHomeCatalog().spotlights.find((item) => item.id === "mit-8-01sc");
  const render = (courses, initialCourseId) => componentModule.exports.HomeSpotlight({
    courses, initialCourseId, savedIds: new Set(), pendingIds: new Set(), saveReady: true, onToggleSaved() {},
  });
  const translated = render([mechanics]);
  assert.equal(find(translated, (node) => node.type === "h1")[0].props.children, "고전역학");
  assert.ok(find(translated, (node) => node.props?.["aria-label"] === "고전역학 저장").length > 0);
  assert.equal(mechanics.title, "Classical Mechanics", "Provider identity remains canonical");
  const editorial = render([{ ...mechanics, headline: "물리학의 기초를 단단하게" }]);
  assert.equal(find(editorial, (node) => node.type === "h1")[0].props.children, "물리학의 기초를 단단하게");
  const externalArt = render([{ ...mechanics, image: mechanics.thumbnail.url }]);
  const sourceFrame = find(externalArt, (node) => node.type === "source-thumb");
  assert.equal(sourceFrame.length, 1);
  assert.equal(sourceFrame[0].props.thumbnail, mechanics.thumbnail);
  assert.equal(sourceFrame[0].props.style.objectFit, "contain");
  assert.equal(find(externalArt, (node) => node.props?.className === "spotlight-vignette").length, 0);

  const second = { ...mechanics, id: "second-course", prerequisites: "기초 통계 권장" };
  for (const selected of [mechanics, second]) {
    const tree = render([mechanics, second], selected.id);
    const slides = find(tree, (node) => node.props?.["aria-roledescription"] === "slide");
    const active = slides.find((slide) => slide.props.inert === false);
    const targets = find(tree, (node) => node.props?.["data-course-return-focus"]);
    assert.equal(targets.length, 1);
    const [target] = targets;
    assert.equal(target.type, "a");
    assert.equal(target.props.href, getHomeSpotlightHref(selected.id));
    assert.equal(find(target, (node) => node.type === "ArrowRight").length, 1);
    assert.equal(find(target, (node) => node.type === "Play").length, 0, "a detail link must not promise playback");
    assert.ok(find(active, (node) => node === target).length);
    const descriptions = find(tree, (node) => node.props?.className === "spotlight-study-facts");
    assert.equal(new Set(descriptions.map((node) => node.props.id)).size, 2);
    const [description] = find(active, (node) => node.props?.id === target.props["aria-describedby"]);
    const facts = find(description, (node) => node.type === "span")
      .map((node) => [node.props.children].flat(Infinity).filter(Boolean).join(""));
    assert.deepEqual(facts,
      [selected === mechanics ? "일부 연결" : "전편 연결 · 약 73분", `선수 지식: ${selected.prerequisites}`, "영어 음성 · 자막 미확인"]);
  }
});
