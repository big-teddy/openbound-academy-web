import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";
import { getLocalHomeCatalog } from "../src/data/catalog.ts";
import * as operations from "../src/data/admin-operations.ts";

const { createAdminOperationsSnapshot, executeAdminMetadataCommand, getInitialCourseMetadata, parseAdminOperationsSnapshot, validateMetadata, validateAdminMetadataCommand } = operations;
const catalog = getLocalHomeCatalog();
const course = catalog.courses.find((row) => row.id === "mit-8-01sc");
assert.ok(course);
const base = getInitialCourseMetadata(course);
let sequence = 0;
const uuid = () => `10000000-0000-4000-8000-${String(++sequence).padStart(12,"0")}`;
const initial = (role = "lead_curator", id = "operator-one") => createAdminOperationsSnapshot({ id, role });
const now = "2026-10-27T08:00:00.000Z";
function command(snapshot, action, extra = {}) {
  const draft = snapshot.drafts.find((row) => row.courseId === course.id && row.state !== "published");
  return { action, requestId: uuid(), courseId: course.id, canonicalTitleAtReview: course.title,
    expectedVersion: draft?.version ?? 0, expectedPublishedRevision: snapshot.publications.find((row) => row.courseId === course.id)?.revision ?? 0,
    ...(draft ? { draftId: draft.id } : {}), ...extra };
}
const save = (snapshot, extra = {}) => executeAdminMetadataCommand(catalog, snapshot, command(snapshot,"save", { metadata: { ...base, koreanTitle: "고전역학 검토본" }, reason: "공식 강의명과 분류를 확인했습니다.", ...extra }),now);
const act = (snapshot, action, extra = {}) => executeAdminMetadataCommand(catalog, snapshot, command(snapshot,action,extra),now);
const checks = { source: true, title: true, classification: true };
const approve = (snapshot) => act(snapshot,"approve",{ note: "출처·제목·분류를 확인했습니다.", checks });
const published = () => act(approve(act(save(initial()),"submit")),"publish");

test("metadata validation accepts only the six editable fields and canonical enums", () => {
  assert.equal(validateMetadata(base).ok,true);
  for (const value of [{ ...base,title:course.title },{ ...base,subject:"전체" },{ ...base,koreanTitle:"   " },{ ...base,koreanTitle:"x".repeat(161) },{ ...base,catalogFormat:"video" }]) assert.equal(validateMetadata(value).ok,false);
});

test("command validation requires request UUID, reason, all three approval checks and a review memo", () => {
  const valid = command(initial(),"save",{ metadata:base,reason:"근거" });
  assert.equal(validateAdminMetadataCommand(valid).ok,true);
  for (const value of [{ ...valid,requestId:"not-uuid" },{ ...valid,expectedVersion:-1 },{ ...valid,reason:"" },{ ...valid,unknown:1 }]) assert.equal(validateAdminMetadataCommand(value).ok,false);
  const draft = save(initial());
  for (const value of [{ note:"확인",checks:{ ...checks,title:false } },{ checks },{ note:"확인" }]) assert.equal(validateAdminMetadataCommand(command(draft,"approve",value)).ok,false);
});

test("draft save → submit → approve → publish changes only the publication override", () => {
  const original = JSON.stringify(catalog);
  let snapshot = save(initial());
  assert.equal(snapshot.drafts[0].state,"draft"); assert.equal(snapshot.publications.length,0);
  snapshot = act(snapshot,"submit"); assert.equal(snapshot.drafts[0].state,"in_review");
  snapshot = approve(snapshot); assert.equal(snapshot.drafts[0].state,"approved"); assert.equal(snapshot.publications.length,0);
  snapshot = act(snapshot,"publish");
  assert.equal(snapshot.drafts[0].state,"published"); assert.equal(snapshot.drafts[0].version,4);
  assert.equal(snapshot.publications[0].revision,1); assert.equal(snapshot.publications[0].metadata.koreanTitle,"고전역학 검토본");
  assert.deepEqual(snapshot.audit.map((row) => row.action),["save","submit","approve","publish"]);
  assert.equal(JSON.stringify(catalog),original,"Source course, university, original title and syllabus remain unchanged");
});

test("one-person review is explicit in audit and separate reviewers are not mislabeled", () => {
  const own = approve(act(save(initial()),"submit"));
  assert.equal(own.audit.at(-1).selfReview,true);
  const independent = approve({ ...act(save(initial()),"submit"), actor:{ id:"operator-two",role:"lead_curator" } });
  assert.equal(independent.audit.at(-1).selfReview,false);
  assert.equal(independent.drafts[0].editorId,"operator-one");
  assert.equal(independent.drafts[0].reviewerId,"operator-two");
});

test("curators may edit and submit but cannot approve, reject or publish", () => {
  const submitted = act(save(initial("curator")),"submit");
  for (const action of ["approve","request_changes","publish"]) assert.throws(() => act(submitted,action,{ note:"확인",checks }),{ code:"forbidden" });
});

test("state and optimistic revision guards block skipped, stale and duplicate active work", () => {
  const draft = save(initial());
  assert.throws(() => act(draft,"publish"),{ code:"invalid_transition" });
  assert.throws(() => executeAdminMetadataCommand(catalog,draft,command(draft,"save",{ metadata:{ ...base,koreanTitle:"변경" },reason:"수정",expectedVersion:0 }),now),{ code:"version_conflict" });
  assert.throws(() => executeAdminMetadataCommand(catalog,draft,{ ...command(initial(),"save"),metadata:{ ...base,koreanTitle:"별도 초안" },reason:"중복" },now),{ code:"version_conflict" });
  assert.throws(() => act(draft,"submit",{ expectedPublishedRevision:1 }),{ code:"version_conflict" });
  const inReview = act(draft,"submit"); assert.throws(() => save(inReview),{ code:"invalid_transition" });
  assert.throws(() => save(approve(inReview)),{ code:"invalid_transition" });
});

test("rejection returns work to editing and approved work can be explicitly withdrawn", () => {
  for (const state of [act(save(initial()),"submit"),approve(act(save(initial()),"submit"))]) {
    const rejected = act(state,"request_changes",{ note:"분류 근거를 다시 확인해주세요." });
    assert.equal(rejected.drafts[0].state,"changes_requested");
    assert.throws(() => act(rejected,"submit"),{ code:"invalid_transition" });
    const revised = save(rejected,{ metadata:{ ...base,koreanTitle:"고전역학 재검토본" },reason:"분류 근거를 보완했습니다." });
    assert.equal(revised.drafts[0].state,"draft"); assert.equal(revised.drafts[0].reviewNote,""); assert.equal(revised.drafts[0].reviewerId,null);
    assert.equal(act(revised,"submit").drafts[0].state,"in_review");
  }
});

test("every save retains its own immutable before/after audit snapshots", () => {
  const one = save(initial());
  const two = save(one,{ metadata:{ ...base,koreanTitle:"두 번째 한국어 표시명" },reason:"번역 문구 보완" });
  assert.equal(two.audit[0].before.koreanTitle,base.koreanTitle);
  assert.equal(two.audit[0].after.koreanTitle,"고전역학 검토본");
  assert.equal(two.audit[1].before.koreanTitle,"고전역학 검토본");
  assert.equal(two.audit[1].after.koreanTitle,"두 번째 한국어 표시명");
  assert.equal(two.drafts[0].after.koreanTitle,"두 번째 한국어 표시명");
  assert.notEqual(two.audit[0].after,two.drafts[0].after);
});

test("new revisions are based on the latest published metadata, not a past draft", () => {
  const one = published();
  const two = save(one,{ metadata:{ ...one.publications[0].metadata,normalizedLevel:"advanced" },reason:"공식 강의 수준 확인" });
  const draft = two.drafts.find((row) => row.state === "draft");
  assert.equal(draft.baseRevision,1); assert.equal(draft.version,1);
  assert.equal(draft.before.koreanTitle,"고전역학 검토본");
  assert.equal(two.drafts.filter((row) => row.state === "published").length,1);
});

test("source changes lock old commands but a deliberate current-source save rebases even approved work", () => {
  const old = approve(act(save(initial()),"submit"));
  const revisedCourse = { ...course,title:`${course.title}: revised source` };
  const revisedCatalog = { ...catalog,courses:[revisedCourse] };
  assert.throws(() => executeAdminMetadataCommand(revisedCatalog,old,command(old,"publish"),now),{ code:"source_changed" });
  assert.throws(() => executeAdminMetadataCommand(revisedCatalog,old,command(old,"publish",{ canonicalTitleAtReview:revisedCourse.title }),now),{ code:"source_changed" });
  const rebased = executeAdminMetadataCommand(revisedCatalog,old,command(old,"save",{
    canonicalTitleAtReview:revisedCourse.title,metadata:getInitialCourseMetadata(revisedCourse),reason:"새 공식 원제를 기준으로 재검수합니다.",
  }),now);
  assert.equal(rebased.drafts[0].state,"draft"); assert.equal(rebased.drafts[0].reviewerId,null);
  assert.equal(rebased.drafts[0].canonicalTitleAtReview,revisedCourse.title);
  assert.deepEqual(rebased.drafts[0].before,getInitialCourseMetadata(revisedCourse));
  assert.equal(rebased.audit[0].after.koreanTitle,"고전역학 검토본","Old-version evidence survives rebasing");
});

test("a published source-title change can be rebased and republished without a permanent source guard dead end", () => {
  const old = published();
  const revisedCourse = { ...course,title:`${course.title}: new title` };
  const revisedCatalog = { ...catalog,courses:[revisedCourse] };
  const run = (snapshot,action,extra={}) => executeAdminMetadataCommand(revisedCatalog,snapshot,command(snapshot,action,{ canonicalTitleAtReview:revisedCourse.title,...extra }),now);
  let snapshot = run(old,"save",{ metadata:getInitialCourseMetadata(revisedCourse),reason:"새 원제의 공식 분류 재확인" });
  snapshot = run(snapshot,"submit"); snapshot = run(snapshot,"approve",{ note:"최신 원본 검수",checks }); snapshot = run(snapshot,"publish");
  assert.equal(snapshot.publications[0].revision,2); assert.equal(snapshot.publications[0].canonicalTitleAtReview,revisedCourse.title);
});

test("snapshot parser validates history metadata but remains compatible with pre-snapshot history", () => {
  const snapshot = save(initial());
  assert.equal(parseAdminOperationsSnapshot(snapshot).ok,true);
  const legacy = structuredClone(snapshot); delete legacy.audit[0].before; delete legacy.audit[0].after;
  assert.equal(parseAdminOperationsSnapshot(legacy).ok,true);
  const partial = structuredClone(snapshot); delete partial.audit[0].after;
  assert.equal(parseAdminOperationsSnapshot(partial).ok,false);
  const invalid = structuredClone(snapshot); invalid.audit[0].after.subject="untrusted";
  assert.equal(parseAdminOperationsSnapshot(invalid).ok,false);
});

const previewModule = { exports:{} };
vm.runInNewContext(ts.transpileModule(readFileSync(new URL("../src/lib/admin/preview-operations-store.ts",import.meta.url),"utf8"),{
  compilerOptions:{ target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS },
}).outputText,{ module:previewModule,exports:previewModule.exports,require:(name) => {
  if (name === "@/data/admin-operations") return operations;
  throw new Error(`Unexpected preview dependency: ${name}`);
} });
const { ADMIN_PREVIEW_ACTOR,ADMIN_PREVIEW_OPERATIONS_KEY,readPreviewOperations,savePreviewOperationsCommand } = previewModule.exports;
function storage() {
  const values = new Map([["openbound-learning-progress","untouched"]]);
  return { values,getItem:(key) => values.get(key) ?? null,setItem:(key,value) => values.set(key,value) };
}
function previewSave(snapshot,extra={}) { return command(snapshot,"save",{ metadata:{ ...base,koreanTitle:"로컬 검수본" },reason:"미리보기 검수",...extra }); }

test("preview work is isolated to the new operations key and never writes learner state", async () => {
  const local = storage(); const empty = readPreviewOperations(local);
  assert.equal(empty.status,"ready"); assert.equal(empty.snapshot.actor.id,ADMIN_PREVIEW_ACTOR.id);
  const result = await savePreviewOperationsCommand(catalog,previewSave(empty.snapshot),local,now);
  assert.equal(result.drafts.length,1); assert.equal(local.values.size,2);
  assert.equal(local.values.get("openbound-learning-progress"),"untouched");
  assert.ok(local.values.has(ADMIN_PREVIEW_OPERATIONS_KEY));
});

test("preview request receipts make same-payload retries idempotent and reject ID reuse", async () => {
  const local = storage(); const request = previewSave(readPreviewOperations(local).snapshot);
  const first = await savePreviewOperationsCommand(catalog,request,local,now);
  const second = await savePreviewOperationsCommand(catalog,request,local,now);
  assert.equal(second.drafts[0].version,1); assert.equal(second.audit.length,1);
  assert.equal(JSON.stringify(first),JSON.stringify(second));
  await assert.rejects(() => savePreviewOperationsCommand(catalog,{ ...request,reason:"다른 요청" },local,now),{ code:"request_conflict" });
});

test("preview saves reread current revisions, preserve corrupt data and never claim quota failures succeeded", async () => {
  const local = storage(); const empty = readPreviewOperations(local).snapshot;
  await savePreviewOperationsCommand(catalog,previewSave(empty),local,now);
  await assert.rejects(() => savePreviewOperationsCommand(catalog,previewSave(empty),local,now),{ code:"version_conflict" });
  const corrupt = storage(); corrupt.values.set(ADMIN_PREVIEW_OPERATIONS_KEY,"{not valid");
  assert.equal(readPreviewOperations(corrupt).status,"corrupt");
  await assert.rejects(() => savePreviewOperationsCommand(catalog,previewSave(empty),corrupt,now),{ code:"storage_corrupt" });
  assert.equal(corrupt.values.get(ADMIN_PREVIEW_OPERATIONS_KEY),"{not valid");
  const quota = { getItem:()=>null,setItem:()=>{ throw new Error("quota"); } };
  await assert.rejects(() => savePreviewOperationsCommand(catalog,previewSave(empty),quota,now),{ code:"storage_unavailable" });
  assert.equal(readPreviewOperations(null).status,"unavailable");
});
