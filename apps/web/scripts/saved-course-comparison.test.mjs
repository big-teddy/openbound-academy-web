import assert from "node:assert/strict";
import test from "node:test";
import { getCourseById } from "../src/data/catalog.ts";
import { getComparisonAction, getComparisonFacts, getSavedCardDecision, savedComparisonChoices } from "../src/data/saved-course-comparison.ts";

const ox = getCourseById("oxford-general-philosophy");
const yale = getCourseById("yale-psyc-110");
const seminar = getCourseById("stanford-gsb-leadership-divisive-times-2026");
const row = course => ({ course, state:"saved", lessonId:course.syllabus[0].id });
const entry = { kind:"learning", label:"내 학습", href:"/my-learning?tab=saved&sort=title&university=Oxford" };

test("unconfirmed saved editions don't borrow older coverage or let a missing recording start", () => {
  const saved = row(ox);
  for (const current of [undefined, { ...ox, edition: "other edition" }, yale]) {
    const result = getSavedCardDecision(saved,current,entry);
    assert.equal(result.starts,false);
    assert.equal(result.coverage,"현재 강의 구성 미확인");
    assert.equal(result.level,null);
    assert.equal(new URL(result.href,"https://example.invalid").pathname,"/courses/" + ox.id);
  }
  for (const current of [
    { ...ox, syllabus:ox.syllabus.slice(1) },
    { ...ox, syllabus:ox.syllabus.map((l,i) => i ? l : {...l,playback:{kind:"external",reason:"embed-disabled"}}) },
  ]) {
    const result = getSavedCardDecision(saved,current,entry);
    assert.equal(result.label,"목차에서 확인");
    assert.equal(new URL(result.href,"https://example.invalid").hash,"#syllabus");
    assert.notEqual(result.coverage,"전편 연결 · 8회차");
  }
  assert.equal(getSavedCardDecision({...saved,state:"in-progress"},ox,entry),null);
});

test("complete and partial courses show the platform scope, without counting original inventory as watchable", () => {
  assert.equal(getComparisonFacts(ox).coverage, "전편 연결 · 8회차");
  assert.equal(getComparisonFacts(yale).coverage, "일부 연결 · 6/20회차");
  assert.equal(getComparisonFacts(yale).workload, "연결 영상 6개");
  assert.equal(getComparisonFacts(ox).runtime, "총 영상 시간 미확인");
  assert.match(getComparisonFacts({...yale, releaseStatus:"ongoing"}).coverage,/공개 진행 중/);
  const none = getComparisonFacts({...ox,syllabus:[]});
  assert.equal(none.workload,"연결 영상 없음");
  assert.equal(none.runtime,"총 영상 시간 미확인");
});

test("confirmed no prerequisites, unstated, unknown, required and co-requisites remain distinguishable", () => {
  assert.equal(getComparisonFacts(yale).prerequisites,"없음");
  assert.equal(getComparisonFacts(ox).prerequisites,"미확인 · 공식 자료에 미기재");
  assert.equal(getComparisonFacts({...ox,prerequisites:""}).prerequisites,"미확인");
  assert.equal(getComparisonFacts({...ox,prerequisites:"기초 통계 필수 · 별도 교재 미기재"}).prerequisites,"기초 통계 필수 · 별도 교재 미기재");
  assert.match(getComparisonFacts(getCourseById("mit-8-01sc")).prerequisites,/병행/);
  assert.match(getComparisonFacts(getCourseById("mit-6-006")).prerequisites,/필요/);
});

test("language, platform captions, source-only captions and unverified tracks are separate facts", () => {
  assert.equal(getComparisonFacts(yale).audio, "영어 음성");
  assert.equal(getComparisonFacts(yale).captions,"영어 자막 확인");
  assert.equal(getComparisonFacts(ox).captions,"영어 자막은 원본에서");
  const other = getComparisonFacts(getCourseById("mit-8-701"));
  assert.equal(other.audio,"강의 언어 미확인");
  assert.equal(other.captions,"자막 미확인");
});

test("total video time is tied to the same edition and complete recording set, never to a count or a partial sum", () => {
  assert.equal(getComparisonFacts(seminar).runtime,"영상 약 3시간 26분");
  for (const changes of [
    { edition:"new edition" }, { totalDuration:"6개 강의" }, { sourceUrl:"https://example.invalid" },
    { syllabus: seminar.syllabus.slice(1) },
    { syllabus: seminar.syllabus.map((lesson,i) => i ? lesson : {...lesson,playback:{...lesson.playback,videoId:"j1J2j3J4j5J"}}) },
  ]) assert.equal(getComparisonFacts({...seminar,...changes}).runtime, "총 영상 시간 미확인");
  const first=yale.syllabus[0];
  const lecture={...first,videoRuntimeEvidence:{videoId:first.playback.videoId,seconds:3660}};
  assert.equal(getComparisonFacts({...yale,lessons:1,completenessStatus:"complete",syllabus:[lecture]}).runtime,"영상 약 1시간 1분");
  assert.equal(getComparisonFacts({...yale,lessons:1,completenessStatus:"complete",syllabus:[lecture,{...yale.syllabus[1],optional:true}]}).runtime,"필수 영상 약 1시간 1분");
});

test("choices are distinct, current, saved and not being removed; incomplete and mismatched editions don't leak into the picker", () => {
  const binding={learningObjectId:1,courseEditionId:20,courseRevisionId:300};
  const bound={...ox,catalogBinding:binding}, stale={...bound,catalogBinding:{...binding,courseRevisionId:299}};
  const saved=[row(stale),row(yale),row(ox),{...row(seminar),state:"completed"},row(bound),row(bound)];
  assert.deepEqual(savedComparisonChoices(saved,[bound,seminar,yale],new Set([yale.id])),[{course:bound,lessonId:bound.syllabus[0].id}]);
  assert.equal(savedComparisonChoices([row({...ox,edition:"other"})],[ox]).length,0);
});

test("start uses the selected current recording and its saved-card return context; missing or external recordings use the outline", () => {
  const action=getComparisonAction(row(ox),entry), start=new URL(action.href,"https://example.invalid");
  assert.equal(action.starts,true);
  const intro = getComparisonAction(row(getCourseById("mit-8-01sc")), entry);
  assert.equal(intro.starts, false);
  assert.equal(intro.label, "목차에서 확인");
  assert.equal(new URL(intro.href, "https://example.invalid").hash, "#syllabus");
  assert.equal(start.pathname,"/learn/"+ox.id+"/"+ox.syllabus[0].id);
  assert.equal(start.searchParams.get("from"),"learning");
  assert.equal(start.searchParams.get("returnTo"),entry.href+"#course-learning-"+ox.id);
  const first=ox.syllabus[0];
  for (const option of [{...row(ox),lessonId:"removed"},row({...ox,syllabus:[{...first,availability:"temporarily-unavailable"}]}),
    row({...ox,syllabus:[{...first,playback:{kind:"external"}}]})]) {
    const action=getComparisonAction(option,entry), dest=new URL(action.href,"https://example.invalid");
    assert.equal(action.starts,false);assert.equal(dest.pathname,"/courses/"+ox.id);assert.equal(dest.hash,"#syllabus");
    assert.equal(dest.searchParams.get("returnTo"),start.searchParams.get("returnTo"));
  }
});
