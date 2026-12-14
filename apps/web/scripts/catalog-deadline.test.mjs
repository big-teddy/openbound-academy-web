import assert from "node:assert/strict";
import test from "node:test";
import * as recovery from "../src/data/catalog-recovery.ts";

function manualTimers() {
  let serial = 0;
  const pending = new Map(), cleared = [];
  return {
    pending, cleared,
    setTimer(callback, delay) {
      const id = ++serial; pending.set(id, { callback, delay }); return id;
    },
    clearTimer(id) { cleared.push(id); pending.delete(id); },
    fire() {
      const [id, timer] = pending.entries().next().value;
      pending.delete(id); timer.callback();
    },
  };
}

test("publication deadline rejects a signal-ignoring black hole after exactly eight seconds", async () => {
  const timers = manualTimers(); let signal;
  const read = recovery.readCatalogWithDeadline((value) => {
    signal = value; return new Promise(() => {});
  }, timers);
  assert.equal(signal.aborted, false);
  assert.equal(timers.pending.size, 1);
  assert.equal([...timers.pending.values()][0].delay, 8_000);
  timers.fire();
  await assert.rejects(read, error => error instanceof recovery.CatalogUnavailableError && error.reason === "query_timeout");
  assert.equal(signal.aborted, true);
  assert.equal(timers.pending.size, 0);
  assert.equal(timers.cleared.length, 1);
});

test("late successful transport completion cannot turn a timed-out read into success", async () => {
  const timers = manualTimers(); let finish;
  const read = recovery.readCatalogWithDeadline(() => new Promise(resolve => { finish = resolve; }), timers);
  timers.fire();
  await assert.rejects(read, error => error.reason === "query_timeout");
  finish({ source: "supabase" });
  await Promise.resolve();
  await assert.rejects(read, error => error.reason === "query_timeout");
  assert.equal(timers.pending.size, 0);
});

test("normal published results preserve identity and clean up the timer without aborting", async () => {
  const timers = manualTimers(), value = { source: "supabase" }; let signal;
  const result = await recovery.readCatalogWithDeadline(async currentSignal => {
    signal = currentSignal; return value;
  }, timers);
  assert.equal(result, value); assert.equal(signal.aborted, false);
  assert.equal(timers.pending.size, 0); assert.equal(timers.cleared.length, 1);
});

test("typed provider failures and untyped/framework errors retain identity and clean up", async () => {
  for (const error of [new recovery.CatalogUnavailableError("query_failed"), new TypeError("bug"),
    Object.assign(new Error("NEXT_REDIRECT"), { digest: "NEXT_REDIRECT;replace;/;307;" })]) {
    const timers = manualTimers();
    await assert.rejects(recovery.readCatalogWithDeadline(async () => { throw error; }, timers), thrown => thrown === error);
    assert.equal(timers.pending.size, 0); assert.equal(timers.cleared.length, 1);
  }
});

test("a synchronous reader error is not relabelled and clears its deadline", async () => {
  const timers = manualTimers(), error = new TypeError("synchronous bug");
  await assert.rejects(recovery.readCatalogWithDeadline(() => { throw error; }, timers), thrown => thrown === error);
  assert.equal(timers.pending.size, 0); assert.equal(timers.cleared.length, 1);
});

test("the deadline verdict wins over an abort listener's transport rejection", async () => {
  const timers = manualTimers();
  const read = recovery.readCatalogWithDeadline(signal => new Promise((resolve, reject) => {
    signal.addEventListener("abort", () => reject(new Error("transport abort")), { once: true });
  }), timers);
  timers.fire();
  await assert.rejects(read, error => error instanceof recovery.CatalogUnavailableError && error.reason === "query_timeout");
});
