import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import ts from "typescript";
import * as paging from "../src/lib/learning/note-read-pages.ts";
import { withLearningRequestDeadline } from "../src/lib/learning/learning-request-deadline.ts";
import { loadCourseNoteIndex, matchCourseNotes, noteResultKey, rememberNoteVisit, readNoteReturn,
  readNoteEntrySeconds } from "../src/lib/learning/course-note-search.ts";

const lessons = Array.from({ length: 8 }, (_, n) => ({
  id: "l" + n, availability: "official-source", playback: { kind: "youtube", videoId: "video" + n },
  catalogBinding: { lectureId: n + 10, sourceItemId: "source" + n },
}));
const course = { id: "course", catalogBinding: { learningObjectId: 1, courseEditionId: 2, courseRevisionId: 3 } };
const hit = (i, body, seconds) => ({ lesson: lessons[i], note: { id: "note", body, timestampSeconds: seconds } });

test("account search pages all current bound lectures with read-only owner filters and keeps the last match", async () => {
  const rows = Array.from({length: 1031}, (_, n) => ({id:n+1, lecture_id:n%2?10:11, user_id:"me", learning_object_id:1,
    course_revision_id:3, deleted_at:null, body:n===1030?"마지막 귀납":"other", timestamp_seconds:n}));
  rows.push(...[{user_id:"other"}, {course_revision_id:9}, {learning_object_id:99}, {lecture_id:99}, {deleted_at:"deleted"}]
    .map((over,i)=>({...rows[0],id:2000+i,body:"never visible",...over})));
  const calls=[];
  let failAt = Infinity;
  const client = { from(table) {
    assert.equal(table,"notes"); const checks=[];
    return {
      select(fields){ assert.equal(fields,"id, lecture_id, body, timestamp_seconds"); return this; },
      eq(k,v){ checks.push(r=>r[k]===v);return this; }, is(k,v){ return this.eq(k,v); },
      in(k,v){ checks.push(r=>v.includes(r[k]));return this; },
      gt(k,v){ checks.push(r=>r[k]>v);return this; },
      order(k,o){ assert.equal(k,"id");assert.ok(o.ascending);return this; },
      limit(n){ assert.equal(n,paging.NOTE_READ_PAGE_SIZE);return this; },
      abortSignal(signal){ assert.ok(signal instanceof AbortSignal);calls.push(1);
        return calls.length>=failAt?{data:null,error:"partial"} : {data:rows.filter(r=>checks.every(check=>check(r))).slice(0,75),error:null}; },
    };
  }};
  const code=ts.transpileModule(readFileSync(new URL("../src/lib/learning/course-note-account-reader.ts",import.meta.url),"utf8"),
    {compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
  const out={exports:{}};
  vm.runInNewContext(code,{module:out,exports:out.exports,AbortSignal,require(name){
    if(name==="./note-read-pages")return paging;
    if(name==="./learning-request-deadline")return {withLearningRequestDeadline};
    if(name==="@/lib/supabase/client")return {createClient:()=>client};
    throw Error(name);
  }});
  const read=()=>out.exports.readAccountCourseNotes(course,lessons,"me",new AbortController().signal);
  const index=await read();
  assert.equal(index.hits.length,1031); assert.equal(index.incomplete,false);
  assert.equal(matchCourseNotes(index.hits,"귀납")[0].note.id,1031);
  assert.equal(matchCourseNotes(index.hits,"never visible").length,0);
  assert.equal(calls.length,15,"a short provider page is not the end");
  calls.length=0; failAt=2;
  const partial=await read(); assert.equal(partial.hits.length,75); assert.equal(partial.incomplete,true);
});

test("searches note bodies across lessons, in syllabus order, with Korean and case normalization", () => {
  const list = [hit(1, "귀납과 HUME".normalize("NFD"), 0), hit(3, "Hume과 귀납", null), hit(0, "필터 제외", 12)];
  assert.deepEqual(matchCourseNotes(list, "  hume  귀납 "), list.slice(0, 2));
  assert.deepEqual(matchCourseNotes(list, "  "), []);
  assert.notEqual(noteResultKey(list[0]), noteResultKey(list[1]));
});

test("bounded reads retain good lessons, report gaps and preserve order even when one is slow", async () => {
  let active = 0, peak = 0;
  const result = await loadCourseNoteIndex(lessons, async (lesson) => {
    active++; peak = Math.max(peak, active);
    await new Promise((resolve) => setTimeout(resolve, lesson === lessons[0] ? 12 : 1));
    active--;
    if (lesson === lessons[2]) throw Error("unavailable");
    if (lesson === lessons[3]) return { kind: "error" };
    return { kind: "ready", notes: [hit(0, "테스트", null).note], partial: lesson === lessons[4] };
  }, new AbortController().signal);
  assert.equal(peak, 3); assert.equal(result.incomplete, true); assert.equal(result.readable, 6);
  assert.deepEqual(result.hits.map((r) => r.lesson.id), ["l0","l1","l4","l5","l6","l7"]);
});

test("closing or changing the owner discards pending searches and stops scheduling reads", async () => {
  const controller = new AbortController(), reads = [];
  let release;
  const waiting = new Promise((resolve) => { release = resolve; });
  const pending = loadCourseNoteIndex(lessons, async (lesson) => {
    reads.push(lesson.id); await waiting;
    return { kind: "ready", notes: [hit(1,"previous viewer",37).note] };
  }, controller.signal);
  controller.abort(); release();
  await assert.rejects(pending, { name: "AbortError" });
  assert.equal(reads.length, 3);
});

test("return and cue are tab-memory only, specific to owner, edition, medium and actual visit", () => {
  const source = "/my-learning?tab=in-progress&university=Oxford";
  const path = rememberNoteVisit(course, hit(1, "private body", 37), "owner-a", "account", source + "#course-original", "비공개");
  assert.match(path.slice(source.length), /^#note-review-[a-f0-9-]{36}$/);
  assert.equal(readNoteReturn(path, course, "owner-a", "account").query, "비공개");
  for (const invalid of [source, path.replace("Oxford","Yale")])
    assert.equal(readNoteReturn(invalid, course, "owner-a", "account"), null);
  assert.equal(readNoteReturn(path, course, "owner-b", "account"), null);
  assert.equal(readNoteReturn(path, course, "owner-a", "device"), null);
  assert.equal(readNoteEntrySeconds(path, course, lessons[1], "owner-a"), 37);
  assert.equal(readNoteEntrySeconds(path, course, lessons[1], null), null);
  for (const lesson of [lessons[2], { ...lessons[1], playback: { kind:"youtube", videoId:"replacement" } },
    { ...lessons[1], availability:"temporarily-unavailable" }, { ...lessons[1], playback:{kind:"external"} }])
    assert.equal(readNoteEntrySeconds(path, course, lesson, "owner-a"), null);
  const updated = { ...course, catalogBinding:{ ...course.catalogBinding, courseRevisionId:4 } };
  assert.equal(readNoteReturn(path, updated, "owner-a", "account"), null);
  assert.equal(readNoteEntrySeconds(path, updated, lessons[1], "owner-a"), null);
  for (const seconds of [0, null]) {
    const distinct = rememberNoteVisit(course, hit(1, "text", seconds), null, "device", source, "test");
    assert.notEqual(distinct, path);
    assert.equal(readNoteEntrySeconds(distinct, course, lessons[1], null), seconds);
  }
});
