import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { createHash } from "node:crypto";
import vm from "node:vm";
import ts from "typescript";

const ACTOR = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";
const REQUEST = "33333333-3333-4333-8333-333333333333";
const source = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
function load(path, modules, globals = {}) {
  const exports = {};
  const compiled = ts.transpileModule(source(path), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  vm.runInNewContext(compiled, {
    exports, Response, Request, URL, TextDecoder, Uint8Array,
    ...globals,
    require(name) {
      assert.ok(name in modules, `Unexpected dependency: ${name}`);
      return modules[name];
    },
  });
  return exports;
}
const model = load("../src/data/admin-operations.ts", {
  "./course-localization.ts": { getCourseTitlePresentation: (course) => ({ title: course.translatedTitle ?? course.title }) },
});
const security = load("../src/lib/account/account-action-security.ts", {});
const metadata = {
  koreanTitle: "수정한 고전역학", subject: "물리학", academicStage: "undergraduate",
  normalizedLevel: "introductory", catalogFormat: "course", lectureSeriesContext: "academic-course",
};
const course = {
  id: "mit-8-01sc", title: "Classical Mechanics", translatedTitle: "고전역학", subject: "물리학",
  academicStage: "undergraduate", normalizedLevel: "introductory", catalogFormat: "course",
  sourceUrl: "https://example.org/class", edition: "Fall 2016", lessons: 2,
  syllabus: ["aaaaaaaaaaa", "bbbbbbbbbbb"].map((videoId, i) => ({
    id: "lecture-" + i, availability: "official-source", optional: false,
    catalogBinding: { lectureId: 100 + i, sourceItemId: "lecture-" + i },
    playback: { kind: "youtube", videoId, sourceUrl: "https://example.org/" + i },
  })),
  catalogBinding: { learningObjectId: 42, courseEditionId: 4, courseRevisionId: 8, reviewBindingDigest: "a".repeat(64) },
};
const command = (overrides = {}) => ({
  action: "save", requestId: REQUEST, courseId: course.id, expectedVersion: 0,
  expectedPublishedRevision: 0, canonicalTitleAtReview: course.title,
  metadata, reason: "공식 강의명을 확인해 한국어 표시명을 보완합니다.", ...overrides,
});
const snapshot = (overrides = {}) => ({
  schemaVersion: 1, approvalGuardVersion: 1, drafts: [], publications: [], audit: [], actor: { id: ACTOR, role: "lead_curator" }, ...overrides,
});
function backendHarness(options = {}) {
  const state = {
    enabled: "true", hasClient: true, catalog: { source: "supabase", courses: [course] },
    rpcData: snapshot(), rpcError: null, throwRpc: false, ...options,
  };
  const calls = [];
  const backend = load("../src/lib/admin/catalog-operations-server.ts", {
    "server-only": {},
    "node:crypto": { createHash },
    "next/cache": { revalidateTag: (...args) => { calls.push(["revalidate", ...args]); } },
    "@/data/admin-operations": model,
    "@/data/catalog-server": { getConfirmedPublishedCatalog: async mode => { assert.equal(mode, "operations"); calls.push(["catalog"]); return state.catalog; } },
    "@/lib/supabase/admin": { createAdminClient() {
      calls.push(["client"]);
      return state.hasClient ? { async rpc(name, args) {
        calls.push(["rpc", name, args]);
        if (state.throwRpc) throw new Error("provider-specific private text");
        return { data: state.rpcData, error: state.rpcError };
      } } : null;
    } },
  }, { process: { env: { get OPENBOUND_ADMIN_METADATA_ENABLED() { return state.enabled; } } } });
  return { ...backend, calls, state };
}
function routeHarness(options = {}) {
  const state = { access: { status: "authorized", user: { id: ACTOR } }, enabled: true, ...options };
  const calls = [];
  const backend = backendHarness();
  const route = load("../src/app/api/admin/catalog/route.ts", {
    "@/data/catalog-server": { getConfirmedPublishedCatalog: async mode => { assert.equal(mode, "operations"); calls.push(["publication"]); return state.catalog; } },
    "@/lib/auth/admin-access": { async getAdminAccess() { calls.push(["authorize"]); return state.access; } },
    "@/lib/account/account-action-security": security,
    "@/data/admin-operations": model,
    "@/lib/admin/catalog-operations-server": {
      AdminCatalogOperationError: backend.AdminCatalogOperationError,
      getAdminReviewSourceVersion: backend.getAdminReviewSourceVersion,
      isAdminMetadataEnabled: () => state.enabled,
      readAdminOperations: async (id) => { calls.push(["read", id]); if (state.error) throw state.error; return snapshot(); },
      runAdminMetadataCommand: async (id, input, version) => { calls.push(["command", id, input, version]); if (state.error) throw state.error; return snapshot(); },
    },
  });
  return { ...route, state, calls, AdminCatalogOperationError: backend.AdminCatalogOperationError };
}
test("unchanged title is not sufficient if the reviewed edition, recording or ordered syllabus changed", async () => {
  const h = backendHarness();
  const version = h.getAdminReviewSourceVersion(course);
  assert.match(version, /^[0-9a-f]{64}$/);
  assert.equal(h.getAdminReviewSourceVersion({ ...course, lastVerified: "2030-01-01", description: "기타 설명" }), version);
  const [first, second] = course.syllabus;
  const commandToPublish = command({ action: "publish", draftId: REQUEST, expectedVersion: 3 });
  for (const revised of [
    { ...course, catalogBinding: { ...course.catalogBinding, reviewBindingDigest: "c".repeat(64) } },
    { ...course, catalogBinding: { ...course.catalogBinding, courseEditionId: 5 } },
    { ...course, catalogBinding: { ...course.catalogBinding, courseRevisionId: 9 } },
    { ...course, sourceUrl: "https://example.org/alternate" },
    { ...course, syllabus: [second, first] },
    { ...course, syllabus: [{ ...first, title: "다른 회차 제목" }, second] },
    { ...course, syllabus: [{ ...first, sourceLabel: "Lecture 90" }, second] },
    { ...course, syllabus: [first] },
    { ...course, syllabus: [{ ...first, optional: true }, second] },
    { ...course, syllabus: [{ ...first, availability: "temporarily-unavailable" }, second] },
    { ...course, syllabus: [{ ...first, playback: { ...first.playback, videoId: "ccccccccccc" } }, second] },
    { ...course, syllabus: [{ ...first, catalogBinding: { ...first.catalogBinding, lectureId: 312 } }, second] },
  ]) {
    h.state.catalog.courses = [revised];
    await errorCode(h.runAdminMetadataCommand(ACTOR, commandToPublish, version), "source_changed");
  }
  h.state.catalog.courses = [course];
  for (const missing of [null, undefined, "stale", ""]) {
    await errorCode(h.runAdminMetadataCommand(ACTOR, commandToPublish, missing), "source_changed");
  }
  assert.ok(!h.calls.some(([name]) => name === "rpc" || name === "revalidate"));
});

test("a live read supplies a per-course precondition independent of the metadata command", async () => {
  const h = routeHarness({ catalog: { source: "supabase", courses: [course] } });
  const original = await (await h.GET(readRequest())).json();
  const version = original.publishedCourses[0].reviewSourceVersion;
  assert.equal(original.publishedCourses[0].catalogBinding.reviewBindingDigest, undefined);
  assert.equal(original.publishedCourses[0].catalogBinding.courseEditionId, 4);
  assert.equal(version, backendHarness().getAdminReviewSourceVersion(course));
  assert.match(version, /^[0-9a-f]{64}$/);
  assert.equal((await h.POST(request(command(), { "X-Openbound-Source-Version": version }))).status, 200);
  const call = h.calls.find(([name]) => name === "command");
  assert.equal(call[3], version);
  assert.ok(!("reviewSourceVersion" in call[2]));
});

function readRequest(actor=ACTOR) {
  return new Request("https://openbound.example/api/admin/catalog",{headers:actor ? {"X-Openbound-Operator":actor}:{}});
}
test("the operator precondition applies before fetching drafts or catalog rows for an old tab",async()=>{
  for(const id of [OTHER,null]){
    const h=routeHarness();
    const response=await h.GET(readRequest(id));
    assert.equal(response.status,403);assert.equal((await response.json()).code,"operator_changed");
    assert.deepEqual(h.calls,[["authorize"]]);
  }
});
function request(body = command(), headers = {}) {
  return new Request("https://openbound.example/api/admin/catalog", {
    method: "POST", body: typeof body === "string" ? body : JSON.stringify(body),
    headers: { Origin: "https://openbound.example", "Content-Type": "application/json", "Idempotency-Key": REQUEST, "X-Openbound-Operator": ACTOR, ...headers },
  });
}
async function errorCode(promise, code) {
  await assert.rejects(promise, (error) => { assert.equal(error.code, code); return true; });
}

test("live operations are off unless the exact server-only flag is true", async () => {
  for (const enabled of [undefined, "", "false", "TRUE", "1"]) {
    const h = backendHarness({ enabled });
    assert.equal(h.isAdminMetadataEnabled(), false);
    await errorCode(h.readAdminOperations(ACTOR), "operations_setup_required");
    await errorCode(h.runAdminMetadataCommand(ACTOR, command()), "operations_setup_required");
    assert.deepEqual(h.calls, []);
  }
});

test("read RPC receives only a trusted actor ID and rejects foreign-actor snapshots", async () => {
  const h = backendHarness();
  assert.equal((await h.readAdminOperations(ACTOR)).actor.id, ACTOR);
  assert.deepEqual(JSON.parse(JSON.stringify(h.calls[1])), ["rpc", "read_admin_catalog_metadata", { actor_id: ACTOR }]);
  h.state.rpcData = snapshot({ actor: { id: OTHER, role: "lead_curator" } });
  await errorCode(h.readAdminOperations(ACTOR), "storage_unavailable");
  await errorCode(h.readAdminOperations("pretend-admin"), "forbidden");
});

test("a missing or incompatible guard is not evidence of a withdrawn approval", async () => {
  for (const value of [undefined, null, "1", false, 2]) {
    const h = backendHarness({ rpcData: snapshot({ approvalGuardVersion: value }) });
    await errorCode(h.readAdminOperations(ACTOR), "approval_guard_unavailable");
    assert.equal(h.calls.filter(([k]) => k === "rpc").length, 1);
  }
});

test("a rejected protocol key checks compatibility without replay or revalidation", async () => {
  const h = backendHarness({ rpcError: {message:"invalid_command"} });
  await errorCode(h.runAdminMetadataCommand(ACTOR, command(), h.getAdminReviewSourceVersion(course)), "invalid_command");
  assert.deepEqual(h.calls.filter(([k]) => k === "rpc").map(([,name]) => name), ["command_admin_catalog_metadata","read_admin_catalog_metadata"]);
  assert.ok(!h.calls.some(([k]) => k === "revalidate"));
});

test("the first-save baseline, object ID and actor are derived only on the server", async () => {
  const h = backendHarness();
  await h.runAdminMetadataCommand(ACTOR, command(), h.getAdminReviewSourceVersion(course));
  const rpc = h.calls.find((call) => call[0] === "rpc");
  assert.equal(rpc[1], "command_admin_catalog_metadata");
  assert.equal(rpc[2].request_payload.actorId, ACTOR);
  assert.equal(rpc[2].request_payload.learningObjectId, 42);
  assert.equal(rpc[2].request_payload.approvalGuardVersion, 1);
  assert.equal(rpc[2].request_payload.baselineMetadata.koreanTitle, "고전역학");
  assert.ok(!("reviewSourceVersion" in rpc[2].request_payload));
  assert.equal(rpc[2].request_payload.metadata.koreanTitle, metadata.koreanTitle);
  assert.equal(h.calls.some((call) => call[0] === "revalidate"), false);
});

test("a published course without a binding never maps itself to a live database object", async () => {
  const h = backendHarness({ catalog: { source: "supabase", courses: [{ ...course, catalogBinding: undefined }] } });
  await errorCode(h.runAdminMetadataCommand(ACTOR, command()), "operations_setup_required");
  assert.equal(h.calls.some((call) => call[0] === "rpc"), false);
});

test("unknown courses, source changes and injected baselines stop before an RPC", async () => {
  for (const [input, expected] of [
    [command({ courseId: "missing" }), "not_found"],
    [command({ canonicalTitleAtReview: "Changed Title" }), "source_changed"],
    [command({ actorId: OTHER }), "invalid_command"],
    [command({ learningObjectId: 900 }), "invalid_command"],
    [command({ baselineMetadata: metadata }), "invalid_command"],
    [command({ sourceVersion: "a".repeat(64) }), "invalid_command"],
    [command({ sourceDigest: "b".repeat(64) }), "invalid_command"],
    [command({ approvalGuardVersion: 1 }), "invalid_command"],
  ]) {
    const h = backendHarness();
    await errorCode(h.runAdminMetadataCommand(ACTOR, input), expected);
    assert.equal(h.calls.some((call) => call[0] === "rpc"), false);
  }
});

test("only the server supplies the DB and effective recording evidence for an approval or publication", async () => {
  for (const action of ["approve", "publish", "submit", "request_changes"]) {
    const h = backendHarness();
    const version = h.getAdminReviewSourceVersion(course);
    const decision = command({ action, draftId: REQUEST, expectedVersion: 3, note: "근거 확인",
      checks: { source: true, title: true, classification: true } });
    await h.runAdminMetadataCommand(ACTOR, decision, version);
    const payload = h.calls.find(([name]) => name === "rpc")[2].request_payload;
    const guarded = action === "approve" || action === "publish";
    assert.equal(payload.sourceVersion, guarded ? version : undefined);
    assert.equal(payload.sourceDigest, guarded ? course.catalogBinding.reviewBindingDigest : undefined);
  }
  for (const digest of [undefined, null, "short", "W".repeat(64)]) {
    const row = { ...course, catalogBinding: { ...course.catalogBinding, reviewBindingDigest: digest } };
    const h = backendHarness({ catalog: { source: "supabase", courses: [row] } });
    assert.equal(h.getAdminReviewSourceVersion(row), null);
    await errorCode(h.runAdminMetadataCommand(ACTOR, command(), null), "publication_unavailable");
    assert.ok(!h.calls.some(([name]) => name === "rpc"));
  }
});

test("only a successful publish invalidates public data immediately", async () => {
  const input = command({ action: "publish", draftId: REQUEST, expectedVersion: 3 });
  const h = backendHarness();
  await h.runAdminMetadataCommand(ACTOR, input, h.getAdminReviewSourceVersion(course));
  assert.deepEqual(JSON.parse(JSON.stringify(h.calls.at(-1))), ["revalidate", "published-catalog", { expire: 0 }]);
  for (const action of ["save", "submit", "approve", "request_changes"]) {
    const candidate = command({ action, ...(action !== "save" ? { draftId: REQUEST } : {}), note: "원본 및 분류 검수 완료", checks: { source: true, title: true, classification: true } });
    const notPublished = backendHarness();
    await notPublished.runAdminMetadataCommand(ACTOR, candidate, notPublished.getAdminReviewSourceVersion(course));
    assert.equal(notPublished.calls.some((call) => call[0] === "revalidate"), false);
  }
  h.state.rpcError = { code: "P0001", message: "version_conflict" };
  h.calls.length = 0;
  await errorCode(h.runAdminMetadataCommand(ACTOR, input, h.getAdminReviewSourceVersion(course)), "version_conflict");
  assert.equal(h.calls.some((call) => call[0] === "revalidate"), false);
});

test("missing migrations fail as setup-required and provider details never escape", async () => {
  for (const code of ["PGRST202", "42883", "42P01"]) {
    const h = backendHarness({ rpcError: { code, message: "private relation SQL detail" } });
    await errorCode(h.readAdminOperations(ACTOR), "operations_setup_required");
  }
  for (const options of [{ throwRpc: true }, { rpcError: { code: "XX000", message: "private relation SQL detail" } }, { rpcData: { actor: { id: ACTOR } } }]) {
    const h = backendHarness(options);
    await assert.rejects(h.readAdminOperations(ACTOR), (error) => {
      assert.equal(error.code, "storage_unavailable");
      assert.equal(error.message.includes("private relation"), false); return true;
    });
  }
  await errorCode(backendHarness({ hasClient: false }).readAdminOperations(ACTOR), "operations_setup_required");
});

test("fresh admin access is checked before every GET and POST, including flag-off", async () => {
  for (const method of ["GET", "POST"]) {
    const h = routeHarness({ enabled: false });
    const response = await h[method](request());
    assert.equal(response.status, 503);
    assert.equal((await response.json()).code, "operations_setup_required");
    assert.deepEqual(h.calls, [["authorize"]]);
  }
  const h = routeHarness();
  assert.equal((await h.GET(readRequest())).status, 200);
  h.state.access = { status: "forbidden" };
  assert.equal((await h.GET(readRequest())).status, 403);
  assert.equal(h.calls.filter((call) => call[0] === "authorize").length, 2);
  assert.equal(h.calls.filter((call) => call[0] === "read").length, 1);
});

test("signed-out, forbidden and unavailable callers never read or mutate operations", async () => {
  for (const [status, expected] of [["signed-out", 401], ["forbidden", 403], ["unavailable", 503]]) {
    for (const method of ["GET", "POST"]) {
      const h = routeHarness({ access: { status } });
      const response = await h[method](request());
      assert.equal(response.status, expected);
      assert.equal(response.headers.get("cache-control"), "private, no-store, max-age=0");
      assert.equal(response.headers.get("vary"), "Cookie");
      assert.deepEqual(h.calls, [["authorize"]]);
    }
  }
});

test("POST requires same origin and a UUID idempotency header bound to the body", async () => {
  for (const [headers, expected] of [
    [{ Origin: "https://evil.example" }, 403], [{ Origin: "null" }, 403],
    [{ "Idempotency-Key": "" }, 400], [{ "Idempotency-Key": "not-a-uuid" }, 400],
    [{ "Idempotency-Key": OTHER }, 409],
  ]) {
    const h = routeHarness();
    assert.equal((await h.POST(request(command(), headers))).status, expected);
    assert.equal(h.calls.some((call) => call[0] === "command"), false);
  }
});

test("the route enforces actual UTF-8 bytes, even with a dishonest content length", async () => {
  for (const headers of [{}, { "Content-Length": "1" }, { "Content-Length": "20000" }]) {
    const h = routeHarness();
    const response = await h.POST(request({ ...command(), note: "가".repeat(6000) }, headers));
    assert.equal(response.status, 413);
    assert.equal((await response.json()).code, "request_too_large");
    assert.equal(h.calls.some((call) => call[0] === "command"), false);
  }
});

test("malformed JSON, content types, actor injection and invalid metadata are rejected", async () => {
  for (const [body, headers, expected] of [
    ["{broken", {}, 400], [command(), { "Content-Type": "text/plain" }, 415],
    [command({ actorId: OTHER }), {}, 400], [command({ metadata: { ...metadata, subject: "made-up" } }), {}, 400],
    [command({ before: metadata }), {}, 400], [command({ action: "approve", draftId: REQUEST, note: "확인", checks: { source: false, title: true, classification: true } }), {}, 400],
  ]) {
    const h = routeHarness();
    assert.equal((await h.POST(request(body, headers))).status, expected);
    assert.equal(h.calls.some((call) => call[0] === "command"), false);
  }
});

test("a prior tab may not issue commands under a different authorized operator or without an identity precondition",async()=>{
  for (const actor of [OTHER, null]) {
    const h=routeHarness();
    const req=request();
    if (actor) req.headers.set("X-Openbound-Operator",actor);
    else req.headers.delete("X-Openbound-Operator");
    const response=await h.POST(req);
    assert.equal(response.status,403);
    assert.equal((await response.json()).code,"operator_changed");
    assert.deepEqual(h.calls,[["authorize"]]);
  }
});

test("successful responses expose only the snapshot and use the authenticated actor", async () => {
  const h = routeHarness();
  const response = await h.POST(request());
  assert.equal(response.status, 200);
  assert.deepEqual(Object.keys(await response.json()), ["snapshot"]);
  assert.equal(h.calls.find((call) => call[0] === "command")[1], ACTOR);
  assert.equal(response.headers.get("vary"), "Cookie");
  assert.equal(response.headers.get("x-content-type-options"), "nosniff");
});

test("operational conflicts retain a safe machine code without database diagnostics", async () => {
  const h = routeHarness();
  h.state.error = new h.AdminCatalogOperationError("version_conflict");
  const response = await h.POST(request());
  assert.equal(response.status, 409);
  assert.equal((await response.json()).code, "version_conflict");
  h.state.error = new Error("provider-specific private SQL and keys");
  const unavailable = await h.GET(readRequest());
  assert.equal(unavailable.status, 503);
  assert.equal(JSON.stringify(await unavailable.json()).includes("provider-specific"), false);
});

test("capacity limits are an explicit recoverable conflict, not a malformed-success snapshot", async () => {
  const backend = backendHarness({ rpcError: { code: "P0001", message: "capacity_limit" } });
  await assert.rejects(backend.runAdminMetadataCommand(ACTOR, command({ action: "publish", draftId: REQUEST, expectedVersion: 3 }), backend.getAdminReviewSourceVersion(course)), (error) => {
    assert.equal(error.code, "capacity_limit"); assert.equal(error.status, 409);
    assert.match(error.message, /한도/); return true;
  });
  assert.equal(backend.calls.some((call) => call[0] === "revalidate"), false);
  const h = routeHarness();
  h.state.error = new h.AdminCatalogOperationError("capacity_limit");
  const response = await h.POST(request());
  assert.equal(response.status, 409);
  assert.equal((await response.json()).code, "capacity_limit");
  assert.equal(response.headers.get("cache-control"), "private, no-store, max-age=0");
});

test("source-rebase saves use the current server baseline and never trust stale publication text", async () => {
  const renamedCourse = { ...course, title: "Classical Mechanics — revised official title", translatedTitle: "개정 고전역학" };
  const h = backendHarness({ catalog: { source: "supabase", courses: [renamedCourse] } });
  await h.runAdminMetadataCommand(ACTOR, command({ draftId: REQUEST, expectedVersion: 3, expectedPublishedRevision: 1, canonicalTitleAtReview: renamedCourse.title }), h.getAdminReviewSourceVersion(renamedCourse));
  const payload = h.calls.find((call) => call[0] === "rpc")[2].request_payload;
  assert.equal(payload.baselineMetadata.koreanTitle, "개정 고전역학");
  assert.equal(payload.canonicalTitleAtReview, renamedCourse.title);
  assert.equal(payload.expectedVersion, 3);
  assert.equal(payload.expectedPublishedRevision, 1);
  assert.equal(h.calls.some((call) => call[0] === "revalidate"), false);
});

test("a readable workspace is not permission to write against an empty, fallback or unavailable publication list", async () => {
  for (const catalog of [null, { source: "fixture", courses: [course] }, { source: "supabase", courses: [] }]) {
    const read = routeHarness({ catalog });
    const response = await read.GET(readRequest());
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.snapshot.actor.id, ACTOR);
    assert.deepEqual(body.publishedCourses, catalog?.source === "supabase" ? [] : null);
    const h = backendHarness({ catalog });
    for (const action of ["save", "submit", "approve", "request_changes", "publish"]) {
      const c = command({ action, ...(action !== "save" ? { draftId: REQUEST } : {}), note: "검수 확인", checks: { source:true,title:true,classification:true } });
      await errorCode(h.runAdminMetadataCommand(ACTOR,c), "publication_unavailable");
    }
    assert.equal(h.calls.some(([kind]) => kind === "rpc" || kind === "revalidate"), false);
  }
});
