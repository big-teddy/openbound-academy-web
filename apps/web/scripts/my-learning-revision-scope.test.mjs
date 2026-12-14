import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";
import * as learningProgressModel from "../src/lib/learning/learning-progress-model.ts";
import * as rollingLearnerArrival from "../src/lib/learning/rolling-learner-arrival.ts";
import * as notePages from "../src/lib/learning/note-read-pages.ts";

const USER_ID = "revision-scope-learner";
const CURRENT_REVISION = 102;
const PREVIOUS_REVISION = 101;
const compiled = ts.transpileModule(readFileSync(new URL(
  "../src/lib/learning/use-my-learning.ts", import.meta.url,
), "utf8"), {
  compilerOptions: {
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.CommonJS,
  },
}).outputText;

const course = {
  id: "revision-course",
  catalogBinding: {
    learningObjectId: 1,
    courseEditionId: 10,
    courseRevisionId: CURRENT_REVISION,
  },
  syllabus: [11, 12].map((lectureId) => ({
    id: `lesson-${lectureId}`,
    title: `Lesson ${lectureId}`,
    catalogBinding: { lectureId },
  })),
};

function enrollment(revisionId, overrides = {}) {
  return {
    user_id: USER_ID,
    course_edition_id: 10,
    course_revision_id: revisionId,
    status: "in_progress",
    completed_at: null,
    last_lecture_id: 11,
    last_activity_at: "2026-10-27T01:00:00Z",
    ...overrides,
  };
}

function progress(revisionId, overrides = {}) {
  return {
    user_id: USER_ID,
    course_edition_id: 10,
    course_revision_id: revisionId,
    lecture_id: 11,
    position_seconds: 42,
    completion_status: "in_progress",
    completed_at: null,
    last_played_at: "2026-10-27T01:00:00Z",
    ...overrides,
  };
}

// Run the actual hook with an in-memory client. Strict column projection
// catches a missing revision field as well as a missing query-side scope.
function sameDependencies(previous, next) {
  return Boolean(previous && next && previous.length === next.length
    && previous.every((value, index) => Object.is(value, next[index])));
}

function createHarness({ rows = {}, ignoreRevisionFilters = false, courses = [course], deleteResponse, upsertResponse, device = {} } = {}) {
  const values = [];
  const refs = [];
  const memos = [];
  const effects = [];
  const layoutEffects = [];
  const mountedLayout = [];
  const calls = [];
  const deferredSavedReads = [];
  const deferredProgressReads = [];
  let hookIndex = 0;
  let refIndex = 0;
  let memoIndex = 0;
  let failReads = false;
  let cleanupPassive;
  let unmounted = false;
  let updatesAfterUnmount = 0;
  const loadedModule = { exports: {} };
  const client = {
    from(table) {
      const request = { table, columns: [], filters: [] };
      const query = {
        delete() { request.method = "DELETE"; return query; },
        upsert(payload) { request.method = "UPSERT"; request.payload = structuredClone(payload); return query; },
        select(columns) {
          request.columns = columns.split(",").map((value) => value.trim());
          return query;
        },
        eq(column, value) { request.filters.push(["eq", column, value]); return query; },
        gt(column, value) { request.filters.push(["gt", column, value]); return query; },
        order(column, { ascending }) { assert.equal(column, "id"); assert.ok(ascending); return query; },
        limit(size) { request.limit = size; return query; },
        is(column, value) { request.filters.push(["eq", column, value]); return query; },
        in(column, value) { request.filters.push(["in", column, [...value]]); return query; },
        then(resolve, reject) {
          calls.push(structuredClone(request));
          if (request.method === "DELETE") return Promise.resolve().then(() => deleteResponse(request)).then(resolve, reject);
          if (request.method === "UPSERT") return Promise.resolve().then(() => upsertResponse(request)).then(resolve, reject);
          if (failReads) return Promise.resolve({ data: null, error: { code: "network_unavailable" } }).then(resolve, reject);
          const source = (rows[table] ?? []).map((row, i) => table === "notes" ? { id: i + 1, ...row } : row);
          const matching = source.filter((row) => request.filters.every(
            ([operator, column, value]) => {
              if (ignoreRevisionFilters && column === "course_revision_id") return true;
              if (operator === "gt") return row[column] > value;
              return operator === "in"
                ? value.includes(row[column])
                : (row[column] ?? null) === value;
            },
          ));
          const data = matching.slice(0, request.limit ?? matching.length).map((row) => Object.fromEntries(
            request.columns.map((column) => [column, row[column]]),
          ));
          const deferred = table === "saved_learning_objects" ? deferredSavedReads.shift()
            : table === "lecture_progress" ? deferredProgressReads.shift() : undefined;
          if (deferred) {
            const captured = structuredClone(data);
            deferred.started.resolve(captured);
            return deferred.release.promise.then(() => ({ data: captured, error: null })).then(resolve, reject);
          }
          return Promise.resolve({ data, error: null }).then(resolve, reject);
        },
      };
      return query;
    },
  };

  vm.runInNewContext(compiled, {
    module: loadedModule,
    exports: loadedModule.exports,
    require(name) {
      if (name === "react") return {
        useRef: current => (refs[refIndex++] ??= { current }),
        useState(initial) {
          const index = hookIndex++;
          if (!Object.hasOwn(values, index)) values[index] = initial;
          return [values[index], (value) => {
            if (unmounted) { updatesAfterUnmount += 1; return; }
            values[index] = typeof value === "function" ? value(values[index]) : value;
          }];
        },
        useEffect(effect) { effects.push(effect); },
        useLayoutEffect(effect, deps) { layoutEffects.push({ effect, deps }); },
        useMemo(callback, deps) {
          const index = memoIndex++;
          if (!sameDependencies(memos[index]?.deps, deps)) memos[index] = { deps, value: callback() };
          return memos[index].value;
        },
        useCallback(callback) { return callback; },
      };
      if (name === "@/lib/supabase/client") return { createClient: () => client };
      if (name === "./note-read-pages") return notePages;
      if (name === "@/lib/learning/device-learning-events") return { subscribeToDeviceLearningChanges: () => () => {} };
      if (name === "@/lib/auth/learning-resume") return { subscribeToLearningSessionResume: () => () => {} };
      if (name === "@/lib/learning/learning-progress-model") return learningProgressModel;
      if (name === "@/lib/learning/rolling-learner-arrival") return rollingLearnerArrival;
      if (name === "@/lib/learning/local-progress") return { readLearningProgress: device.readProgress ?? (() => ({})) };
      if (name === "@/lib/learning/local-learner-data") return { canAccessLocalLearnerData: () => true, getLocalLearnerOwnership: device.getOwnership ?? (() => ({ kind: "empty" })) };
      if (name === "@/lib/learning/local-notes") return { readLocalNotes: device.readNotes ?? (() => []) };
      if (name === "@/lib/learning/remote-learning") return {
        migrateLocalCourseProgress: async () => undefined,
        migrateLocalNotes: async () => undefined,
      };
      if (name === "@/lib/learning/use-saved-courses") return {
        migrateLocalSavedCourses: async () => undefined,
        readLocalSavedCourses: () => new Set(),
        writeLocalSavedCourses: () => true,
      };
      throw new Error(`Unexpected module: ${name}`);
    },
  });
  const render = (nextCourses = courses, source, viewerId = USER_ID) => {
    hookIndex = 0;
    refIndex = 0;
    memoIndex = 0;
    effects.length = 0;
    layoutEffects.length = 0;
    const state = loadedModule.exports.useMyLearning(viewerId, nextCourses, source);
    layoutEffects.forEach(({ effect, deps }, index) => {
      if (sameDependencies(mountedLayout[index]?.deps, deps)) return;
      mountedLayout[index]?.cleanup?.();
      mountedLayout[index] = { deps, cleanup: effect() };
    });
    return state;
  };
  render();
  const beginLoad = () => {
    cleanupPassive?.();
    const cleanups = effects.map((effect) => effect()).filter(Boolean);
    cleanupPassive = () => cleanups.forEach((cleanup) => cleanup());
  };
  return {
    calls,
    render,
    beginLoad,
    snapshot() { return values[0]; },
    get updatesAfterUnmount() { return updatesAfterUnmount; },
    unmount() { mountedLayout.forEach(({ cleanup }) => cleanup?.()); cleanupPassive?.(); unmounted = true; },
    failReads() { failReads = true; },
    deferSavedRead() {
      const started = deferredResponse(), release = deferredResponse();
      deferredSavedReads.push({ started, release });
      return { started: started.promise, release: () => release.resolve() };
    },
    deferProgressRead() {
      const started = deferredResponse(), release = deferredResponse();
      deferredProgressReads.push({ started, release });
      return { started: started.promise, release: () => release.resolve() };
    },
    async settle() { await new Promise(setImmediate); },
    async load(expectedStatus = "ready") {
      beginLoad();
      await new Promise(setImmediate);
      assert.equal(values[1], expectedStatus);
      return values[0];
    },
  };
}

function savedRow(userId = USER_ID, id = 1) {
  return { user_id: userId, learning_object_id: id, saved_at: "2026-10-27T01:00:00Z" };
}

function deferredResponse() {
  let resolve;
  const promise = new Promise((done) => { resolve = done; });
  return { promise, resolve };
}

test("a failed saved removal and failed reconciliation keep the last verified card", async () => {
  const h = createHarness({ rows: {
    saved_learning_objects: [savedRow()],
  }, deleteResponse: () => ({ data: null, error: { code: "network_unavailable" } }) });
  const { saved: [item] } = await h.load();
  assert.ok(item);
  const removal = h.render().removeSaved(item);
  assert.equal(await removal, false);
  h.failReads();
  const reconciled = await h.load("degraded");
  assert.equal(reconciled.saved[0]?.course.id, item.course.id);
  assert.equal(h.calls.filter((call) => call.method === "DELETE").length, 1);
});

test("a pending saved removal retains both cards, rejects a duplicate action, and removes only the acknowledged row", async () => {
  const secondCourse = { ...course, id: "second-saved", catalogBinding: { ...course.catalogBinding, learningObjectId: 2 } };
  const response = deferredResponse();
  const h = createHarness({ courses: [course, secondCourse], rows: {
    saved_learning_objects: [savedRow(), savedRow(USER_ID, 2)],
  }, deleteResponse: () => response.promise });
  const { saved: [item] } = await h.load();
  const operation = h.render().removeSaved(item);
  const pending = h.render();
  assert.equal(pending.snapshot.saved.length, 2);
  assert.deepEqual([...pending.removingSavedIds], [item.course.id]);
  assert.equal(await pending.removeSaved(item), null);
  response.resolve({ data: [{ learning_object_id: 1 }], error: null });
  assert.equal(await operation, true);
  assert.deepEqual([...h.render().snapshot.saved].map((saved) => saved.course.id), [secondCourse.id]);
  assert.equal(h.render().removingSavedIds.size, 0);
  assert.deepEqual(h.calls.filter((call) => call.method === "DELETE"), [{
    table: "saved_learning_objects", method: "DELETE", columns: ["learning_object_id"],
    filters: [["eq", "user_id", USER_ID], ["eq", "learning_object_id", 1]],
  }]);
});

test("an empty acknowledgement or transport rejection is unconfirmed and does not consume a manual retry", async () => {
  let attempt = 0;
  const h = createHarness({ rows: { saved_learning_objects: [savedRow()] }, deleteResponse: () => {
    if (attempt++ === 0) return { data: [], error: null };
    if (attempt === 2) throw new Error("transport disconnected");
    return { data: [{ learning_object_id: 1 }], error: null };
  } });
  const { saved: [item] } = await h.load();
  for (const expected of [false, false]) {
    assert.equal(await h.render().removeSaved(item), expected);
    assert.equal(h.render().snapshot.saved.length, 1);
    assert.equal(h.render().removingSavedIds.size, 0);
  }
  assert.equal(await h.render().removeSaved(item), true);
  assert.equal(h.render().snapshot.saved.length, 0);
  assert.equal(attempt, 3);
});

test("a late acknowledgement cannot remove a different account's saved card or report success after unmount", async () => {
  const otherViewer = "second-learner";
  for (const disconnect of ["switch", "unmount"]) {
    const response = deferredResponse();
    const h = createHarness({ rows: { saved_learning_objects: [savedRow(), savedRow(otherViewer)] },
      deleteResponse: () => response.promise });
    const { saved: [item] } = await h.load();
    const operation = h.render().removeSaved(item);
    if (disconnect === "switch") {
      h.render([course], "supabase", otherViewer);
      assert.equal((await h.load()).saved.length, 1);
    } else h.unmount();
    response.resolve({ data: [{ learning_object_id: 1 }], error: null });
    assert.equal(await operation, null, disconnect);
    if (disconnect === "switch") assert.equal(h.render([course], "supabase", otherViewer).snapshot.saved.length, 1);
    assert.equal(h.calls.find((call) => call.method === "DELETE").filters[0][2], USER_ID);
  }
});

const secondSavedCourse = { ...course, id: "second-saved-course", catalogBinding: { ...course.catalogBinding, learningObjectId: 2 } };
const thirdSavedCourse = { ...course, id: "third-saved-course", catalogBinding: { ...course.catalogBinding, learningObjectId: 3 } };
const savedIds = (snapshot) => Array.from(snapshot.saved, (item) => item.course.id).sort();
const savedItem = (snapshot, candidate = course) => snapshot.saved.find((item) => item.course.id === candidate.id);

test("a saved read started before confirmed removal cannot resurrect that course or discard unrelated rows", async () => {
  const rows = { saved_learning_objects: [savedRow(), savedRow(USER_ID, 3)] };
  const h = createHarness({ courses: [course, secondSavedCourse, thirdSavedCourse], rows, deleteResponse() {
    rows.saved_learning_objects = rows.saved_learning_objects.filter((row) => row.learning_object_id !== 1);
    return { data: [{ learning_object_id: 1 }], error: null };
  } });
  const item = savedItem(await h.load());
  rows.saved_learning_objects.push(savedRow(USER_ID, 2));
  const stale = h.deferSavedRead();
  h.beginLoad();
  assert.deepEqual((await stale.started).map((row) => row.learning_object_id), [1, 3, 2]);
  assert.equal(await h.render().removeSaved(item), true);
  assert.deepEqual(savedIds(h.snapshot()), [thirdSavedCourse.id]);
  stale.release(); await h.settle();
  assert.deepEqual(savedIds(h.snapshot()), [secondSavedCourse.id, thirdSavedCourse.id]);
  rows.saved_learning_objects.push(savedRow());
  assert.deepEqual(savedIds(await h.load()), [course.id, secondSavedCourse.id, thirdSavedCourse.id].sort(),
    "a new authoritative read may report a later save; the deletion is not a permanent exclusion");
});

test("an unconfirmed removal does not hide a still-saved row from an older read or consume a retry", async () => {
  const rows = { saved_learning_objects: [savedRow()] };
  let requests = 0;
  const h = createHarness({ courses: [course, secondSavedCourse], rows, deleteResponse() {
    if (++requests === 1) return { data: [], error: null };
    return { data: [{ learning_object_id: 1 }], error: null };
  } });
  const item = savedItem(await h.load());
  rows.saved_learning_objects.push(savedRow(USER_ID, 2));
  const delayed = h.deferSavedRead(); h.beginLoad(); await delayed.started;
  assert.equal(await h.render().removeSaved(item), false);
  assert.ok(savedItem(h.snapshot()));
  delayed.release(); await h.settle();
  assert.ok(savedItem(h.snapshot()), "unconfirmed removal creates no exclusion");
  assert.equal(await h.render().removeSaved(item), true);
  assert.deepEqual(savedIds(h.snapshot()), [secondSavedCourse.id]);
  assert.equal(requests, 2);
});

test("out-of-order confirmed removals shield only their own rows while a stale read settles", async () => {
  const firstDelete = deferredResponse(), secondDelete = deferredResponse();
  const h = createHarness({ courses: [course, secondSavedCourse, thirdSavedCourse], rows: {
    saved_learning_objects: [savedRow(), savedRow(USER_ID, 2), savedRow(USER_ID, 3)],
  }, deleteResponse(request) {
    return (request.filters.find(([, column]) => column === "learning_object_id")[2] === 1 ? firstDelete : secondDelete).promise;
  } });
  const initial = await h.load();
  const delayed = h.deferSavedRead(); h.beginLoad(); await delayed.started;
  const one = h.render().removeSaved(savedItem(initial));
  const two = h.render().removeSaved(savedItem(initial, secondSavedCourse));
  secondDelete.resolve({ data: [{ learning_object_id: 2 }], error: null });
  assert.equal(await two, true);
  delayed.release(); await h.settle();
  assert.deepEqual(savedIds(h.snapshot()), [course.id, thirdSavedCourse.id], "pending first row survives, acknowledged second does not");
  firstDelete.resolve({ data: [{ learning_object_id: 1 }], error: null });
  assert.equal(await one, true);
  assert.deepEqual(savedIds(h.snapshot()), [thirdSavedCourse.id]);
});

test("a same-account catalog refresh keeps a pending removal tied to the saved object", async () => {
  const acknowledgement = deferredResponse();
  const renamed = { ...course, id: "updated-course-route" };
  const h = createHarness({ courses: [course, secondSavedCourse], rows: {
    saved_learning_objects: [savedRow(), savedRow(USER_ID, 2)],
  }, deleteResponse: () => acknowledgement.promise });
  const item = savedItem(await h.load());
  const removal = h.render().removeSaved(item);
  h.render([renamed, secondSavedCourse], "supabase", USER_ID);
  assert.deepEqual(savedIds(await h.load()), [renamed.id, secondSavedCourse.id].sort());
  acknowledgement.resolve({ data: [{ learning_object_id: 1 }], error: null });
  assert.equal(await removal, true);
  assert.deepEqual(savedIds(h.snapshot()), [secondSavedCourse.id]);
});

test("confirmed Undo survives a saved read captured while the bookmark was removed", async () => {
  const rows = { saved_learning_objects: [savedRow(), savedRow(USER_ID, 2)] };
  const h = createHarness({ courses: [course, secondSavedCourse], rows, deleteResponse() {
    rows.saved_learning_objects.shift();
    return { data: [{ learning_object_id: 1 }], error: null };
  }, upsertResponse(request) {
    assert.equal(request.payload.user_id, USER_ID);
    assert.equal(request.payload.learning_object_id, 1);
    rows.saved_learning_objects.push(savedRow());
    return { error: null };
  } });
  const item = savedItem(await h.load());
  assert.equal(await h.render().removeSaved(item), true);
  const delayed = h.deferSavedRead(); h.beginLoad();
  assert.deepEqual((await delayed.started).map((row) => row.learning_object_id), [2]);
  assert.equal(await h.render().restoreSaved(item), true);
  assert.deepEqual(savedIds(h.snapshot()), [course.id, secondSavedCourse.id]);
  delayed.release(); await h.settle();
  assert.deepEqual(savedIds(h.snapshot()), [course.id, secondSavedCourse.id]);
});

test("a saved read that settles before Undo acknowledgement retains the optimistic restored row", async () => {
  const rows = { saved_learning_objects: [savedRow(), savedRow(USER_ID, 2)] };
  const acknowledgement = deferredResponse();
  const h = createHarness({ courses: [course, secondSavedCourse], rows, deleteResponse() {
    rows.saved_learning_objects.shift();
    return { data: [{ learning_object_id: 1 }], error: null };
  }, upsertResponse: () => acknowledgement.promise });
  const item = savedItem(await h.load());
  assert.equal(await h.render().removeSaved(item), true);
  const delayed = h.deferSavedRead(); h.beginLoad(); await delayed.started;
  const restore = h.render().restoreSaved(item);
  assert.deepEqual(savedIds(h.snapshot()), [course.id, secondSavedCourse.id]);
  delayed.release(); await h.settle();
  const visibleBeforeAcknowledgement = savedIds(h.snapshot());
  acknowledgement.resolve({ error: null });
  assert.equal(await restore, true);
  assert.deepEqual(visibleBeforeAcknowledgement, [course.id, secondSavedCourse.id]);
  assert.deepEqual(savedIds(h.snapshot()), [course.id, secondSavedCourse.id]);
});

test("failed Undo cannot erase a confirmed removal from an overlapping stale read", async () => {
  const rows = { saved_learning_objects: [savedRow(), savedRow(USER_ID, 2)] };
  const h = createHarness({ courses: [course, secondSavedCourse], rows, deleteResponse() {
    rows.saved_learning_objects.shift();
    return { data: [{ learning_object_id: 1 }], error: null };
  }, upsertResponse: () => ({ error: { code: "connection_lost" } }) });
  const item = savedItem(await h.load());
  const delayed = h.deferSavedRead(); h.beginLoad(); await delayed.started;
  assert.equal(await h.render().removeSaved(item), true);
  assert.equal(await h.render().restoreSaved(item), false);
  delayed.release(); await h.settle();
  assert.deepEqual(savedIds(h.snapshot()), [secondSavedCourse.id]);
});

test("an Undo acknowledgement is ignored after a new confirmed removal, account switch, or panel unmount", async () => {
  const otherViewer = "undo-other-account";
  for (const change of ["remove", "account", "unmount"]) {
    const acknowledgement = deferredResponse();
    const h = createHarness({ courses: [course, secondSavedCourse], rows: {
      saved_learning_objects: [savedRow(), savedRow(otherViewer, 2)],
    }, deleteResponse: () => ({ data: [{ learning_object_id: 1 }], error: null }), upsertResponse: () => acknowledgement.promise });
    const item = savedItem(await h.load());
    assert.equal(await h.render().removeSaved(item), true);
    const undo = h.render().restoreSaved(item);
    if (change === "remove") assert.equal(await h.render().removeSaved(item), true);
    else if (change === "unmount") h.unmount();
    else {
      h.render([course, secondSavedCourse], "supabase", otherViewer);
      assert.deepEqual(savedIds(await h.load()), [secondSavedCourse.id]);
    }
    const current = h.snapshot();
    acknowledgement.resolve({ error: null });
    assert.equal(await undo, null, change);
    assert.equal(h.snapshot(), current, change);
    assert.equal(h.updatesAfterUnmount, 0);
  }
});

test("late saved reads from a former account, catalog, or unmounted hook are ignored", async () => {
  const otherViewer = "other-browse-learner";
  for (const change of ["account", "catalog", "unmount"]) {
    const rows = { saved_learning_objects: [savedRow(), savedRow(otherViewer, 2)] };
    const h = createHarness({ courses: [course, secondSavedCourse], rows });
    assert.deepEqual(savedIds(await h.load()), [course.id]);
    const delayed = h.deferSavedRead(); h.beginLoad(); await delayed.started;
    if (change === "unmount") h.unmount();
    else if (change === "account") {
      h.render([course, secondSavedCourse], "supabase", otherViewer);
      assert.deepEqual(savedIds(await h.load()), [secondSavedCourse.id]);
    } else {
      rows.saved_learning_objects.push(savedRow(USER_ID, 2));
      h.render([secondSavedCourse], "supabase", USER_ID);
      assert.deepEqual(savedIds(await h.load()), [secondSavedCourse.id]);
    }
    const current = h.snapshot();
    delayed.release(); await h.settle();
    assert.equal(h.snapshot(), current, change);
    assert.equal(h.updatesAfterUnmount, 0, change);
  }
});

test("a successful fallback projection cannot certify an empty library for a recovered catalog", async () => {
  const fallbackCourses = [{ ...course, catalogBinding: undefined }];
  const publishedCourses = [course];
  const h = createHarness({ courses: fallbackCourses, rows: {
    saved_learning_objects: [{ user_id: USER_ID, learning_object_id: 1, saved_at: "2026-10-27T01:00:00Z" }],
  } });
  h.render(fallbackCourses, "local-fixture");
  assert.equal((await h.load()).saved.length, 0);
  assert.equal(h.render(fallbackCourses, "local-fixture").catalogSourceProjected, true);
  assert.equal(h.render(publishedCourses, "supabase").catalogSourceProjected, false);
  assert.equal((await h.load()).saved.length, 1);
  assert.equal(h.render([...publishedCourses], "supabase").catalogSourceProjected, true);
});

test("a private read failure after catalog recovery does not promote a fallback empty to a verified account snapshot", async () => {
  const fallbackCourses = [{ ...course, catalogBinding: undefined }];
  const h = createHarness({ courses: fallbackCourses, rows: {
    saved_learning_objects: [{ user_id: USER_ID, learning_object_id: 1, saved_at: "2026-10-27T01:00:00Z" }],
  } });
  h.render(fallbackCourses, "local-fixture");
  assert.equal((await h.load()).saved.length, 0);
  h.failReads();
  h.render([course], "supabase");
  await h.load("error");
  assert.equal(h.render([course], "supabase").accountReadFailed, true);
});

test("only the current revision supplies completion and playback position for a reused lecture ID", async () => {
  const harness = createHarness({ rows: {
    course_enrollments: [enrollment(CURRENT_REVISION)],
    lecture_progress: [
      progress(CURRENT_REVISION),
      progress(PREVIOUS_REVISION, {
        position_seconds: 900,
        completion_status: "completed",
        completed_at: "2026-10-26T01:00:00Z",
        last_played_at: "2026-10-28T01:00:00Z",
      }),
    ],
  } });
  const snapshot = await harness.load();
  assert.equal(snapshot.inProgress.length, 1);
  assert.equal(snapshot.inProgress[0].positionSeconds, 42);
  assert.equal(snapshot.inProgress[0].completedCount, 0);
  assert.equal(snapshot.inProgress[0].progressPercent, 0);
  assert.equal(snapshot.inProgress[0].activityAt, "2026-10-27T01:00:00Z");
  assert.equal(snapshot.completed.length, 0);
  for (const table of ["course_enrollments", "lecture_progress"]) {
    const request = harness.calls.find((call) => call.table === table);
    assert.ok(request.columns.includes("course_revision_id"));
    assert.deepEqual(request.filters.find(([, column]) => column === "course_revision_id"),
      ["in", "course_revision_id", [CURRENT_REVISION]]);
  }
});

test("a background account read failure keeps the previously verified library instead of replacing it with an empty device snapshot", async () => {
  const harness = createHarness({ rows: { course_enrollments: [enrollment(CURRENT_REVISION)], lecture_progress: [progress(CURRENT_REVISION)] } });
  const initial = await harness.load(); assert.equal(initial.inProgress.length, 1);
  harness.failReads(); const recovered = await harness.load("degraded");
  assert.equal(recovered.inProgress.length, 1); assert.equal(recovered.inProgress[0].positionSeconds, 42);
});

test("projection rejects an old completed enrollment and old progress even if a client returns unscoped rows", async () => {
  const harness = createHarness({ ignoreRevisionFilters: true, rows: {
    course_enrollments: [enrollment(PREVIOUS_REVISION, {
      status: "completed", completed_at: "2026-10-28T01:00:00Z", last_lecture_id: 12,
    })],
    lecture_progress: [
      progress(CURRENT_REVISION),
      progress(PREVIOUS_REVISION, { position_seconds: 900, completion_status: "completed" }),
    ],
  } });
  const snapshot = await harness.load();
  assert.equal(snapshot.completed.length, 0);
  assert.equal(snapshot.inProgress.length, 1);
  assert.equal(snapshot.inProgress[0].lessonId, "lesson-11");
  assert.equal(snapshot.inProgress[0].positionSeconds, 42);
  assert.equal(snapshot.inProgress[0].completedCount, 0);
});

test("each course matches its own current revision when the catalog query includes multiple revisions", async () => {
  const otherCourse = {
    ...course,
    id: "other-revision-course",
    catalogBinding: {
      learningObjectId: 2, courseEditionId: 20, courseRevisionId: PREVIOUS_REVISION,
    },
  };
  const harness = createHarness({ courses: [course, otherCourse], rows: {
    course_enrollments: [enrollment(CURRENT_REVISION)],
    lecture_progress: [
      progress(CURRENT_REVISION),
      // A globally allowed revision still cannot be used for the wrong course.
      progress(PREVIOUS_REVISION, { position_seconds: 900, completion_status: "completed" }),
      progress(PREVIOUS_REVISION, { course_edition_id: 20, position_seconds: 75 }),
    ],
  } });
  const snapshot = await harness.load();
  assert.equal(snapshot.inProgress.length, 2);
  const first = snapshot.inProgress.find((item) => item.course.id === course.id);
  const second = snapshot.inProgress.find((item) => item.course.id === otherCourse.id);
  assert.equal(first.positionSeconds, 42);
  assert.equal(first.completedCount, 0);
  assert.equal(second.positionSeconds, 75);
  assert.equal(second.completedCount, 0);
});

test("previous-revision records alone do not mark the current revision as started or completed", async () => {
  const harness = createHarness({ ignoreRevisionFilters: true, rows: {
    course_enrollments: [enrollment(PREVIOUS_REVISION, { status: "completed" })],
    lecture_progress: [progress(PREVIOUS_REVISION, { completion_status: "completed" })],
    saved_learning_objects: [{ user_id: USER_ID, learning_object_id: 1, saved_at: "2026-10-27T02:00:00Z" }],
  } });
  const snapshot = await harness.load();
  assert.equal(snapshot.inProgress.length, 0);
  assert.equal(snapshot.completed.length, 0);
  assert.equal(snapshot.saved.length, 1, "object-level saved intent remains available");
  assert.equal(snapshot.saved[0].positionSeconds, 0);
  assert.equal(snapshot.saved[0].completedCount, 0);
});

test("completion for all required lectures in the current revision is retained", async () => {
  const harness = createHarness({ rows: {
    course_enrollments: [enrollment(CURRENT_REVISION, { last_lecture_id: 12 })],
    lecture_progress: [11, 12].map((lectureId) => progress(CURRENT_REVISION, {
      lecture_id: lectureId, completion_status: "completed",
    })),
  } });
  const snapshot = await harness.load();
  assert.equal(snapshot.inProgress.length, 0);
  assert.equal(snapshot.completed.length, 1);
  assert.equal(snapshot.completed[0].completedCount, 2);
  assert.equal(snapshot.completed[0].progressPercent, 100);
});

function noteRow(revisionId, lectureId, overrides = {}) {
  return {
    user_id: USER_ID,
    learning_object_id: 1,
    course_revision_id: revisionId,
    lecture_id: lectureId,
    deleted_at: null,
    body: "private note must not be projected into the library card",
    ...overrides,
  };
}

function completedRows(notes) {
  return {
    course_enrollments: [enrollment(CURRENT_REVISION, { last_lecture_id: 12 })],
    lecture_progress: [11, 12].map((lectureId) => progress(CURRENT_REVISION, { lecture_id: lectureId, completion_status: "completed" })),
    notes,
  };
}

test("completed account cards locate current notes without confusing the note lesson with the resume lesson", async () => {
  const publishedCourse = { ...course, syllabus: [
    { ...course.syllabus[0], availability: "temporarily-unavailable", playback: { kind: "external" } },
    course.syllabus[1],
    { id: "unbound", title: "Unbound lesson", optional: true },
  ] };
  const h = createHarness({ courses: [publishedCourse], rows: completedRows([
    noteRow(CURRENT_REVISION, 12),
    noteRow(CURRENT_REVISION, 11),
    noteRow(CURRENT_REVISION, 11),
    noteRow(PREVIOUS_REVISION, 11),
    noteRow(CURRENT_REVISION, 99),
    noteRow(CURRENT_REVISION, 11, { deleted_at: "2026-10-28T01:00:00Z" }),
    noteRow(CURRENT_REVISION, 11, { user_id: "different-account" }),
    noteRow(CURRENT_REVISION, 11, { learning_object_id: 2 }),
  ]) });
  const { completed: [item] } = await h.load();
  assert.equal(item.lessonId, "lesson-12", "review still opens the last lecture");
  assert.equal(item.notesCount, 3, "older revisions, missing bindings and deleted/foreign notes do not inflate the current count");
  assert.deepEqual(Array.from(item.noteLessons ?? [], ({ lessonId, count }) => ({ lessonId, count })), [
    { lessonId: "lesson-11", count: 2 }, { lessonId: "lesson-12", count: 1 },
  ], "note metadata follows syllabus order and remains readable when the media does not");
  assert.equal(item.hasNotesOutsideSyllabus, true);
  assert.doesNotMatch(JSON.stringify(item), /private note must not be projected/);
  const request = h.calls.find((call) => call.table === "notes");
  assert.deepEqual(request.columns, ["id", "learning_object_id", "course_revision_id", "lecture_id"]);
  assert.deepEqual(request.filters, [["eq", "user_id", USER_ID], ["eq", "deleted_at", null]],
    "the query can detect earlier notes but never reads another learner or soft-deleted records");
});

test("historical-only notes do not imply that a current completed course has readable notes", async () => {
  const h = createHarness({ rows: completedRows([
    noteRow(PREVIOUS_REVISION, 11), noteRow(CURRENT_REVISION, 99),
  ]) });
  const { completed: [item] } = await h.load();
  assert.equal(item.notesCount, 0);
  assert.equal(item.noteLessons?.length, 0);
  assert.equal(item.hasNotesOutsideSyllabus, true, "the historical record is not falsely reported as absent");

  const empty = createHarness({ rows: completedRows([
    noteRow(PREVIOUS_REVISION, 11, { deleted_at: "2026-10-28T01:00:00Z" }),
    noteRow(PREVIOUS_REVISION, 11, { user_id: "different-account" }),
    noteRow(PREVIOUS_REVISION, 11, { learning_object_id: 2 }),
  ]) });
  const { completed: [noNotes] } = await empty.load();
  assert.equal(noNotes.notesCount, 0);
  assert.equal(noNotes.noteLessons?.length, 0);
  assert.equal(noNotes.hasNotesOutsideSyllabus, false);
});

test("device notes locate the exact current lesson without reading an account or a removed lesson", async () => {
  const deviceCalls = [];
  const fixtureCourse = {
    ...course, catalogBinding: undefined,
    syllabus: course.syllabus.map((lesson) => ({ ...lesson, catalogBinding: undefined })),
  };
  const h = createHarness({ device: {
    readProgress: () => ({ [course.id]: { lessonId: "lesson-12", completedLessonIds: ["lesson-11", "lesson-12"] } }),
    readNotes(courseId, lessonId, viewerId) {
      deviceCalls.push([courseId, lessonId, viewerId]);
      return lessonId === "lesson-11" ? [{ body: "private device note" }] : [];
    },
  } });
  h.render([fixtureCourse], "local-fixture", null);
  const { completed: [item] } = await h.load();
  assert.equal(item.lessonId, "lesson-12");
  assert.equal(item.notesCount, 1);
  assert.deepEqual(Array.from(item.noteLessons ?? [], ({ lessonId, count }) => ({ lessonId, count })), [{ lessonId: "lesson-11", count: 1 }]);
  assert.equal(item.hasNotesOutsideSyllabus, false);
  assert.doesNotMatch(JSON.stringify(item), /private device note/);
  assert.deepEqual(deviceCalls, [[course.id, "lesson-11", null], [course.id, "lesson-12", null]]);
  assert.deepEqual(h.calls, []);
});

test("an account card's note count never absorbs a separate device projection", async () => {
  const h = createHarness({
    rows: completedRows([noteRow(CURRENT_REVISION, 11)]),
    device: {
      readProgress: () => ({ [course.id]: { lessonId: "lesson-12", completedLessonIds: ["lesson-11", "lesson-12"] } }),
      readNotes(_courseId, lessonId) {
        return lessonId === "lesson-12" ? [{ body: "private device note" }] : [];
      },
    },
  });
  const { completed: [item] } = await h.load("degraded");
  assert.equal(item.storageScope, "account");
  assert.equal(item.notesCount, 1);
  assert.deepEqual(Array.from(item.noteLessons ?? [], ({ lessonId, count }) => ({ lessonId, count })), [{ lessonId: "lesson-11", count: 1 }]);
  assert.equal(item.hasNotesOutsideSyllabus, false);
});

test("a catalog without remotely bound courses still loads an empty library", async () => {
  const harness = createHarness({ courses: [] });
  const snapshot = await harness.load();
  assert.equal(snapshot.inProgress.length + snapshot.saved.length + snapshot.completed.length, 0);
  const request = harness.calls.find((call) => call.table === "lecture_progress");
  assert.deepEqual(request.filters.find(([, column]) => column === "course_revision_id"),
    ["in", "course_revision_id", []]);
});

test("account projection resumes the next unfinished lecture rather than a completed lecture's timestamp", async () => {
  const harness = createHarness({ rows: {
    course_enrollments: [enrollment(CURRENT_REVISION)],
    lecture_progress: [
      progress(CURRENT_REVISION, { completion_status: "completed", position_seconds: 900 }),
      progress(CURRENT_REVISION, { lecture_id: 12, position_seconds: 45 }),
    ],
  } });
  const { inProgress } = await harness.load();
  assert.equal(inProgress[0].lessonId, "lesson-12");
  assert.equal(inProgress[0].positionSeconds, 45);
  assert.equal(inProgress[0].completedCount, 1);
  assert.equal(inProgress[0].progressPercent, 50);
});

const itemsIn = (snapshot) => [...snapshot.inProgress, ...snapshot.saved, ...snapshot.completed];

test("library progress is hidden on viewer or revision change before passive load and rejects a late old response", async () => {
  const nextViewer = "another-learner";
  const nextRevision = CURRENT_REVISION + 1;
  const initialCourses = [course];
  for (const change of ["viewer", "revision"]) {
    const nextCourses = change === "viewer" ? initialCourses : [{ ...course, catalogBinding: { ...course.catalogBinding, courseRevisionId: nextRevision } }];
    const viewer = change === "viewer" ? nextViewer : USER_ID;
    const rows = { lecture_progress: [
      progress(CURRENT_REVISION, { position_seconds: 48 }),
      progress(CURRENT_REVISION, { user_id: nextViewer, lecture_id: 12, position_seconds: 62 }),
      progress(nextRevision, { lecture_id: 12, position_seconds: 72 }),
    ] };
    const h = createHarness({ courses: initialCourses, rows });
    h.render(initialCourses, "supabase");
    await h.load();
    const current = h.snapshot();
    assert.equal(h.render(initialCourses, "supabase").snapshot.inProgress[0].positionSeconds, 48);
    rows.lecture_progress[0] = progress(CURRENT_REVISION, { position_seconds: 128 });
    const delayed = h.deferProgressRead(); h.beginLoad(); await delayed.started;

    assert.equal(itemsIn(h.render(nextCourses, "supabase", viewer).snapshot).length, 0, change);
    delayed.release(); await h.settle();
    assert.equal(h.snapshot(), current, `late old response for ${change}`);
    assert.equal(itemsIn(h.render(nextCourses, "supabase", viewer).snapshot).length, 0, change);

    await h.load();
    const currentItem = h.render(nextCourses, "supabase", viewer).snapshot.inProgress[0];
    assert.equal(currentItem.lessonId, "lesson-12", change);
    assert.equal(currentItem.positionSeconds, change === "viewer" ? 62 : 72, change);
  }
});

test("a semantically identical catalog keeps its cards, but returning to the same viewer cannot revive an old request", async () => {
  const courses = [course];
  const rows = { lecture_progress: [progress(CURRENT_REVISION, { position_seconds: 48 })] };
  const h = createHarness({ courses, rows });
  h.render(courses, "supabase");
  await h.load();
  const original = h.snapshot();
  assert.equal(h.render([{ ...course }], "supabase").snapshot, original);

  rows.lecture_progress[0] = progress(CURRENT_REVISION, { position_seconds: 128 });
  const delayed = h.deferProgressRead();
  h.beginLoad(); await delayed.started;
  assert.equal(itemsIn(h.render(courses, "supabase", "another-viewer").snapshot).length, 0);
  assert.equal(itemsIn(h.render(courses, "supabase").snapshot).length, 0);
  delayed.release(); await h.settle();
  assert.equal(h.snapshot(), original);
  assert.equal(itemsIn(h.render(courses, "supabase").snapshot).length, 0);

  rows.lecture_progress[0] = progress(CURRENT_REVISION, { position_seconds: 72 });
  await h.load();
  assert.equal(h.render(courses, "supabase").snapshot.inProgress[0].positionSeconds, 72);
});
