import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";
import { courses } from "../src/data/catalog.ts";
import * as navigation from "../src/data/catalog-navigation.ts";
import * as localization from "../src/data/course-localization.ts";
import * as entryContext from "../src/data/course-entry-context.ts";
import * as studyFacts from "../src/data/course-study-facts.ts";

const jsx = (type, props) => ({ type, props });
function compile(path, dependencies) {
  const source = readFileSync(new URL(path, import.meta.url), "utf8");
  const code = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX } }).outputText;
  const exports = {};
  vm.runInNewContext(code, { exports, require: name => {
    if (name === "react/jsx-runtime") return { jsx, jsxs: jsx };
    assert.ok(Object.hasOwn(dependencies, name), name);
    return dependencies[name];
  } });
  return exports;
}
function find(tree, predicate) {
  if (Array.isArray(tree)) return tree.flatMap(value => find(value, predicate));
  if (!tree || typeof tree !== "object") return [];
  if (typeof tree.type === "function") return find(tree.type(tree.props), predicate);
  return [...(predicate(tree) ? [tree] : []), ...find(tree.props?.children, predicate)];
}
function text(tree) {
  if (typeof tree === "string" || typeof tree === "number") return String(tree);
  if (Array.isArray(tree)) return tree.map(text).join("");
  return tree && typeof tree === "object" ? text(tree.props?.children) : "";
}

test("original thumbnails preserve their frame, expose a stable error state, and recover for a different source URL", () => {
  let failed = null;
  const component = compile("../src/components/media/course-thumbnail-image.tsx", {
    "next/image": { __esModule: true, default: "img" },
    react: { useState: () => [failed, value => { failed = value; }] },
  }).CourseThumbnailImage;
  let notified = 0;
  const props = { thumbnail: courses[0].thumbnail, fill: true, style: { objectFit: "cover" }, onError: () => { notified++; } };
  const image = component(props);
  assert.equal(image.props.src, props.thumbnail.url);
  assert.equal(image.props.style.objectFit, "contain");
  assert.equal(image.props.unoptimized, true);
  image.props.onError({ type: "error" });
  assert.equal(notified, 1);
  const fallback = component(props);
  assert.equal(fallback.type, "span");
  assert.match(text(fallback), /이미지를 불러오지 못했습니다/);
  assert.equal(fallback.props["aria-hidden"], true, "a decorative image failure must not rename the course link");
  const compact = component({ ...props, compactFallback: true });
  assert.equal(compact.props["data-compact"], true);
  assert.equal(text(compact), "이미지 표시 불가");
  const meaningful = component({ ...props, alt: "강의 시연", compactFallback: true });
  assert.equal(meaningful.props.role, "img");
  assert.equal(meaningful.props["aria-label"], "강의 시연");
  assert.equal(meaningful.props["aria-hidden"], undefined);
  assert.equal(component({ ...props, thumbnail: courses[1].thumbnail }).type, "img");
});

test("catalog cards keep course identity, attribution and a separate save control outside the intact frame", () => {
  const component = compile("../src/components/discovery/catalog-course-card.tsx", {
    "next/link": { __esModule: true, default: "a" },
    "@phosphor-icons/react": { BookmarkSimple: "svg", Check: "svg" },
    "@/data/course-localization": localization,
    "@/data/catalog-navigation": navigation,
    "@/data/course-entry-context": entryContext,
    "@/data/course-study-facts": studyFacts,
    "@/components/media/course-thumbnail-image": { CourseThumbnailImage: "thumbnail" },
    "@/components/ui/course-save-button": { CourseSaveButton: ({ label, saved, className, onToggle }) => jsx("button", {
      type: "button", className, "aria-pressed": saved, "aria-label": `${label} ${saved ? "저장 취소" : "저장"}`, onClick: onToggle,
    }) },
  }).CatalogCourseCard;
  const course = courses[0];
  let saved = null;
  const tree = component({ course, href: `/courses/${course.id}`, saved: false,
    onToggleSaved: value => { saved = value; }, placementId: "test", eager: true });
  const link = find(tree, element => element.type === "a")[0];
  assert.equal(find(link, element => element.type === "button").length, 0);
  assert.equal(find(link, element => element.props?.className === "editorial-course-scrim").length, 0);
  const frame = find(link, element => element.props?.className === "editorial-course-frame")[0];
  assert.equal(find(frame, element => element.type === "thumbnail").length, 1);
  assert.equal(text(frame), "");
  assert.match(text(link), /MIT/);
  assert.ok(text(link).includes(course.courseCode));
  assert.ok(text(tree).includes(course.instructors.join(" · ")));
  assert.match(text(tree), /YouTube · MIT OpenCourseWare/);
  const [description] = find(tree, (element) => element.props?.className?.split(/\s+/).includes("catalog-card-study"));
  assert.ok(description?.props.id, "study facts must be an identifiable description outside the frame");
  assert.ok(link.props["aria-describedby"].split(" ").includes(description.props.id));
  const facts = studyFacts.getCourseStudyFacts(course);
  assert.ok(text(description).includes(facts.coverageLabel));
  assert.ok(text(description).includes(facts.prerequisiteLabel));
  assert.ok(text(description).includes(facts.audioLabel));
  assert.ok(text(description).includes(facts.captionsLabel));
  const save = find(tree, element => element.type === "button")[0];
  assert.equal(save.props["aria-pressed"], false);
  save.props.onClick();
  assert.equal(saved, course);
});
