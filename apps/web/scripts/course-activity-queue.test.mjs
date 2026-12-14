import assert from "node:assert/strict";
import test from "node:test";
import { createCourseActivityQueue, queueCourseActivity } from "../src/lib/learning/course-activity-queue.ts";

function deferred() {
  let resolve, reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

test("a delayed B write completes before C starts, leaving the latest selection authoritative", async () => {
  const queue = createCourseActivityQueue(), b = deferred(), c = deferred(), calls = [];
  let lastLesson;
  const first = queue.enqueue("viewer-a/course-one", async () => {
    calls.push("B:start"); await b.promise; lastLesson = "B"; calls.push("B:done");
  });
  const latest = queue.enqueue("viewer-a/course-one", async () => {
    calls.push("C:start"); await c.promise; lastLesson = "C"; calls.push("C:done");
  });
  assert.deepEqual(calls, ["B:start"]);
  assert.equal(queue.pendingKeyCount, 1);
  b.resolve(); await first;
  assert.deepEqual(calls, ["B:start", "B:done", "C:start"]);
  c.resolve(); await latest;
  assert.equal(lastLesson, "C"); assert.equal(queue.pendingKeyCount, 0);
});

test("B-C-D coalesces queued C into D and settles both queued callers with D", async () => {
  const queue = createCourseActivityQueue(), b = deferred(), d = deferred(), calls = [];
  const first = queue.enqueue("a/course", async () => { calls.push("B"); await b.promise; });
  let cSettled = false, dSettled = false;
  const skipped = queue.enqueue("a/course", async () => { calls.push("C"); }).then(() => { cSettled = true; });
  const latest = queue.enqueue("a/course", async () => { calls.push("D"); await d.promise; }).then(() => { dSettled = true; });
  b.resolve(); await first;
  assert.deepEqual(calls, ["B", "D"]);
  assert.equal(cSettled, false); assert.equal(dSettled, false);
  d.resolve(); await Promise.all([skipped, latest]);
  assert.equal(cSettled, true); assert.equal(dSettled, true);
  assert.equal(queue.pendingKeyCount, 0);
});

test("an active rejection is delivered to its caller but never prevents the latest write", async () => {
  const queue = createCourseActivityQueue(), b = deferred(), calls = [], failure = new Error("B failed");
  const first = queue.enqueue("a/course", async () => { calls.push("B"); await b.promise; });
  const rejected = assert.rejects(first, error => error === failure);
  const latest = queue.enqueue("a/course", async () => { calls.push("C"); });
  b.reject(failure); await Promise.all([rejected, latest]);
  assert.deepEqual(calls, ["B", "C"]);
  assert.equal(queue.pendingKeyCount, 0);
});

test("a failed coalesced latest write rejects all queued callers and leaves no stranded entry", async () => {
  const queue = createCourseActivityQueue(), b = deferred(), failure = new Error("latest failed"), calls = [];
  const first = queue.enqueue("a/course", async () => { calls.push("B"); await b.promise; });
  const skipped = queue.enqueue("a/course", async () => { calls.push("C"); });
  const latest = queue.enqueue("a/course", async () => { calls.push("D"); throw failure; });
  // Observe every returned rejection before releasing the active request.
  const results = Promise.allSettled([first, skipped, latest]);
  b.resolve();
  const settled = await results;
  assert.equal(settled[0].status, "fulfilled");
  for (const item of settled.slice(1)) { assert.equal(item.status, "rejected"); assert.equal(item.reason, failure); }
  assert.deepEqual(calls, ["B", "D"]); assert.equal(queue.pendingKeyCount, 0);
  await queue.enqueue("a/course", async () => { calls.push("E"); });
  assert.deepEqual(calls, ["B", "D", "E"]);
});

test("different learner/course keys progress independently", async () => {
  const queue = createCourseActivityQueue(), a = deferred(), calls = [];
  const pending = queue.enqueue("a/course-one", async () => { calls.push("a/one"); await a.promise; });
  await Promise.all([
    queue.enqueue("b/course-one", async () => { calls.push("b/one"); }),
    queue.enqueue("a/course-two", async () => { calls.push("a/two"); }),
  ]);
  assert.deepEqual(calls, ["a/one", "b/one", "a/two"]);
  assert.equal(queue.pendingKeyCount, 1);
  a.resolve(); await pending; assert.equal(queue.pendingKeyCount, 0);
});

test("a write can synchronously enqueue a later intent without losing or prematurely deleting the entry", async () => {
  const queue = createCourseActivityQueue(), calls = [];
  let reentrant;
  const first = queue.enqueue("a/course", async () => {
    calls.push("B");
    reentrant = queue.enqueue("a/course", async () => { calls.push("C"); });
  });
  await first; await reentrant;
  assert.deepEqual(calls, ["B", "C"]); assert.equal(queue.pendingKeyCount, 0);
});

test("a caller continuation can enqueue fresh work after idle cleanup", async () => {
  const queue = createCourseActivityQueue(), calls = [];
  await queue.enqueue("a/course", async () => { calls.push("B"); }).then(() => {
    assert.equal(queue.pendingKeyCount, 0);
    return queue.enqueue("a/course", async () => { calls.push("C"); });
  });
  assert.deepEqual(calls, ["B", "C"]); assert.equal(queue.pendingKeyCount, 0);
});

test("synchronous writer throws reject its caller and still clean the entry", async () => {
  const queue = createCourseActivityQueue(), failure = new Error("synchronous failure");
  await assert.rejects(queue.enqueue("a/course", () => { throw failure; }), error => error === failure);
  assert.equal(queue.pendingKeyCount, 0);
  await queue.enqueue("a/course", async () => {});
  assert.equal(queue.pendingKeyCount, 0);
});

test("the public browser entry serializes only within the browser runtime", async () => {
  const previous = globalThis.window;
  globalThis.window = {};
  const firstWrite = deferred(), calls = [];
  try {
    const first = queueCourseActivity("browser-a/course", async () => { calls.push("B"); await firstWrite.promise; });
    const latest = queueCourseActivity("browser-a/course", async () => { calls.push("C"); });
    assert.deepEqual(calls, ["B"]);
    firstWrite.resolve(); await Promise.all([first, latest]);
    assert.deepEqual(calls, ["B", "C"]);
  } finally { globalThis.window = previous; }
});

test("server calls run directly and never join the browser singleton", async () => {
  const previous = globalThis.window;
  globalThis.window = {};
  const browser = deferred(), server = deferred(), calls = [];
  let first, serverFirst;
  try {
    first = queueCourseActivity("same-key", async () => { calls.push("browser"); await browser.promise; });
    delete globalThis.window;
    serverFirst = queueCourseActivity("same-key", async () => { calls.push("server-B"); await server.promise; });
    await queueCourseActivity("same-key", async () => { calls.push("server-C"); });
    assert.deepEqual(calls, ["browser", "server-B", "server-C"]);
    server.resolve(); browser.resolve(); await Promise.all([first, serverFirst]);
  } finally {
    server.resolve(); browser.resolve();
    await Promise.allSettled([first, serverFirst].filter(Boolean));
    globalThis.window = previous;
  }
});
