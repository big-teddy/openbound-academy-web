import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";
import { getLocalQaCatalog } from "../src/data/local-qa-catalog.ts";
import { rehearseOutlineExpansion } from "../src/data/admin-outline-rehearsal.ts";
import { getLocalHomeCatalog } from "../src/data/catalog.ts";
import { firstSixOxfordRows, oxford2018Id } from "./fixtures/oxford-2018-inventory.mjs";
import { isAdminPreviewEnabled } from "../src/lib/admin/preview-policy.ts";

const jsx = (type, props, key) => ({ type, props, key });
const AdminOperationsDashboard = () => null;
const AdminAccessScreen = () => null;
const Link = () => null;
const AuthSheet = () => null;

function loadTsx(path, requireModule) {
  const loaded = { exports: {} };
  vm.runInNewContext(ts.transpileModule(readFileSync(new URL(path, import.meta.url), "utf8"), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX },
  }).outputText, {
    module: loaded, exports: loaded.exports,
    require: (name) => {
      if (name === "react/jsx-runtime") return { jsx, jsxs: jsx };
      return requireModule(name);
    },
  });
  return loaded.exports;
}

function previewHarness(environment, readFixture = getLocalHomeCatalog) {
  let fixtureReads = 0;
  const notFoundSignal = new Error("NEXT_NOT_FOUND_TEST_SIGNAL");
  const pageExports = loadTsx("../src/app/admin/preview/content/courses/page.tsx", (name) => {
    if (name === "next/navigation") return { notFound: () => { throw notFoundSignal; } };
    if (name === "@/components/admin/admin-operations-dashboard") return { AdminOperationsDashboard };
    if (name === "@/data/catalog-qa-entry") return { getLocalQaCatalog: () => {
      assert.equal(environment, "development");
      return getLocalQaCatalog();
    } };
    if (name === "@/data/admin-outline-rehearsal") return { rehearseOutlineExpansion };
    if (name === "@/data/catalog") return { getLocalHomeCatalog: () => {
      fixtureReads++;
      return readFixture();
    } };
    if (name === "@/lib/admin/preview-policy") return { isAdminPreviewEnabled: () => isAdminPreviewEnabled(environment) };
    if (name === "../../../admin.css") return {};
    // A remote catalog, Auth client or service-role dependency fails this test
    // immediately rather than being replaced with an apparently working mock.
    throw new Error(`Unexpected preview dependency: ${name}`);
  });
  return { module: pageExports, notFoundSignal, get fixtureReads() { return fixtureReads; } };
}

test("admin preview policy accepts the exact development environment only", () => {
  assert.equal(isAdminPreviewEnabled("development"), true);
  for (const environment of ["production", "test", "", "preview", "Development", "development ", null]) {
    assert.equal(isAdminPreviewEnabled(environment), false, String(environment));
  }
  assert.equal(isAdminPreviewEnabled(), process.env.NODE_ENV === "development");
});

test("non-development preview requests fail before reading fixtures or query parameters", async () => {
  for (const environment of ["production", "test", "preview", ""]) {
    const harness = previewHarness(environment);
    const searchParams = { then() { assert.fail("A disabled preview must not inspect URL parameters"); } };
    await assert.rejects(harness.module.default({ searchParams }), (error) => error === harness.notFoundSignal);
    assert.equal(harness.fixtureReads, 0, environment);
  }
});

test("query flags and requested identities cannot turn on a production preview", async () => {
  const harness = previewHarness("production");
  for (const params of [
    { preview: "1", role: "admin" },
    { NODE_ENV: "development", user: "local-preview" },
    { environment: "development", host: "localhost", openbound_role: "admin" },
  ]) {
    await assert.rejects(harness.module.default({ searchParams: Promise.resolve(params) }), (error) => error === harness.notFoundSignal);
  }
  assert.equal(harness.fixtureReads, 0);
});

test("local preview reuses only the eleven existing academic course fixtures without publication", async () => {
  const before = JSON.stringify(getLocalHomeCatalog());
  const harness = previewHarness("development");
  const params = { q: "선형대수", university: "MIT", check: "coverage" };
  const tree = await harness.module.default({ searchParams: Promise.resolve(params) });
  assert.equal(harness.fixtureReads, 1);
  assert.equal(tree.type, AdminOperationsDashboard);
  assert.equal(tree.props.mode, "preview");
  assert.equal(tree.props.params, undefined);
  const rehearsal = tree.props.rehearsals.find(item => item.courseId === "yale-psyc-110");
  assert.equal(rehearsal.current.completion, "1/6 (17%)");
  assert.equal(rehearsal.proposal.completion, "1/20 (5%)");
  assert.equal(rehearsal.extra, 14);
  assert.equal(rehearsal.addedLinks, 13);
  assert.match(rehearsal.restricted.join(" "), /18.*연령 제한/);
  assert.equal(rehearsal.current.resume, rehearsal.proposal.resume);
  assert.match(rehearsal.proposal.resume, /0:43/);
  assert.ok(tree.props.rehearsals.every(item => tree.props.catalog.courses.some(course => course.id === item.courseId)));
  assert.equal(tree.props.user.id, "local-preview");
  assert.equal(tree.props.user.email, null);
  assert.equal(tree.props.user.displayName, "로컬 미리보기");
  assert.equal(Object.hasOwn(tree.props.user, "isAdmin"), false);

  const catalog = tree.props.catalog;
  const ids = new Set(catalog.courses.map((course) => course.id));
  const universities = new Set(catalog.courses.map((course) => course.university));
  assert.equal(catalog.source, "local-fixture");
  assert.equal(catalog.courses.length, 11);
  const linkedRows = (items) => items.reduce((count, course) => count + course.syllabus.length, 0);
  const oxford = catalog.courses.find(({ id }) => id === oxford2018Id);
  assert.equal(oxford.lessons, 8);
  assert.equal(oxford.syllabus.length, 8);
  assert.equal(linkedRows(catalog.courses), 68);
  const earlier = previewHarness("development", () => {
    const local = getLocalHomeCatalog();
    return { ...local, courses: firstSixOxfordRows(local.courses), spotlights: firstSixOxfordRows(local.spotlights) };
  });
  const previous = (await earlier.module.default({})).props.catalog;
  const earlierOxford = previous.courses.find(({ id }) => id === oxford2018Id);
  assert.equal(earlierOxford.lessons, 8);
  assert.equal(earlierOxford.syllabus.length, 6);
  assert.equal(linkedRows(previous.courses), 66);
  assert.deepEqual(previous.courses.map(({ id }) => id), catalog.courses.map(({ id }) => id));
  assert.ok(catalog.courses.every((course) => course.catalogFormat === "course" || course.lectureSeriesContext === "academic-course"));
  assert.ok(catalog.courses.every((course) => !course.id.includes("cs50")));
  assert.ok(catalog.spotlights.every((spotlight) => ids.has(spotlight.id)));
  assert.ok(catalog.changeEvents.every((event) => ids.has(event.courseId)));
  assert.ok(catalog.universities.every((university) => universities.has(university.shortName)));
  assert.equal(catalog.universities.length, 4);
  assert.equal(JSON.stringify(getLocalHomeCatalog()), before, "Previewing must not mutate shared catalog fixtures");
});

test("preview metadata remains private and cannot be pre-rendered as a public catalog", () => {
  const { module: pageExports } = previewHarness("production");
  assert.equal(pageExports.metadata.robots.index, false);
  assert.equal(pageExports.metadata.robots.follow, false);
  assert.equal(pageExports.dynamic, "force-dynamic");
  assert.equal(pageExports.revalidate, 0);
});

function protectedPageHarness(environment, access) {
  let catalogReads = 0;
  let accessReads = 0;
  const pageExports = loadTsx("../src/app/admin/content/courses/page.tsx", (name) => {
    if (name === "@/components/admin/admin-operations-dashboard") return { AdminOperationsDashboard };
    if (name === "@/components/admin/admin-access-screen") return { AdminAccessScreen };
    if (name === "@/lib/auth/admin-access") return { getAdminAccess: async () => { accessReads++; return access; } };
    if (name === "@/data/catalog-server") return { getPublishedCatalog: async () => { catalogReads++; return getLocalHomeCatalog(); } };
    if (name === "@/lib/admin/preview-policy") return { isAdminPreviewEnabled: () => isAdminPreviewEnabled(environment) };
    if (name === "../../admin.css") return {};
    throw new Error(`Unexpected protected-page dependency: ${name}`);
  });
  return { module: pageExports, get catalogReads() { return catalogReads; }, get accessReads() { return accessReads; } };
}

test("real admin entry still checks authorization before a development preview link can appear", async () => {
  for (const environment of ["development", "production", "test"]) {
    for (const status of ["signed-out", "forbidden", "unavailable"]) {
      const harness = protectedPageHarness(environment, { status, configured: true });
      const tree = await harness.module.default({ searchParams: {
        then() { assert.fail("Preview links must not cause protected catalog parameters to be read"); },
      } });
      assert.equal(harness.accessReads, 1);
      assert.equal(harness.catalogReads, 0);
      assert.equal(tree.type, AdminAccessScreen);
      assert.equal(tree.props.status, status);
      assert.equal(tree.props.showPreview, environment === "development");
    }
  }
});

test("authorized real admin requests stay on the real workspace even when a preview flag is requested", async () => {
  const user = { id: "verified-operator", email: null, displayName: "운영 담당자" };
  const harness = protectedPageHarness("development", { status: "authorized", configured: true, user });
  const params = { preview: "1", role: "admin", q: "선형대수" };
  const tree = await harness.module.default({ searchParams: Promise.resolve(params) });
  assert.equal(harness.accessReads, 1);
  assert.equal(harness.catalogReads, 0, "live catalog is obtained separately from the authenticated operations API");
  assert.equal(tree.type, AdminOperationsDashboard);
  assert.equal(tree.props.user, user);
  assert.equal(tree.props.mode, "live");
  assert.equal(tree.props.params, undefined);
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

const accessScreen = loadTsx("../src/components/admin/admin-access-screen.tsx", (name) => {
  if (name === "react") return { useState: (initial) => [initial, () => {}] };
  if (name === "next/link") return { __esModule: true, default: Link };
  if (name === "@/components/auth/auth-sheet") return { AuthSheet };
  if (name === "@phosphor-icons/react") return { LockKey: () => null, ArrowRight: () => null };
  throw new Error(`Unexpected gate dependency: ${name}`);
}).AdminAccessScreen;

test("admin gate exposes the sample-only preview link only through its explicit server prop", () => {
  for (const status of ["signed-out", "forbidden", "unavailable"]) {
    for (const showPreview of [undefined, false, true]) {
      const tree = accessScreen({ status, configured: true, showPreview });
      const links = elements(tree, (element) => element.type === Link && element.props.href === "/admin/preview");
      assert.equal(links.length, showPreview ? 1 : 0);
      if (showPreview) assert.equal(text(links[0]), "관리 화면 미리보기");
      assert.equal(elements(tree, (element) => element.type === AuthSheet)[0].props.viewer, null);
    }
  }
});
