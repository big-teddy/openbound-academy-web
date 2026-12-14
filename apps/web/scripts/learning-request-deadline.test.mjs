import assert from "node:assert/strict";
import test from "node:test";
import { withLearningRequestDeadline } from "../src/lib/learning/learning-request-deadline.ts";

test("position requests abort and release a suspended/hung request after the deadline", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let signal;
  const request = withLearningRequestDeadline(value => { signal = value; return new Promise(() => {}); });
  const rejection = assert.rejects(request, /learning_request_timeout/);
  await Promise.resolve(); assert.equal(signal.aborted, false);
  t.mock.timers.tick(20_000); await rejection; assert.equal(signal.aborted, true);
});

test("successful and rejected position requests clear their deadline without later aborts", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let successSignal, failedSignal;
  assert.equal(await withLearningRequestDeadline(signal => { successSignal = signal; return Promise.resolve(42); }), 42);
  await assert.rejects(withLearningRequestDeadline(signal => { failedSignal = signal; throw new Error("offline"); }), /offline/);
  t.mock.timers.tick(30_000); assert.equal(successSignal.aborted, false); assert.equal(failedSignal.aborted, false);
});
