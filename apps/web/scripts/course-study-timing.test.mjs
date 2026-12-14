import assert from "node:assert/strict";
import test from "node:test";
import { getLocalHomeCatalog } from "../src/data/catalog.ts";
import { getCourseStudyFacts } from "../src/data/course-study-facts.ts";
import { getCourseStudyTiming } from "../src/data/course-study-timing.ts";

const catalog = getLocalHomeCatalog();
const course = (id) => catalog.courses.find((candidate) => candidate.id === id);
const mechanics = course("mit-8-01sc");

test("the exact mechanics edition links the instructors' explicit audience, not a numbered-course guess", () => {
  const timing = getCourseStudyTiming(mechanics);
  assert.equal(timing.courseGuidance.kind, "intended-year");
  assert.equal(timing.courseGuidance.value, "학부 1학년");
  assert.match(timing.courseGuidance.source.href, /ocw\.mit\.edu\/courses\/8-01sc-classical-mechanics-fall-2016\/.+\.pdf$/u);
  assert.equal(timing.roadmapExamples, undefined);
  assert.equal(getCourseStudyFacts(mechanics).prerequisite, "없음 · 18.01SC 단변수 미적분 병행");
});

test("program examples do not set the official audience or usual time of the course", () => {
  const timing = getCourseStudyTiming(course("mit-6-006"));
  assert.equal(timing.courseGuidance, undefined);
  assert.equal(timing.roadmapExamples.length, 2);
  assert.match(timing.roadmapExamples[0].value, /복수전공: 2학년 봄/u);
  assert.match(timing.roadmapExamples[1].value, /전공: 3학년 가을/u);
  assert.equal(new Set(timing.roadmapExamples.map(({ source }) => new URL(source.href).host)).size, 2);

  const linear = getCourseStudyTiming(course("mit-18-06"));
  assert.equal(linear.courseGuidance, undefined);
  assert.match(linear.roadmapExamples[0].value, /2학년 봄 선택지/u);
  assert.equal(getCourseStudyTiming({ ...course("mit-18-06"), edition: "Spring 2010 · video recorded Fall 1998" }), undefined);
});

test("similarly named or differently dated offerings cannot inherit an audience", () => {
  const edits = [
    { edition: "Spring 2026" },
    { courseCode: "8.01" },
    { university: "Yale" },
    { catalogFormat: "special_lecture" },
    { sourceUrl: "https://ocw.mit.edu.example.org/courses/8-01sc-classical-mechanics-fall-2016/" },
    { sourceUrl: "http://ocw.mit.edu/courses/8-01sc-classical-mechanics-fall-2016/" },
    { sourceUrl: "https://ocw.mit.edu/courses/8-01sc-classical-mechanics-fall-2016/pages/syllabus/" },
    { sourceUrl: "invalid" },
  ];
  for (const edit of edits) assert.equal(getCourseStudyTiming({ ...mechanics, ...edit }), undefined);
});

test("unverified year claims are absent, not defaulted from an MIT course code", () => {
  for (const id of ["mit-6-s897", "mit-8-701", "mit-14-310x", "yale-psyc-110"]) {
    assert.equal(getCourseStudyTiming(course(id)), undefined, id);
  }
});

test("Oxford's documented course audience applies only to the matching academic series edition", () => {
  const oxford = course("oxford-general-philosophy");
  const timing = getCourseStudyTiming(oxford);
  assert.equal(timing.courseGuidance.kind, "intended-year");
  assert.equal(timing.courseGuidance.value, "학부 1학년");
  assert.equal(timing.courseGuidance.source.href, oxford.sourceUrl);
  assert.equal(timing.roadmapExamples, undefined);
  assert.equal(getCourseStudyFacts(oxford).prerequisite, "공식 소개에 별도 명시 없음");
  for (const change of [
    { lectureSeriesContext: "public-program" },
    { lectureSeriesContext: "unknown" },
    { edition: "Michaelmas 2025" },
    { edition: "Michaelmas 2018 · video recorded Michaelmas 2019" },
    { sourceUrl: "https://some-other-university.example/index.php/series/general-philosophy-2018" },
  ]) assert.equal(getCourseStudyTiming({ ...oxford, ...change }), undefined);
});

test("Yale's year guidance is scoped to the applied physics program, not the recorded cohort", () => {
  const physics = course("yale-phys-200");
  const timing = getCourseStudyTiming(physics);
  assert.equal(timing.courseGuidance.kind, "program-timing");
  assert.match(timing.courseGuidance.value, /^응용물리 전공:.*1학년 권장.*2학년 수강도 가능/u);
  assert.match(timing.courseGuidance.source.href, /bulletin\.yale\.edu\/.+2006-2007\.pdf#page=136$/u);
  assert.equal(timing.roadmapExamples, undefined);
  assert.equal(getCourseStudyTiming({ ...physics, edition: "Fall 2025" }), undefined);
  assert.equal(getCourseStudyTiming(course("yale-psyc-110")), undefined);
  assert.equal(getCourseStudyTiming(course("yale-econ-252")), undefined);
});

test("Stanford's modern AI track plan is example-only on the archived SEE course", () => {
  const cs = course("stanford-cs229");
  const timing = getCourseStudyTiming(cs);
  assert.equal(timing.courseGuidance, undefined);
  assert.equal(timing.roadmapExamples[0].value, "컴퓨터과학 AI 트랙: 학부 4학년 가을");
  assert.match(timing.roadmapExamples[0].source.label, /2026–27/u);
  assert.equal(getCourseStudyTiming({ ...cs, sourceUrl: "https://cs229.stanford.edu/" }), undefined);
  assert.equal(getCourseStudyTiming({ ...cs, sourceUrl: `${cs.sourceUrl}?term=another` }), undefined);
});

test("public programs and workshops are not promoted to a year-based course", () => {
  for (const id of ["stanford-gsb-leadership-divisive-times-2026", "harvard-gsd-public-programs-spring-2026", "cambridge-sfx-symposium-2025", "berkeley-cultural-analytics-workshop-week-2026"]) {
    assert.ok(course(id), id);
    assert.equal(getCourseStudyTiming(course(id)), undefined, id);
  }
});
