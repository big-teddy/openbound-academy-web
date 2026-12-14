import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { createHash } from "node:crypto";
import { runInNewContext } from "node:vm";
import ts from "typescript";
import * as catalog from "../src/data/catalog.ts";
import { withLocalOutlineReview } from "../src/data/local-outline-review.ts";
import { localOfficialOutlines } from "../src/data/local-official-roster.ts";
import * as navigation from "../src/data/catalog-navigation.ts";
import * as spotlight from "../src/data/home-spotlight.ts";
import * as coverage from "../src/data/course-coverage.ts";
import * as publicQaEntry from "../src/data/catalog-qa-entry.ts";
import { getLocalQaCatalog } from "../src/data/local-qa-catalog.ts";
import * as publication from "../src/data/catalog-publication-selection.ts";
import * as recovery from "../src/data/catalog-recovery.ts";
import * as thumbnailPolicy from "../src/data/catalog-thumbnail-policy.ts";
import * as thumbnailRefresh from "../src/data/youtube-thumbnail-refresh.ts";
import * as presentation from "../src/data/catalog-presentation.ts";
import { getPublicSiteConfig, getSiteUrl } from "../src/lib/site.ts";
import { checkLaunchConfiguration } from "../../../scripts/check-launch-readiness.mjs";

const serverSource = readFileSync(new URL("../src/data/catalog-server.ts", import.meta.url), "utf8");
const compiledServer = ts.transpileModule(serverSource, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;
const compiledReadiness = ts.transpileModule(
  readFileSync(new URL("../src/app/api/ready/route.ts", import.meta.url), "utf8"),
  { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } },
).outputText;
const compiledSitemap = ts.transpileModule(readFileSync(new URL("../src/app/sitemap.ts", import.meta.url), "utf8"),
  { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;

const readSql = (path) => readFileSync(new URL("../../../supabase/" + path, import.meta.url), "utf8");
const seed = readSql("seed.sql");
const programSeed = readSql("migrations/20260827202554_add_verified_academic_event_wave_three.sql");
const programRows = JSON.parse(programSeed.split("$collections$")[1]);
const seedCourseRows = Array.from(seed.matchAll(/^\s*\('([^']+)', '([^']+)', '([^']+)', .+?, '(https:\/\/[^']+)', '[^']+', '[^']+', '[^']+', '([^']+)', '([^']+)', (?:\d{4}|null),/gm),
  ([, id, universitySlug, externalSourceId, authorityUrl, editionSlug, editionLabel]) =>
    [id, { universitySlug, externalSourceId, authorityUrl, editionSlug, editionLabel, providerKind: universitySlug === "oxford" ? "podcast" : "official_site" }]);
const publishedFixtureBySlug = new Map([
  ...seedCourseRows,
  ...programRows.map((program) => [program.slug, {
    universitySlug: program.universitySlug, externalSourceId: program.sourceExternalId,
    authorityUrl: program.authorityUrl, editionSlug: program.editionSlug, editionLabel: program.editionLabel,
    providerKind: "official_site", lectureSource: "https://www.youtube.com/watch?v=" + program.items[0][3],
  }]),
  // 20260828143000_add_stanford_gsb_leadership_seminar.sql § learning_objects,
  // approved official_sources, course_editions and session-1.
  ["stanford-gsb-leadership-divisive-times-2026", {
    universitySlug: "stanford", externalSourceId: "stanford-gsb-leadership-for-society",
    authorityUrl: "https://www.gsb.stanford.edu/experience/learning/leadership/leadership-society-program",
    editionSlug: "2026-leading-in-divisive-times", editionLabel: "2026", providerKind: "official_site",
    lectureSource: "https://www.youtube.com/watch?v=4J79Avr1RqI",
  }],
]);

function publishedRows(course) {
  const lesson = course.syllabus[0];
  const fixture = publishedFixtureBySlug.get(course.id);
  assert.ok(fixture, "Mock database rows must match an existing publication fixture");
  return {
    learning_objects: [{
      id: 1, university_id: 1, official_source_id: 1, slug: course.id,
      canonical_title: "Remote published title", summary: "Remote published summary",
      catalog_format: course.catalogFormat, normalized_level: course.normalizedLevel,
      official_stage: course.academicStage, completeness_status: course.completenessStatus,
      canonical_authority_url: fixture.authorityUrl, artwork_path: null,
      thumbnail_kind: "openbound_artwork", last_verified_at: "2026-10-01T00:00:00Z",
    }],
    universities: [{ id: 1, slug: fixture.universitySlug, short_name: course.university, official_name: "Published university" }],
    official_sources: [{ id: 1, university_id: 1, provider_kind: fixture.providerKind, external_source_id: fixture.externalSourceId, display_name: "Published official source" }],
    subjects: [{ id: 1, name: course.subject }],
    learning_object_subjects: [{ learning_object_id: 1, subject_id: 1, is_primary: true }],
    course_editions: [{ id: 10, course_id: 1, slug: fixture.editionSlug, published_revision_id: 100, edition_label: fixture.editionLabel, official_course_url: fixture.authorityUrl, lecture_count: 1, recommended: true, year: null }],
    lectures: [{ id: 1000, course_edition_id: 10, slug: lesson.id, source_label: lesson.sourceLabel, title: "Published lesson", duration_seconds: 2700, source_url: fixture.lectureSource ?? fixture.authorityUrl, availability_status: "official_source" }],
    revision_lectures: [{ course_revision_id: 100, lecture_id: 1000, position: 1, required: true }],
    catalog_resources: [], spotlight_items: [], catalog_change_events: [],
  };
}

/**
 * Executes the actual production loader/wrapper with mocked SDK and caches.
 * This success-only, blocking cache model is NOT Next's cache implementation
 * or a test of its stale-while-revalidate/background scheduling behavior.
 */
function createHarness({ connection = async () => {}, presentations = catalog.courses, presentationsEnabled = false, presentationRows = [], environment = {}, qaBuild = false, course = catalog.courses[0], siteConfig = { isComplete: true }, project } = {}) {
  let now = Date.parse("2026-09-09T00:00:00Z");
  let rowOverrides = {};
  let universityOverrides = {};
  let sourceOverrides = {};
  let editionOverrides = {};
  let lectureOverrides = {};
  let recommendedReplacement = null;
  let configured = true;
  let mode = "healthy";
  let probeMode = "present";
  let thrownError;
  let persistentError;
  let expired = false;
  let inLoader = false;
  let requestMemo = new Map();
  let rawLoader;
  const entries = new Map([["openbound-published-catalog-v5", catalog.getLocalHomeCatalog()]]);
  const writes = [];
  const reports = [];
  const querySignals = [], heldQueries = [], deadlines = new Map(), deadlineDelays = [];
  let nextDeadline = 0;
  const deadlineTimers = {
    setTimer(callback, delay) { const id = ++nextDeadline; deadlines.set(id, callback); deadlineDelays.push(delay); return id; },
    clearTimer(id) { deadlines.delete(id); },
  };
  const counts = { persistentReads: 0, loads: 0, queries: 0, fallbacks: 0, metadataLookups: 0 };
  let cacheOptions;
  let cacheKey;
  let cacheKeyParts;
  const modules = {
    "node:crypto": { createHash },
    "@supabase/supabase-js": {
      createClient: () => ({ from(table) {
        counts.queries += 1;
        let selectedColumns = [];
        const query = {
          select(columns) {
            selectedColumns = columns.split(",").map((column) => column.trim());
            return query;
          },
          eq: () => query, order: () => query, limit: () => query,
          abortSignal(signal) { querySignals.push({ table, signal }); return query; },
          then(resolve, reject) {
            if (mode === "throw") return Promise.reject(thrownError).then(resolve, reject);
            const rows = publishedRows(course);
            rows.catalog_presentations = presentationRows;
            Object.assign(rows.learning_objects[0], rowOverrides);
            Object.assign(rows.universities[0], universityOverrides);
            Object.assign(rows.official_sources[0], sourceOverrides);
            Object.assign(rows.course_editions[0], editionOverrides);
            rows.revision_lectures[0].course_revision_id = rows.course_editions[0].published_revision_id;
            Object.assign(rows.lectures[0], lectureOverrides);
            if (recommendedReplacement) {
              rows.course_editions[0].recommended = false;
              rows.course_editions.push({
                ...rows.course_editions[0], id: 11, published_revision_id: 101,
                slug: recommendedReplacement, recommended: true,
              });
              rows.lectures.push({ ...rows.lectures[0], id: 1001, course_edition_id: 11 });
              rows.revision_lectures.push({ ...rows.revision_lectures[0], course_revision_id: 101, lecture_id: 1001 });
            }
            project?.(rows);
            if (table === "learning_objects" && mode === "empty") rows[table] = [];
            if (table === "learning_objects" && mode === "unreviewed") rows[table][0].slug = "unreviewed-course";
            const result = (table === "learning_objects" && mode === "query_failed") || (table === "catalog_presentations" && mode === "presentation_failed")
              ? { data: null, error: { code: "PGRST301", message: "SECRET provider payload https://secret.invalid" }, status: 503 }
              : { data: rows[table].map((row) => Object.fromEntries(
                Object.entries(row).filter(([column]) => selectedColumns.includes(column)),
              )), error: null, status: 200 };
            if (table === "learning_objects" && mode === "missing_payload") {
              return Promise.resolve({ data: null, error: null, status: 200 }).then(resolve, reject);
            }
            if (mode === "blackhole") {
              // Intentionally ignore abort, as a stuck transport might.
              return new Promise(finish => heldQueries.push(() => finish(result))).then(resolve, reject);
            }
            return Promise.resolve(result).then(resolve, reject);
          },
        };
        return query;
      } }),
    },
    "next/server": { connection },
    "next/cache": {
      unstable_cache(loader, keyParts, options) {
        rawLoader = loader;
        cacheKey = keyParts[0];
        cacheKeyParts = [...keyParts];
        cacheOptions = JSON.parse(JSON.stringify(options));
        return async () => {
          counts.persistentReads += 1;
          if (persistentError) throw persistentError;
          if (entries.has(cacheKey) && !expired) return entries.get(cacheKey);
          counts.loads += 1;
          inLoader = true;
          let value;
          try { value = await loader(); } finally { inLoader = false; }
          // Only a fulfilled callback reaches this write, matching the cache
          // boundary contract under test, not all Next runtime semantics.
          writes.push(value.catalog);
          entries.set(cacheKey, value);
          expired = false;
          return value;
        };
      },
    },
    react: { cache(fn) { return () => {
      if (!requestMemo.has(fn)) requestMemo.set(fn, Promise.resolve().then(fn));
      return requestMemo.get(fn);
    }; } },
    "@/data/catalog": { ...catalog, courses: presentations, getLocalHomeCatalog() {
      if (inLoader) counts.metadataLookups += 1;
      else counts.fallbacks += 1;
      return catalog.getLocalHomeCatalog();
    } },
    "@/data/catalog-qa-entry": { getLocalQaCatalog: qaBuild ? getLocalQaCatalog : publicQaEntry.getLocalQaCatalog },
    "@/lib/supabase/config": { getSupabasePublicConfig: () => configured ? { url: "https://catalog.test", publishableKey: "test-public-key" } : null },
    "@/lib/observability/server-events": { writeServerEvent: (...args) => reports.push(args) },
    "@/data/catalog-publication-selection": publication,
    "@/data/catalog-recovery": { ...recovery,
      readCatalogWithDeadline: (read) => recovery.readCatalogWithDeadline(read, deadlineTimers),
    },
    "@/data/catalog-thumbnail-policy": thumbnailPolicy,
    "@/data/youtube-thumbnail-refresh": thumbnailRefresh,
    "@/data/youtube-thumbnail-server": { readPublishedYoutubeThumbnail: async () => null },
    "@/data/catalog-presentation": presentation,
    "@/data/home-spotlight": spotlight,
    "@/data/course-coverage": coverage,
  };
  const exports = {};
  runInNewContext(compiledServer, {
    exports,
    Date: class extends Date { static now() { return now; } },
    process: { env: { NODE_ENV: "development", OPENBOUND_ADMIN_METADATA_ENABLED: presentationsEnabled ? "true" : undefined, ...environment } },
    require(name) { assert.ok(name in modules, `Unexpected import: ${name}`); return modules[name]; },
  });
  const probeRequests = [];
  const readinessModules = {
    ...modules,
    "@/data/catalog-server": exports,
    "@/lib/observability/deployment-fingerprint": { getDeploymentFingerprint: () => null },
    "@/lib/site": {
      getPublicOperatorConfig: () => ({ isComplete: true }),
      getPublicSiteConfig: () => siteConfig,
      getTurnstileSiteKey: () => "local-test-key",
    },
    "@supabase/supabase-js": {
      createClient: (_url, _key, options) => ({ from(table) {
        const request = { table };
        probeRequests.push(request);
        const query = {
          select(columns) { request.columns = columns; return query; },
          eq(column, value) { request.filter = [column, value]; return query; },
          limit(value) { request.limit = value; return query; },
          async abortSignal(signal) {
            assert.ok(signal instanceof AbortSignal);
            request.cache = (await options.global.fetch("https://catalog.test")).cache;
            if (probeMode === "down") return { error: { code: "503" }, data: null };
            return { error: null, data: probeMode === "empty" ? [] : [{ id: 1 }] };
          },
        };
        return query;
      } }),
    },
  };
  const readiness = {};
  runInNewContext(compiledReadiness, {
    exports: readiness, AbortSignal, Response,
    process: { env: { SUPABASE_SECRET_KEY: "local-test-value" } },
    fetch(_input, init) { return Promise.resolve(init); },
    require(name) { assert.ok(name in readinessModules, `Unexpected import: ${name}`); return readinessModules[name]; },
  });
  return {
    counts, writes, reports, entries, querySignals, deadlineDelays, probeRequests,
    get pendingDeadlines() { return deadlines.size; },
    fireDeadline() {
      assert.equal(deadlines.size, 1);
      const [id, callback] = deadlines.entries().next().value;
      deadlines.delete(id); callback();
    },
    releaseHeldQueries() { heldQueries.splice(0).forEach(finish => finish()); },
    get cacheKey() { return cacheKey; },
    get cacheKeyParts() { return cacheKeyParts; },
    get cacheOptions() { return cacheOptions; },
    setConfigured(value) { configured = value; },
    setNow(value) { now = Date.parse(value); },
    setRowOverrides(value) { rowOverrides = value; },
    setUniversityOverrides(value) { universityOverrides = value; },
    setSourceOverrides(value) { sourceOverrides = value; },
    setEditionOverrides(value) { editionOverrides = value; },
    setLectureOverrides(value) { lectureOverrides = value; },
    recommendReplacementEdition(slug) { recommendedReplacement = slug; },
    setMode(value, error) { mode = value; thrownError = error; },
    setProbeMode(value) { probeMode = value; },
    setPersistentError(value) { persistentError = value; },
    expire() { expired = true; },
    async directLoad() { requestMemo = new Map(); return (await rawLoader()).catalog; },
    confirmed: () => exports.getConfirmedPublishedCatalog(),
    operations: () => exports.getConfirmedPublishedCatalog("operations"),
    sitemap() {
      const route={};
      const deps={"@/data/catalog-server":exports,"@/data/catalog-navigation":navigation,"@/lib/search-indexing":{getIndexingOrigin:()=>"https://example.invalid"}};
      runInNewContext(compiledSitemap,{exports:route,require:key=>deps[key]});
      assert.equal(route.dynamic,"force-dynamic");
      return route.default();
    },
    request() { requestMemo = new Map(); return exports.getPublishedCatalog(); },
    courseBySlug(slug) { requestMemo = new Map(); return exports.getPublishedCourse(slug); },
    requestPair() { requestMemo = new Map(); return [exports.getPublishedCatalog(), exports.getPublishedCatalog()]; },
    readiness() { requestMemo = new Map(); return readiness.GET(); },
  };
}

async function settleMicrotasks() {
  for (let index = 0; index < 8; index++) await Promise.resolve();
}

test("only the fresh review read binds raw syllabus rows, even behind a reviewed title",async()=>{
  const h=createHarness();
  const digest=async()=> (await h.confirmed()).courses[0].catalogBinding.reviewBindingDigest;
  const baseline=await digest();
  assert.match(baseline,/^[a-f0-9]{64}$/);
  assert.equal((await h.request()).courses[0].catalogBinding.reviewBindingDigest,undefined);
  h.setRowOverrides({ last_verified_at:"2026-11-02T04:00:00Z" });
  assert.equal(await digest(),baseline,"a fresh observation is not a new source");
  for (const override of [{title:"한글과 인용 부호: \"수업\""}, {source_label:"새 번호"}, {duration_seconds:null}, {duration_seconds:121}]) {
    h.setLectureOverrides(override);
    assert.notEqual(await digest(),baseline);
  }
  h.setLectureOverrides({});
  assert.equal(await digest(),baseline);
  h.setSourceOverrides({display_name:"별도 출처 기관"});
  assert.notEqual(await digest(),baseline);
});

test("static rendering cannot start catalog or media work before a real request", async () => {
  for (const configured of [true, false]) {
    let calls = 0;
    const barrier = Promise.withResolvers();
    const h = createHarness({ connection: () => { calls++; return barrier.promise; } });
    h.setConfigured(configured);
    const [metadata, body] = h.requestPair();
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(calls, 1, "one request boundary for page and metadata");
    assert.equal(h.counts.persistentReads, 0);
    assert.equal(h.counts.queries, 0);
    assert.equal(h.counts.fallbacks, 0);
    barrier.resolve();
    const seen = await metadata;
    assert.equal(seen, await body);
    assert.ok(seen.courses.length > 0);
    assert.equal(h.counts.persistentReads, configured ? 1 : 0);
  }
});

test("a Next render interruption is not an outage and must never create a fallback", async () => {
  const suspended = new Error("render stopped");
  const h = createHarness({ connection: async () => { throw suspended; } });
  await assert.rejects(h.request(), error => error === suspended);
  assert.equal(h.counts.fallbacks, 0);
  assert.equal(h.counts.queries, 0);
});

test("sitemap reads confirmed publications anew and never indexes an outage fixture, old edition or warm learner cache", async () => {
  const h=createHarness();
  const local=await h.request();
  const information=["/about","/accessibility","/contact","/copyright","/privacy","/terms"];
  const published=await h.sitemap();
  assert.ok(published.some(e=>e.url.endsWith("/courses/"+local.courses[0].id)));
  assert.ok(published.some(e=>e.url.includes("/subjects/")));
  assert.ok(published.some(e=>e.url.includes("/universities/")));
  assert.equal(published.filter(e=>information.includes(new URL(e.url).pathname)).length,information.length);
  assert.ok(published.some(e=>e.url==="https://example.invalid/undergraduate"));
  const snapshot=JSON.stringify(information.map(path=>({url:"https://example.invalid"+path})));
  for (const mode of ["query_failed","empty","unreviewed","throw"]) {
    h.setMode(mode,new Error("test transport"));
    assert.equal(JSON.stringify(await h.sitemap()), snapshot,mode);
    const confirmation=await h.confirmed();
    if(mode==="empty"||mode==="unreviewed") assert.equal(confirmation?.courses.length,0,mode);
    else assert.equal(confirmation,null,mode);
  }
  h.setMode("ok"); h.recommendReplacementEdition("unreviewed-same-label");
  assert.equal(JSON.stringify(await h.sitemap()),snapshot);
  h.recommendReplacementEdition(null);
  assert.equal(JSON.stringify(await h.sitemap()), JSON.stringify(published));
  h.setConfigured(false);
  assert.equal(JSON.stringify(await h.sitemap()),snapshot);
  assert.equal(h.counts.loads,1,"only the initial learner request touches the persistent cache");
});

for (const presentationsEnabled of [false, true]) {
  test(`whole publication deadline bounds ${presentationsEnabled ? 12 : 11} signal-ignoring queries and recovers on retry`, async () => {
    const harness = createHarness({ presentationsEnabled });
    harness.setMode("blackhole");
    const pending = harness.request();
    await settleMicrotasks();
    assert.equal(harness.querySignals.length, presentationsEnabled ? 12 : 11);
    const signal = harness.querySignals[0].signal;
    assert.ok(harness.querySignals.every(query => query.signal === signal));
    assert.deepEqual(harness.deadlineDelays, [8_000]);
    harness.fireDeadline();
    const fallback = await pending;
    assert.equal(fallback.source, "local-fixture");
    assert.equal(signal.aborted, true);
    assert.equal(harness.pendingDeadlines, 0);
    assert.equal(harness.reports[0][2].reason, "query_timeout");
    assert.equal(harness.entries.has(harness.cacheKey), false);
    assert.equal(harness.writes.length, 0);

    harness.setMode("healthy");
    const recovered = await harness.request();
    assert.equal(recovered.source, "supabase");
    assert.equal(harness.writes.length, 1);
    assert.equal(harness.pendingDeadlines, 0);
    harness.releaseHeldQueries();
    await settleMicrotasks();
    assert.equal(harness.writes.length, 1, "late query success cannot write the timed-out loader into persistent cache");
    assert.equal(harness.entries.get(harness.cacheKey).catalog, recovered);
    assert.equal(harness.counts.metadataLookups, 1, "late queries cannot resume normalization after the deadline");
  });
}

test("query outage fallback is not persisted and the next request recovers", async () => {
  const harness = createHarness();
  harness.setMode("query_failed");
  const [first, sameRequest] = harness.requestPair();
  assert.equal(first, sameRequest, "request memoization still deduplicates fallback work");
  assert.equal((await first).source, "local-fixture");
  assert.equal(harness.counts.loads, 1);
  assert.equal(harness.counts.queries, 11);
  assert.equal(harness.counts.fallbacks, 1);
  assert.equal(harness.writes.length, 0);
  assert.equal(harness.entries.has(harness.cacheKey), false);
  assert.ok(!JSON.stringify(harness.reports).includes("SECRET"));
  harness.setMode("healthy");
  const recovered = await harness.request();
  assert.equal(recovered.source, "supabase");
  assert.equal(recovered.courses[0].title, "Remote published title");
  assert.equal(recovered.courses[0].universityOfficialName, "Published university", "search uses the name from this publication's directory");
  assert.equal(harness.counts.loads, 2);
  assert.deepEqual(harness.writes.map((entry) => entry.source), ["supabase"]);
  assert.equal(harness.counts.metadataLookups, 1, "reviewed spotlight metadata lookup remains inside healthy loading");
});

test("empty and normalization-empty catalogs reject inside cache and retry next request", async () => {
  for (const mode of ["empty", "unreviewed"]) {
    const harness = createHarness();
    harness.setMode(mode);
    assert.equal((await harness.request()).source, "local-fixture");
    assert.equal(harness.writes.length, 0);
    assert.equal(harness.entries.has(harness.cacheKey), false);
    assert.equal(harness.reports[0][2].reason, "empty_catalog");
    harness.setMode("healthy");
    assert.equal((await harness.request()).source, "supabase");
    assert.equal(harness.counts.loads, 2);
  }
});

test("unmarked, future and review-only entries cannot authorize playback", async () => {
  const marked = Date.parse("2026-09-09T00:00:00Z");
  const sample = catalog.getLocalHomeCatalog();
  const published = { ...sample, source: "supabase" };
  for (const stale of [published, { checkedAt: marked + 1, catalog: published }, { checkedAt: marked, catalog: sample }]) {
    const h = createHarness({ environment: { NODE_ENV: "production" } });
    h.entries.set(h.cacheKey, stale);
    h.setMode("empty");
    assert.equal((await h.request()).courses.length, 0);
    assert.equal(h.counts.queries, 11);
  }
});

test("a warm response expires at five minutes even if Next returns the old value again", async () => {
  for (const mode of ["empty", "unreviewed", "query_failed", "edition"]) {
    const h = createHarness({ environment: { NODE_ENV: "production" } });
    const good = await h.request();
    assert(good.courses.length && !("checkedAt" in good));
    if (mode === "edition") h.recommendReplacementEdition("next-edition");
    else h.setMode(mode);
    h.setNow("2026-09-09T00:04:59.999Z");
    assert.equal(await h.request(), good);
    assert.equal(h.counts.queries, 11);
    h.setNow("2026-09-09T00:05:00.000Z");
    const [first, second] = h.requestPair();
    assert.equal(first, second);
    const result = await first;
    assert.equal(result.source, mode === "query_failed" ? "unavailable" : "supabase", mode);
    assert.equal(result.courses.length, 0);
    assert.equal(result.spotlights.length, 0);
    assert.equal(h.counts.queries, 22);
    assert.equal((await h.courseBySlug(good.courses[0].id)).course, undefined);
    assert.equal(h.entries.get(h.cacheKey).catalog, good, "stale entry remains in the model");
    h.setMode("healthy");
    h.recommendReplacementEdition(null);
    assert.equal((await h.request()).courses[0].id, good.courses[0].id);
  }
});

test("missing configuration bypasses persistent reads and its loader guard is typed", async () => {
  const harness = createHarness();
  harness.setConfigured(false);
  assert.equal((await harness.request()).source, "local-fixture");
  assert.equal((await harness.request()).source, "local-fixture");
  assert.equal(harness.counts.persistentReads, 0);
  assert.equal(harness.counts.loads, 0);
  assert.equal(harness.counts.queries, 0);
  assert.equal(harness.writes.length, 0);
  await assert.rejects(harness.directLoad(), (error) => error instanceof recovery.CatalogUnavailableError && error.reason === "missing_config");
  harness.setConfigured(true);
  assert.equal((await harness.request()).source, "supabase");
  assert.equal(harness.counts.loads, 1);
});

test("failed modeled revalidation cannot replace a healthy persistent entry with fixture", async () => {
  const harness = createHarness();
  const healthy = await harness.request();
  assert.equal(healthy.source, "supabase");
  assert.equal((await harness.request()), healthy);
  assert.equal(harness.counts.loads, 1);
  harness.expire();
  harness.setMode("query_failed");
  assert.equal((await harness.request()).source, "local-fixture");
  assert.equal(harness.entries.get(harness.cacheKey).catalog, healthy);
  assert.deepEqual(harness.writes.map((entry) => entry.source), ["supabase"]);
  harness.setMode("healthy");
  assert.equal((await harness.request()).source, "supabase");
  assert.equal(harness.writes.length, 2);
  assert.ok(harness.writes.every((entry) => entry.source === "supabase"));
});

test("programming, provider-promise rejection and framework errors propagate unchanged", async () => {
  for (const error of [new TypeError("programming bug"), Object.assign(new Error("NEXT_REDIRECT"), { digest: "NEXT_REDIRECT;replace;/login;307;" }), new Error("incrementalCache missing")]) {
    const harness = createHarness();
    harness.setMode("throw", error);
    await assert.rejects(harness.request(), (thrown) => thrown === error);
    assert.equal(harness.counts.fallbacks, 0);
    assert.equal(harness.writes.length, 0);
    assert.equal(harness.reports.length, 0);
  }
  const harness = createHarness();
  const error = new Error("cache framework bug");
  harness.setPersistentError(error);
  await assert.rejects(harness.request(), (thrown) => thrown === error);
  assert.equal(harness.counts.fallbacks, 0);
});

test("only an actual offline pilot is informational; public/configured failures still raise an error and block readiness", async () => {
  const flag = { OPENBOUND_LOCAL_CATALOG_PILOT: "1" };
  for (const [qaBuild, environment, configured, expected] of [
    [true, flag, false, ["info", "local_catalog_pilot_active", "missing_config"]],
    [false, flag, false, ["error", "catalog_fallback_activated", "missing_config"]],
    [true, {}, false, ["error", "catalog_fallback_activated", "missing_config"]],
    [true, { ...flag, VERCEL_ENV:"preview" }, false, ["error", "catalog_fallback_activated", "missing_config"]],
    [true, flag, true, ["error", "catalog_fallback_activated", "empty_catalog"]],
  ]) {
    const h = createHarness({ qaBuild, environment });
    h.setConfigured(configured);
    if (configured) h.setMode("empty");
    assert.equal((await h.request()).source, environment.VERCEL_ENV ? "unavailable" : "local-fixture");
    await h.request();
    assert.deepEqual(h.reports.map(([level, name, fields]) => [level, name, fields.reason]), [expected]);
    assert.equal((await h.readiness()).status, 503);
  }
});

test("only typed known failures recover; provider text/cause are not retained", async () => {
  const error = new recovery.CatalogUnavailableError("query_failed", { projection: "learning_objects", statusCode: 503, providerCode: "Bearer SECRET" });
  assert.equal(error.message, "Published catalog unavailable: query_failed");
  assert.equal(error.cause, undefined);
  assert.equal(error.diagnostic.providerCode, null);
  assert.ok(!JSON.stringify(error).includes("SECRET"));
  const fallback = { source: "local-fixture" };
  assert.equal(await recovery.readCatalogWithRecovery(true, async () => { throw error; }, () => fallback), fallback);
  const lookalike = { reason: "query_failed", message: "SECRET" };
  await assert.rejects(recovery.readCatalogWithRecovery(true, async () => { throw lookalike; }, () => assert.fail("untyped error must not recover")), (thrown) => thrown === lookalike);
});

test("production wiring uses the ordered catalog, keeps refresh/tag and places recovery outside persistent cache", async () => {
  const harness = createHarness();
  assert.equal(harness.cacheKey, "openbound-published-catalog-v14");
  assert.deepEqual(harness.cacheKeyParts, ["openbound-published-catalog-v14", "canonical-only"]);
  assert.deepEqual(harness.cacheOptions, { revalidate: 300, tags: ["published-catalog"] });
  assert.equal((await harness.request()).source, "supabase", "a seeded v5 fixture is not reused");
  const loaderSource = serverSource.slice(serverSource.indexOf("async function loadPublishedCatalog"), serverSource.indexOf("function readCatalogChangeEventType"));
  assert.doesNotMatch(loaderSource, /return\s+getLocalHomeCatalog\(/);
  assert.doesNotMatch(loaderSource, /readCatalogWithRecovery|reportCatalogFallback\(/);
  assert.match(loaderSource, /getLocalHomeCatalog\(\)\.spotlights/);
  assert.match(loaderSource, /source:\s*"supabase"/);
  assert.match(serverSource, /unstable_cache\(\s*readLearnerSnapshot,/);
  assert.match(serverSource, /readLearnerSnapshot = cache\([\s\S]*?checkedAt: Date\.now\(\),\s*catalog: await loadPublishedCatalog\(\)/);
  assert.match(serverSource, /fetch\(input, \{ \.\.\.init, cache: "no-store" \}\)/);
  assert.match(serverSource, /getCatalogWithRecovery\s*=\s*cache\(\(\)\s*=>\s*\{[\s\S]*?return readCatalogWithRecovery\(/);
});

test("a changed edition label with the same slugs is held and does not reuse an older cache result", async () => {
  const harness = createHarness();
  const course = catalog.courses[0];
  const oldPublished = await harness.directLoad();
  harness.entries.set("openbound-published-catalog-v7", oldPublished);
  harness.entries.set("openbound-published-catalog-v8", oldPublished);
  harness.entries.set("openbound-published-catalog-v9", oldPublished);
  harness.setEditionOverrides({ edition_label: "Fall 2026", year: 2026 });
  assert.equal((await harness.directLoad()).courses.length, 0);
  const held = await harness.request();
  assert.equal(held.source, "supabase", "observed absence is not an outage");
  for (const key of ["courses", "spotlights", "changeEvents", "subjects", "universities"]) assert.equal(held[key].length, 0);
  assert.equal((await harness.courseBySlug(course.id)).course, undefined, "old direct links cannot recover an obsolete player");
  assert.equal(harness.writes.length, 1);
  assert.equal(harness.writes[0].courses.length, 0);
});

test("a common course URL and the six real source labels retain all original recordings across the eleven seed outlines", async () => {
  const tupleBlock = seed.split("with lecture_seed(course_slug, lecture_slug, lecture_number, source_label, title) as (")[1]
    .split("insert into public.lectures")[0];
  const tuples = [...tupleBlock.matchAll(/^    \('([\w-]+)', '([\w-]+)', (\d+), '([^']+)', '((?:''|[^'])*)'\)/gm)];
  const grouped = Map.groupBy(tuples, m => m[1]);
  assert.equal(grouped.size, 11);
  for (const [id, entries] of grouped) {
    assert.equal(entries.length, 6);
    const course = catalog.courses.find(row => row.id === id);
    const h = createHarness({ course, project(rows) {
      rows.course_editions[0].lecture_count = course.lessons;
      const base = rows.lectures[0];
      rows.lectures = entries.map(([, , slug, n, source_label, title]) => ({
        ...base, id: 1000 + Number(n), source_url: course.sourceUrl, slug,
        source_label, title: title.replaceAll("''", "'"), duration_seconds: null,
      }));
      rows.revision_lectures = rows.lectures.map((l, i) => ({
        course_revision_id: 100, lecture_id: l.id, position: i+1, required: true,
      }));
    } });
    const active = (await h.operations())?.courses[0];
    assert.ok(active, id);
    assert.equal(active.syllabus.length, 6);
    assert.equal(coverage.getFullCourseRecordings(active), null);
    assert.equal(spotlight.canLeadHomeWithFullCourse(active), false);
    for (const lesson of active.syllabus) {
      const reviewed = course.syllabus.find(row => row.id === lesson.id);
      assert.ok(reviewed, id + ": " + lesson.id);
      assert.deepEqual(lesson.playback, reviewed.playback);
      assert.equal(lesson.sourceLabel, reviewed.sourceLabel);
    }
  }
});

test("a cosmetic change to the shared source marker does not discard verified media", async () => {
  const h = readyHarness({ project(rows) {
    oxfordProjection(rows, 8);
    rows.lectures[1].source_label = "  LECTURE   2 ";
    rows.lectures[1].title = "지역화한 제목";
  } });
  const loaded = (await h.operations()).courses[0];
  assert.equal(coverage.getFullCourseRecordings(loaded).length, 8);
});

test("every existing publication fixture preserves the approved first lesson binding", async () => {
  assert.deepEqual([...publishedFixtureBySlug.keys()].sort(), catalog.courses.map(({ id }) => id).sort());
  for (const course of catalog.courses) {
    const harness = createHarness({ course });
    const live = (await harness.directLoad()).courses[0];
    assert.equal(live.edition, course.edition, course.id);
    assert.equal(live.sourceUrl, course.sourceUrl, course.id);
    assert.deepEqual(live.syllabus[0].playback, course.syllabus[0].playback, course.id);
  }
});

test("a recommended new edition cannot inherit a legacy edition that has the same undated label", async () => {
  const course = catalog.courses.find(({ id }) => id === "stanford-cs229");
  assert.equal(course.edition, "Edition date not listed");
  const harness = createHarness({ course });
  assert.equal((await harness.directLoad()).courses[0].syllabus[0].playback.kind, "youtube");
  harness.recommendReplacementEdition("new-undated-edition");
  assert.equal((await harness.directLoad()).courses.length, 0);
  assert.equal((await harness.courseBySlug(course.id)).course, undefined);
  assert.equal(harness.writes[0].source, "supabase");
});

test("published rows cannot link across unreviewed course authority, publisher or university identities", async () => {
  for (const [setter, overrides] of [
    ["setRowOverrides", { canonical_authority_url: "https://ocw.mit.edu/courses/different-offering/" }],
    ["setEditionOverrides", { official_course_url: "https://ocw.mit.edu/courses/different-offering/" }],
    ["setUniversityOverrides", { slug: "another-institution" }],
    ["setSourceOverrides", { university_id: 2 }],
    ["setSourceOverrides", { external_source_id: "another-mit-program" }],
    ["setSourceOverrides", { provider_kind: "youtube" }],
  ]) {
    const harness = createHarness();
    harness[setter](overrides);
    assert.equal((await harness.directLoad()).courses.length, 0, setter);
    assert.equal((await harness.courseBySlug(catalog.courses[0].id)).course, undefined, setter);
  }
});

for (const [courseId, kind, replacementUrl] of [
  ["mit-8-01sc", "youtube", "https://www.youtube.com/watch?v=abcdefghijk"],
  ["oxford-general-philosophy", "video", "https://media.podcasts.ox.ac.uk/replacement.mp4"],
]) {
  test(`${kind} playback is retained only for the reviewed course or lecture source in the same edition`, async () => {
    const course = catalog.courses.find(({ id }) => id === courseId);
    assert.ok(course);
    const reviewedLesson = course.syllabus[0];
    const { playback } = reviewedLesson;
    assert.equal(playback.kind, kind);
    const mediaUrl = kind === "youtube" ? playback.watchUrl : playback.mediaUrl;
    for (const sourceUrl of [course.sourceUrl, playback.sourceUrl, mediaUrl]) {
      assert.ok(sourceUrl);
      const harness = createHarness({ course });
      harness.setLectureOverrides({ source_url: sourceUrl });
      const lesson = (await harness.directLoad()).courses[0].syllabus[0];
      assert.deepEqual(lesson.playback, playback);
      assert.equal(lesson.title, reviewedLesson.title);
    }

    const harness = createHarness({ course });
    harness.setLectureOverrides({ source_url: replacementUrl, source_label: "New label", title: "Replacement lesson" });
    const lesson = (await harness.directLoad()).courses[0].syllabus[0];
    assert.equal(lesson.title, "Replacement lesson");
    assert.equal(lesson.sourceLabel, "New label");
    assert.equal(lesson.playback.kind, "external");
    assert.equal(lesson.playback.sourceUrl, replacementUrl);
    assert.equal(lesson.playback.reason, "media-binding-pending");
    assert.equal("videoId" in lesson.playback || "mediaUrl" in lesson.playback, false);
  });
}

test("candidate content is opt-in for an unconfigured local server only, never a hosted or configured outage fallback", async () => {
  for (const scenario of [
    { environment: {}, configured: false, showPilot: false },
    { environment: { OPENBOUND_LOCAL_CATALOG_PILOT: "1" }, configured: false, showPilot: true },
    { environment: { OPENBOUND_LOCAL_CATALOG_PILOT: "1", VERCEL: "1" }, configured: false, showPilot: false },
    { environment: { OPENBOUND_LOCAL_CATALOG_PILOT: "1", VERCEL_ENV: "preview" }, configured: false, showPilot: false },
    { environment: { OPENBOUND_LOCAL_CATALOG_PILOT: "1" }, configured: true, showPilot: false },
  ]) {
    const harness = createHarness({ environment: scenario.environment, qaBuild: true });
    harness.setConfigured(scenario.configured);
    if (scenario.configured) harness.setMode("query_failed");
    const result = await harness.request();
    if (scenario.environment.VERCEL || scenario.environment.VERCEL_ENV) {
      assert.equal(result.source, "unavailable");
      assert.equal(result.localPreview, undefined);
      assert.equal(result.courses.length, 0);
      continue;
    }
    assert.equal(result.source, "local-fixture");
    assert.equal(result.courses.some(course => course.id === "mit-6-100l"), scenario.showPilot);
    assert.equal(result.localPreview === true, scenario.showPilot);
    assert.equal(result.courses.some(course => course.id === "yale-evst-255"), scenario.showPilot);
    assert.equal(result.courses.find(course => course.id === "yale-psyc-110").syllabus.length, scenario.showPilot ? 20 : 6);
  }
});

test("only the opted-in local build may replay an allowlisted rolling-course snapshot", async () => {
  const flag = { OPENBOUND_LOCAL_CATALOG_PILOT: "1" };
  for (const { env, configured, expected } of [
    { env: { ...flag, OPENBOUND_LOCAL_ROLLING_SNAPSHOT: "previous" }, configured: false, expected: 17 },
    { env: { ...flag, OPENBOUND_LOCAL_ROLLING_SNAPSHOT: "current" }, configured: false, expected: 18 },
    { env: { ...flag, OPENBOUND_LOCAL_ROLLING_SNAPSHOT: "other" }, configured: false, expected: undefined },
    { env: { OPENBOUND_LOCAL_ROLLING_SNAPSHOT: "current" }, configured: false, expected: undefined },
    { env: { ...flag, OPENBOUND_LOCAL_ROLLING_SNAPSHOT: "current", VERCEL_ENV: "preview" }, configured: false, expected: undefined },
    { env: { ...flag, OPENBOUND_LOCAL_ROLLING_SNAPSHOT: "current" }, configured: true, expected: undefined },
  ]) {
    const harness = createHarness({ environment: env, qaBuild: true });
    harness.setConfigured(configured);
    if (configured) harness.setMode("query_failed");
    const result = await harness.request();
    assert.equal(result.source, env.VERCEL_ENV ? "unavailable" : "local-fixture");
    assert.equal(result.courses.find(course => course.id === "yale-devn-1150-fall-2026")?.syllabus.length, expected);
  }
});

test("a runtime review flag cannot expose baseline or pilot media outside local development", async () => {
  for (const env of [{ NODE_ENV: "production" }, { NODE_ENV: undefined }, { NODE_ENV: "test" },
    { VERCEL: "1" }, { VERCEL_ENV: "preview" }]) {
    const h = createHarness({ qaBuild: true, environment: {
      ...env, OPENBOUND_LOCAL_CATALOG_PILOT: "1", OPENBOUND_LOCAL_OUTLINE_REVIEW: "1",
    } });
    h.setConfigured(false);
    const { catalog: result, course } = await h.courseBySlug("oxford-general-philosophy");
    assert.equal(course, undefined);
    assert.equal(result.source, "unavailable");
    assert.equal(result.localPreview, undefined);
    for (const key of ["courses", "spotlights", "subjects", "universities", "changeEvents"]) {
      assert.equal(result[key].length, 0, key);
    }
    assert.equal(h.counts.persistentReads, 0);
    assert.equal(h.counts.fallbacks, 0);
  }
});

test("public errors and empty reads differ; neither creates a false playable lesson or poisons recovery", async () => {
  for (const mode of ["query_failed", "empty", "unreviewed", "timeout"]) {
    const h = createHarness({ environment: { NODE_ENV: "production" } });
    if (mode === "timeout") h.setPersistentError(new recovery.CatalogUnavailableError("query_timeout"));
    else h.setMode(mode);
    const [one, same] = h.requestPair();
    assert.equal(one, same);
    const missing = await one;
    assert.equal(missing.source, ["empty", "unreviewed"].includes(mode) ? "supabase" : "unavailable");
    assert.equal(missing.courses.length, 0);
    assert.equal(missing.spotlights.length, 0);
    assert.equal(h.counts.fallbacks, 0);
    assert.equal(h.writes.length, 0);
    h.setPersistentError(null);
    h.setMode("healthy");
    const current = await h.request();
    assert.equal(current.source, "supabase");
    assert.equal(current.courses.length, 1);
    assert.ok(current.courses[0].catalogBinding);
    assert.equal(current.courses[0].syllabus.length, 1);
    assert.equal(h.writes.length, 1);
  }
});

test("a null list without an SDK error cannot certify zero publications or authorize an admin write", async () => {
  const h = createHarness({ environment: { NODE_ENV: "production" } });
  h.setMode("missing_payload");
  assert.equal((await h.request()).source, "unavailable");
  assert.equal(await h.confirmed(), null);
  assert.equal(await h.operations(), null);
  assert.equal((await h.readiness()).status, 503);
  assert.equal(h.writes.length, 0);
  assert.equal(h.reports[0][2].reason, "query_failed");
});

test("without a QA adapter local development flags only load the baseline fixture", async () => {
  const harness = createHarness({ environment: {
    OPENBOUND_LOCAL_CATALOG_PILOT: "1",
    OPENBOUND_LOCAL_ROLLING_SNAPSHOT: "current",
  } });
  harness.setConfigured(false);
  assert.deepEqual(JSON.parse(JSON.stringify(await harness.request())), JSON.parse(JSON.stringify(catalog.getLocalHomeCatalog())));
});

test("readiness rejects missing config, empty publication, unrenderable rows and projection failure", async () => {
  for (const [mode, probe, database, configured] of [
    ["healthy", "present", false, false],
    ["empty", "empty", true, true],
    ["unreviewed", "present", true, true],
    ["query_failed", "down", false, true],
    ["query_failed", "present", true, true],
  ]) {
    const harness = createHarness();
    harness.setMode(mode);
    harness.setProbeMode(probe);
    harness.setConfigured(configured);
    const response = await harness.readiness();
    const body = await response.json();
    assert.equal(response.status, 503, `${mode}/${probe}/${configured}`);
    assert.equal(body.status, "not_ready");
    assert.equal(body.checks.catalogDatabase, database);
    assert.equal(body.checks.publishedCatalog, false);
    assert.equal(body.featuredCourse, null);
    assert.equal(response.headers.get("cache-control"), "no-store, max-age=0");
    assert.equal((await harness.request()).source, "local-fixture");
    assert.equal(harness.writes.length, 0);
    assert.equal(harness.probeRequests.length, configured ? 1 : 0);
  }
});

test("runtime and CLI reject malformed canonical configuration even with healthy published data", async () => {
  const previous = process.env.NEXT_PUBLIC_SITE_URL;
  const cases = [
    [undefined, false, "http://localhost:3000"],
    ["http://localhost:3000", false, "http://localhost:3000"],
    ["https://example.org/path?for=qa", false, "https://example.org"],
    ["https://example.org#fragment", false, "https://example.org"],
    ["https://localhost", false, "https://localhost"],
    ["https://dev.localhost", false, "https://dev.localhost"],
    ["https://dev.local", false, "https://dev.local"],
    ["https://[::1]", false, "https://[::1]"],
    ["https://192.0.2.1", false, "https://192.0.2.1"],
    ["https://example.org:8443", false, "https://example.org:8443"],
    ["https://qa:placeholder@example.org", false, "https://example.org"],
    [" https://example.org/ ", true, "https://example.org"],
    ["https://example.org", true, "https://example.org"],
  ];
  try {
    for (const [value, expected, linkBase] of cases) {
      if (value === undefined) delete process.env.NEXT_PUBLIC_SITE_URL;
      else process.env.NEXT_PUBLIC_SITE_URL = value;
      const siteConfig = getPublicSiteConfig();
      const cli = checkLaunchConfiguration({ NEXT_PUBLIC_SITE_URL: value });
      assert.equal(cli.find(({ name }) => name.includes("non-local HTTPS origin"))?.ok, expected, value);
      assert.equal(getSiteUrl(), linkBase, value);
      const response = await readyHarness({ siteConfig }).readiness();
      const body = await response.json();
      assert.equal(response.status, expected ? 200 : 503, value);
      assert.equal(body.checks.publicUrl, expected, value);
      assert.equal(body.checks.publishedCatalog, true, value);
      assert.equal(body.canonicalOrigin, expected ? linkBase : null, value);
      assert.equal(response.headers.get("cache-control"), "no-store, max-age=0");
    }
  } finally {
    if (previous === undefined) delete process.env.NEXT_PUBLIC_SITE_URL;
    else process.env.NEXT_PUBLIC_SITE_URL = previous;
  }
});

test("readiness follows renderable published Home data and still probes live with a warm cache", async () => {
  const harness = readyHarness();
  const response = await harness.readiness();
  const body = await response.json();
  assert.equal(response.status, 200);
  assert.equal(body.checks.publishedCatalog, true);
  assert.deepEqual(harness.probeRequests, [{
    table: "learning_objects", columns: "id", filter: ["status", "published"], limit: 1, cache: "no-store",
  }]);
  const shownOnHome = await harness.request();
  assert.equal(shownOnHome.source, "supabase");
  assert.equal(shownOnHome.courses[0].title, "Remote published title");
  assert.equal(shownOnHome.spotlights.length, 1, "a missing editorial row is not a missing published catalog");
  assert.equal(shownOnHome.spotlights[0].editorialSelection, undefined, "fallback copy is not an editorial selection");
  assert.equal(harness.counts.loads, 1, "only Home uses the persistent cache");
  for (const [mode, database] of [["empty", true], ["down", false]]) {
    harness.setProbeMode(mode);
    const failed = await harness.readiness();
    const result = await failed.json();
    assert.equal(failed.status, 503, mode);
    assert.equal(result.checks.catalogDatabase, database);
    assert.equal(result.checks.publishedCatalog, false);
    assert.equal(harness.counts.loads, 1);
  }
});

test("an introduction alone remains available in the catalog but cannot certify a Home feature", async () => {
  const harness = createHarness();
  assert.equal((await harness.request()).courses[0].id, "mit-8-01sc");
  const response = await harness.readiness();
  assert.equal(response.status, 503);
  assert.equal((await response.json()).featuredCourse, null);
});

test("readiness identifies the current published recommendation independently of the warm Home cache", async () => {
  const harness = readyHarness();
  const shown = (await harness.request()).courses[0];
  assert.equal(shown.catalogBinding.courseRevisionId, 100);
  harness.setEditionOverrides({ published_revision_id: 104 });
  const fresh = await (await harness.readiness()).json();
  assert.deepEqual(fresh.featuredCourse, { id: shown.id, revision: 104, entryLessonId: "lecture-1" });
  assert.equal(fresh.checks.publishedCatalog, true);
  assert.equal((await harness.request()).courses[0].catalogBinding.courseRevisionId, 100);
  assert.equal(harness.writes.length, 1);
});

test("the uncached entry identifies a required recording and drops it after a source change even at the same revision", async () => {
  const course = catalog.courses.find(c => c.id === "oxford-general-philosophy");
  const harness = readyHarness();
  const warm = (await harness.request()).courses[0];
  const latest = async () => (await (await harness.readiness()).json()).featuredCourse;
  assert.deepEqual(await latest(), { id: course.id, revision: 100, entryLessonId: warm.syllabus[0].id });
  harness.setLectureOverrides({ source_url: "https://podcasts.ox.ac.uk/unreviewed-recording" });
  assert.equal(await latest(), null);
  assert.equal((await harness.request()).courses[0].syllabus[0].playback.kind, "video");
  assert.equal(harness.writes.length, 1);
});

test("an understated count must not turn a partial edition into a complete first course", async () => {
  for (const linked of [1, 6]) {
    const h = readyHarness({ project: rows => {
      oxfordProjection(rows, linked);
      rows.course_editions[0].lecture_count = linked;
    } });
    const c = (await h.request()).courses[0];
    assert.equal(c.lessons, 8);
    assert.equal(c.syllabus.length, linked);
    assert.notEqual(c.completenessStatus, "complete");
    const response = await h.readiness();
    assert.equal(response.status, 503);
    const info = await response.json();
    assert.equal(info.firstLaunchStarter, false);
    assert.equal(info.featuredCourse, null);
  }
});

test("an unreviewed two-minute item cannot certify eight full lectures or a healthy launch", async () => {
  const h = readyHarness({ project(rows) {
    oxfordProjection(rows, 8);
    rows.lectures[0].duration_seconds = 120;
  } });
  const course = (await h.operations()).courses[0];
  assert.equal(course.syllabus.length, 8);
  assert.equal(coverage.getFullCourseRecordings(course), null);
  assert.equal(coverage.needsLectureReview(course, course.syllabus[0]), true);
  const result = await h.readiness();
  assert.equal(result.status, 503);
  assert.equal((await result.json()).firstLaunchStarter, false);
});

test("a full lecture series may be operational without being a verified introductory regular course", async () => {
  const response = await readyHarness().readiness();
  assert.equal(response.status, 200);
  const info = await response.json();
  assert.equal(info.checks.publishedCatalog, true);
  assert.equal(info.firstLaunchStarter, false);
});

test("first launch uses the fresh reviewed order and explicit prerequisite evidence, not the warm title", async () => {
  // In-memory positive control only. Never claim the actual series is a
  // regular course; do not change the exported catalog, seed, or publication.
  const prototype = {
    ...philosophy, catalogFormat: "course", courseCode: "QA-ONLY",
    prerequisites: "", academicStage: "undergraduate", normalizedLevel: "introductory",
    prerequisiteReview: {
      courseId: philosophy.id, courseCode: "QA-ONLY", university: philosophy.university,
      courseUrl: philosophy.sourceUrl, edition: philosophy.edition, requirement: "none",
      sourceKind: "syllabus", citationUrl: philosophy.sourceUrl + "/synthetic-test-only",
    },
  };
  let reorder = false;
  const h = readyHarness({ course: prototype, presentations: [prototype], project: rows => {
    oxfordProjection(rows, 8);
    if (reorder) {
      rows.revision_lectures[1].position = 3;
      rows.revision_lectures[2].position = 2;
    }
  } });
  const warm = await h.request();
  assert.equal((await (await h.readiness()).json()).firstLaunchStarter, true);
  reorder = true;
  assert.equal((await (await h.readiness()).json()).firstLaunchStarter, false);
  assert.equal((await h.request()).courses[0].syllabus[1].id, warm.courses[0].syllabus[1].id);
  for (const change of [
    { prerequisiteReview: undefined }, { prerequisites: "QA prior course" },
    { prerequisiteReview: { ...prototype.prerequisiteReview, edition: "different" } },
    { academicStage: "graduate" }, { normalizedLevel: "advanced" },
  ]) {
    const course = { ...prototype, ...change };
    const altered = readyHarness({ course, presentations: [course] });
    assert.equal((await (await altered.readiness()).json()).firstLaunchStarter, false);
  }
});

function readyHarness(options = {}) {
  return createHarness({ course: philosophy, project: (rows) => oxfordProjection(rows, 8), ...options });
}

function oxfordProjection(rows, linked = 6) {
  // Partial releases can have fewer bindings than the official course size.
  rows.course_editions[0].lecture_count = 8;
  for (let i = 2; i <= linked; i++) {
    rows.lectures.push({ ...rows.lectures[0], id: 999 + i, slug: "lecture-" + i, source_label: "Lecture " + i });
    rows.revision_lectures.push({ ...rows.revision_lectures[0], lecture_id: 999 + i, position: i });
  }
}

const philosophy = catalog.courses.find(c => c.id === "oxford-general-philosophy");

test("a shared course URL cannot vouch for the wrong source number on a reused slug", async () => {
  const h = readyHarness({ project(rows) {
    oxfordProjection(rows, 8);
    rows.lectures[1].source_label = "Lecture 3";
  } });
  const live = (await h.request()).courses[0];
  assert.equal(live.syllabus[1].id, "lecture-2");
  assert.equal(live.syllabus[1].playback.kind, "external");
  assert.equal(live.syllabus[1].playback.reason, "media-binding-pending");
  assert.equal(live.syllabus[2].playback.kind, "video");
  assert.equal(spotlight.canLeadHomeWithFullCourse(live), false);
  assert.equal(await h.operations(), null);
});

// Offline only. Pass the proposed presentation to this test harness, never to
// the production catalog. Real order is revision position, not a numeric slug.
const outlineProfiles = withLocalOutlineReview(catalog.getLocalHomeCatalog()).courses;
for (const id of Object.keys(localOfficialOutlines)) {
  test("closed-edition projection checks the active required sequence: " + id, async () => {
    const course = outlineProfiles.find(row => row.id === id);
    const actual = course.syllabus.filter(l => !l.optional);
    assert.ok(actual.length >= 8);
    let mode = "ordered";
    const h = createHarness({ course, presentations: [course], project(rows) {
      const first = rows.lectures[0];
      rows.course_editions[0].lecture_count = course.lessons;
      rows.lectures = course.syllabus.map((l, i) => ({
        ...first, id: 1000+i, slug: l.id, source_label: l.sourceLabel,
        source_url: l.playback.sourceUrl, title: l.title, duration_seconds: null,
      }));
      rows.revision_lectures = course.syllabus.map((l, i) => ({
        course_revision_id: 100, lecture_id: 1000+i, position: i+1, required: !l.optional,
      }));
      const [start, left, right] = rows.revision_lectures.filter(l => l.required);
      if (mode === "swapped") [left.position, right.position] = [right.position, left.position];
      if (mode === "other-source") {
        const row = rows.lectures.find(l => l.id === left.lecture_id);
        row.source_url = actual[2].playback.sourceUrl;
      }
      if (mode === "missing") rows.revision_lectures = rows.revision_lectures.filter(l => l !== start);
      rows.lectures.reverse();
      rows.revision_lectures.reverse();
    } });
    h.entries.set("openbound-published-catalog-v11", { ...catalog.getLocalHomeCatalog(), courses: [] });
    const warm = (await h.request()).courses[0];
    assert.equal(warm.id, id);
    assert.deepEqual(Array.from(coverage.getFullCourseRecordings(warm), l => l.id), actual.map(l => l.id));
    assert.equal(spotlight.canStartWithoutPrerequisites(warm), false);
    assert.equal(spotlight.canLeadHomeWithFullCourse(warm), spotlight.canLeadHomeWithFullCourse(course));
    mode = "swapped";
    const swapped = (await h.confirmed()).courses[0];
    assert.equal(coverage.getFullCourseRecordings(swapped), null);
    assert.equal(swapped.completenessStatus, "complete", "upstream availability is a separate claim");
    assert.equal(spotlight.canLeadHomeWithFullCourse(swapped), false);
    assert.equal(await h.operations(), null, "do not approve a different required order");
    assert.equal((await (await h.readiness()).json()).featuredCourse, null);
    assert.ok(coverage.getFullCourseRecordings(warm), "a fresh check must not mutate the learner cache");
    mode = "other-source";
    const replaced = (await h.confirmed()).courses[0];
    assert.equal(replaced.syllabus.find(l => l.id === actual[1].id).playback.kind, "external");
    assert.equal(coverage.getFullCourseRecordings(replaced), null);
    mode = "missing";
    const omitted = await h.confirmed();
    assert.equal(omitted.source, "supabase", "a successful empty projection is distinct from a transport failure");
    assert.equal(omitted.courses.length, 0);
    assert.equal(await h.operations(), null, "an incomplete read is not an empty workspace");
    const incomplete = await h.readiness();
    assert.equal(incomplete.status, 503);
    assert.equal((await incomplete.json()).checks.publishedCatalog, false);
    mode = "ordered";
    assert.equal(coverage.getFullCourseRecordings((await h.confirmed()).courses[0]).length, actual.length);
    assert.match((await h.operations()).courses[0].catalogBinding.reviewBindingDigest, /^[a-f0-9]{64}$/);
  });
}

test("an interior swap cannot certify a complete course or a Home feature even with eight distinct videos", async () => {
  const h = readyHarness({ project(rows) {
    oxfordProjection(rows, 8);
    rows.revision_lectures[1].position = 3;
    rows.revision_lectures[2].position = 2;
  } });
  const live = await h.request();
  const course = live.courses[0];
  assert.equal(course.syllabus.length, 8);
  assert.equal(course.syllabus[1].id, "lecture-3", "do not silently rewrite the active revision");
  assert.equal(course.syllabus[2].id, "lecture-2");
  assert.ok(course.syllabus.every(coverage.hasPlatformRecordingLink));
  assert.equal(coverage.getCourseCoverage(course).isFullyConnected, false);
  assert.equal(spotlight.getHomeSpotlightDeck(live).length, 0);
  const ready = await h.readiness();
  assert.equal(ready.status, 503);
  assert.equal((await ready.json()).featuredCourse, null);
  assert.equal((await h.confirmed()).courses[0].syllabus[7].id, "lecture-8");
});

for (const [reason, corrupt] of [
  ["first lecture not visible", rows => rows.lectures.shift()],
  ["first binding not visible", rows => rows.revision_lectures.shift()],
  ["first required binding missing after an optional introduction", rows => {
    rows.revision_lectures[0].required = false;
    rows.revision_lectures.splice(1, 1);
  }],
  ["interior position gap", rows => rows.revision_lectures.splice(3, 1)],
  ["wrong edition", rows => { rows.lectures[0].course_edition_id = 11; }],
  ["missing lecture inside the release", rows => rows.lectures.splice(3, 1)],
  ["duplicate position", rows => { rows.revision_lectures[1].position = 1; }],
  ["ambiguous requirement", rows => { rows.revision_lectures[0].required = null; }],
  ["repeated binding", rows => { rows.revision_lectures[1].lecture_id = 1000; }],
  ["conflicting lecture rows", rows => rows.lectures.push({ ...rows.lectures[0], slug: "other" })],
  ["reused lesson link", rows => { rows.lectures[1].slug = "lecture-1"; }],
  ["unknown availability", rows => { rows.lectures[0].availability_status = null; }],
]) {
  test("no substitute first recording or fallback for a broken revision: " + reason, async () => {
    const h = createHarness({ course: philosophy, project: rows => { oxfordProjection(rows); corrupt(rows); } });
    const ready = await h.readiness();
    assert.equal(ready.status, 503);
    assert.equal((await ready.json()).checks.publishedCatalog, false);
    assert.equal(h.writes.length, 0);
    assert.ok(!(await h.sitemap()).some(e => e.url.includes("/courses/")));
    const projection = await h.request();
    assert.equal(projection.source, "supabase");
    assert.equal(projection.courses.length, 0);
    assert.equal(projection.spotlights.length, 0);
    assert.equal(h.counts.fallbacks, 0);
  });
}

test("publication order is independent of official lesson numbering and events stay in the active revision", async () => {
  const h = createHarness({ course: philosophy, project(rows) {
    oxfordProjection(rows);
    rows.lectures[2].slug = "lecture-1-4";
    rows.lectures.push({ ...rows.lectures[2], id: 1006, slug: "retired" });
    const event = { id: 1, learning_object_id: 1, course_edition_id: 10, lecture_id: 1002, event_type: "new_session" };
    rows.catalog_change_events.push(event, { ...event, id: 2, lecture_id: 1006 },
      { ...event, id: 3, course_edition_id: 11 });
  } });
  const live = await h.request();
  assert.equal(live.courses[0].syllabus[2].id, "lecture-1-4");
  assert.deepEqual(Array.from(live.changeEvents, event => event.targetLessonId), ["lecture-1-4", null, null]);
});

function withHealthyOxford(project) {
  const healthy = publishedRows(philosophy);
  oxfordProjection(healthy, 8);
  return createHarness({ course: catalog.courses.find(c => c.id === "yale-psyc-110"), project(rows) {
    project(rows);
    rows.spotlight_items.push({ learning_object_id: 1 });
    rows.learning_objects.push({ ...healthy.learning_objects[0], id: 2, university_id: 2, official_source_id: 2 });
    rows.universities.push({ ...healthy.universities[0], id: 2 });
    rows.official_sources.push({ ...healthy.official_sources[0], id: 2, university_id: 2 });
    rows.subjects.push({ ...healthy.subjects[0], id: 2 });
    rows.learning_object_subjects.push({ learning_object_id: 2, subject_id: 2, is_primary: true });
    rows.course_editions.push({ ...healthy.course_editions[0], course_id: 2, id: 11, published_revision_id: 101 });
    for (const [index, lecture] of healthy.lectures.entries()) {
      rows.lectures.push({ ...lecture, id: 2000 + index, course_edition_id: 11 });
      rows.revision_lectures.push({ course_revision_id: 101, lecture_id: 2000 + index, required: true, position: index + 1 });
    }
  } });
}

test("a broken reviewed course blocks sign-off without taking down a healthy course or its sitemap entry", async () => {
  const h = withHealthyOxford(rows => { rows.lectures[0].course_edition_id = 99; });
  const live = await h.request();
  assert.equal(live.courses.length, 1);
  assert.equal(live.spotlights[0].id, philosophy.id);
  assert.equal(spotlight.getHomeSpotlightDeck(live)[0]?.id, philosophy.id, "another healthy feature is present");
  assert.equal(live.courses[0].syllabus[0].id, "lecture-1");
  const indexed = (await h.sitemap()).filter(e => e.url.includes("/courses/"));
  assert.equal(indexed.length, 1);
  assert.ok(indexed[0].url.endsWith("/" + philosophy.id));
  assert.equal(await h.operations(), null, "a second healthy course cannot turn an ambiguous list into write authority");
  assert.equal((await h.readiness()).status, 503);
  assert.deepEqual(JSON.parse(JSON.stringify(h.reports)), [
    // Both the operator read and the independent readiness read must warn.
    ["warn", "publication_confirmation_failed", { reason: "invalid_syllabus", affectedCourses: 1 }],
    ["warn", "publication_confirmation_failed", { reason: "invalid_syllabus", affectedCourses: 1 }],
  ]);
});

test("malformed search fields cannot crash a healthy course's search or authorize a partial publication", async () => {
  for (const damage of [
    rows => { delete rows.learning_objects[0].summary; },
    rows => { rows.learning_objects[0].summary = { text: "private payload" }; },
    rows => { rows.learning_objects[0].canonical_title = null; },
    rows => { rows.official_sources[0].display_name = null; },
    rows => { rows.learning_objects[0].last_verified_at = null; },
  ]) {
    const h = withHealthyOxford(damage);
    const live = await h.request();
    assert.deepEqual(Array.from(live.courses, c => c.id), [philosophy.id]);
    assert.equal(live.spotlights[0].id, philosophy.id);
    assert.equal((await h.sitemap()).filter(e => e.url.includes("/courses/")).length, 1);
    assert.equal(await h.operations(), null);
    assert.equal((await h.readiness()).status, 503);
    assert.deepEqual(JSON.parse(JSON.stringify(h.reports)), [
      ["warn", "publication_confirmation_failed", { reason: "invalid_metadata", affectedCourses: 1 }],
      ["warn", "publication_confirmation_failed", { reason: "invalid_metadata", affectedCourses: 1 }],
    ]);
  }
});

test("a missing required summary is not an empty publication or a cache hit after recovery", async () => {
  const h = createHarness({ environment: { NODE_ENV: "production" } });
  h.setRowOverrides({ summary: undefined });
  assert.equal((await h.request()).source, "unavailable");
  assert.equal(await h.confirmed(), null);
  assert.equal(h.writes.length, 0);
  h.setRowOverrides({ summary: "Restored" });
  assert.equal((await h.request()).courses[0].description, "Restored");
});

test("a real optional item, temporary unavailability and a valid 6/8 stay distinct from missing bindings", async () => {
  let mode = "optional";
  const h = createHarness({ course: philosophy, project(rows) {
    oxfordProjection(rows);
    if (mode === "optional") rows.revision_lectures[0].required = false;
    if (mode === "unavailable") rows.lectures[0].availability_status = "temporarily_unavailable";
    if (mode === "missing") rows.lectures.shift();
    rows.revision_lectures.reverse();
  } });
  const freshEntry = async () => (await (await h.readiness()).json()).featuredCourse;
  const course = (await h.request()).courses[0];
  assert.equal(course.lessons, 8);
  assert.equal(course.syllabus.length, 6);
  assert.equal(course.syllabus[0].optional, true);
  assert.equal(await freshEntry(), null, "an optional row cannot promote lecture 2 to first lecture");
  mode = "unavailable";
  assert.equal(await freshEntry(), null);
  assert.equal((await h.confirmed()).courses[0].syllabus[0].availability, "temporarily-unavailable");
  mode = "missing";
  assert.equal((await h.readiness()).status, 503);
  assert.equal(h.writes.length, 1);
  h.expire();
  assert.equal((await h.courseBySlug(philosophy.id)).course, undefined);
  mode = "restored";
  h.expire();
  assert.equal((await h.courseBySlug(philosophy.id)).course.syllabus[0].id, "lecture-1");
  assert.equal(await freshEntry(), null, "the restored partial syllabus still is not a full recommendation");
  assert.equal((await h.operations()).courses[0].syllabus.length, 6, "a valid 6/8 is still reviewable");
});

test("a warm earlier edition cannot certify an unreviewed replacement; revalidation retires old direct links", async () => {
  const course = catalog.courses.find(c => c.id === "oxford-general-philosophy");
  const harness = readyHarness();
  assert.equal((await harness.courseBySlug(course.id)).course.syllabus[0].playback.kind, "video");
  harness.recommendReplacementEdition("unreviewed-same-label");
  const staleCheck = await harness.readiness();
  assert.equal(staleCheck.status, 503);
  assert.equal((await staleCheck.json()).checks.publishedCatalog, false);
  assert.equal(harness.writes.length, 1, "readiness must not write or invalidate the learner cache");
  harness.expire();
  assert.equal((await harness.courseBySlug(course.id)).course, undefined);
  assert.equal(harness.writes.at(-1).source, "supabase");
  assert.equal(harness.writes.at(-1).courses.length, 0);
  harness.recommendReplacementEdition(null);
  harness.expire();
  assert.equal((await harness.courseBySlug(course.id)).course.syllabus[0].playback.kind, "video");
  assert.equal((await harness.readiness()).status, 200);
});

test("enabled reviewed publications reach catalog and derived spotlights without changing source identity", async () => {
  const harness = createHarness({ presentationsEnabled: true, presentationRows: [{
    learning_object_id: 1, canonical_title_at_review: "Remote published title", korean_title: "새로운 검수 표시명",
    primary_subject_id: 1, academic_stage: "graduate", normalized_level: "advanced", catalog_format: "lecture_series",
    lecture_series_context: "academic-course", revision: 2, published_at: "2026-10-27T00:00:00Z",
  }] });
  const response = await harness.request();
  assert.equal(response.source, "supabase");
  assert.deepEqual(harness.cacheKeyParts, ["openbound-published-catalog-v14", "presentations-enabled"]);
  assert.equal(harness.counts.queries, 12);
  assert.equal(response.courses[0].title, "Remote published title");
  assert.equal(response.courses[0].academicStage, "graduate");
  assert.equal(response.courses[0].publishedPresentation.koreanTitle, "새로운 검수 표시명");
  assert.equal(response.spotlights[0].publishedPresentation.koreanTitle, "새로운 검수 표시명");
  assert.equal(response.changeEvents.length, 0, "metadata corrections must not create New & Hot events");
});

test("an enabled but unavailable publication projection is not cached as successful source data", async () => {
  const harness = createHarness({ presentationsEnabled: true });
  harness.setMode("presentation_failed");
  assert.equal((await harness.request()).source, "local-fixture");
  assert.equal(harness.writes.length, 0);
  assert.equal(harness.reports[0][2].projection, "catalog_presentations");
});

function assertEditorial(thumbnail, url = "/images/mechanics-spotlight.png") {
  assert.deepEqual(JSON.parse(JSON.stringify(thumbnail)), {
    kind: "editorial", url, providerLabel: "Openbound", attribution: "Openbound Academy",
  });
}

test("freshly checked catalogs still apply thumbnail expiry at response time without provider revalidation", async () => {
  const harness = createHarness();
  const raw = { ...catalog.getLocalHomeCatalog(), source: "supabase" };
  const original = JSON.stringify(raw);
  const checkedAt = "2026-09-09T23:59:00Z";
  harness.setNow(checkedAt);
  harness.entries.set(harness.cacheKey, { checkedAt: Date.parse(checkedAt), catalog: raw });
  const fresh = await harness.request();
  assert.equal(fresh.courses[0].thumbnail.kind, "youtube-original");
  assert.equal(fresh.courses[0].thumbnail, raw.courses[0].thumbnail);
  for (const time of ["2026-09-10T00:00:00Z", "2026-09-10T00:00:00.001Z"]) {
    harness.setNow(time);
    const response = await harness.request();
    assertEditorial(response.courses[0].thumbnail);
    assertEditorial(response.spotlights[0].thumbnail, raw.spotlights[0].image);
    assert.equal(harness.counts.loads, 0);
    assert.equal(harness.counts.queries, 0);
    assert.equal(JSON.stringify(raw), original);
    for (const key of ["courses", "spotlights"]) {
      const withoutThumbnail = ({ thumbnail, ...rest }) => { void thumbnail; return rest; };
      assert.deepEqual(response[key].map(withoutThumbnail), raw[key].map(withoutThumbnail));
    }
    assert.equal(response.changeEvents, raw.changeEvents);
    assert.equal(response.subjects, raw.subjects);
  }
});

test("fresh normalized remote metadata survives then expires on a cache hit", async () => {
  const harness = createHarness();
  harness.setNow("2026-09-09T23:59:00Z");
  harness.setRowOverrides({
    thumbnail_kind: "youtube_original", thumbnail_url: "https://i.ytimg.com/vi/HtSuA80QTyo/hqdefault.jpg",
    thumbnail_source_id: "HtSuA80QTyo", thumbnail_provider: "youtube", thumbnail_attribution: "Reviewed official source",
    thumbnail_width: 480, thumbnail_height: 360, thumbnail_fetched_at: "2026-08-11T00:00:00Z", thumbnail_refresh_due_at: "2026-09-10T00:00:00Z",
  });
  const fresh = await harness.request();
  assert.equal(fresh.courses[0].thumbnail.kind, "youtube-original");
  assert.equal(fresh.courses[0].thumbnail.attribution, "Reviewed official source");
  const stored = harness.entries.get(harness.cacheKey);
  const original = JSON.stringify(stored);
  harness.setNow("2026-09-10T00:00:00Z");
  assertEditorial((await harness.request()).courses[0].thumbnail);
  assert.equal(harness.counts.loads, 1);
  assert.equal(harness.counts.queries, 11);
  assert.equal(JSON.stringify(stored), original);
});

test("all recovery paths gate the unchanged static fixtures after their deadline", async () => {
  const original = JSON.stringify(catalog.getLocalHomeCatalog());
  for (const mode of ["missing_config", "query_failed", "empty", "unreviewed"]) {
    const harness = createHarness();
    harness.setNow("2026-10-02T00:00:00Z");
    if (mode === "missing_config") harness.setConfigured(false);
    else harness.setMode(mode);
    const response = await harness.request();
    assert.equal(response.source, "local-fixture");
    assertEditorial(response.courses[0].thumbnail);
    assertEditorial(response.spotlights[0].thumbnail, response.spotlights[0].image);
    assert.ok(response.courses.every((course) => course.thumbnail.kind !== "youtube-original"));
    assert.equal(JSON.stringify(catalog.getLocalHomeCatalog()), original);
    assert.equal(harness.writes.length, 0);
  }
});

test("invalid remote deadlines never revive an expired presentation YouTube fallback", async () => {
  for (const deadline of [null, "", "not-a-date", "2026-09-10T00:00:00Z"]) {
    const harness = createHarness();
    harness.setNow("2026-10-02T00:00:00Z");
    harness.setRowOverrides({ thumbnail_kind: "youtube_original", thumbnail_provider: "youtube", thumbnail_source_id: "HtSuA80QTyo", thumbnail_attribution: "Official source", thumbnail_url: "https://i.ytimg.com/vi/HtSuA80QTyo/hqdefault.jpg", thumbnail_fetched_at: "2026-08-11T00:00:00Z", thumbnail_refresh_due_at: deadline });
    assertEditorial((await harness.request()).courses[0].thumbnail);
  }
});

test("expired or incomplete remote YouTube metadata cannot revive a still-fresh fixture source", async () => {
  for (const deadline of [null, "not-a-date", "2026-09-08T00:00:00Z"]) {
    const harness = createHarness();
    harness.setNow("2026-09-09T00:00:00Z");
    harness.setRowOverrides({ thumbnail_kind: "youtube_original", thumbnail_provider: "youtube", thumbnail_source_id: "HtSuA80QTyo", thumbnail_attribution: "Official source", thumbnail_url: "https://i.ytimg.com/vi/HtSuA80QTyo/hqdefault.jpg", thumbnail_fetched_at: "2026-08-11T00:00:00Z", thumbnail_refresh_due_at: deadline });
    assertEditorial((await harness.request()).courses[0].thumbnail);
  }
});
