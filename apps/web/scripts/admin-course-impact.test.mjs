import assert from "node:assert/strict";
import test from "node:test";
import { rehearseOutlineExpansion } from "../src/data/admin-outline-rehearsal.ts";
import { describeAdminSourceChange, getAdminCourseImpact } from "../src/data/admin-course-impact.ts";
import { getLocalHomeCatalog } from "../src/data/catalog.ts";
import { getCourseStudyFacts } from "../src/data/course-study-facts.ts";
import { getLocalQaCatalog } from "../src/data/local-qa-catalog.ts";

const baseline = getLocalHomeCatalog();
test("a two-minute class holds the launch promise but does not delete the original media", () => {
  const course = baseline.courses.find(c => c.id === "mit-6-006");
  const short = { ...course.syllabus[0], duration: "2:00" };
  const compact = { ...course, lessons: 1, syllabus: [short] };
  const held = getAdminCourseImpact(compact);
  assert.equal(held.priority, 0);
  assert.equal(held.linkedCount, 1);
  assert.equal(held.affected.length, 1);
  assert.equal(held.firstIssue, "본강 여부 확인 필요");
  assert.equal(held.hasRecording, false);
  assert.equal(held.fullCandidate, false);
  assert.equal(held.facts.isFullyLinked, false);
  const normal = getAdminCourseImpact({ ...compact, syllabus: [{ ...short, duration: "53:22" }] });
  assert.equal(normal.firstIssue, null);
  assert.equal(normal.facts.isFullyLinked, true);
});

test("source comparison matches lesson identities without inventing removals or reorders", () => {
  const original = baseline.courses.find(c => c.syllabus.length >= 3);
  const [one,two,three] = original.syllabus;
  const before = { ...original, syllabus: [one,two,three] };
  const inserted = { ...one, id: "synthetic-extra" };
  const revised = { ...two, optional: !two.optional, playback: { kind: "youtube", videoId: "bbbbbbbbbbb", sourceUrl: "https://example.org/new" } };
  const change = describeAdminSourceChange(before,{...original,syllabus:[inserted,one,revised]});
  assert.match(change.summary,/이번 목차에 없는 회차 1개/);
  assert.doesNotMatch(change.summary,/삭제|순서 변경/);
  assert.equal(change.entries.get(inserted.id),"목차 추가");
  assert.equal(change.entries.get(two.id),"영상 연결 변경 · 필수 여부 변경");
  assert.equal(change.entries.has(one.id),false);
  assert.match(describeAdminSourceChange(before,{...original,syllabus:[two,one,three]}).summary,/순서 변경/);
  assert.equal(describeAdminSourceChange(before,{...before,id:"unrelated"}),null);
});

test("reviewers can tell a metadata correction from a replacement video", () => {
  const course = baseline.courses[0];
  const prev = { ...course, syllabus: [{ ...course.syllabus[0], duration: null }] };
  const after = { ...course, normalizedLevel: "advanced", source: "다른 기관", description: "개정된 소개",
    syllabus: [{ ...prev.syllabus[0], title: "다른 제목", sourceLabel: "Week 77", duration:"00:07" }] };
  const change = describeAdminSourceChange(prev,after);
  assert.match(change.summary,/제공 기관 변경 · 강의 설명 변경 · 분류 변경 · 추가·변경된 회차 1개/);
  assert.equal(change.entries.get(prev.syllabus[0].id),"회차 제목 변경 · 회차 표기 변경 · 영상 길이: 미확인 → 00:07");
  assert.equal(describeAdminSourceChange(after,prev).entries.get(prev.syllabus[0].id).endsWith("00:07 → 미확인"),true);
});

const qa = getLocalQaCatalog("current");
const find = (catalog, id) => catalog.courses.find(course => course.id === id);

test("review retains the exact learner facts and separates introduction, full coverage and starter evidence", () => {
  for (const course of baseline.courses) {
    assert.deepEqual(getAdminCourseImpact(course).facts, getCourseStudyFacts(course));
  }
  const intro = getAdminCourseImpact(find(baseline, "mit-8-01sc"));
  assert.equal(intro.hasRecording, false);
  assert.equal(intro.fullCandidate, false);
  assert.equal(intro.firstIssue, "소개 영상");
  const full = getAdminCourseImpact(find(baseline, "oxford-general-philosophy"));
  assert.equal(full.facts.isFullyLinked, true);
  assert.equal(full.starterCandidate, false);
  assert.ok(intro.priority < full.priority);
});

test("compare only the same expanding outline and never carry a timestamp to a replacement", () => {
  const old = find(baseline, "yale-psyc-110");
  const next = find(qa, old.id);
  for (const changed of [{ edition: "different" }, { syllabus: next.syllabus.toReversed() },
    { syllabus: [...next.syllabus.slice(0,-1), next.syllabus[0]] }]) {
    assert.equal(rehearseOutlineExpansion(old, { ...next, ...changed }), null);
  }
  const replacement = structuredClone(next);
  replacement.syllabus[1].playback.videoId = "QaChanged01";
  const result = rehearseOutlineExpansion(old, replacement);
  assert.equal(result.changed, true);
  assert.match(result.proposal.resume, /위치 재확인/);
  assert.match(result.current.resume, /0:43/);
});

test("two PSYC editions of the outline do not fabricate missing lesson numbers or count a transcript as a video", () => {
  const previous = getAdminCourseImpact(find(baseline, "yale-psyc-110"));
  const proposed = getAdminCourseImpact(find(qa, "yale-psyc-110"));
  assert.equal(previous.course.edition, proposed.course.edition);
  assert.equal(previous.first.id, proposed.first.id);
  assert.deepEqual([previous.official, previous.requiredCount, previous.linkedCount], ["20강", 6, 6]);
  assert.deepEqual(previous.affected, []);
  assert.deepEqual([proposed.official, proposed.requiredCount, proposed.linkedCount], ["20강", 20, 19]);
  assert.deepEqual(proposed.affected.map(({ lesson, reason }) => [lesson.sourceLabel, reason]), [["Lecture 18", "연령 제한"]]);
  assert.ok(proposed.priority < previous.priority);
  assert.equal(proposed.fullCandidate, false);
});

test("an edition change or duplicated required recording cannot inherit a starter recommendation", () => {
  const starter = find(qa, "mit-6-100l");
  const [first, second, ...rest] = starter.syllabus;
  assert.equal(getAdminCourseImpact(starter).starterCandidate, true);
  assert.equal(getAdminCourseImpact({ ...starter, edition: "another edition" }).starterCandidate, false);
  const duplicate = getAdminCourseImpact({ ...starter, syllabus: [first, { ...second, playback: first.playback }, ...rest] });
  assert.equal(duplicate.facts.isFullyLinked, false);
  assert.equal(duplicate.starterCandidate, false);
  const restricted = getAdminCourseImpact({ ...starter, syllabus: [
    { ...first, availability: "temporarily-unavailable" }, second, ...rest,
  ] });
  assert.equal(restricted.first.id, first.id);
  assert.equal(restricted.firstIssue, "일시 이용 불가");
  assert.equal(restricted.fullCandidate, false);
  assert.equal(restricted.hasRecording, true);
});

test("unknown totals, mixed resources, rolling courses and unusable source URLs stay distinct", () => {
  const course = find(baseline, "mit-6-006");
  assert.equal(getAdminCourseImpact({ ...course, lessons: 0 }).official, "미확인");
  assert.equal(getAdminCourseImpact({ ...course, sourceCountUnit: "item" }).official, "24개 항목");
  assert.match(getAdminCourseImpact(find(qa, "yale-devn-1150-fall-2026")).official, /최종 수 미확인/);
  for (const sourceUrl of ["javascript:alert(1)", "https://name@example.org", ""]) {
    assert.equal(getAdminCourseImpact({ ...course, sourceUrl }).source, null);
  }
});
