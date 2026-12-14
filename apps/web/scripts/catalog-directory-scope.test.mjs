import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";
import { getLocalHomeCatalog } from "../src/data/catalog.ts";
import * as navigation from "../src/data/catalog-navigation.ts";

const source = readFileSync(new URL("../src/components/discovery/catalog-directory.tsx", import.meta.url), "utf8");
const exports = {};
const jsx = (type, props) => ({ type, props });
vm.runInNewContext(ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX } }).outputText, {
  exports,
  require(name) {
    if (name === "react/jsx-runtime") return { jsx, jsxs: jsx };
    if (name === "next/link") return { __esModule: true, default: "Link" };
    if (name === "@phosphor-icons/react") return { ArrowRight: "ArrowRight", MagnifyingGlass: "MagnifyingGlass" };
    if (name === "@/components/discovery/discovery-shell") return { DiscoveryShell: "DiscoveryShell" };
    if (name === "@/data/catalog-navigation") return navigation;
    throw new Error(`Unexpected dependency: ${name}`);
  },
});
function nodes(node) {
  if (Array.isArray(node)) return node.flatMap(nodes);
  if (!node || typeof node !== "object") return [];
  return [node, ...nodes(node.props?.children)];
}
function text(node) {
  if (Array.isArray(node)) return node.map(text).join("");
  if (node == null || typeof node === "boolean") return "";
  return typeof node === "object" ? text(node.props?.children) : String(node);
}
function directory(catalog, stage = "", mode = "subjects") {
  const tree = nodes(exports.CatalogDirectory({ catalog, stage, mode, viewer: { user: null } }));
  const list = tree.find(node => node.props?.className === "editorial-directory-list");
  const rows = nodes(list).filter(node => node.props?.className?.startsWith("editorial-directory-row"));
  const summary = tree.find(node => node.props?.className === "editorial-directory-summary");
  const count = text(summary.props.children[0]);
  const links = tree.filter(node => node.type === "Link");
  const broadLinks = links.filter(node => node.props.href === (mode === "subjects" ? "/subjects" : "/universities"));
  return { tree, count, list, rows, links, broadLinks };
}

test("each stage counts only fields with a course there and keeps that stage on every destination", () => {
  const catalog = getLocalHomeCatalog();
  for (const stage of ["undergraduate", "graduate"]) {
    const screen = directory(catalog, stage);
    // 8.01SC has a separately searchable introduction, not a physics class.
    const expectedCourses = catalog.courses.filter(course => course.academicStage === stage &&
      !navigation.isAcademicEvent(course) && course.id !== "mit-8-01sc");
    const expectedEntries = navigation.subjectDirectory.filter(entry => catalog.subjects.includes(entry.name) &&
      expectedCourses.some(course => course.subject === entry.name));
    assert.equal(screen.count, `${navigation.getAcademicStageLabel(stage)} · ${expectedEntries.length}개 분야`);
    assert.equal(screen.rows.length, expectedEntries.length);
    for (const entry of expectedEntries) {
      const row = screen.rows.find(node => node.props.href === `/subjects/${entry.slug}?stage=${stage}`);
      const inField = expectedCourses.filter(course => course.subject === entry.name);
      assert.ok(row, `missing scoped row for ${entry.name}`);
      assert.equal(text(nodes(row).find(node => node.type === "h2")), entry.name);
      assert.ok(text(row).includes(`${inField.length}개 강의 · ${new Set(inField.map(course => course.university)).size}개 대학`));
    }
    assert.equal(screen.broadLinks.length, 1);
    assert.ok(!nodes(screen.list).includes(screen.broadLinks[0]), "widening the scope is not a subject row");
    assert.match(text(screen.broadLinks[0]), /전체 단계/);
    assert.ok(screen.links.some(link => link.props.href === `/universities?stage=${stage}`));
  }
});

test("the MIT introduction remains discoverable without inflating a degree directory", () => {
  const catalog = getLocalHomeCatalog();
  const courses = catalog.courses.filter(c => c.id === "mit-8-01sc");
  assert.equal(courses.length, 1);
  for (const mode of ["subjects", "universities"]) {
    assert.equal(directory({ ...catalog, courses }, "undergraduate", mode).rows.length, 0);
    assert.equal(directory({ ...catalog, courses }, "", mode).rows.length, 1);
  }
});

test("an empty stage offers one explicit expansion, while the unfiltered destination can actually show those courses", () => {
  const catalog = getLocalHomeCatalog();
  const single = { ...catalog, courses: catalog.courses.filter(course => course.subject === "수학" && course.academicStage === "undergraduate"), subjects: ["수학"] };
  assert.ok(single.courses.length);
  const empty = directory(single, "graduate");
  assert.equal(empty.count, "대학원과정 · 0개 분야");
  assert.equal(empty.rows.length, 0);
  assert.equal(empty.list, undefined);
  assert.match(text(empty.tree.find(node => node.props?.id === "directory-empty-title")), /대학원과정/);
  assert.equal(empty.broadLinks.length, 1);
  assert.match(text(empty.broadLinks[0]), /전체 단계 보기/);
  const full = directory(single);
  assert.equal(full.count, "1개 분야");
  assert.deepEqual(full.rows.map(row => row.props.href), ["/subjects/mathematics"]);
  assert.equal(full.broadLinks.length, 0);
  assert.match(text(full.tree.find(node => node.type === "header")), /학과 구분과 관계없이 같은 주제/);
  assert.equal(directory(single, "undergraduate").broadLinks.length, 0, "no broader choice to promote");
});

test("unlisted fields, globally empty catalogs and university links do not advertise unavailable rows", () => {
  const catalog = getLocalHomeCatalog();
  for (const missing of [{ ...catalog, courses: [] }, { ...catalog, subjects: [] }]) {
    const screen = directory(missing, "graduate");
    assert.equal(screen.count, "대학원과정 · 0개 분야");
    assert.equal(screen.rows.length, 0);
    assert.equal(screen.broadLinks.length, 0);
    assert.ok(screen.links.some(link => link.props.href === "/search"));
  }
  const universities = directory(catalog, "graduate", "universities");
  assert.ok(universities.rows.length > 0);
  assert.equal(universities.count, `대학원과정 · ${universities.rows.length}개 대학`);
  assert.ok(universities.rows.every(row => row.props.href.endsWith("?stage=graduate")));
  assert.ok(universities.links.some(link => link.props.href === "/subjects?stage=graduate"));
});

test("degree directories count courses, route same-stage events separately and retain the all-stage inventory", () => {
  const catalog = getLocalHomeCatalog();
  const grad = directory(catalog, "graduate", "universities");
  const stanford = grad.rows.find(row => row.props.href.startsWith("/universities/stanford?"));
  assert.match(text(stanford), /1개 강의 · 1개 분야/);
  assert.match(text(stanford), /Stanford Engineering Everywhere/);
  assert.doesNotMatch(text(stanford), /Stanford GSB/);
  assert.ok(!grad.rows.some(row => row.props.href.includes("berkeley")));
  assert.ok(grad.links.some(link => link.props.href === "/seminars?view=all&stage=graduate"));
  assert.equal(grad.broadLinks.length, 1);
  const all = directory(catalog, "", "universities");
  assert.ok(all.rows.some(row => row.props.href.includes("berkeley")));
  assert.match(text(all.rows.find(row => row.props.href === "/universities/stanford")), /2개 과정·강연/);
  const eventsOnly = { ...catalog, courses: catalog.courses.filter(course => course.academicStage === "graduate" && navigation.isAcademicEvent(course)) };
  for (const mode of ["subjects", "universities"]) {
    const empty = directory(eventsOnly, "graduate", mode);
    assert.equal(empty.rows.length, 0);
    assert.equal(empty.broadLinks.length, 1, "broadening can surface a same-stage public program");
    assert.ok(empty.links.some(link => link.props.href === "/seminars?view=all&stage=graduate"));
  }
});
