import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import vm from "node:vm";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import * as jsx from "react/jsx-runtime";
import ts from "typescript";
import * as outline from "../src/data/course-outline.ts";
import * as controlReturn from "../src/lib/course-control-return.ts";

const items = [
  ["Lecture 0.5", "Quantum Fields"], ["Lecture 1", "마음과 기억"],
  ["Lecture 1.1", "On Free Will"], ["Lecture 1.10", "Free Will and Responsibility"],
  ["Week 1", "첫 주의 역사"], ["Lecture 10", "Mind, Identity and Society"],
  ["특별 행사 2026", "Opening"], ["Session 07", "토론"],
].map(([sourceLabel, title]) => ({ sourceLabel, title }));

test("title words match regardless of order, width or case and keep source order", () => {
  assert.deepEqual(outline.matchingOutlineIndices(items, " WILL  ｆｒｅｅ "), [2,3]);
  assert.deepEqual(outline.matchingOutlineIndices(items, "기억 마음"), [1]);
  assert.deepEqual(outline.matchingOutlineIndices(items, "not in this outline"), []);
  assert.deepEqual(outline.matchingOutlineIndices(items, " "), items.map((_, i) => i));
});

test("exact numbers distinguish decimal recordings, ten, weeks and unnumbered events", () => {
  for (const [query, expected] of [
    ["1", [1,4]], ["제 １ 강", [1]], ["Lecture 1", [1]], ["1.1강", [2]],
    ["1.10", [3]], ["1주차", [4]], ["10회차", [5]], ["2026", []],
    ["세션 7", [7]], ["3강", []],
  ]) assert.deepEqual(outline.matchingOutlineIndices(items, query), expected, query);
});

test("action labels use the supplied source unit and number, never a manufactured position", () => {
  assert.equal(outline.outlineActionNumber("Lecture 0.5"), "0.5강");
  assert.equal(outline.outlineActionNumber("Week 4"), "4주차");
  assert.equal(outline.outlineActionNumber("7강"), "7강");
  assert.equal(outline.outlineActionNumber("Closing panel 2026"), "");
});

test("student-facing labels preserve the official unit and suffix without inventing a number", () => {
  for (const [source, display] of [
    ["Lecture 0.7", "0.7강"], ["Lecture 24b", "24b강"], ["Lesson 3.5a", "3.5a강"],
    ["Lesson 3.5b", "3.5b강"], ["Lecture 1.10", "1.10강"], ["Week 2", "2주차"],
    ["Part 3", "3부"], ["4강", "4강"], ["Closing panel 2026", "Closing panel 2026"],
    ["Optional bonus", "Optional bonus"], ["Week 2: Vectors", "Week 2: Vectors"],
    [undefined, ""],
  ]) assert.equal(outline.displayOutlineLabel(source), display, source);
});

const require = createRequire(import.meta.url);
const {parse} = require("next/dist/compiled/node-html-parser");
const source = readFileSync(new URL("../src/components/course/course-outline-finder.tsx", import.meta.url), "utf8");
const {outputText} = ts.transpileModule(source, {
  compilerOptions: {target:ts.ScriptTarget.ES2022, module:ts.ModuleKind.CommonJS, jsx:ts.JsxEmit.ReactJSX},
});
const exports = {};
const icon = () => React.createElement("svg", {"aria-hidden":true});
const modules = {react:React, "react/jsx-runtime":jsx, "@phosphor-icons/react":{MagnifyingGlass:icon, X:icon}, "@/data/course-outline":outline, "@/lib/course-control-return":controlReturn};
vm.runInNewContext(outputText,{exports,require:id=>{ assert.ok(id in modules, id); return modules[id]; }});
function render(lessons, initialQuery) {
  const rows = lessons.map(({title}, index) => React.createElement("a", {href:"/learn/example/"+index, key:title}, title));
  return parse(renderToStaticMarkup(React.createElement(exports.CourseOutlineFinder, { lessons, initialQuery }, rows)));
}

test("a deep link renders matching original row links and an announced count before hydration", () => {
  const page = render(items, "free will");
  assert.equal(page.querySelector('input[name="outline"]').getAttribute("value"), "free will");
  assert.match(page.querySelector('[role="status"]').textContent, /검색 결과 2개 · 전체 8회차/);
  assert.deepEqual(page.querySelectorAll("#filtered-course-outline a").map(a=>a.getAttribute("href")), ["/learn/example/2","/learn/example/3"]);
});

test("a miss offers recovery without a fake lesson, and a short outline stays unfiltered", () => {
  const miss = render(items, "unmatched");
  assert.equal(miss.querySelectorAll("#filtered-course-outline a").length, 0);
  assert.equal(miss.querySelector("#filtered-course-outline button").textContent, "전체 목차 보기");
  const short = render(items.slice(0,2), "unmatched");
  assert.equal(short.querySelector("input"), null);
  assert.equal(short.querySelectorAll(".syllabus-list a").length, 2);
});
