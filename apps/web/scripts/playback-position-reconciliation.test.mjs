import assert from "node:assert/strict";
import test from "node:test";
import { reconcilePlaybackPositions } from "../src/lib/learning/playback-position-reconciliation.ts";

function reconcile(overrides = {}) {
  return reconcilePlaybackPositions({
    loaded: {}, current: {}, confirmed: {}, beforeRead: {}, inFlight: new Set(), ...overrides,
  });
}

test("a dirty observed 42 seconds survives an older remote 10 without an invented ACK", () => {
  const result = reconcile({ loaded: { one: 10 }, current: { one: 42 } });
  assert.deepEqual(result.positions, { one: 42 });
  assert.deepEqual(result.confirmed, {});
});

test("a dirty local position retains its earlier confirmation rather than becoming confirmed itself", () => {
  const result = reconcile({ loaded: { one: 10 }, current: { one: 42 }, confirmed: { one: 20 }, beforeRead: { one: 20 } });
  assert.deepEqual(result, { positions: { one: 42 }, confirmed: { one: 20 } });
});

test("an ACK at 42 after the read began at 10 protects both newer observed and confirmed values", () => {
  const result = reconcile({ loaded: { one: 10 }, current: { one: 42 }, confirmed: { one: 42 }, beforeRead: { one: 10 } });
  assert.deepEqual(result, { positions: { one: 42 }, confirmed: { one: 42 } });
});

test("clean unchanged positions accept the fresh server snapshot", () => {
  const result = reconcile({ loaded: { one: 90, two: 25 }, current: { one: 10 }, confirmed: { one: 10 }, beforeRead: { one: 10 } });
  assert.deepEqual(result, { positions: { one: 90, two: 25 }, confirmed: { one: 90, two: 25 } });
});

test("an in-flight lesson is protected even if its currently observed and confirmed clocks match", () => {
  const result = reconcile({ loaded: { one: 12 }, current: { one: 42 }, confirmed: { one: 42 }, beforeRead: { one: 42 }, inFlight: new Set(["one"]) });
  assert.deepEqual(result, { positions: { one: 42 }, confirmed: { one: 42 } });
});

test("other lessons reconcile independently while dirty or pending lessons stay untouched", () => {
  const result = reconcile({
    loaded: { one: 30, two: 10, three: 9 }, current: { one: 20, two: 42, three: 50 },
    confirmed: { one: 20, three: 50, unrelated: 88 }, beforeRead: { one: 20, three: 50, unrelated: 88 },
    inFlight: new Set(["three"]),
  });
  assert.deepEqual(result.positions, { one: 30, two: 42, three: 50 });
  assert.deepEqual(result.confirmed, { one: 30, three: 50, unrelated: 88 });
});

test("an absent remote row consistently becomes zero for a clean local lesson", () => {
  const result = reconcile({ current: { one: 42 }, confirmed: { one: 42 }, beforeRead: { one: 42 } });
  assert.deepEqual(result, { positions: { one: 0 }, confirmed: { one: 0 } });
});

for (const loaded of [{ one: 0 }, {}]) {
  test(`an old ${"one" in loaded ? "zero" : "missing row"} cannot erase an unconfirmed observation`, () => {
    const result = reconcile({ loaded, current: { one: 42 } });
    assert.deepEqual(result, { positions: { one: 42 }, confirmed: {} });
  });
}

test("a real clean zero is not mistaken for an absent current or confirmed value", () => {
  const result = reconcile({ loaded: { one: 25 }, current: { one: 0 }, confirmed: { one: 0 }, beforeRead: { one: 0 } });
  assert.deepEqual(result, { positions: { one: 25 }, confirmed: { one: 25 } });
});

test("a changed confirmation protects a lesson even when there is no local observed entry", () => {
  const result = reconcile({ loaded: { one: 10 }, confirmed: { one: 42 }, beforeRead: { one: 10 } });
  assert.deepEqual(result, { positions: {}, confirmed: { one: 42 } });
});

test("inputs and their references are never mutated or reused as result maps", () => {
  const loaded = Object.freeze({ one: 30 }), current = Object.freeze({ one: 10, two: 42 });
  const confirmed = Object.freeze({ one: 10 }), beforeRead = Object.freeze({ one: 10 }), inFlight = new Set(["two"]);
  const result = reconcilePlaybackPositions({ loaded, current, confirmed, beforeRead, inFlight });
  assert.notEqual(result.positions, current); assert.notEqual(result.confirmed, confirmed);
  result.positions.one = 999; result.confirmed.one = 999;
  assert.deepEqual(loaded, { one: 30 }); assert.deepEqual(current, { one: 10, two: 42 });
  assert.deepEqual(confirmed, { one: 10 }); assert.deepEqual(beforeRead, { one: 10 });
  assert.deepEqual([...inFlight], ["two"]);
});

test("lesson identifiers remain data keys rather than inherited object properties", () => {
  const loaded = JSON.parse('{"__proto__":25,"constructor":40}');
  const result = reconcile({ loaded });
  for (const key of ["__proto__", "constructor"]) {
    assert.equal(Object.hasOwn(result.positions, key), true);
    assert.equal(result.positions[key], loaded[key]);
    assert.equal(result.confirmed[key], loaded[key]);
  }
});
