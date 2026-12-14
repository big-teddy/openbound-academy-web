import assert from "node:assert/strict";
import test from "node:test";
import {
  LOCAL_LEARNER_OWNER_KEY,
  LOCAL_PROGRESS_KEY,
  LOCAL_SAVED_COURSES_KEY,
  LOCAL_NOTES_KEY_PREFIX,
  LOCAL_NOTE_DRAFT_KEY_PREFIX,
  discardOwnedLearnerDeviceData,
  inspectAccountLearnerDeviceData,
  isCurrentOwnedLearnerDeviceSnapshot,
} from "../src/lib/learning/local-learner-data.ts";

class MemoryStorage {
  values = new Map();
  get length() { return this.values.size; }
  key(index) { return [...this.values.keys()][index] ?? null; }
  getItem(key) { return this.values.get(key) ?? null; }
  setItem(key, value) { this.values.set(key, String(value)); }
  removeItem(key) { this.values.delete(key); }
}

function withStorage(run) {
  const previous = globalThis.window;
  const storage = { localStorage: new MemoryStorage(), sessionStorage: new MemoryStorage() };
  globalThis.window = storage;
  try { return run(storage); }
  finally { globalThis.window = previous; }
}

function seedOwned(storage, ownerId = "account-a") {
  for (const target of [storage.localStorage, storage.sessionStorage]) {
    target.setItem(LOCAL_LEARNER_OWNER_KEY, JSON.stringify({ ownerId }));
  }
  storage.localStorage.setItem(LOCAL_PROGRESS_KEY, JSON.stringify({ course: { lessonId: "one" } }));
  storage.localStorage.setItem(LOCAL_SAVED_COURSES_KEY, JSON.stringify(["course"]));
  storage.localStorage.setItem(`${LOCAL_NOTES_KEY_PREFIX}course:one`, "{malformed-but-recoverable-note");
  storage.sessionStorage.setItem(`${LOCAL_NOTE_DRAFT_KEY_PREFIX}course:one`, "  Unsubmitted draft\n");
  storage.localStorage.setItem("unrelated.preference", "keep");
  storage.sessionStorage.setItem("sb-private-auth-token", "never-export");
}

test("owned backup retains exact notes and unfinished drafts from both scopes, not unrelated storage", () => {
  withStorage((storage) => {
    seedOwned(storage);
    const inspection = inspectAccountLearnerDeviceData("account-a");
    assert.equal(inspection.kind, "owned");
    assert.equal(inspection.snapshot.records.length, 4);
    assert.ok(inspection.snapshot.records.some(({ value }) => value === "{malformed-but-recoverable-note"));
    assert.ok(inspection.snapshot.records.some(({ storage: scope, value }) =>
      scope === "sessionStorage" && value === "  Unsubmitted draft\n"));
    assert.equal(JSON.stringify(inspection.snapshot).includes("never-export"), false);
    assert.equal(isCurrentOwnedLearnerDeviceSnapshot("account-a", inspection.snapshot), true);
  });
});

test("raw backup includes versioned learner records before clearing their shared owner marker", () => {
  withStorage((storage) => {
    seedOwned(storage);
    storage.localStorage.setItem("openbound.notes:v99:legacy", "raw legacy note");
    const inspection = inspectAccountLearnerDeviceData("account-a");
    assert.equal(inspection.kind, "owned");
    assert.ok(inspection.snapshot.records.some(({ key, value }) =>
      key === "openbound.notes:v99:legacy" && value === "raw legacy note"));
    assert.equal(discardOwnedLearnerDeviceData("account-a", inspection.snapshot), true);
    assert.equal(storage.localStorage.getItem("openbound.notes:v99:legacy"), null);
  });
});

test("deleting account B cannot export or clear account A's device records", () => {
  withStorage((storage) => {
    seedOwned(storage);
    const before = [...storage.localStorage.values];
    const ownSnapshot = inspectAccountLearnerDeviceData("account-a").snapshot;
    const originalGetItem = storage.localStorage.getItem.bind(storage.localStorage);
    storage.localStorage.getItem = (key) => {
      assert.equal(key, LOCAL_LEARNER_OWNER_KEY, "foreign record payload must not be read");
      return originalGetItem(key);
    };
    assert.deepEqual(inspectAccountLearnerDeviceData("account-b"), { kind: "foreign" });
    assert.equal(discardOwnedLearnerDeviceData("account-b", ownSnapshot), false);
    assert.deepEqual([...storage.localStorage.values], before);
  });
});

test("unclaimed device records are preserved, not silently assigned to the deleting account", () => {
  withStorage(({ localStorage }) => {
    localStorage.setItem(LOCAL_PROGRESS_KEY, "{\"anonymous\":{}}");
    assert.deepEqual(inspectAccountLearnerDeviceData("account-a"), { kind: "unclaimed" });
    assert.equal(discardOwnedLearnerDeviceData("account-a", null), false);
    assert.equal(localStorage.getItem(LOCAL_PROGRESS_KEY), "{\"anonymous\":{}}");
    assert.equal(localStorage.getItem(LOCAL_LEARNER_OWNER_KEY), null);
  });
});

test("matching account snapshot still clears only its learner records after server sign-out", () => {
  withStorage((storage) => {
    seedOwned(storage);
    const snapshot = inspectAccountLearnerDeviceData("account-a").snapshot;
    globalThis.window.currentSession = null;
    assert.equal(discardOwnedLearnerDeviceData("account-a", snapshot), true);
    assert.equal(storage.localStorage.getItem(LOCAL_PROGRESS_KEY), null);
    assert.equal(storage.sessionStorage.getItem(`${LOCAL_NOTE_DRAFT_KEY_PREFIX}course:one`), null);
    assert.equal(storage.localStorage.getItem(LOCAL_LEARNER_OWNER_KEY), null);
    assert.equal(storage.sessionStorage.getItem(LOCAL_LEARNER_OWNER_KEY), null);
    assert.equal(storage.localStorage.getItem("unrelated.preference"), "keep");
    assert.equal(storage.sessionStorage.getItem("sb-private-auth-token"), "never-export");
  });
});

test("account switch during deletion preserves the newly owned device scope", () => {
  withStorage((storage) => {
    seedOwned(storage);
    const snapshot = inspectAccountLearnerDeviceData("account-a").snapshot;
    for (const target of [storage.localStorage, storage.sessionStorage]) {
      target.setItem(LOCAL_LEARNER_OWNER_KEY, JSON.stringify({ ownerId: "account-b" }));
    }
    storage.localStorage.setItem(LOCAL_PROGRESS_KEY, "{\"account-b\":{}}");
    assert.equal(discardOwnedLearnerDeviceData("account-a", snapshot), false);
    assert.equal(storage.localStorage.getItem(LOCAL_PROGRESS_KEY), "{\"account-b\":{}}");
  });
});

test("an ownership change during local cleanup stops before removing the new owner's marker or draft", () => {
  withStorage((storage) => {
    seedOwned(storage);
    const snapshot = inspectAccountLearnerDeviceData("account-a").snapshot;
    const originalRemoveItem = storage.localStorage.removeItem.bind(storage.localStorage);
    let changed = false;
    storage.localStorage.removeItem = (key) => {
      originalRemoveItem(key);
      if (!changed) {
        changed = true;
        for (const target of [storage.localStorage, storage.sessionStorage]) {
          target.setItem(LOCAL_LEARNER_OWNER_KEY, JSON.stringify({ ownerId: "account-b" }));
        }
        storage.sessionStorage.setItem(`${LOCAL_NOTE_DRAFT_KEY_PREFIX}course:one`, "Account B draft");
      }
    };
    assert.equal(discardOwnedLearnerDeviceData("account-a", snapshot), false);
    assert.equal(storage.sessionStorage.getItem(`${LOCAL_NOTE_DRAFT_KEY_PREFIX}course:one`), "Account B draft");
    assert.equal(JSON.parse(storage.localStorage.getItem(LOCAL_LEARNER_OWNER_KEY)).ownerId, "account-b");
  });
});

for (const mutation of ["edit", "new-record"]) {
  test(`${mutation} after backup invalidates confirmation and preserves all device records`, () => {
    withStorage((storage) => {
      seedOwned(storage);
      const snapshot = inspectAccountLearnerDeviceData("account-a").snapshot;
      storage.sessionStorage.setItem(
        `${LOCAL_NOTE_DRAFT_KEY_PREFIX}course:${mutation === "edit" ? "one" : "two"}`,
        "New draft after backup",
      );
      assert.equal(isCurrentOwnedLearnerDeviceSnapshot("account-a", snapshot), false);
      assert.equal(discardOwnedLearnerDeviceData("account-a", snapshot), false);
      assert.notEqual(storage.localStorage.getItem(LOCAL_PROGRESS_KEY), null);
    });
  });
}

test("conflicting local/session owners cannot be exported or deleted", () => {
  withStorage((storage) => {
    seedOwned(storage);
    storage.sessionStorage.setItem(LOCAL_LEARNER_OWNER_KEY, JSON.stringify({ ownerId: "account-b" }));
    assert.deepEqual(inspectAccountLearnerDeviceData("account-a"), { kind: "corrupt" });
    assert.equal(discardOwnedLearnerDeviceData("account-a", null), false);
    assert.notEqual(storage.localStorage.getItem(LOCAL_PROGRESS_KEY), null);
  });
});

test("malformed owner marker cannot borrow ownership from the other scope", () => {
  withStorage((storage) => {
    seedOwned(storage);
    storage.sessionStorage.setItem(LOCAL_LEARNER_OWNER_KEY, "{bad-json");
    assert.deepEqual(inspectAccountLearnerDeviceData("account-a"), { kind: "corrupt" });
    assert.equal(discardOwnedLearnerDeviceData("account-a", null), false);
  });
});

test("inaccessible storage makes account backup and cleanup fail closed", () => {
  withStorage((storage) => {
    seedOwned(storage);
    const snapshot = inspectAccountLearnerDeviceData("account-a").snapshot;
    storage.sessionStorage.getItem = () => { throw new Error("Storage denied"); };
    assert.deepEqual(inspectAccountLearnerDeviceData("account-a"), { kind: "unavailable" });
    assert.equal(discardOwnedLearnerDeviceData("account-a", snapshot), false);
    assert.notEqual(storage.localStorage.getItem(LOCAL_PROGRESS_KEY), null);
  });
});

test("no storage and empty device storage do not authorize an invented snapshot", () => {
  const previous = globalThis.window;
  delete globalThis.window;
  assert.deepEqual(inspectAccountLearnerDeviceData("account-a"), { kind: "unavailable" });
  globalThis.window = previous;
  withStorage(() => {
    assert.deepEqual(inspectAccountLearnerDeviceData("account-a"), { kind: "empty" });
    assert.equal(discardOwnedLearnerDeviceData("account-a", null), false);
  });
});
