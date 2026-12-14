import assert from "node:assert/strict";
import test from "node:test";
import { createAuthSessionMonitor } from "../src/lib/auth/auth-session-monitor.ts";

test("initial session and token refresh do not interrupt the same learner", () => {
  const changes = [];
  const monitor = createAuthSessionMonitor("learner-a", (id) => changes.push(id));
  monitor.observe("learner-a");
  monitor.observe("learner-a");
  assert.deepEqual(changes, []);
});

test("other-tab sign-out and account switches invalidate every obsolete identity", () => {
  const changes = [];
  const monitor = createAuthSessionMonitor("learner-a", (id) => changes.push(id));
  monitor.observe(null);
  monitor.observe(null);
  monitor.observe("learner-b");
  monitor.observe("learner-a");
  assert.deepEqual(changes, [null, "learner-b", "learner-a"]);
});

test("late auth callbacks cannot change an unmounted account surface", () => {
  const changes = [];
  const monitor = createAuthSessionMonitor(null, (id) => changes.push(id));
  monitor.observe("learner-a");
  monitor.dispose();
  monitor.observe(null);
  assert.deepEqual(changes, ["learner-a"]);
});
