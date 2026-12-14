import assert from "node:assert/strict";
import { test } from "node:test";
import { getLocalHomeCatalog } from "../src/data/catalog.ts";
import { getLocalQaCatalog as getPublicPilot } from "../src/data/catalog-qa-entry.ts";
import { getLocalQaCatalog } from "../src/data/local-qa-catalog.ts";
import { withPhysicsStudy } from "../src/data/local-yale-physics.ts";
import { withStudyTimes } from "../src/data/local-study-runtimes.ts";
import { localOfficialOutlines } from "../src/data/local-official-roster.ts";
import { reviewLocalCourse, withLocalOutlineReview } from "../src/data/local-outline-review.ts";
import { getCourseCoverageLabel, getFullCourseRecordings, hasPlatformRecordingLink } from "../src/data/course-coverage.ts";
import { getCourseStudyFacts } from "../src/data/course-study-facts.ts";
import { matchingOutlineIndices } from "../src/data/course-outline.ts";
import {
  getCourseResumeLesson, getDeviceCourseResume, getDevicePlaybackPosition,
  summarizeCourseCompletion,
} from "../src/lib/learning/learning-progress-model.ts";

import { rehearseOutlineExpansion } from "../src/data/admin-outline-rehearsal.ts";

function enableComparison(t) {
  const flags = {
    OPENBOUND_LOCAL_CATALOG_PILOT: "1", OPENBOUND_LOCAL_OUTLINE_REVIEW: "1",
    NODE_ENV: "development", VERCEL: "", VERCEL_ENV: "", NEXT_PUBLIC_SUPABASE_URL: "",
  };
  const saved = Object.keys(flags).map(key => [key, process.env[key]]);
  t.after(() => {
    for (const [key, value] of saved) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });
  Object.assign(process.env, flags);
  return flags;
}

const dimensions = [
  // Official count, study clips, supplementary clips, reading pages
  ["mit-8-01sc", 38, 168, 6, 8],
  ["mit-6-006", 24, 24, 0, 0],
  ["mit-18-06", 35, 35, 0, 0],
  ["yale-econ-252", 23, 23, 0, 0],
  ["stanford-cs229", 20, 20, 0, 0],
  ["mit-14-310x", 23, 23, 0, 0],
  ["mit-6-s897", 25, 25, 0, 0],
  ["mit-8-701", 67, 63, 4, 0],
  ["oxford-general-philosophy", 8, 8, 0, 0],
];
const baseline = getLocalHomeCatalog();
const snapshot = structuredClone(baseline);
const reviewed = withLocalOutlineReview(baseline);
const byId = (id, catalog = reviewed) => catalog.courses.find((course) => course.id === id);
const media = (row) => row.playback.videoId ?? row.playback.mediaUrl;

test("the closed-outline pilot neither switches editions nor adds courses, releases or events", () => {
  assert.deepEqual(baseline, snapshot);
  assert.equal(reviewed.source, "local-fixture");
  assert.equal(reviewed.localPreview, true);
  assert.deepEqual(reviewed.changeEvents, baseline.changeEvents);
  assert.deepEqual(reviewed.courses.map(c => c.id), baseline.courses.map(c => c.id));
  assert.deepEqual(Object.keys(localOfficialOutlines).sort(), dimensions.map(d => d[0]).sort());
  for (const course of reviewed.courses) {
    if (!Object.hasOwn(localOfficialOutlines, course.id)) assert.deepEqual(course, byId(course.id, baseline));
  }
  for (const course of reviewed.spotlights) assert.deepEqual(course.syllabus, byId(course.id).syllabus);
  assert.throws(() => withLocalOutlineReview(reviewed));
  assert.throws(() => withLocalOutlineReview({ ...baseline, source: "supabase" }));
  assert.throws(() => withLocalOutlineReview({ ...baseline, courses: baseline.courses.slice(1) }));
});

for (const [id, unitCount, studyCount, extras, texts] of dimensions) {
  test(id + ": one-to-one order, retained anchors, resources and denominator", () => {
    const course = byId(id), old = byId(id, baseline);
    const rows = localOfficialOutlines[id].rows;
    const linked = course.syllabus;
    assert.equal(course.edition, old.edition);
    assert.deepEqual(course.thumbnail, old.thumbnail);
    assert.equal(old.lessons, unitCount);
    assert.equal(course.lessons, studyCount);
    assert.equal(getFullCourseRecordings(course).length, studyCount);
    assert.equal(getCourseStudyFacts(course).isFullyLinked, true);
    assert.equal(linked.length, studyCount + extras);
    assert.ok(linked.every(hasPlatformRecordingLink));
    assert.equal(new Set(linked.map(media)).size, linked.length);
    assert.equal(new Set(linked.map(l => l.id)).size, linked.length);
    assert.equal(linked.flatMap(l => l.resources ?? []).filter(v => v.id.startsWith("reading-")).length, texts);
    assert.deepEqual(linked.filter(l => l.kind !== "주차").map(l =>
      [l.sourceLabel.split(" ")[1], l.playback.sourceUrl, media(l), l.optional ? "orientation" : "class"]),
    rows.filter(r => r[4] !== "reading").map(r => [r[0], r[1], r[2], r[4]]));
    for (const lesson of old.syllabus) {
      const kept = linked.find(row => row.id === lesson.id);
      assert.deepEqual(kept.playback, lesson.playback);
      assert.equal(kept.sourceLabel, lesson.sourceLabel);
      assert.deepEqual(getCourseResumeLesson(course, lesson.id, new Set()), kept);
      if (kept.playback.kind === "youtube") {
        const record = { lessonId: kept.id, youtubePositionsByLesson: { [kept.id]: { [media(kept)]: 43 } } };
        const resume = getDeviceCourseResume(course, record, new Set());
        assert.equal(resume.lesson.id, kept.id);
        assert.equal(getDevicePlaybackPosition(resume.lesson, record), 43);
      }
    }
    const completed = new Set(old.syllabus.map(l => l.id));
    const summary = summarizeCourseCompletion(course, completed);
    assert.equal(summary.requiredCount, studyCount);
    assert.equal(summary.completedCount, id === "mit-8-01sc" ? 0 : old.syllabus.length);
    assert.equal(summary.complete, id === "oxford-general-philosophy");
    assert.equal(summarizeCourseCompletion(course, new Set(linked.filter(l => !l.optional).map(l => l.id))).complete, true);
  });
}

test("reviewed runtimes follow the exact teaching order; introductions and stale timings do not count", () => {
  const at = Date.parse("2026-12-14T01:00:00Z");
  for (const [id, seconds] of [
    ["mit-8-01sc", 49934],
    ["mit-6-006", 73718],
    ["mit-18-06", 100322],
    ["yale-econ-252", 100272],
    ["stanford-cs229", 90552],
    ["mit-14-310x", 100499],
    ["mit-6-s897", 112437],
    ["mit-8-701", 28429],
  ]) {
    const course = byId(id);
    const timed = withStudyTimes(course, at);
    const main = getFullCourseRecordings(timed);
    assert.equal(main.reduce((s, l) => s + l.videoRuntimeEvidence.seconds, 0), seconds, id);
    assert.ok(main.every(l => l.videoRuntimeEvidence.videoId === l.playback.videoId && l.duration), id);
    assert.ok(timed.syllabus.filter(l => l.optional).every(l => !l.videoRuntimeEvidence), id);
    assert.equal(withStudyTimes(course, at + 30 * 86_400_000), course, "timing evidence expired");
    const reordered = { ...course, syllabus: [...course.syllabus].reverse() };
    assert.equal(withStudyTimes(reordered, at), reordered);
    const next = structuredClone(course);
    next.syllabus.find(l => !l.optional).playback.videoId = "unseen00001";
    assert.equal(withStudyTimes(next, at), next);
  }
  const physics = withStudyTimes(byId("mit-8-01sc"), at);
  assert.equal(physics.syllabus[0].duration, "1:07");
  assert.equal(getCourseStudyFacts(physics).videoRuntimeLabel, "필수 영상 약 13시간 52분");
  const oxford = withStudyTimes(byId("oxford-general-philosophy"), at);
  assert.equal(oxford.syllabus[0].duration, "53:47");
  assert.equal(getCourseStudyFacts(oxford).videoRuntimeLabel, "영상 약 7시간 8분");
  const wrong = structuredClone(oxford);
  wrong.syllabus[0].playback.mediaUrl = "https://example.org/other.mp4";
  assert.equal(getCourseStudyFacts(wrong).videoRuntimeLabel, null);
});

test("a short segment needs the reviewed edition, lesson and media identity", () => {
  const course = byId("mit-8-01sc");
  const [first, ...rest] = course.syllabus;
  const part = { ...first, duration: "1:07" };
  const instance = { ...course, syllabus: [part, ...rest] };
  assert.equal(getFullCourseRecordings(instance).length, 168);
  for (const different of [
    { edition: "other term" }, { id: "other-course" }, { sourceUrl: "https://example.org/course" },
    { syllabus: [{ ...part, id: "other-lesson" }, ...rest] },
    { syllabus: [{ ...part, sourceLabel: rest[0].sourceLabel }, ...rest] },
    { syllabus: [{ ...part, playback: { ...part.playback, sourceUrl: rest[0].playback.sourceUrl } }, ...rest] },
    { syllabus: [{ ...part, playback: { ...part.playback, videoId: "replaced000" } }, ...rest] },
  ]) {
    const altered = { ...instance, ...different };
    assert.equal(getFullCourseRecordings(altered), null);
    assert.equal(getCourseStudyFacts(altered).isFullyLinked, false);
  }
});

test("a reviewed sequence still requires the exact order after assembly, except optional material", () => {
  for (const id of ["mit-8-01sc", "mit-8-701"]) {
    const course = byId(id);
    const [first, second, ...rest] = course.syllabus.filter(l => !l.optional);
    const optional = course.syllabus.filter(l => l.optional);
    const shifted = { ...course, syllabus: [first, ...optional, second, ...rest] };
    assert.equal(getFullCourseRecordings(shifted).length, course.lessons);
    const swapped = { ...course, syllabus: [second, ...optional, first, ...rest] };
    assert.equal(getFullCourseRecordings(swapped), null);
    assert.equal(getCourseStudyFacts(swapped).coverageLabel, "분할 강의 목차 확인 필요");
    assert.equal(getCourseCoverageLabel(swapped), "분할 강의 목차 확인 필요");
  }
});

test("official ordinal labels survive insertions and disambiguate review items", () => {
  function find(id, query) {
    const list = byId(id).syllabus;
    return matchingOutlineIndices(list, query).map(i => list[i].id);
  }
  assert.deepEqual(find("mit-18-06", "24b"), ["lecture-24b"]);
  assert.deepEqual(find("mit-18-06", "24강"), ["lecture-24"]);
  assert.deepEqual(byId("mit-18-06").syllabus.slice(23, 26).map(l => l.id), ["lecture-24", "lecture-24b", "lecture-25"]);
  assert.equal(byId("mit-18-06").syllabus.at(-1).id, "lecture-34");
  assert.deepEqual(find("mit-8-701", "4.10"), ["lecture-4-10"]);
  assert.deepEqual(find("mit-8-701", "4.1"), ["lecture-4-1"]);
  assert.equal(media(byId("mit-6-006").syllabus.at(-1)), "dU40AvBURDQ");
  assert.ok(!byId("mit-6-006").syllabus.some(l => media(l) === "hkAONP0aC9w"));
  assert.ok(byId("yale-econ-252").syllabus.every(l => l.playback.sourceUrl.includes("/econ-252-11/lecture-")));
  for (const query of ["3.5", "Lesson 3.5", "제 ３.５ 강"]) {
    assert.deepEqual(find("mit-8-01sc", query), ["lesson-3-5a", "lesson-3-5b"]);
  }
  assert.deepEqual(find("mit-8-01sc", "3.5주차"), []);
  assert.deepEqual(matchingOutlineIndices([{ sourceLabel: "Lecture 24b", title: "복습" }], "24"), []);
  assert.deepEqual(find("mit-8-01sc", "3.5a"), ["lesson-3-5a"]);
  assert.deepEqual(find("mit-8-01sc", "3.5b"), ["lesson-3-5b"]);
  assert.deepEqual(find("mit-8-01sc", "28.1"), ["lesson-28-1"]);
  assert.equal(new Set(byId("mit-8-01sc").syllabus.filter(l => !l.optional).map(l => l.sourceLabel.split(".")[0])).size, 38);
});

test("review fails closed on drift, duplicate bindings, reordered rows or a changed recording", () => {
  const id = "mit-6-006", template = localOfficialOutlines[id], course = byId(id, baseline);
  for (const patch of [{ edition: "Fall 2020" }, { sourceUrl: "https://ocw.mit.edu/" },
    { lessons: 6 }, { catalogBinding: {} }, { completenessStatus: "partial" },
    { syllabus: course.syllabus.slice().reverse() }]) {
    assert.throws(() => reviewLocalCourse({ ...course, ...patch }, template), /Review the official outline/);
  }
  const revised = structuredClone(course);
  revised.syllabus[0].playback.videoId = "A1234567890";
  assert.throws(() => reviewLocalCourse(revised, template));
  for (const change of [r => r.pop(), r => r.reverse(), r => { r[10] = r[9]; },
    r => { r[23][2] = "hkAONP0aC9w"; }, r => { r[22][1] = r[21][1]; }]) {
    const draft = structuredClone(template);
    change(draft.rows);
    assert.throws(() => reviewLocalCourse(course, draft), /Review the official outline/);
  }
});

test("a new learner starts at the first required row; voluntary optional review is retained", () => {
  const c = structuredClone(byId("mit-8-701"));
  const intro = c.syllabus[0], first = c.syllabus[4], second = c.syllabus[5];
  assert.equal(getCourseResumeLesson(c, null, new Set()).id, "lecture-0-5");
  assert.equal(getCourseResumeLesson(c, "missing", new Set([first.id])).id, second.id);
  assert.equal(getCourseResumeLesson(c, intro.id, new Set()).id, intro.id);
  const progress = { lessonId: "missing", youtubePositionsByLesson: { [intro.id]: { [media(intro)]: 37 } } };
  assert.equal(getDeviceCourseResume(c, progress, new Set()).lesson.id, intro.id);
  first.availability = "temporarily-unavailable";
  assert.equal(getCourseResumeLesson(c, null, new Set()).id, first.id);
  c.syllabus.forEach(l => { l.optional = true; });
  assert.equal(getCourseResumeLesson(c, null, new Set()).id, intro.id);
});

test("the pilot needs local development and both switches; a public import stays inert", t => {
  const flags = enableComparison(t);
  const size = snapshot => byId("mit-18-06", getLocalQaCatalog(snapshot)).syllabus.length;
  assert.equal(size(), 35);
  assert.equal(size("current"), 6);
  assert.equal(getPublicPilot(), null);
  for (const key of Object.keys(flags)) {
    Object.assign(process.env, flags, { [key]: flags[key] ? "off" : "configured" });
    assert.equal(size(), 6, key);
  }
});

test("PHYS 200 follows the 24 current Yale sessions, not the 22-lecture extract or a gap at 19", () => {
  const old = byId("yale-phys-200", baseline);
  const before = structuredClone(old);
  const physics = withStudyTimes(withPhysicsStudy(old), Date.parse("2026-12-14T01:00:00Z"));
  assert.deepEqual(old, before);
  const main = getFullCourseRecordings(physics);
  assert.equal(main.length, 24);
  assert.deepEqual(main.slice(0, 6).map(l => [l.id, l.playback.videoId]), old.syllabus.map(l => [l.id, l.playback.videoId]));
  assert.deepEqual(main.map(l => l.sourceLabel), Array.from({ length: 24 }, (_, i) => "Lecture " + (i + 1)));
  assert.ok(main.every((l, i) => l.playback.sourceUrl === physics.sourceUrl + "/lecture-" + (i + 1)));
  assert.equal(main[6].playback.videoId, "KTaIPz6oC9U");
  assert.equal(main[18].playback.videoId, "BulqGSY_FlE");
  assert.equal(main[18].duration, "1:11:54");
  assert.equal(getCourseStudyFacts(physics).videoRuntimeLabel, "영상 약 28시간 45분");
  assert.equal(physics.resources.filter(r => r.resourceType === "exams").length, 2);
  const completed = new Set(old.syllabus.map(l => l.id));
  const status = summarizeCourseCompletion(physics, completed);
  assert.equal(status.completedCount, 6);
  assert.equal(status.progressPercent, 25);
  assert.equal(getDeviceCourseResume(physics, { lessonId: "lecture-6" }, completed).lesson.id, "lecture-7");
  assert.equal(getCourseResumeLesson(physics, "lecture-18", new Set(main.slice(0, 18).map(l => l.id))).id, "lecture-19");
  assert.equal(getCourseResumeLesson(physics, "lecture-3", new Set()).id, "lecture-3");
  for (const change of [
    { edition: "Fall 2007" }, { sourceUrl: "https://example.org" }, { lessons: 23 },
    { syllabus: [...old.syllabus].reverse() }, { catalogBinding: {} }, { releaseStatus: "ongoing" },
    { syllabus: old.syllabus.map(l => ({ ...l, playback: { ...l.playback, videoId: "unseen00001" } })) },
  ]) {
    const changed = { ...old, ...change };
    assert.equal(withPhysicsStudy(changed), changed);
  }
});

test("the study demo uses pinned editions only, not the paired admin comparison or the rolling rehearsal", t => {
  enableComparison(t);
  process.env.OPENBOUND_LOCAL_CATALOG_PILOT = "study";
  process.env.OPENBOUND_LOCAL_OUTLINE_REVIEW = "";
  const before = process.env.OPENBOUND_LOCAL_ROLLING_SNAPSHOT;
  t.after(() => {
    if (before === undefined) delete process.env.OPENBOUND_LOCAL_ROLLING_SNAPSHOT;
    else process.env.OPENBOUND_LOCAL_ROLLING_SNAPSHOT = before;
  });
  delete process.env.OPENBOUND_LOCAL_ROLLING_SNAPSHOT;
  const study = getLocalQaCatalog();
  assert.equal(study.comparisonBase, undefined);
  assert.equal(study.courses.length, new Set(study.courses.map(c => c.id)).size);
  assert.equal(study.courses.filter(c => c.catalogFormat === "course" || c.lectureSeriesContext === "academic-course")
    .filter(c => getFullCourseRecordings(c)).length, 12);
  assert.equal(getFullCourseRecordings(byId("mit-8-01sc", study))[0].id, "lesson-0-1");
  assert.equal(getFullCourseRecordings(byId("mit-8-701", study))[0].id, "lecture-0-5");
  assert.equal(getFullCourseRecordings(byId("mit-6-100l", study)).length, 26);
  assert.equal(getFullCourseRecordings(byId("yale-evst-255", study)).length, 24);
  assert.equal(getFullCourseRecordings(byId("yale-psyc-110", study)), null);
  assert.equal(getFullCourseRecordings(byId("yale-phys-200", study)).length, 24);
  assert.equal(byId("yale-phys-200", getLocalQaCatalog(undefined, "admin-comparison")).syllabus.length, 6);
  assert.equal(byId("mit-8-01sc", getLocalQaCatalog(undefined, "admin-comparison")).syllabus.length, 6);
  assert.equal(byId("mit-8-01sc", getLocalQaCatalog("current")).syllabus.length, 6);
  assert.equal(getPublicPilot(), null);
  for (const [key, value] of [["VERCEL", "1"], ["VERCEL_ENV", "preview"], ["NEXT_PUBLIC_SUPABASE_URL", "configured"],
    ["NODE_ENV", "production"], ["OPENBOUND_LOCAL_OUTLINE_REVIEW", "1"], ["OPENBOUND_LOCAL_ROLLING_SNAPSHOT", "previous"]]) {
    const old = process.env[key];
    process.env[key] = value;
    assert.equal(byId("mit-8-01sc", getLocalQaCatalog()).syllabus.length, 6);
    if (old === undefined) delete process.env[key];
    else process.env[key] = old;
  }
});

test("the offline operator projection uses the six-row cutoff, including Oxford, without shortening the learner copy", t => {
  enableComparison(t);
  const { comparisonBase, courses } = getLocalQaCatalog(undefined, "admin-comparison");
  assert.equal(getLocalQaCatalog().comparisonBase, undefined);
  assert.equal(byId("oxford-general-philosophy", comparisonBase).syllabus.length, 6);
  assert.equal(byId("oxford-general-philosophy", { courses }).syllabus.length, 8);
  const comparisons = [];
  for (const [id, , count, , texts] of dimensions) {
    const old = byId(id, comparisonBase), proposal = byId(id, { courses });
    const result = rehearseOutlineExpansion(old, proposal, "offline-comparison");
    assert.equal(old.syllabus.length, 6);
    assert.equal(result.courseId, id);
    assert.equal(result.changed, false);
    assert.equal(result.current.completion, "1/6 (17%)");
    assert.equal(result.current.resume, result.proposal.resume);
    assert.match(result.proposal.resume, /0:43/);
    assert.ok(result.proposal.completion.startsWith((id === "mit-8-01sc" ? "0/" : "1/") + count + " "));
    assert.equal(result.readings, texts);
    assert.equal(result.movedToOptional, id === "mit-8-01sc" ? 6 : 0);
    assert.equal(result.additionalOptions, id === "mit-8-701" ? 4 : 0);
    assert.equal(result.restricted.length, 0);
    assert.equal(rehearseOutlineExpansion(old, { ...proposal, syllabus: proposal.syllabus.toReversed() },
      "offline-comparison"), null);
    comparisons.push(result);
  }
  assert.equal(comparisons.reduce((sum, r) => sum + r.addedLinks, 0), 345);
  const ox = "oxford-general-philosophy";
  const first = byId(ox, comparisonBase);
  const swapped = structuredClone(byId(ox, { courses }));
  [swapped.syllabus[1].playback, swapped.syllabus[2].playback] =
    [swapped.syllabus[2].playback, swapped.syllabus[1].playback];
  const change = rehearseOutlineExpansion(first, swapped, "offline-comparison");
  assert.equal(change.changed, true);
  assert.match(change.proposal.resume, /위치 재확인/);
  assert.equal(rehearseOutlineExpansion({ ...first, catalogBinding: {} }, swapped, "offline-comparison"), null);
  assert.equal(getPublicPilot(undefined, "admin-comparison"), null);
});

test("old completion resumes every inserted class exactly once before 100%, including gaps before the bookmark", t => {
  enableComparison(t);
  const catalog = getLocalQaCatalog(undefined, "admin-comparison");
  for (const [id, , requiredCount] of dimensions) {
    const course = byId(id, catalog);
    const old = byId(id, catalog.comparisonBase).syllabus.map(lesson => lesson.id);
    const completed = new Set(old);
    const required = course.syllabus.filter(lesson => !lesson.optional).map(lesson => lesson.id);
    const gaps = required.filter(key => !completed.has(key));
    let selected = old.at(-1);
    const visited = [];
    for (let i = 0; i < gaps.length; i++) {
      const progress = summarizeCourseCompletion(course, completed);
      assert.equal(progress.completedCount, requiredCount - gaps.length + i, id);
      assert.ok(!progress.complete && progress.progressPercent < 100, id);
      const next = getCourseResumeLesson(course, selected, completed);
      const device = getDeviceCourseResume(course, { lessonId: selected }, completed);
      assert.equal(device.lesson.id, next.id);
      assert.ok(!next.optional && !completed.has(next.id), id);
      selected = next.id;
      completed.add(selected);
      visited.push(selected);
    }
    assert.deepEqual(visited.toSorted(), gaps.toSorted(), id);
    if (id === "mit-8-701") {
      assert.equal(visited[0], "lecture-2-2");
      assert.deepEqual(visited.slice(-5), [
        "lecture-0-7", "lecture-0-8", "lecture-0-9", "lecture-1-3", "lecture-1-5",
      ]);
    }
    assert.equal(summarizeCourseCompletion(course, completed).complete, true, id);
    assert.equal(summarizeCourseCompletion(course, completed).progressPercent, 100, id);
  }
});
