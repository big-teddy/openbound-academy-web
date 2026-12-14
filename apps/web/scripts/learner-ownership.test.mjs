import assert from "node:assert/strict";
import test from "node:test";
import {
  LOCAL_LEARNER_OWNER_KEY,
  LOCAL_PROGRESS_KEY,
  canAccessLocalLearnerData,
  claimLocalLearnerData,
  claimLocalLearnerDataSafely,
  getLocalLearnerMigrationOutcome,
  getLocalLearnerOwnership,
} from "../src/lib/learning/local-learner-data.ts";

class MemoryStorage {
  #values = new Map();

  get length() {
    return this.#values.size;
  }

  key(index) {
    return [...this.#values.keys()][index] ?? null;
  }

  getItem(key) {
    return this.#values.get(key) ?? null;
  }

  setItem(key, value) {
    this.#values.set(key, String(value));
  }

  removeItem(key) {
    this.#values.delete(key);
  }
}

function withDeviceStorage(run) {
  const originalWindow = globalThis.window;
  const localStorage = new MemoryStorage();
  const sessionStorage = new MemoryStorage();
  localStorage.setItem(LOCAL_PROGRESS_KEY, JSON.stringify({
    course: {
      lessonId: "lesson-one",
      completedLessonIds: ["lesson-one"],
      updatedAt: "2026-09-30T00:00:00.000Z",
    },
  }));
  globalThis.window = { localStorage, sessionStorage };
  try {
    return run({ localStorage, sessionStorage });
  } finally {
    globalThis.window = originalWindow;
  }
}

const malformedMarkers = [
  "{bad-json",
  "{\"ownerId\":\"user-a\"",
  "",
  " ",
  "undefined",
  "null",
  "false",
  "[]",
  "{}",
  "{\"ownerId\":\"\"}",
];

for (const storageName of ["localStorage", "sessionStorage"]) {
  for (const rawMarker of malformedMarkers) {
    test(`${storageName} malformed owner ${JSON.stringify(rawMarker)} blocks access and reclaim`, () => {
      withDeviceStorage((storage) => {
        storage[storageName].setItem(LOCAL_LEARNER_OWNER_KEY, rawMarker);
        const originalProgress = storage.localStorage.getItem(LOCAL_PROGRESS_KEY);

        assert.deepEqual(getLocalLearnerOwnership("user-b"), { kind: "corrupt" });
        assert.equal(canAccessLocalLearnerData(null), false);
        assert.equal(canAccessLocalLearnerData("user-b"), false);
        assert.equal(claimLocalLearnerData("user-b"), "corrupt");
        assert.equal(getLocalLearnerMigrationOutcome("user-b"), "blocked");
        assert.equal(storage[storageName].getItem(LOCAL_LEARNER_OWNER_KEY), rawMarker);
        assert.equal(storage.localStorage.getItem(LOCAL_PROGRESS_KEY), originalProgress);
      });
    });
  }

  test(`${storageName} malformed owner is not rescued by a valid other-scope owner`, () => {
    withDeviceStorage((storage) => {
      const otherStorageName = storageName === "localStorage"
        ? "sessionStorage"
        : "localStorage";
      const validMarker = JSON.stringify({ ownerId: "user-a" });
      storage[storageName].setItem(LOCAL_LEARNER_OWNER_KEY, "{bad-json");
      storage[otherStorageName].setItem(LOCAL_LEARNER_OWNER_KEY, validMarker);

      assert.deepEqual(getLocalLearnerOwnership("user-a"), { kind: "corrupt" });
      assert.equal(canAccessLocalLearnerData("user-a"), false);
      assert.equal(claimLocalLearnerData("user-b"), "corrupt");
      assert.equal(storage[storageName].getItem(LOCAL_LEARNER_OWNER_KEY), "{bad-json");
      assert.equal(storage[otherStorageName].getItem(LOCAL_LEARNER_OWNER_KEY), validMarker);
    });
  });
}

test("different valid storage-scope owners remain a blocked conflict", () => {
  withDeviceStorage(({ localStorage, sessionStorage }) => {
    localStorage.setItem(LOCAL_LEARNER_OWNER_KEY, JSON.stringify({ ownerId: "user-a" }));
    sessionStorage.setItem(LOCAL_LEARNER_OWNER_KEY, JSON.stringify({ ownerId: "user-b" }));

    assert.deepEqual(getLocalLearnerOwnership("user-a"), { kind: "corrupt" });
    assert.equal(canAccessLocalLearnerData("user-a"), false);
    assert.equal(canAccessLocalLearnerData("user-b"), false);
    assert.equal(claimLocalLearnerData("user-b"), "corrupt");
  });
});

test("inaccessible storage still permits an accessible owner fallback", () => {
  withDeviceStorage(({ sessionStorage }) => {
    sessionStorage.setItem(LOCAL_PROGRESS_KEY, "{\"course\":{}}");
    sessionStorage.setItem(LOCAL_LEARNER_OWNER_KEY, JSON.stringify({ ownerId: "user-a" }));
    globalThis.window.localStorage = {
      getItem() { throw new Error("Storage denied"); },
    };

    assert.deepEqual(getLocalLearnerOwnership("user-a"), {
      kind: "owned",
      ownerId: "user-a",
      ownedByViewer: true,
    });
    assert.equal(canAccessLocalLearnerData("user-a"), true);
    assert.equal(canAccessLocalLearnerData("user-b"), false);
    assert.equal(claimLocalLearnerData("user-b"), "foreign");
  });
});

test("missing markers still permit an anonymous first-account claim", () => {
  withDeviceStorage(() => {
    assert.deepEqual(getLocalLearnerOwnership("user-a"), { kind: "unclaimed" });
    assert.equal(claimLocalLearnerData("user-a"), "claimed");
    assert.deepEqual(getLocalLearnerOwnership("user-a"), {
      kind: "owned",
      ownerId: "user-a",
      ownedByViewer: true,
    });
    assert.equal(claimLocalLearnerData("user-b"), "foreign");
  });
});

test("an owner claim waiting on a Web Lock cannot claim a later session's records", async () => {
  const originalWindow = globalThis.window;
  const navigatorDescriptor = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  const localStorage = new MemoryStorage();
  const sessionStorage = new MemoryStorage();
  let release;
  let active = true;
  globalThis.window = { localStorage, sessionStorage };
  Object.defineProperty(globalThis, "navigator", { configurable: true, value: {
    locks: { request(_name, _options, claim) {
      return new Promise((resolve) => { release = () => resolve(claim()); });
    } },
  } });
  try {
    const pending = claimLocalLearnerDataSafely("user-a", () => active);
    active = false;
    localStorage.setItem(LOCAL_PROGRESS_KEY, '{"new-session":{"lessonId":"one","completedLessonIds":[],"updatedAt":"2026-11-02T00:00:00Z"}}');
    release();
    assert.equal(await pending, "cancelled");
    assert.deepEqual(getLocalLearnerOwnership("user-b"), { kind: "unclaimed" });
    assert.equal(localStorage.getItem(LOCAL_LEARNER_OWNER_KEY), null);
    assert.equal(claimLocalLearnerData("user-b"), "claimed");
  } finally {
    globalThis.window = originalWindow;
    if (navigatorDescriptor) Object.defineProperty(globalThis, "navigator", navigatorDescriptor);
    else delete globalThis.navigator;
  }
});
