import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import { runInNewContext } from "node:vm";
import { readPublicCanonicalOrigin } from "../src/lib/public-canonical-origin.mjs";
import * as courseLocalization from "../src/data/course-localization.ts";

const require = createRequire(import.meta.url);
const ts = require("typescript");
const node = (type, props) => ({ type, props });

const officialSite = { VERCEL_ENV: "production", NEXT_PUBLIC_SITE_URL: "https://openbound.example" };
const publishedCatalog = {
  source: "supabase",
  courses: [{ id: "mit-18-06", title: "Linear Algebra", university: "MIT", description: "Course" }],
  subjects: ["컴퓨터과학"],
  universities: [{ name: "MIT", shortName: "MIT", source: "MIT OCW" }],
};

function indexing(env = officialSite) {
  const source = readFileSync(new URL("../src/lib/search-indexing.ts", import.meta.url), "utf8");
  const code = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const exports = {};
  runInNewContext(code, {
    exports, process: { env },
    require: (id) => {
      assert.equal(id, "./public-canonical-origin.mjs");
      return { readPublicCanonicalOrigin };
    },
  });
  return exports;
}

const publicSearch = indexing();
function pages(catalog = publishedCatalog, search = publicSearch) {
  return {
    "@/lib/search-indexing": search,
    "@/data/catalog-server": {
      getPublishedCatalog: async () => catalog,
      getPublishedCourse: async (id) => ({ catalog, course: catalog.courses.find(item => item.id === id) }),
    },
    "@/data/catalog-navigation": {
      getSubjectEntryBySlug: () => ({ slug: "computer-science", name: "컴퓨터과학", description: "CS" }),
      getUniversityBySlug: (entries) => entries.find(entry => entry.shortName === "MIT"),
      getUniversitySlug: () => "mit",
    },
  };
}

function loadPage(path, overrides = {}) {
  const source = readFileSync(new URL(`../src/app/${path}`, import.meta.url), "utf8");
  const exports = {};
  const stubs = {
    "react/jsx-runtime": { jsx: node, jsxs: node },
    "@/data/course-localization": courseLocalization,
    "next/headers": { cookies: async () => ({ get: () => undefined }) },
    "@/lib/site": { getSiteUrl: () => "https://openbound.example" },
    "@/lib/theme": {
      DEFAULT_OPENBOUND_THEME: "graphite",
      THEME_COOKIE_NAME: "theme",
      normalizeOpenboundTheme: () => null,
    },
    ...overrides,
  };
  const output = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      jsx: ts.JsxEmit.ReactJSX,
    },
  }).outputText;
  runInNewContext(output, {
    exports,
    URL,
    require: (id) => stubs[id] ?? new Proxy({}, { get: (_, key) => key }),
  });
  return exports;
}

const publicPages = ["about", "accessibility", "contact", "copyright", "privacy", "terms"];
const catalogPages = ["", "browse", "graduate", "new", "seminars", "subjects", "undergraduate", "universities"];
const details = [
  ["courses/[courseId]", {courseId: "mit-18-06"}, "/courses/mit-18-06"],
  ["subjects/[subjectSlug]", {subjectSlug: "computer-science"}, "/subjects/computer-science"],
  ["universities/[universitySlug]", {universitySlug: "mit"}, "/universities/mit"],
];

async function pageMetadata(path, deps, params = {}) {
  const page = loadPage(path ? path + "/page.tsx" : "page.tsx", deps);
  return page.generateMetadata ? page.generateMetadata({ params: Promise.resolve(params) }) : page.metadata;
}
function hidden(metadata, what) {
  assert.equal(metadata?.alternates, undefined, what);
  assert.equal(metadata?.robots?.index, false, what);
  assert.equal(metadata?.robots?.follow, false, what);
}

test("public pages own a clean canonical only on an indexable site", async () => {
  const route = loadPage("robots.ts", pages());
  assert.equal(route.default().sitemap, "https://openbound.example/sitemap.xml");
  for (const path of [...publicPages, ...catalogPages]) {
    const metadata = await pageMetadata(path, pages());
    assert.equal(metadata.alternates.canonical, "/" + path);
    assert.equal(metadata.robots?.index, undefined);
  }
  assert.equal(loadPage("layout.tsx").metadata.alternates, undefined);
  for (const [path, params, canonical] of details) {
    const md = await pageMetadata(path, pages(), params);
    assert.equal(md.alternates.canonical, canonical);
    if (params.courseId) assert.equal(md.title, "선형대수학 · MIT");
  }
});

test("no hostname fallback, preview canonical, private origin, or sitemap leak", async () => {
  for (const env of [
    {}, {NEXT_PUBLIC_SITE_URL:"http://localhost:3000"},
    {...officialSite, VERCEL_ENV:"preview"}, {...officialSite, VERCEL_ENV:"development"},
    {...officialSite, VERCEL_ENV:"staging"}, {NEXT_PUBLIC_SITE_URL:officialSite.NEXT_PUBLIC_SITE_URL, VERCEL:"1"},
    {...officialSite, NEXT_PUBLIC_SITE_URL:"https://openbound.example/subdirectory"},
  ]) {
    const search = indexing(env);
    assert.equal(search.getIndexingOrigin(), null);
    let reads = 0;
    const deps = pages(publishedCatalog, search);
    deps["@/data/catalog-server"].getConfirmedPublishedCatalog = async () => { reads++; return publishedCatalog; };
    assert.equal(loadPage("robots.ts", deps).default().sitemap, undefined);
    assert.equal((await loadPage("sitemap.ts", deps).default()).length, 0);
    assert.equal(reads, 0, "no query for a private site");
    for (const path of [...publicPages, ...catalogPages]) hidden(await pageMetadata(path, deps), path);
    for (const [path, params] of details) hidden(await pageMetadata(path, deps, params), path);
  }
});

test("a fallback, empty catalog or preview does not advertise unconfirmed courses", async () => {
  for (const change of [{ source: "fixture" }, { localPreview: true }, { courses: [] }]) {
    const deps = pages({ ...publishedCatalog, ...change });
    for (const path of catalogPages) hidden(await pageMetadata(path, deps), path);
    for (const [path, params] of details) {
      const metadata = await pageMetadata(path, deps, params);
      hidden(metadata, path);
    }
    assert.equal((await pageMetadata("about", deps)).alternates.canonical, "/about");
  }
  const absent = pages({ ...publishedCatalog, subjects: [], universities: [] });
  for(const [path,params] of details.slice(1)) assert.equal(Object.keys(await pageMetadata(path, absent, params)).length,0);
  assert.equal(indexing({NEXT_PUBLIC_SITE_URL: officialSite.NEXT_PUBLIC_SITE_URL}).getIndexingOrigin(),officialSite.NEXT_PUBLIC_SITE_URL);
});

test("private surfaces remain no-index without inheriting a home canonical", () => {
  for (const path of ["account", "my-learning", "search"]) {
    const metadata = loadPage(`${path}/page.tsx`).metadata;
    assert.equal(metadata.robots.index, false);
    assert.equal(metadata.alternates, undefined);
  }
});

for (const source of ["unavailable", "supabase"]) {
  test(`an empty ${source} projection preserves non-indexable retry states on direct links`, async () => {
    const catalog = { source, courses: [], subjects: [], universities: [], spotlights: [], changeEvents: [] };
    const viewer = { user: null, configured: false };
    const deps = {
      ...pages(catalog),
      "@/lib/supabase/server": { getViewer: async () => viewer },
      "next/navigation": { notFound() { assert.fail("An empty projection must keep the retry affordance"); } },
    };
    for (const [path, params] of [...details, ["learn/[courseId]/[lessonId]", {courseId:"mit-18-06", lessonId:"lecture-7"}], ["my-learning", {}]]) {
      const route = loadPage(path + "/page.tsx", deps);
      hidden(await pageMetadata(path, deps, params), path);
      const page = await route.default({ params: Promise.resolve(params), searchParams: Promise.resolve({ q: "선형대수" }) });
      assert.equal(page.type, "DiscoveryShell");
      assert.equal(page.props.catalog, catalog);
      assert.equal(page.props.viewer, viewer);
      assert.equal(page.props.children, null);
      if (path === "my-learning") assert.equal(page.props.active, "learning");
    }
  });
}

test("when other courses are published, an absent course still returns not found", async () => {
  const missing = new Error("not found");
  const deps = { ...pages(), "next/navigation": { notFound() { throw missing; } } };
  for (const path of ["courses/[courseId]", "learn/[courseId]/[lessonId]"]) {
    const page = loadPage(path + "/page.tsx", deps);
    const params = { courseId: "removed", lessonId: "old" };
    await assert.rejects(page.default({ params: Promise.resolve(params), searchParams: Promise.resolve({}) }), error => error === missing);
  }
});

test("viewer-dependent detail and study routes do not fan out catalog reads during build", () => {
  for (const path of ["courses/[courseId]", "learn/[courseId]/[lessonId]", "subjects/[subjectSlug]", "universities/[universitySlug]"]) {
    const page = loadPage(`${path}/page.tsx`);
    assert.equal(page.generateStaticParams, undefined);
    assert.equal(typeof page.default, "function");
    assert.equal(typeof page.generateMetadata, "function");
  }
});

function findNode(tree, type) {
  if (!tree || typeof tree !== "object") return null;
  if (tree.type === type) return tree;
  const children = tree.props?.children;
  for (const child of Array.isArray(children) ? children : [children]) {
    const found = findNode(child, type);
    if (found) return found;
  }
  return null;
}

test("root layout does not fetch or serialize migration course data for a guest", async () => {
  let catalogLoads = 0;
  const page = loadPage("layout.tsx", {
    "@/lib/supabase/server": { getViewer: async () => ({ user: null, preferences: null }) },
    "@/data/catalog-server": { getPublishedCatalog: async () => { catalogLoads += 1; return { courses: [{ id: "unused" }] }; } },
  });
  const tree = await page.default({ children: "public-page" });
  assert.equal(catalogLoads, 0);
  const runtime = findNode(tree, "LearnerDataOwnershipRuntime");
  assert.ok(runtime);
  assert.equal(runtime.props.viewerId, null);
  assert.equal(runtime.props.courses.length, 0);
});

test("root layout retains migration bindings for an authenticated learner", async () => {
  let catalogLoads = 0;
  const courses = [{ id: "mit-18-06", syllabus: [{ id: "lecture-1" }] }];
  const page = loadPage("layout.tsx", {
    "@/lib/supabase/server": { getViewer: async () => ({ user: { id: "learner-a" }, preferences: null }) },
    "@/data/catalog-server": { getPublishedCatalog: async () => { catalogLoads += 1; return { courses }; } },
  });
  const tree = await page.default({ children: "account-page" });
  assert.equal(catalogLoads, 1);
  const runtime = findNode(tree, "LearnerDataOwnershipRuntime");
  assert.equal(runtime.props.viewerId, "learner-a");
  assert.equal(runtime.props.courses, courses);
});
