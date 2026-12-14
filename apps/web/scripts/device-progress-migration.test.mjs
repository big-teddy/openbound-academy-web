import assert from "node:assert/strict";
import test from "node:test";
import { mergeDeviceCourseProgress } from "../src/lib/learning/device-progress-migration.ts";

const lessons = ["one", "two", "three"].map((id) => ({ id }));
const local = {
  lessonId: "three",
  completedLessonIds: ["one"],
  positionSecondsByLesson: { one: 60, two: 125, three: 40 },
};
const remote = { lastLessonId: null, completedLessonIds: [], positionSecondsByLesson: {} };

function recorder(overrides = {}) {
  const calls = [];
  return {
    calls,
    operations: {
      completeLesson: async (lesson) => { calls.push(["complete", lesson.id]); },
      savePosition: async (lesson, seconds) => { calls.push(["position", lesson.id, seconds]); },
      saveLastLesson: async (lesson) => { calls.push(["last", lesson.id]); },
      retireDeviceCopy: () => { calls.push(["retire"]); return true; },
      ...overrides,
    },
  };
}

test("sign-in transfers each lesson position, then retires the device copy", async () => {
  const { calls, operations } = recorder();
  assert.equal(await mergeDeviceCourseProgress(local, remote, lessons, operations), true);
  assert.deepEqual(calls, [
    ["complete", "one"],
    ["position", "one", 60],
    ["position", "two", 125],
    ["position", "three", 40],
    ["last", "three"],
    ["retire"],
  ]);
});

test("account completion, more advanced positions and last lesson stay authoritative", async () => {
  const { calls, operations } = recorder();
  await mergeDeviceCourseProgress(local, {
    lastLessonId: "two", completedLessonIds: ["one"], positionSecondsByLesson: { two: 900 },
  }, lessons, operations);
  assert.deepEqual(calls, [["position", "three", 40], ["last", "two"], ["retire"]]);
});

test("a failed position upload preserves the device copy and retries remaining positions", async () => {
  const account = structuredClone(remote);
  const calls = [];
  let fail = true;
  let retired = false;
  const operations = {
    completeLesson: async (lesson) => account.completedLessonIds.push(lesson.id),
    savePosition: async (lesson, seconds) => {
      calls.push(lesson.id);
      if (lesson.id === "two" && fail) throw new Error("offline");
      account.positionSecondsByLesson[lesson.id] = seconds;
    },
    saveLastLesson: async (lesson) => { account.lastLessonId = lesson.id; },
    retireDeviceCopy: () => { retired = true; return true; },
  };
  await assert.rejects(mergeDeviceCourseProgress(local, account, lessons, operations), /offline/);
  assert.equal(retired, false);
  assert.equal(account.lastLessonId, null);
  fail = false;
  await mergeDeviceCourseProgress(local, account, lessons, operations);
  assert.deepEqual(calls, ["one", "two", "two", "three"]);
  assert.equal(retired, true);
  assert.deepEqual(account.positionSecondsByLesson, { one: 60, two: 125, three: 40 });
});

test("unmapped historical lessons stay on-device without partial remote mutations", async () => {
  const { calls, operations } = recorder();
  await assert.rejects(mergeDeviceCourseProgress({
    ...local, positionSecondsByLesson: { ...local.positionSecondsByLesson, retired: 500 },
  }, remote, lessons, operations), /unmapped_device_progress/);
  assert.deepEqual(calls, []);
});

test("a newly changed device copy can remain protected after successful upload", async () => {
  const { calls, operations } = recorder({ retireDeviceCopy: () => false });
  assert.equal(await mergeDeviceCourseProgress(local, remote, lessons, operations), false);
  assert.equal(calls.at(-1)[0], "last");
});

test("even zero-position unmapped historical lessons preserve the full device source", async () => {
  const { calls, operations } = recorder();
  await assert.rejects(mergeDeviceCourseProgress({
    ...local, positionSecondsByLesson: { ...local.positionSecondsByLesson, retired: 0 },
  }, remote, lessons, operations), /unmapped_device_progress/);
  assert.deepEqual(calls, []);
});
