import assert from "node:assert/strict";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";
import { readFileSync } from "node:fs";

const source = readFileSync(new URL("../src/lib/learning/local-progress.ts", import.meta.url), "utf8");
const handler = source.slice(source.indexOf("export function setLocalLessonCompletion"), source.indexOf("export function writeCoursePlaybackPosition"));
function harness({ changed = true, failures = 1 } = {}) {
  let read = 0, writes = 0;
  const stored = [];
  const context = { exports: {}, window: {},
    readWritableProgress() {
      read++;
      const revision = changed ? Math.min(read, 4) : 1;
      return { snapshot: { revision }, progress: {
        course: { lessonId: "one", completedLessonIds: revision > 1 ? ["one"] : [], positionSecondsByLesson: { one: 44 } },
        other: { lessonId: "two", completedLessonIds: ["two"], updatedAt: "existing" },
      } };
    },
    replaceLearnerDeviceSnapshot(snapshot, raw) { writes++; stored.push(JSON.parse(raw)); return writes > failures; },
    transitionLocalSavedCourseToProgress() {}, claimLocalLearnerData() {},
  };
  vm.runInNewContext(ts.transpileModule(handler, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } }).outputText, context);
  return { run: () => context.exports.setLocalLessonCompletion("course", "mine", true), stored, writes: () => writes };
}
test("completion retries a changed cross-tab snapshot while preserving both courses' newer data", () => {
  const h = harness(); const result = h.run();
  assert.deepEqual([...result.completedLessonIds], ["one", "mine"]);
  assert.deepEqual(h.stored.at(-1).other.completedLessonIds, ["two"]);
  assert.equal(h.stored.at(-1).course.positionSecondsByLesson.one, 44);
  assert.equal(h.writes(), 2);
});
test("unchanged rejected storage is not retried or falsely reported as saved", () => {
  const h = harness({ changed: false, failures: 10 });
  assert.equal(h.run(), null); assert.equal(h.writes(), 1);
});
test("continuously changing snapshots have a strict three-attempt bound", () => {
  const h = harness({ failures: 10 });
  assert.equal(h.run(), null); assert.equal(h.writes(), 3);
});
