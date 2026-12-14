import assert from "node:assert/strict";
import test from "node:test";
import { createMagicLinkRequestGate } from "../src/lib/auth/magic-link-request-gate.ts";

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((accept, fail) => {
    resolve = accept;
    reject = fail;
  });
  return { promise, resolve, reject };
}

test("closing and reopening a sheet does not admit a second pending email request", async () => {
  const gate = createMagicLinkRequestGate();
  const response = deferred();
  let requests = 0;
  const results = [];
  let settled = 0;
  const callbacks = {
    onSuccess: (result) => results.push(result),
    onError: assert.fail,
    onSettled: () => settled += 1,
  };
  const first = gate.run(() => {
    requests += 1;
    return response.promise;
  }, callbacks);
  assert.equal(gate.pending, true);
  assert.equal(await gate.run(async () => {
    requests += 1;
    return "duplicate";
  }, callbacks), false);
  assert.equal(requests, 1);
  response.resolve("sent");
  assert.equal(await first, true);
  assert.equal(gate.pending, false);
  assert.deepEqual(results, ["sent"]);
  assert.equal(settled, 1);
});

test("a thrown request reports failure and releases the gate for a retry", async () => {
  const gate = createMagicLinkRequestGate();
  const failure = new Error("network disconnected");
  const errors = [];
  const results = [];
  let settled = 0;
  const callbacks = {
    onSuccess: (result) => results.push(result),
    onError: (error) => errors.push(error),
    onSettled: () => settled += 1,
  };
  await gate.run(async () => { throw failure; }, callbacks);
  assert.equal(gate.pending, false);
  assert.deepEqual(errors, [failure]);
  await gate.run(async () => "retried", callbacks);
  assert.deepEqual(results, ["retried"]);
  assert.equal(settled, 2);
});

test("an account change suppresses a late success without unlocking the live request early", async () => {
  const gate = createMagicLinkRequestGate();
  const response = deferred();
  let results = 0;
  let settled = 0;
  const first = gate.run(() => response.promise, {
    onSuccess: () => results += 1,
    onError: assert.fail,
    onSettled: () => settled += 1,
  });
  gate.invalidate();
  assert.equal(gate.pending, true);
  response.resolve("old guest request");
  await first;
  assert.equal(results, 0);
  assert.equal(settled, 1);
  assert.equal(gate.pending, false);
});

test("a disposed sheet suppresses a late failure as well as a late success", async () => {
  const gate = createMagicLinkRequestGate();
  const response = deferred();
  let settled = 0;
  const first = gate.run(() => response.promise, {
    onSuccess: assert.fail,
    onError: assert.fail,
    onSettled: () => settled += 1,
  });
  gate.invalidate();
  response.reject(new Error("late timeout"));
  await first;
  assert.equal(settled, 1);
  assert.equal(gate.pending, false);
});
