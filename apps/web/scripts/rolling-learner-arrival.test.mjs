import assert from "node:assert/strict";
import test from "node:test";
import { getLocalQaCatalog } from "../src/data/local-qa-catalog.ts";
import { getDeviceCourseResume } from "../src/lib/learning/learning-progress-model.ts";
import { getRollingLearnerArrival } from "../src/lib/learning/rolling-learner-arrival.ts";

const courseId = "yale-devn-1150-fall-2026";
const previous = getLocalQaCatalog("previous");
const current = getLocalQaCatalog("current");
const previousCourse = previous.courses.find((course) => course.id === courseId);
const course = current.courses.find((course) => course.id === courseId);
const newEvent = current.changeEvents.find((event) => event.eventType === "new_session" && event.courseId === courseId);
assert.ok(previousCourse && course && newEvent);
const oldIds = previousCourse.syllabus.map(({ id }) => id);
const caughtUp = new Set(oldIds);
const target = course.syllabus.at(-1);
const select = (selectedLessonId = target.id, ids = caughtUp, seconds = 0, events = current.changeEvents, source = course) =>
  getRollingLearnerArrival(source, events, selectedLessonId, ids, seconds);

test("the exact Yale previous/current fixture distinguishes a real reviewed attachment from a normal completed course", () => {
  assert.equal(previousCourse.syllabus.length, 17);
  assert.equal(course.syllabus.length, 18);
  assert.equal(target.id, "lecture-18");
  assert.equal(target.playback.videoId, "N_qno8u4K9I");
  const before = getDeviceCourseResume(previousCourse, { lessonId: oldIds.at(-1) }, caughtUp);
  const after = getDeviceCourseResume(course, { lessonId: oldIds.at(-1) }, caughtUp);
  assert.equal(select(before.lesson.id, caughtUp, 0, previous.changeEvents, previousCourse), undefined);
  assert.equal(select(target.id, caughtUp, 0, current.changeEvents, previousCourse), undefined);
  assert.equal(after.lesson, target);
  assert.deepEqual(select(after.lesson.id), { lessonId: "lecture-18", previousCompletedCount: 17, lectureNumber: 18 });
});

test("a previous gap or the unchanged older resume target does not get the caught-up label", () => {
  const sameCountButMissing = new Set([...oldIds.slice(1), "no-longer-in-syllabus"]);
  assert.equal(sameCountButMissing.size, caughtUp.size);
  const partial = new Set([oldIds[0]]);
  const resume = getDeviceCourseResume(course, { lessonId: oldIds[1], positionSecondsByLesson: { [oldIds[1]]: 12 } }, partial);
  assert.equal(resume.lesson.id, oldIds[1]);
  assert.equal(select(resume.lesson.id, partial, 12), undefined);
  assert.equal(select(resume.lesson.id), undefined);
  assert.equal(select(target.id, sameCountButMissing), undefined);
  assert.equal(select(target.id, new Set()), undefined);
});

test("a saved checkpoint on the selected new session or a later completion supersedes the label", () => {
  assert.ok(select(target.id, caughtUp, 4));
  for (const seconds of [5, 12, Infinity, NaN, -1]) assert.equal(select(target.id, caughtUp, seconds), undefined);
  assert.equal(select(target.id, new Set([...caughtUp, target.id])), undefined);
});

test("selection must have explicit source evidence from the exact local course and session", () => {
  for (const override of [
    { eventType: "major_update" }, { courseId: "different-course" }, { targetLessonId: "other-lesson" },
    { courseEditionId: 31 }, { lectureId: 9 }, { sourcePublishedAt: null }, { sourcePublishedAt: "2026" },
    { sourcePublishedAt: "2026-02-30" }, { sourcePublishedAt: "not a date" },
  ]) assert.equal(select(target.id, caughtUp, 0, [{ ...newEvent, ...override }]), undefined);
  assert.equal(select(target.id, caughtUp, 0, []), undefined);
  assert.equal(select(target.id, caughtUp, 0, [newEvent], { ...course, releaseStatus: undefined }), undefined);
  assert.equal(select(target.id, caughtUp, 0, [newEvent], {
    ...course, catalogBinding: { learningObjectId: 1, courseEditionId: 31, courseRevisionId: 3 },
  }), undefined);
  assert.ok(select(target.id, caughtUp, 0, [{ ...newEvent, occurredAt: "2026-11-23T01:00:00Z" }]));
});

test("a malformed, unavailable, optional or outbound target cannot be advertised as a newly playable required session", () => {
  for (const override of [
    { optional: true }, { availability: "temporarily-unavailable" },
    { playback: { ...target.playback, kind: "external", reason: "age-restricted" } },
    { playback: { ...target.playback, videoId: "invalid" } },
  ]) assert.equal(select(target.id, caughtUp, 0, [newEvent], {
    ...course, syllabus: [...course.syllabus.slice(0, -1), { ...target, ...override }],
  }), undefined);
  assert.equal(select(target.id, caughtUp, 0, [newEvent], { ...course, syllabus: [...course.syllabus, target] }), undefined);
  assert.equal(select(target.id, caughtUp, 0, [newEvent], { ...course, syllabus: [target] }), undefined);
});

test("the first missing adjacent verified session wins independent of event order; optional predecessors are not required", () => {
  const next = { ...target, id: "lecture-19", title: "Next", playback: { ...target.playback, videoId: "tsMrUdynbQQ" } };
  const nextEvent = { ...newEvent, id: "qa-next-verified-session", targetLessonId: next.id, sourcePublishedAt: "2026-11-19T15:00:00Z" };
  const withNext = { ...course, syllabus: [{ ...course.syllabus[0], optional: true }, ...course.syllabus.slice(1), next] };
  const priorRequired = new Set(oldIds.slice(1));
  assert.deepEqual(select(target.id, priorRequired, 0, [nextEvent, newEvent], withNext), {
    lessonId: "lecture-18", previousCompletedCount: 16, lectureNumber: 18,
  });
  assert.equal(select(next.id, priorRequired, 0, [nextEvent, newEvent], withNext), undefined);
  assert.deepEqual(select(next.id, new Set([...priorRequired, target.id]), 0, [nextEvent, newEvent], withNext), {
    lessonId: "lecture-19", previousCompletedCount: 17, lectureNumber: 19,
  });
});
