import assert from "node:assert/strict";
import { webcrypto } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import test from "node:test";
import ts from "typescript";
import { getDevicePlaybackPosition } from "../src/lib/learning/learning-progress-model.ts";

const sourceRoot = fileURLToPath(new URL("../src/", import.meta.url));
const USER_ID = "learner-a";
const NOW = "2026-09-30T00:00:00.000Z";
const course = {
  id: "integration-course",
  catalogBinding: {
    learningObjectId: 1,
    courseEditionId: 2,
    courseRevisionId: 3,
  },
  syllabus: ["one", "two", "three"].map((id, index) => ({
    id,
    catalogBinding: { lectureId: 11 + index, sourceItemId: 21 + index },
  })),
};

class MemoryStorage {
  #values = new Map();

  get length() { return this.#values.size; }
  key(index) { return [...this.#values.keys()][index] ?? null; }
  getItem(key) { return this.#values.get(key) ?? null; }
  setItem(key, value) { this.#values.set(key, String(value)); }
  removeItem(key) { this.#values.delete(key); }
}

function isNoteCreate(request) { return request.action === "rpc" && request.name === "create_learning_note"; }
function noteInsertData(request) {
  const data = request.data;
  return { user_id: data.requested_user_id, client_request_id: data.requested_request_id,
    course_edition_id: data.requested_course_edition_id, course_revision_id: data.requested_course_revision_id,
    learning_object_id: data.requested_learning_object_id, lecture_id: data.requested_lecture_id,
    source_item_id_at_creation: data.requested_source_item_id, body: data.requested_body,
    timestamp_seconds: data.requested_timestamp_seconds };
}

function deferred() {
  let resolve;
  const promise = new Promise((finish) => { resolve = finish; });
  return { promise, resolve };
}

/** Only the network client is replaced; migrations and device modules are real. */
function createHarness(beforeRequest = async () => undefined) {
  const rows = { course_enrollments: [], lecture_progress: [], notes: [], learning_objects: [], saved_learning_objects: [] };
  const calls = [];
  const authState = { userId: USER_ID, error: null, reads: 0 };
  let nextNoteId = 1;
  const localStorage = new MemoryStorage();
  const sessionStorage = new MemoryStorage();
  const context = vm.createContext({ crypto: webcrypto, TextEncoder, window: { localStorage, sessionStorage } });
  const moduleCache = new Map();

  async function execute(request) {
    calls.push(structuredClone(request));
    const overridden = await beforeRequest(request);
    if (overridden !== undefined) return overridden;

    if (isNoteCreate(request)) {
      const data = noteInsertData(request);
      assert.equal(data.user_id, USER_ID);
      let inserted = rows.notes.find(row => row.user_id === data.user_id && row.client_request_id === data.client_request_id);
      if (!inserted) {
        inserted = { ...structuredClone(data), id: nextNoteId++, created_at: NOW, updated_at: NOW, sync_version: 1, deleted_at: null };
        rows.notes.push(inserted);
      }
      return { data: structuredClone(inserted), error: null };
    }
    if (request.action === "rpc") {
      assert.equal(request.name, "record_course_activity");
      assert.equal(request.data.requested_user_id, USER_ID);
      assert.equal(Object.hasOwn(request.data, "expected_activity_version"), true, "every activity mutation carries its original compare-and-set base");
      const existing = rows.course_enrollments.find(row => row.user_id === USER_ID && row.course_edition_id === request.data.requested_course_edition_id);
      if (request.data.expected_activity_version !== (existing?.activity_version ?? null)) {
        return { data: null, error: { code: "PT409", message: "learning_activity_conflict" } };
      }
      if (existing) {
        existing.last_lecture_id = request.data.requested_lecture_id;
        existing.activity_version++;
      } else {
        rows.course_enrollments.push({
          user_id: USER_ID,
          course_edition_id: request.data.requested_course_edition_id,
          last_lecture_id: request.data.requested_lecture_id,
          activity_version: 1,
        });
      }
      return { data: null, error: null };
    }

    const tableRows = rows[request.table];
    assert.ok(tableRows, `Unexpected table: ${request.table}`);
    const matching = tableRows.filter((row) => request.filters.every(
      ([key, value]) => (row[key] ?? null) === value,
    ) && (request.inFilters ?? []).every(([key, values]) => values.includes(row[key])));
    if (request.action === "upsert") {
      assert.equal(request.table, "saved_learning_objects");
      assert.equal(request.data.every((row) => row.user_id === USER_ID), true);
      for (const row of request.data) {
        if (!tableRows.some((existing) => existing.user_id === row.user_id && existing.learning_object_id === row.learning_object_id)) tableRows.push(structuredClone(row));
      }
      return { data: null, error: null };
    }
    if (request.action === "select") {
      const selected = matching.map((row) => request.columns
        ? Object.fromEntries(request.columns.split(",").map((column) => {
            const key = column.trim();
            return [key, row[key]];
          }))
        : row);
      return {
        data: structuredClone(request.single ? selected[0] ?? null : selected),
        error: null,
      };
    }
    if (request.action === "update") {
      for (const row of matching) Object.assign(row, request.data);
      return { data: structuredClone(matching[0] ?? null), error: null };
    }
    assert.equal(request.action, "insert");
    assert.equal(request.data.user_id, USER_ID);
    const inserted = request.table === "notes"
      ? {
          ...structuredClone(request.data),
          id: nextNoteId++,
          created_at: NOW,
          updated_at: NOW,
          sync_version: 1,
        }
      : { ...structuredClone(request.data), sync_version: 1, duration_seconds: null };
    tableRows.push(inserted);
    return { data: request.single ? structuredClone(inserted) : null, error: null };
  }

  const client = {
    auth: { async getUser() {
      authState.reads++;
      return { data: { user: authState.userId ? { id: authState.userId } : null }, error: authState.error };
    } },
    rpc(name, data) {
      let result;
      const run = () => result ??= execute({ action: "rpc", name, data });
      return { single: run, then(resolve, reject) { return run().then(resolve, reject); } };
    },
    from(table) {
      const request = { table, action: "select", filters: [], single: false };
      let result;
      const run = () => result ??= execute(request);
      const query = {
        select(columns) { request.columns = columns; return query; },
        eq(key, value) { request.filters.push([key, value]); return query; },
        in(key, value) { (request.inFilters ??= []).push([key, value]); return query; },
        is(key, value) { request.filters.push([key, value]); return query; },
        order() { return query; },
        insert(data) { request.action = "insert"; request.data = data; return query; },
        upsert(data) { request.action = "upsert"; request.data = data; return query; },
        update(data) { request.action = "update"; request.data = data; return query; },
        single() { request.single = true; return run(); },
        maybeSingle() { request.single = true; return run(); },
        then(resolve, reject) { return run().then(resolve, reject); },
      };
      return query;
    },
  };

  function loadModule(specifier) {
    if (specifier === "./local-note-request-id.ts") return loadModule("@/lib/learning/local-note-request-id");
    if (specifier === "./learning-progress-model.ts") return loadModule("@/lib/learning/learning-progress-model");
    if (specifier === "./course-activity-queue.ts") return loadModule("@/lib/learning/course-activity-queue");
    if (specifier === "./volatile-note-drafts.ts") return loadModule("@/lib/learning/volatile-note-drafts");
    if (specifier === "@/lib/supabase/client") return { createClient: () => client };
    if (specifier === "react") return {};
    if (moduleCache.has(specifier)) return moduleCache.get(specifier).exports;
    assert.ok(specifier.startsWith("@/lib/learning/"), `Unexpected import: ${specifier}`);
    const filename = path.join(sourceRoot, `${specifier.slice(2)}.ts`);
    const compiled = ts.transpileModule(readFileSync(filename, "utf8"), {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2022,
      },
      fileName: filename,
    }).outputText;
    const loadedModule = { exports: {} };
    moduleCache.set(specifier, loadedModule);
    const evaluate = vm.runInContext(
      `(function(require, module, exports) { ${compiled}\n})`,
      context,
      { filename },
    );
    evaluate(loadModule, loadedModule, loadedModule.exports);
    return loadedModule.exports;
  }

  const ownership = loadModule("@/lib/learning/local-learner-data");
  const noteSchema = loadModule("@/lib/learning/local-note-schema");
  const localNotes = loadModule("@/lib/learning/local-notes");
  const localProgress = loadModule("@/lib/learning/local-progress");
  const remote = loadModule("@/lib/learning/remote-learning");
  const saved = loadModule("@/lib/learning/use-saved-courses");
  const noteKey = noteSchema.getLocalNotesKey(course.id, course.syllabus[0].id);

  function writeNotes(notes) {
    assert.equal(ownership.canAccessLocalLearnerData(USER_ID), true);
    assert.equal(ownership.writeLearnerDeviceValue(noteKey, JSON.stringify(notes)), true);
    ownership.claimLocalLearnerData(USER_ID);
  }
  function writeProgress(progress) {
    assert.equal(ownership.canAccessLocalLearnerData(USER_ID), true);
    assert.equal(ownership.writeLearnerDeviceValue(
      ownership.LOCAL_PROGRESS_KEY,
      JSON.stringify({ [course.id]: progress }),
    ), true);
    ownership.claimLocalLearnerData(USER_ID);
  }
  return {
    rows, calls, authState, localStorage, sessionStorage, ownership, noteSchema,
    localNotes, localProgress, remote, saved, noteKey, writeNotes, writeProgress,
  };
}

function note(id, body) {
  return { id, body, timestampSeconds: null, createdAt: NOW, updatedAt: NOW };
}

const progress = {
  lessonId: "three",
  completedLessonIds: [],
  positionSecondsByLesson: { one: 75, two: 125, three: 40 },
  updatedAt: NOW,
};

const originalVideo = "i4u7SZjoAs4";
const replacementVideo = "yLb_a1EE888";
const withVideo = (lesson, videoId) => ({ ...lesson, playback: { kind: "youtube", videoId } });

test("device checkpoints retain the old video, untouched legacy seconds, and completion when a new video is played", () => {
  const h = createHarness();
  const oldLesson = withVideo(course.syllabus[0], originalVideo);
  const newLesson = withVideo(course.syllabus[0], replacementVideo);
  h.writeProgress({ ...progress, completedLessonIds: ["two"] });
  h.writeNotes([note("existing", "Retained note")]);
  const beforeNotes = h.localStorage.getItem(h.noteKey);
  const read = () => h.localProgress.readCourseProgress(course.id, USER_ID);
  assert.equal(getDevicePlaybackPosition(oldLesson, read()), 75, "legacy seconds are not reset");
  const write = (youtubeVideoId, seconds) => h.localProgress.writeCoursePlaybackPosition(
    course.id, "one", seconds, [], USER_ID, { youtubeVideoId, preserveCompletion: true, preserveLastLesson: true });
  assert.equal(write(originalVideo, 81), true);
  const originalRaw = h.localStorage.getItem(h.ownership.LOCAL_PROGRESS_KEY);
  assert.equal(Object.hasOwn(JSON.parse(originalRaw)[course.id], "youtubePositionsByLesson"), false, "the original key remains readable by rollback code");
  const videoKey = h.ownership.LOCAL_VIDEO_PROGRESS_KEY;
  const originalVideoRaw = h.localStorage.getItem(videoKey);
  assert.equal(getDevicePlaybackPosition(oldLesson, read()), 81);
  assert.equal(getDevicePlaybackPosition(newLesson, read()), undefined, "a different provider ID cannot use any old seconds");
  assert.equal(h.localStorage.getItem(h.ownership.LOCAL_PROGRESS_KEY), originalRaw, "read never rewrites history");
  assert.equal(write(replacementVideo, 18), true);
  assert.notEqual(h.localStorage.getItem(videoKey), originalVideoRaw);
  assert.equal(getDevicePlaybackPosition(oldLesson, read()), 81);
  assert.equal(getDevicePlaybackPosition(newLesson, read()), 18);
  assert.equal(read().positionSecondsByLesson.one, 75);
  assert.equal(read().completedLessonIds.join(), "two");
  assert.equal(read().lessonId, "three");
  assert.equal(h.localStorage.getItem(h.noteKey), beforeNotes);
});

test("an interrupted inline-to-sidecar move preserves both checkpoints and keeps legacy completion mutable after retry", () => {
  const h = createHarness();
  const inline = { ...progress, completedLessonIds: ["two"], youtubePositionsByLesson: { one: { [originalVideo]: 51, [replacementVideo]: 11 } } };
  h.writeProgress(inline);
  const originalProgress = h.localStorage.getItem(h.ownership.LOCAL_PROGRESS_KEY);
  const set = h.localStorage.setItem.bind(h.localStorage);
  h.localStorage.setItem = (key, value) => {
    if (key === h.ownership.LOCAL_PROGRESS_KEY) throw new Error("QuotaExceededError");
    set(key, value);
  };
  assert.equal(h.localProgress.writeCourseProgress(course.id, "one", [], USER_ID, { preserveCompletion: true }), false);
  assert.equal(h.localStorage.getItem(h.ownership.LOCAL_PROGRESS_KEY), originalProgress);
  const videoRaw = h.localStorage.getItem(h.ownership.LOCAL_VIDEO_PROGRESS_KEY);
  assert.deepEqual(JSON.parse(videoRaw), { [course.id]: inline.youtubePositionsByLesson });
  h.localStorage.setItem = set;
  assert.equal(h.localProgress.writeCourseProgress(course.id, "one", [], USER_ID, { preserveCompletion: true }), true);
  assert.deepEqual(JSON.parse(h.localStorage.getItem(h.ownership.LOCAL_PROGRESS_KEY))[course.id].completedLessonIds, ["two"]);
  assert.equal(h.localStorage.getItem(h.ownership.LOCAL_VIDEO_PROGRESS_KEY), videoRaw);
  assert.equal(h.localProgress.setLocalLessonCompletion(course.id, "three", true, USER_ID).lessonId, "three");
  assert.equal(h.localStorage.getItem(h.ownership.LOCAL_VIDEO_PROGRESS_KEY), videoRaw);
  assert.equal(h.localProgress.readCourseProgress(course.id, USER_ID).youtubePositionsByLesson.one[replacementVideo], 11);
  assert.equal(h.localProgress.readCourseProgress(course.id, "learner-b"), null);
});

test("a blocked sidecar write is not acknowledged or allowed to replace either saved video", () => {
  const h = createHarness();
  h.writeProgress(progress);
  const write = (youtubeVideoId, seconds) => h.localProgress.writeCoursePlaybackPosition(
    course.id, "one", seconds, [], USER_ID, { youtubeVideoId, preserveCompletion: true, preserveLastLesson: true });
  assert.equal(write(originalVideo, 51), true);
  assert.equal(write(replacementVideo, 11), true);
  const key = h.ownership.LOCAL_VIDEO_PROGRESS_KEY;
  const raw = h.localStorage.getItem(key);
  const set = h.localStorage.setItem.bind(h.localStorage);
  h.localStorage.setItem = (name, value) => {
    if (name === key) throw new Error("QuotaExceededError");
    set(name, value);
  };
  assert.equal(write(replacementVideo, 34), false);
  assert.equal(h.localStorage.getItem(key), raw);
  assert.equal(h.localProgress.removeCourseProgress(course.id, USER_ID), false, "account migration cannot discard the anchor for an archived device timeline");
  assert.equal(h.localProgress.readCourseProgress(course.id, USER_ID).youtubePositionsByLesson.one[originalVideo], 51);
});

test("account reading excludes only mismatched video seconds and preserves completion and old rows", async () => {
  const h = createHarness();
  const withPublishedVideo = (videoId) => ({ ...course, syllabus: [withVideo(course.syllabus[0], videoId), ...course.syllabus.slice(1)] });
  h.rows.lecture_progress.push({ user_id: USER_ID, course_revision_id: 3, lecture_id: 11,
    position_seconds: 51, completion_status: "in_progress", source_item_id_at_last_progress: `youtube:v1:${originalVideo}` });
  h.rows.lecture_progress.push({ user_id: USER_ID, course_revision_id: 3, lecture_id: 12,
    position_seconds: 0, completion_status: "completed" });
  const before = structuredClone(h.rows.lecture_progress);
  const matched = await h.remote.loadRemoteCourseProgress(USER_ID, withPublishedVideo(originalVideo));
  const replaced = await h.remote.loadRemoteCourseProgress(USER_ID, withPublishedVideo(replacementVideo));
  assert.equal(matched.positionSecondsByLesson.one, 51);
  assert.equal(replaced.positionSecondsByLesson.one, undefined);
  assert.equal(replaced.completedLessonIds.join(), "two");
  assert.deepEqual(h.rows.lecture_progress, before);
  assert.ok(h.calls.every(call => call.action === "select"));
});

test("migration does not send a mismatched device checkpoint or retire its archived position", async () => {
  const h = createHarness();
  const published = { ...course, syllabus: [withVideo(course.syllabus[0], replacementVideo), ...course.syllabus.slice(1)] };
  h.writeProgress({ ...progress, positionSecondsByLesson: { one: 50 }, youtubePositionsByLesson: { one: { [originalVideo]: 51 } } });
  const raw = h.localStorage.getItem(h.ownership.LOCAL_PROGRESS_KEY);
  assert.equal(await h.remote.migrateLocalCourseProgress(USER_ID, published), false);
  assert.equal(h.localStorage.getItem(h.ownership.LOCAL_PROGRESS_KEY), raw);
  assert.equal(h.rows.lecture_progress.length, 0);
});

test("automatic account retry cannot overwrite a different archived video position", async () => {
  const h = createHarness();
  const replacement = withVideo(course.syllabus[0], replacementVideo);
  h.rows.lecture_progress.push({ user_id: USER_ID, course_revision_id: 3, lecture_id: 11,
    position_seconds: 51, completion_status: "in_progress", source_item_id_at_last_progress: `youtube:v1:${originalVideo}`,
    sync_version: 2, duration_seconds: null });
  await assert.rejects(h.remote.saveRemotePlaybackPosition(USER_ID, course, replacement, 80, { preserveFurthest: true }),
    { message: "learning_playback_timeline_conflict" });
  assert.equal(h.rows.lecture_progress[0].position_seconds, 51);
  assert.ok(h.calls.every(call => call.action === "select"));
});

for (const initialVersion of [null, 3]) {
  test(`independent activity requests with base ${initialVersion ?? "missing"} reject a delayed older selection without rebasing`, async () => {
    const started = deferred(), release = deferred();
    const first = createHarness(async request => {
      if (request.action === "rpc" && request.name === "record_course_activity") { started.resolve(); await release.promise; }
    });
    const restarted = createHarness();
    const enrollmentRows = initialVersion === null ? [] : [{ user_id: USER_ID, course_edition_id: 2, last_lecture_id: 11, activity_version: initialVersion }];
    first.rows.course_enrollments = enrollmentRows; restarted.rows.course_enrollments = enrollmentRows;
    const oldRequest = assert.rejects(first.remote.saveRemoteLastLesson(USER_ID, course, course.syllabus[1]),
      error => error.code === "PT409" && error.message === "learning_activity_conflict");
    await started.promise;
    await restarted.remote.saveRemoteLastLesson(USER_ID, course, course.syllabus[2]);
    const oldRpc = first.calls.find(request => request.action === "rpc");
    const newerRpc = restarted.calls.find(request => request.action === "rpc");
    assert.equal(oldRpc.data.expected_activity_version, initialVersion);
    assert.equal(newerRpc.data.expected_activity_version, initialVersion);
    assert.equal(enrollmentRows[0].last_lecture_id, 13);
    assert.equal(enrollmentRows[0].activity_version, (initialVersion ?? 0) + 1);
    release.resolve(); await oldRequest;
    assert.equal(enrollmentRows[0].last_lecture_id, 13, "the delayed older document cannot overwrite the newer lecture");
    assert.equal(enrollmentRows[0].activity_version, (initialVersion ?? 0) + 1);
    assert.equal(first.calls.filter(request => request.action === "rpc").length, 1, "a rejected stale intent is never automatically retried with a newer base");
    assert.equal(first.calls.filter(request => request.action === "select").length, 1, "conflict handling does not reread/rebase the old selection");
  });
}

test("an activity version read error prevents sending a mutation with an invented null base", async () => {
  const readError = { code: "offline", message: "Could not verify activity version" };
  const h = createHarness(async request => {
    if (request.table === "course_enrollments" && request.action === "select") return { data: null, error: readError };
  });
  await assert.rejects(h.remote.saveRemoteLastLesson(USER_ID, course, course.syllabus[1]), error => error === readError);
  assert.equal(h.calls.filter(request => request.action === "rpc").length, 0);
  assert.equal(h.rows.course_enrollments.length, 0);
});

test("a pending completion still recovers furthest positions without replaying completion, activity, or device cleanup", async () => {
  const h = createHarness();
  h.writeProgress({ ...progress, lessonId: "one", completedLessonIds: ["one"], positionSecondsByLesson: { one: 130, two: 55, three: 80 } });
  h.rows.lecture_progress.push(...[
    { lecture_id: 11, position_seconds: 20, completion_status: "in_progress", sync_version: 3 },
    { lecture_id: 12, position_seconds: 100, completion_status: "in_progress", sync_version: 4 },
    { lecture_id: 13, position_seconds: 0, completion_status: "completed", sync_version: 5 },
  ].map(row => ({ ...row, user_id: USER_ID, course_revision_id: 3, duration_seconds: null })));
  const key = h.ownership.LOCAL_PROGRESS_KEY;
  const raw = h.localStorage.getItem(key);
  const owner = h.localStorage.getItem(h.ownership.LOCAL_LEARNER_OWNER_KEY);
  assert.equal(await h.remote.migrateLocalCourseProgress(USER_ID, course, () => true, { positionsOnly: true }), false);
  assert.deepEqual(h.rows.lecture_progress.map(row => row.position_seconds), [130, 100, 0]);
  assert.deepEqual(h.rows.lecture_progress.map(row => row.completion_status), ["in_progress", "in_progress", "completed"]);
  const writes = h.calls.filter(request => request.action !== "select");
  assert.equal(writes.length, 1, "only the newer unfinished checkpoint is written");
  assert.equal(writes[0].action, "update");
  assert.equal(writes[0].table, "lecture_progress");
  assert.equal("completion_status" in writes[0].data, false);
  assert.equal(h.localStorage.getItem(key), raw, "unresolved completion keeps its exact device record");
  assert.equal(h.localStorage.getItem(h.ownership.LOCAL_LEARNER_OWNER_KEY), owner);
  assert.equal(h.ownership.getLocalLearnerMigrationOutcome(USER_ID), "pending");
});

for (const reader of ["note", "completion"]) {
  const read = h => reader === "note"
    ? h.remote.readRemoteNoteForRecovery(USER_ID, course, course.syllabus[0], 77)
    : h.remote.readRemoteCompletionVersion(USER_ID, course, course.syllabus[0]);

  test(`${reader} recovery accepts an empty result only after verifying the same owner before and after the read`, async () => {
    const h = createHarness();
    const result = await read(h);
    assert.equal(h.authState.reads, 2);
    if (reader === "note") assert.equal(result, null);
    else { assert.equal(result.version, null); assert.equal(result.completed, false); }
    assert.equal(h.calls.every(request => request.action === "select"), true);
  });

  test(`${reader} recovery rejects a foreign owner before a missing-row response can look settled`, async () => {
    const h = createHarness(); h.authState.userId = "learner-b";
    await assert.rejects(read(h), /learning_session_changed/);
    assert.equal(h.calls.length, 0); assert.equal(h.authState.reads, 1);
  });

  test(`${reader} recovery preserves an authentication error instead of interpreting missing data as deletion or not-started`, async () => {
    const h = createHarness(); const error = { code: "PGRST301", message: "Session expired" };
    h.authState.error = error;
    await assert.rejects(read(h), failure => failure === error);
    assert.equal(h.calls.length, 0);
  });

  test(`${reader} recovery rejects an account switch that occurs while the empty query is in flight`, async () => {
    let h;
    h = createHarness(async request => {
      if (request.action === "select") h.authState.userId = "learner-b";
    });
    await assert.rejects(read(h), /learning_session_changed/);
    assert.equal(h.calls.length, 1); assert.equal(h.authState.reads, 2);
    assert.equal(h.calls[0].action, "select", "identity change does not trigger a write");
  });
}

const uncertainNoteFixtures = [
  ["empty raw value", ""],
  ["malformed JSON", "[broken notes"],
  ["unsupported object root", JSON.stringify({ notes: [note("wrapped", "Wrapped note")] })],
  ["unsupported null root", "null"],
  ["all-invalid records", JSON.stringify([null, { id: "blank", body: "   " }])],
  ["invalid negative timestamp", JSON.stringify([
    { ...note("negative", "Unsupported timestamp"), timestampSeconds: -1 },
  ])],
  ["wrong-type string timestamp", JSON.stringify([
    { ...note("typed-timestamp", "Unsupported timestamp type"), timestampSeconds: "12" },
  ])],
  ["wrong-type creation date", JSON.stringify([
    { ...note("typed-date", "Unsupported date type"), createdAt: 7 },
  ])],
  ["unrecognized future note fields", JSON.stringify([
    { ...note("future", "Future attachment note"), futureAttachment: { url: "device-only" } },
  ])],
  ["oversized note body", JSON.stringify([note("oversized", "x".repeat(10_001))])],
  ["mixed valid and invalid records", JSON.stringify([
    note("valid", "Keep this device note"), { id: "invalid", body: "" },
  ])],
];

const uncertainProgressFixtures = [
  ["empty raw value", ""],
  ["malformed JSON", "{broken progress"],
  ["unsupported array root", "[]"],
  ["unsupported null root", "null"],
  ["all-invalid course records", JSON.stringify({ [course.id]: { lessonId: 7 } })],
  ["mixed valid and invalid course records", JSON.stringify({
    [course.id]: progress, "unrecognized-course": { completedLessonIds: "not-an-array" },
  })],
];

function seedRaw(harness, key, value, storageName = "localStorage") {
  harness[storageName].setItem(key, value);
  harness.ownership.claimLocalLearnerData(USER_ID);
}

test("an obsolete progress migration cannot mutate or retire device data after an account switch", async () => {
  const pending = deferred();
  let active = true;
  const harness = createHarness(async (request) => {
    if (request.table === "course_enrollments" && request.action === "select") await pending.promise;
  });
  harness.writeProgress(progress);
  const original = harness.localStorage.getItem(harness.ownership.LOCAL_PROGRESS_KEY);
  const migration = harness.remote.migrateLocalCourseProgress(USER_ID, course, () => active);
  await new Promise(setImmediate);
  active = false;
  pending.resolve();
  await assert.rejects(migration, /learning_session_changed/);
  assert.equal(harness.calls.some((call) => call.action !== "select"), false);
  assert.equal(harness.localStorage.getItem(harness.ownership.LOCAL_PROGRESS_KEY), original);
  assert.equal(harness.ownership.canAccessLocalLearnerData("learner-b"), false);
});

test("an obsolete note migration keeps the owner's notes without submitting them under a new session", async () => {
  const pending = deferred();
  let active = true;
  const harness = createHarness(async (request) => {
    if (request.table === "notes" && request.action === "select") await pending.promise;
  });
  harness.writeNotes([note("device-note", "Only learner A can recover this")]);
  const original = harness.localStorage.getItem(harness.noteKey);
  const migration = harness.remote.migrateLocalNotes(USER_ID, course, course.syllabus[0], () => active);
  await new Promise(setImmediate);
  active = false;
  pending.resolve();
  await assert.rejects(migration, /learning_session_changed/);
  assert.equal(harness.calls.some((call) => call.action !== "select"), false);
  assert.equal(harness.localStorage.getItem(harness.noteKey), original);
  assert.deepEqual(Array.from(harness.localNotes.readLocalNotes(course.id, "one", "learner-b")), []);
  assert.equal(harness.localNotes.readLocalNotes(course.id, "one", USER_ID)[0].body, "Only learner A can recover this");
});

for (const mutation of ["position", "completion"]) {
  test(`a session change during ${mutation}'s version read prevents its follow-up write`, async () => {
    const pending = deferred();
    let active = true;
    const harness = createHarness(async (request) => {
      if (request.table === "lecture_progress" && request.action === "select") await pending.promise;
    });
    const request = mutation === "position"
      ? harness.remote.saveRemotePlaybackPosition(USER_ID, course, course.syllabus[0], 12, { isCurrent: () => active })
      : harness.remote.setRemoteLessonCompletion(USER_ID, course, course.syllabus[0], true, () => active);
    await new Promise(setImmediate);
    active = false;
    pending.resolve();
    await assert.rejects(request, /learning_session_changed/);
    assert.equal(harness.calls.some((call) => call.action !== "select"), false);
  });
}

for (const change of ["sign-out", "new-save", "new-owner"]) {
  test(`bookmark migration's late acknowledgement preserves device data after ${change}`, async () => {
    const pending = deferred();
    let active = true;
    const harness = createHarness(async (request) => {
      if (request.action === "upsert") await pending.promise;
    });
    harness.rows.learning_objects.push({ id: 1, slug: "course-one", status: "published" });
    harness.localStorage.setItem(harness.ownership.LOCAL_SAVED_COURSES_KEY, '["course-one"]');
    harness.ownership.claimLocalLearnerData(USER_ID);
    const migration = harness.saved.migrateLocalSavedCourses(USER_ID, () => active);
    await new Promise(setImmediate);
    assert.equal(harness.calls.some((call) => call.action === "upsert"), true);
    if (change === "sign-out") active = false;
    if (change === "new-save") harness.localStorage.setItem(harness.ownership.LOCAL_SAVED_COURSES_KEY, '["course-one","course-two"]');
    if (change === "new-owner") {
      for (const storage of [harness.localStorage, harness.sessionStorage]) {
        storage.setItem(harness.ownership.LOCAL_LEARNER_OWNER_KEY, JSON.stringify({ ownerId: "learner-b" }));
      }
    }
    const expected = harness.localStorage.getItem(harness.ownership.LOCAL_SAVED_COURSES_KEY);
    pending.resolve();
    await migration;
    assert.equal(harness.localStorage.getItem(harness.ownership.LOCAL_SAVED_COURSES_KEY), expected);
  });
}

test("a successful bookmark migration retires only the unchanged owner snapshot", async () => {
  const harness = createHarness();
  harness.rows.learning_objects.push({ id: 1, slug: "course-one", status: "published" });
  harness.localStorage.setItem(harness.ownership.LOCAL_SAVED_COURSES_KEY, '["course-one","unresolved"]');
  await harness.saved.migrateLocalSavedCourses(USER_ID);
  assert.equal(harness.localStorage.getItem(harness.ownership.LOCAL_SAVED_COURSES_KEY), '["unresolved"]');
  assert.equal(harness.rows.saved_learning_objects.length, 1);
});

for (const raw of ['["course-one",null]', '{"future":["course-one"]}', '{broken', '[""]']) {
  test(`bookmark migration preserves unsupported raw data ${raw}`, async () => {
    const harness = createHarness();
    harness.rows.learning_objects.push({ id: 1, slug: "course-one", status: "published" });
    harness.localStorage.setItem(harness.ownership.LOCAL_SAVED_COURSES_KEY, raw);
    await harness.saved.migrateLocalSavedCourses(USER_ID);
    assert.equal(harness.localStorage.getItem(harness.ownership.LOCAL_SAVED_COURSES_KEY), raw);
    assert.equal(harness.calls.length, 0);
  });
}

test("logout and B login cannot read or mutate A's position, completion, notes or drafts; A can return", async () => {
  const harness = createHarness();
  harness.writeProgress({ ...progress, completedLessonIds: ["one"] });
  harness.writeNotes([note("a", "A private note")]);
  const draftKey = `${harness.ownership.LOCAL_NOTE_DRAFT_KEY_PREFIX}${course.id}:one`;
  harness.ownership.writeLearnerDeviceValue(draftKey, "A unfinished draft");
  const before = [harness.localStorage.getItem(harness.ownership.LOCAL_PROGRESS_KEY), harness.localStorage.getItem(harness.noteKey), harness.localStorage.getItem(draftKey)];
  for (const viewerId of [null, "learner-b"]) {
    assert.equal(harness.localProgress.readCourseProgress(course.id, viewerId), null);
    assert.equal(harness.localNotes.readLocalNotes(course.id, "one", viewerId).length, 0);
    assert.equal(harness.ownership.canAccessLocalLearnerData(viewerId), false);
    assert.equal(harness.localProgress.writeCoursePlaybackPosition(course.id, "two", 9, [], viewerId), false);
    assert.equal(harness.localProgress.setLocalLessonCompletion(course.id, "two", true, viewerId), null);
  }
  await harness.remote.migrateLocalCourseProgress("learner-b", course);
  await harness.remote.migrateLocalNotes("learner-b", course, course.syllabus[0]);
  assert.equal(harness.calls.some((call) => call.action !== "select"), false);
  assert.deepEqual([harness.localStorage.getItem(harness.ownership.LOCAL_PROGRESS_KEY), harness.localStorage.getItem(harness.noteKey), harness.localStorage.getItem(draftKey)], before);
  const restored = harness.localProgress.readCourseProgress(course.id, USER_ID);
  assert.equal(restored.positionSecondsByLesson.three, 40);
  assert.deepEqual(Array.from(restored.completedLessonIds), ["one"]);
  assert.equal(harness.localNotes.readLocalNotes(course.id, "one", USER_ID)[0].body, "A private note");
});

for (const [label, raw] of uncertainNoteFixtures) {
  test(`notes reading and migration preserve exact ${label} without uploading a subset`, async () => {
    const harness = createHarness();
    seedRaw(harness, harness.noteKey, raw);

    harness.localNotes.readLocalNotes(course.id, course.syllabus[0].id, USER_ID);
    assert.equal(harness.localStorage.getItem(harness.noteKey), raw);
    assert.notEqual(harness.ownership.getLocalLearnerMigrationOutcome(USER_ID), "settled");
    await assert.rejects(
      harness.remote.migrateLocalNotes(USER_ID, course, course.syllabus[0]),
      (error) => error.message === "unverified_device_notes",
    );

    assert.equal(harness.localStorage.getItem(harness.noteKey), raw);
    assert.notEqual(harness.ownership.getLocalLearnerMigrationOutcome(USER_ID), "settled");
    assert.equal(harness.calls.filter((request) => request.action === "insert").length, 0);
    assert.equal(harness.rows.notes.length, 0);
  });

  test(`session-only notes preserve exact ${label} through reading and migration`, async () => {
    const harness = createHarness();
    seedRaw(harness, harness.noteKey, raw, "sessionStorage");

    harness.localNotes.readLocalNotes(course.id, course.syllabus[0].id, USER_ID);
    assert.equal(harness.sessionStorage.getItem(harness.noteKey), raw);
    assert.equal(harness.localStorage.getItem(harness.noteKey), null);
    assert.notEqual(harness.ownership.getLocalLearnerMigrationOutcome(USER_ID), "settled");
    await assert.rejects(
      harness.remote.migrateLocalNotes(USER_ID, course, course.syllabus[0]),
      (error) => error.message === "unverified_device_notes",
    );

    assert.equal(harness.sessionStorage.getItem(harness.noteKey), raw);
    assert.equal(harness.localStorage.getItem(harness.noteKey), null);
    assert.equal(harness.calls.filter((request) => request.action === "insert").length, 0);
    assert.notEqual(harness.ownership.getLocalLearnerMigrationOutcome(USER_ID), "settled");
  });

  for (const storageName of ["localStorage", "sessionStorage"]) {
    test(`guarded notes writes preserve exact ${label} in ${storageName}`, () => {
      const harness = createHarness();
      seedRaw(harness, harness.noteKey, raw, storageName);
      const nextNotes = [note("new-note", "Do not overwrite an uncertain source")];

      assert.equal(harness.localNotes.writeLocalNotes(
        course.id, course.syllabus[0].id, nextNotes, USER_ID,
      ), false);
      assert.equal(harness[storageName].getItem(harness.noteKey), raw);
      const otherStorageName = storageName === "localStorage" ? "sessionStorage" : "localStorage";
      assert.equal(harness[otherStorageName].getItem(harness.noteKey), null);
      assert.notEqual(harness.ownership.getLocalLearnerMigrationOutcome(USER_ID), "settled");
    });
  }
}

for (const [label, raw] of uncertainProgressFixtures) {
  test(`progress reading never removes exact ${label}`, () => {
    const harness = createHarness();
    const key = harness.ownership.LOCAL_PROGRESS_KEY;
    seedRaw(harness, key, raw);

    harness.localProgress.readLearningProgress(USER_ID);
    assert.equal(harness.localStorage.getItem(key), raw);
    harness.localProgress.readCourseProgress(course.id, USER_ID);
    assert.equal(harness.localStorage.getItem(key), raw);
    assert.notEqual(harness.ownership.getLocalLearnerMigrationOutcome(USER_ID), "settled");
  });

  for (const [operation, write] of [
    ["course completion writes", (harness) => harness.localProgress.writeCourseProgress(
      course.id, "one", ["one"], USER_ID,
    )],
    ["single-lecture completion writes", (harness) => Boolean(harness.localProgress.setLocalLessonCompletion(
      course.id, "one", true, USER_ID,
    ))],
    ["playback writes", (harness) => harness.localProgress.writeCoursePlaybackPosition(
      course.id, "one", 80, [], USER_ID,
    )],
    ["course progress removal", (harness) => harness.localProgress.removeCourseProgress(course.id, USER_ID)],
  ]) {
    test(`${operation} do not overwrite exact ${label}`, () => {
      const harness = createHarness();
      const key = harness.ownership.LOCAL_PROGRESS_KEY;
      seedRaw(harness, key, raw);

      assert.equal(write(harness), false);
      assert.equal(harness.localStorage.getItem(key), raw);
      assert.equal(harness.sessionStorage.getItem(key), null);
    });
  }

  test(`progress migration retains exact ${label} without uploading a subset`, async () => {
    const harness = createHarness();
    const key = harness.ownership.LOCAL_PROGRESS_KEY;
    seedRaw(harness, key, raw);

    assert.equal(await harness.remote.migrateLocalCourseProgress(USER_ID, course), false);
    assert.equal(harness.localStorage.getItem(key), raw);
    assert.notEqual(harness.ownership.getLocalLearnerMigrationOutcome(USER_ID), "settled");
    assert.equal(harness.calls.filter((request) =>
      request.action === "insert" || request.action === "update" || request.action === "rpc"
    ).length, 0);
  });

  test(`session-only progress retains exact ${label} without promotion or overwrite`, async () => {
    const harness = createHarness();
    const key = harness.ownership.LOCAL_PROGRESS_KEY;
    seedRaw(harness, key, raw, "sessionStorage");

    harness.localProgress.readLearningProgress(USER_ID);
    assert.equal(harness.sessionStorage.getItem(key), raw);
    assert.equal(harness.localStorage.getItem(key), null);
    assert.equal(harness.localProgress.writeCourseProgress(course.id, "one", [], USER_ID), false);
    assert.equal(harness.localProgress.writeCoursePlaybackPosition(course.id, "one", 80, [], USER_ID), false);
    assert.equal(harness.sessionStorage.getItem(key), raw);
    assert.equal(harness.localStorage.getItem(key), null);
    assert.equal(await harness.remote.migrateLocalCourseProgress(USER_ID, course), false);
    assert.equal(harness.sessionStorage.getItem(key), raw);
    assert.equal(harness.localStorage.getItem(key), null);
    assert.equal(harness.rows.lecture_progress.length, 0);
    assert.notEqual(harness.ownership.getLocalLearnerMigrationOutcome(USER_ID), "settled");
  });
}

test("guarded notes writes accept an absent source and persist only the known device note shape", () => {
  const harness = createHarness();
  const nextNote = {
    ...note("new-device-note", "A normal device note"), remoteId: null, syncVersion: 1,
  };

  assert.equal(harness.localNotes.writeLocalNotes(
    course.id, course.syllabus[0].id, [nextNote], USER_ID,
  ), true);
  assert.deepEqual(JSON.parse(harness.localStorage.getItem(harness.noteKey)), [
    note("new-device-note", "A normal device note"),
  ]);
  assert.equal(harness.ownership.getLocalLearnerOwnership(USER_ID).kind, "owned");
});

test("guarded notes writes accept a valid source while preserving the known device note fields", () => {
  const harness = createHarness();
  const original = { ...note("existing", "Original valid note"), timestampSeconds: 42 };
  harness.writeNotes([original]);
  const edited = {
    ...original, body: "Edited valid note", updatedAt: "2026-09-30T00:01:00.000Z",
  };
  const appended = note("appended", "Another normal note");

  assert.equal(harness.localNotes.writeLocalNotes(
    course.id, course.syllabus[0].id, [edited, appended], USER_ID,
  ), true);
  assert.deepEqual(JSON.parse(harness.localStorage.getItem(harness.noteKey)), [edited, appended]);
});

test("guarded notes writes reject invalid new records without replacing a valid original", () => {
  const harness = createHarness();
  const original = note("original", "Keep a valid original");
  harness.writeNotes([original]);
  const raw = harness.localStorage.getItem(harness.noteKey);

  assert.equal(harness.localNotes.writeLocalNotes(
    course.id, course.syllabus[0].id, [{ ...original, body: "" }], USER_ID,
  ), false);
  assert.equal(harness.localStorage.getItem(harness.noteKey), raw);
});

test("a readable empty source accepts a verified session-only notes write when local writes are denied", () => {
  const harness = createHarness();
  const siblingKey = harness.noteSchema.getLocalNotesKey(course.id, course.syllabus[1].id);
  const siblingRaw = "[uncertain sibling notes";
  const progressKey = harness.ownership.LOCAL_PROGRESS_KEY;
  const progressRaw = "{uncertain unrelated progress";
  seedRaw(harness, siblingKey, siblingRaw);
  seedRaw(harness, progressKey, progressRaw, "sessionStorage");
  const setItem = harness.localStorage.setItem.bind(harness.localStorage);
  harness.localStorage.setItem = (key, value) => {
    if (key === harness.noteKey) throw new Error("Local persistence denied");
    return setItem(key, value);
  };
  const nextNote = note("session-fallback", "Preserved in verified session storage");

  assert.equal(harness.localNotes.writeLocalNotes(
    course.id, course.syllabus[0].id, [nextNote], USER_ID,
  ), true);
  assert.equal(harness.localStorage.getItem(harness.noteKey), null);
  assert.equal(harness.sessionStorage.getItem(harness.noteKey), JSON.stringify([nextNote]));
  assert.equal(harness.localStorage.getItem(siblingKey), siblingRaw);
  assert.equal(harness.sessionStorage.getItem(siblingKey), null);
  assert.equal(harness.localStorage.getItem(progressKey), null);
  assert.equal(harness.sessionStorage.getItem(progressKey), progressRaw);
});

for (const source of ["notes", "progress"]) {
  test(`${source} owner switch immediately after claim prevents upload and exact raw cleanup`, async () => {
    const harness = createHarness();
    if (source === "notes") harness.writeNotes([note("ownership-race", "Retain for the new device owner")]);
    else harness.writeProgress(progress);
    const key = source === "notes" ? harness.noteKey : harness.ownership.LOCAL_PROGRESS_KEY;
    const raw = harness.localStorage.getItem(key);
    const markerKey = harness.ownership.LOCAL_LEARNER_OWNER_KEY;
    const changedMarker = JSON.stringify({ ownerId: "learner-b", claimedAt: NOW });
    const originalCanMigrate = harness.ownership.canMigrateLocalLearnerDataSafely;
    let switched = false;
    harness.ownership.canMigrateLocalLearnerDataSafely = async (userId) => {
      const allowed = await originalCanMigrate(userId);
      assert.equal(allowed, true);
      harness.localStorage.setItem(markerKey, changedMarker);
      harness.sessionStorage.setItem(markerKey, changedMarker);
      switched = true;
      return allowed;
    };

    if (source === "notes") {
      await assert.rejects(
        harness.remote.migrateLocalNotes(USER_ID, course, course.syllabus[0]),
        (error) => error.message === "unverified_device_notes",
      );
    } else {
      assert.equal(await harness.remote.migrateLocalCourseProgress(USER_ID, course), false);
    }

    assert.equal(switched, true);
    assert.equal(harness.localStorage.getItem(key), raw);
    assert.equal(harness.sessionStorage.getItem(key), null);
    assert.equal(harness.localStorage.getItem(markerKey), changedMarker);
    assert.equal(harness.sessionStorage.getItem(markerKey), changedMarker);
    assert.equal(harness.calls.filter((request) =>
      request.action === "insert" || request.action === "update" || request.action === "rpc"
    ).length, 0);
  });
}

for (const source of ["notes", "progress"]) {
  test(`${source} captured foreign owner blocks guarded writes and migration despite current ownership`, async () => {
    const harness = createHarness();
    if (source === "notes") harness.writeNotes([note("captured-owner", "Keep the real owner's data")]);
    else harness.writeProgress(progress);
    const key = source === "notes" ? harness.noteKey : harness.ownership.LOCAL_PROGRESS_KEY;
    const raw = harness.localStorage.getItem(key);
    const markerKey = harness.ownership.LOCAL_LEARNER_OWNER_KEY;
    const realMarkers = [harness.localStorage, harness.sessionStorage].map((storage) => storage.getItem(markerKey));
    const foreignMarker = JSON.stringify({ ownerId: "learner-b", claimedAt: NOW });
    const originalCapture = harness.ownership.captureLearnerDeviceValue;
    harness.ownership.captureLearnerDeviceValue = (requestedKey) => {
      const captured = originalCapture(requestedKey);
      if (!captured || requestedKey !== key) return captured;
      return {
        ...captured,
        scopes: captured.scopes.map((scope) => ({ ...scope, ownerMarker: foreignMarker })),
      };
    };

    assert.equal(harness.ownership.getLocalLearnerOwnership(USER_ID).ownedByViewer, true);
    if (source === "notes") {
      assert.equal(harness.localNotes.writeLocalNotes(
        course.id, course.syllabus[0].id, [note("replacement", "Must not trust the current owner alone")], USER_ID,
      ), false);
      await assert.rejects(
        harness.remote.migrateLocalNotes(USER_ID, course, course.syllabus[0]),
        (error) => error.message === "unverified_device_notes",
      );
    } else {
      assert.equal(harness.localProgress.writeCourseProgress(course.id, "one", [], USER_ID), false);
      assert.equal(harness.localProgress.writeCoursePlaybackPosition(course.id, "one", 80, [], USER_ID), false);
      assert.equal(await harness.remote.migrateLocalCourseProgress(USER_ID, course), false);
    }

    assert.equal(harness.localStorage.getItem(key), raw);
    assert.equal(harness.sessionStorage.getItem(key), null);
    assert.equal(harness.localStorage.getItem(markerKey), realMarkers[0]);
    assert.equal(harness.sessionStorage.getItem(markerKey), realMarkers[1]);
    assert.equal(harness.calls.filter((request) =>
      request.action === "insert" || request.action === "update" || request.action === "rpc"
    ).length, 0);
  });

  for (const change of ["new session copy", "new owner marker"]) {
    test(`${source} initially missing source rejects a write when setItem creates a ${change}`, () => {
      const harness = createHarness();
      const siblingKey = harness.noteSchema.getLocalNotesKey(course.id, course.syllabus[1].id);
      const siblingRaw = JSON.stringify([note("existing-sibling", "Establish the initial owner")]);
      seedRaw(harness, siblingKey, siblingRaw);
      const key = source === "notes" ? harness.noteKey : harness.ownership.LOCAL_PROGRESS_KEY;
      const markerKey = harness.ownership.LOCAL_LEARNER_OWNER_KEY;
      const foreignMarker = JSON.stringify({ ownerId: "learner-b", claimedAt: NOW });
      const lateSessionRaw = source === "notes" ? "[late uncertain session notes" : "{late uncertain session progress";
      const originalSetItem = harness.localStorage.setItem.bind(harness.localStorage);
      let changedDuringWrite = false;
      harness.localStorage.setItem = (requestedKey, value) => {
        originalSetItem(requestedKey, value);
        if (requestedKey !== key || changedDuringWrite) return;
        changedDuringWrite = true;
        if (change === "new session copy") {
          harness.sessionStorage.setItem(key, lateSessionRaw);
        } else {
          originalSetItem(markerKey, foreignMarker);
          harness.sessionStorage.setItem(markerKey, foreignMarker);
        }
      };
      assert.equal(harness.localStorage.getItem(key), null);
      assert.equal(harness.sessionStorage.getItem(key), null);

      const stored = source === "notes"
        ? harness.localNotes.writeLocalNotes(
          course.id, course.syllabus[0].id, [note("attempted", "Attempted new device note")], USER_ID,
        )
        : harness.localProgress.writeCourseProgress(course.id, "one", [], USER_ID);

      assert.equal(stored, false);
      assert.equal(changedDuringWrite, true);
      assert.equal(harness.localStorage.getItem(siblingKey), siblingRaw);
      if (change === "new session copy") {
        assert.equal(harness.sessionStorage.getItem(key), lateSessionRaw);
      } else {
        // A new owner can make even our just-written value foreign. Do not
        // require deleting that value as a condition of reporting failure.
        assert.equal(harness.localStorage.getItem(markerKey), foreignMarker);
        assert.equal(harness.sessionStorage.getItem(markerKey), foreignMarker);
      }
    });
  }
}

test("valid progress remains writable and preserves prior playback plus other courses", () => {
  const harness = createHarness();
  const key = harness.ownership.LOCAL_PROGRESS_KEY;
  const otherProgress = { ...progress, lessonId: "one", positionSecondsByLesson: { one: 10 } };
  seedRaw(harness, key, JSON.stringify({ [course.id]: progress, "other-course": otherProgress }));

  assert.equal(harness.localProgress.writeCourseProgress(course.id, "two", ["one", "one"], USER_ID), true);
  let stored = JSON.parse(harness.localStorage.getItem(key));
  assert.deepEqual(stored[course.id].completedLessonIds, ["one"]);
  assert.deepEqual(stored[course.id].positionSecondsByLesson, progress.positionSecondsByLesson);
  assert.deepEqual(stored["other-course"], otherProgress);
  assert.equal(harness.localProgress.writeCoursePlaybackPosition(course.id, "two", 180.9, ["one"], USER_ID), true);
  stored = JSON.parse(harness.localStorage.getItem(key));
  assert.equal(stored[course.id].positionSecondsByLesson.two, 180);
  assert.equal(stored[course.id].positionSecondsByLesson.one, 75);
  assert.deepEqual(stored["other-course"], otherProgress);
});

test("an absent progress source accepts a new normal progress write", () => {
  const harness = createHarness();

  assert.equal(harness.localProgress.writeCourseProgress(course.id, "one", [], USER_ID), true);
  const stored = JSON.parse(harness.localStorage.getItem(harness.ownership.LOCAL_PROGRESS_KEY));
  assert.equal(stored[course.id].lessonId, "one");
  assert.deepEqual(stored[course.id].completedLessonIds, []);
});

test("a stale navigation and two hours of periodic checkpoints cannot erase another tab's completion", () => {
  const h = createHarness();
  const completed = h.localProgress.setLocalLessonCompletion(course.id, "one", true, USER_ID);
  assert.deepEqual([...completed.completedLessonIds], ["one"]);
  assert.equal(h.localProgress.writeCourseProgress(course.id, "two", [], USER_ID, { preserveCompletion: true }), true);
  for (let seconds = 15; seconds <= 7200; seconds += 15) {
    assert.equal(h.localProgress.writeCoursePlaybackPosition(course.id, "two", seconds, [], USER_ID, { preserveCompletion: true }), true);
  }
  const restored = h.localProgress.readCourseProgress(course.id, USER_ID);
  assert.deepEqual([...restored.completedLessonIds], ["one"]);
  assert.equal(restored.positionSecondsByLesson.two, 7200);
  const withTwo = h.localProgress.setLocalLessonCompletion(course.id, "two", true, USER_ID);
  assert.deepEqual([...withTwo.completedLessonIds], ["one", "two"]);
  const undoOne = h.localProgress.setLocalLessonCompletion(course.id, "one", false, USER_ID);
  assert.deepEqual([...undoOne.completedLessonIds], ["two"], "undo changes only its own lecture");
});

test("a passive checkpoint preserves the last selected lecture and every other course's records", () => {
  const h = createHarness();
  h.localProgress.writeCourseProgress(course.id, "two", ["two"], USER_ID);
  const selectedAt = h.localProgress.readCourseProgress(course.id, USER_ID).updatedAt;
  h.localProgress.writeCourseProgress("other-course", "other-one", ["other-one"], USER_ID);
  h.localProgress.writeCoursePlaybackPosition(course.id, "one", 125, [], USER_ID, {
    preserveCompletion: true, preserveLastLesson: true,
  });
  const stored = h.localProgress.readCourseProgress(course.id, USER_ID);
  assert.equal(stored.lessonId, "two", "an old background tab must not take over the resume destination");
  assert.equal(stored.updatedAt, selectedAt, "a background checkpoint must not fabricate a newer selection time");
  assert.equal(stored.positionSecondsByLesson.one, 125);
  assert.deepEqual([...stored.completedLessonIds], ["two"]);
  assert.deepEqual([...h.localProgress.readCourseProgress("other-course", USER_ID).completedLessonIds], ["other-one"]);
});

test("interleaved lectures and courses preserve independent positions, completions and explicit selection", () => {
  const h = createHarness();
  const options = { preserveCompletion: true, preserveLastLesson: true };
  h.localProgress.writeCourseProgress(course.id, "three", [], USER_ID);
  h.localProgress.writeCourseProgress("other-course", "one", [], USER_ID);
  for (let tick = 1; tick <= 80; tick++) {
    h.localProgress.writeCoursePlaybackPosition(course.id, "one", tick * 2, [], USER_ID, options);
    h.localProgress.writeCoursePlaybackPosition("other-course", "one", tick * 3, [], USER_ID, options);
    h.localProgress.writeCoursePlaybackPosition(course.id, "two", tick * 4, [], USER_ID, options);
  }
  h.localProgress.setLocalLessonCompletion(course.id, "one", true, USER_ID);
  h.localProgress.setLocalLessonCompletion(course.id, "two", true, USER_ID);
  h.localProgress.setLocalLessonCompletion("other-course", "one", true, USER_ID);
  h.localProgress.writeCourseProgress(course.id, "three", [], USER_ID, { preserveCompletion: true });
  h.localProgress.writeCoursePlaybackPosition(course.id, "two", 321, [], USER_ID, options);
  const main = h.localProgress.readCourseProgress(course.id, USER_ID);
  assert.equal(main.lessonId, "three");
  assert.deepEqual([...main.completedLessonIds], ["one", "two"]);
  assert.deepEqual({ ...main.positionSecondsByLesson }, { one: 160, two: 321 });
  const other = h.localProgress.readCourseProgress("other-course", USER_ID);
  assert.equal(other.positionSecondsByLesson.one, 240);
  assert.deepEqual([...other.completedLessonIds], ["one"]);
});

test("stale note collections cannot overwrite another tab's new, edited or deleted notes", () => {
  const h = createHarness();
  const first = note("first", "First note");
  const second = note("second", "Other tab's note");
  h.writeNotes([first]);
  const stale = h.localNotes.readLocalNotes(course.id, "one", USER_ID);
  h.writeNotes([first, second]);
  assert.equal(h.localNotes.writeLocalNotes(course.id, "one", [note("mine", "New draft")], USER_ID, stale), false);
  assert.equal(h.localNotes.readLocalNotes(course.id, "one", USER_ID).length, 2);
  const current = h.localNotes.readLocalNotes(course.id, "one", USER_ID);
  assert.equal(h.localNotes.writeLocalNotes(course.id, "one", [...current, note("mine", "New draft")], USER_ID, current), true);
  h.writeNotes([{ ...first, body: "Edited elsewhere" }]);
  assert.equal(h.localNotes.writeLocalNotes(course.id, "one", [], USER_ID, stale), false);
  h.writeNotes([]);
  assert.equal(h.localNotes.writeLocalNotes(course.id, "one", [first], USER_ID, stale), false);
});

test("divergent local and session notes retain both exact copies and do not upload either subset", async () => {
  const harness = createHarness();
  const localRaw = JSON.stringify([note("local", "Local note copy")]);
  const sessionRaw = JSON.stringify([note("session", "Session note copy")]);
  seedRaw(harness, harness.noteKey, localRaw);
  seedRaw(harness, harness.noteKey, sessionRaw, "sessionStorage");

  harness.localNotes.readLocalNotes(course.id, course.syllabus[0].id, USER_ID);
  assert.equal(harness.localNotes.writeLocalNotes(
    course.id, course.syllabus[0].id, [note("new", "Do not collapse two sources")], USER_ID,
  ), false);
  await assert.rejects(
    harness.remote.migrateLocalNotes(USER_ID, course, course.syllabus[0]),
    (error) => error.message === "unverified_device_notes",
  );

  assert.equal(harness.localStorage.getItem(harness.noteKey), localRaw);
  assert.equal(harness.sessionStorage.getItem(harness.noteKey), sessionRaw);
  assert.equal(harness.rows.notes.length, 0);
});

test("divergent local and session progress retain both copies through reads, writes, and migration", async () => {
  const harness = createHarness();
  const key = harness.ownership.LOCAL_PROGRESS_KEY;
  const localRaw = JSON.stringify({ [course.id]: progress });
  const sessionRaw = JSON.stringify({ [course.id]: {
    ...progress, positionSecondsByLesson: { one: 200 },
  } });
  seedRaw(harness, key, localRaw);
  seedRaw(harness, key, sessionRaw, "sessionStorage");

  harness.localProgress.readLearningProgress(USER_ID);
  assert.equal(harness.localStorage.getItem(key), localRaw);
  assert.equal(harness.sessionStorage.getItem(key), sessionRaw);
  assert.equal(harness.localProgress.writeCourseProgress(course.id, "one", [], USER_ID), false);
  assert.equal(harness.localProgress.writeCoursePlaybackPosition(course.id, "one", 80, [], USER_ID), false);
  assert.equal(await harness.remote.migrateLocalCourseProgress(USER_ID, course), false);

  assert.equal(harness.localStorage.getItem(key), localRaw);
  assert.equal(harness.sessionStorage.getItem(key), sessionRaw);
  assert.equal(harness.rows.lecture_progress.length, 0);
});

test("equal parsed notes with different local/session raw bytes are not retired or uploaded", async () => {
  const harness = createHarness();
  const localRaw = JSON.stringify([note("same-value", "Exact bytes still matter")]);
  const sessionRaw = ` ${localRaw}\n`;
  seedRaw(harness, harness.noteKey, localRaw);
  seedRaw(harness, harness.noteKey, sessionRaw, "sessionStorage");

  await assert.rejects(
    harness.remote.migrateLocalNotes(USER_ID, course, course.syllabus[0]),
    (error) => error.message === "unverified_device_notes",
  );
  assert.equal(harness.localStorage.getItem(harness.noteKey), localRaw);
  assert.equal(harness.sessionStorage.getItem(harness.noteKey), sessionRaw);
  assert.equal(harness.rows.notes.length, 0);
});

test("equal parsed progress with different local/session raw bytes cannot be overwritten or retired", async () => {
  const harness = createHarness();
  const key = harness.ownership.LOCAL_PROGRESS_KEY;
  const localRaw = JSON.stringify({ [course.id]: progress });
  const sessionRaw = ` ${localRaw}\n`;
  seedRaw(harness, key, localRaw);
  seedRaw(harness, key, sessionRaw, "sessionStorage");

  assert.equal(harness.localProgress.writeCourseProgress(course.id, "one", [], USER_ID), false);
  assert.equal(harness.localProgress.writeCoursePlaybackPosition(course.id, "one", 80, [], USER_ID), false);
  assert.equal(await harness.remote.migrateLocalCourseProgress(USER_ID, course), false);
  assert.equal(harness.localStorage.getItem(key), localRaw);
  assert.equal(harness.sessionStorage.getItem(key), sessionRaw);
  assert.equal(harness.rows.lecture_progress.length, 0);
});

test("valid session-only notes and progress reads never promote or remove their raw source", () => {
  const harness = createHarness();
  const noteRaw = JSON.stringify([note("session-valid", "Valid session note")]);
  const progressKey = harness.ownership.LOCAL_PROGRESS_KEY;
  const progressRaw = JSON.stringify({ [course.id]: progress });
  seedRaw(harness, harness.noteKey, noteRaw, "sessionStorage");
  seedRaw(harness, progressKey, progressRaw, "sessionStorage");

  assert.equal(harness.localNotes.readLocalNotes(course.id, course.syllabus[0].id, USER_ID).length, 1);
  assert.equal(harness.localProgress.readCourseProgress(course.id, USER_ID).lessonId, progress.lessonId);
  assert.equal(harness.localStorage.getItem(harness.noteKey), null);
  assert.equal(harness.localStorage.getItem(progressKey), null);
  assert.equal(harness.sessionStorage.getItem(harness.noteKey), noteRaw);
  assert.equal(harness.sessionStorage.getItem(progressKey), progressRaw);
});

for (const storageName of ["localStorage", "sessionStorage"]) {
  test(`note migration preserves both copies when ${storageName} cannot read the note key`, async () => {
    const harness = createHarness();
    const raw = JSON.stringify([note("unreadable", "Retain through storage failure")]);
    seedRaw(harness, harness.noteKey, raw);
    seedRaw(harness, harness.noteKey, raw, "sessionStorage");
    const storage = harness[storageName];
    const getItem = storage.getItem.bind(storage);
    storage.getItem = (key) => {
      if (key === harness.noteKey) throw new Error("Storage read denied");
      return getItem(key);
    };

    assert.equal(harness.localNotes.writeLocalNotes(
      course.id, course.syllabus[0].id, [note("new", "Do not overwrite unreadable data")], USER_ID,
    ), false);

    await assert.rejects(
      harness.remote.migrateLocalNotes(USER_ID, course, course.syllabus[0]),
      (error) => error.message === "unverified_device_notes",
    );
    storage.getItem = getItem;
    assert.equal(harness.localStorage.getItem(harness.noteKey), raw);
    assert.equal(harness.sessionStorage.getItem(harness.noteKey), raw);
    assert.equal(harness.rows.notes.length, 0);
  });

  test(`progress writes and migration preserve both copies when ${storageName} cannot read progress`, async () => {
    const harness = createHarness();
    const key = harness.ownership.LOCAL_PROGRESS_KEY;
    const raw = JSON.stringify({ [course.id]: progress });
    seedRaw(harness, key, raw);
    seedRaw(harness, key, raw, "sessionStorage");
    const storage = harness[storageName];
    const getItem = storage.getItem.bind(storage);
    storage.getItem = (requestedKey) => {
      if (requestedKey === key) throw new Error("Storage read denied");
      return getItem(requestedKey);
    };

    harness.localProgress.readLearningProgress(USER_ID);
    assert.equal(harness.localProgress.writeCourseProgress(course.id, "one", [], USER_ID), false);
    assert.equal(harness.localProgress.writeCoursePlaybackPosition(course.id, "one", 80, [], USER_ID), false);
    assert.equal(await harness.remote.migrateLocalCourseProgress(USER_ID, course), false);
    storage.getItem = getItem;
    assert.equal(harness.localStorage.getItem(key), raw);
    assert.equal(harness.sessionStorage.getItem(key), raw);
    assert.equal(harness.rows.lecture_progress.length, 0);
  });
}

test("failed progress storage writes preserve exact prior copies", () => {
  const harness = createHarness();
  const key = harness.ownership.LOCAL_PROGRESS_KEY;
  const raw = JSON.stringify({ [course.id]: progress });
  seedRaw(harness, key, raw);
  seedRaw(harness, key, raw, "sessionStorage");
  for (const storage of [harness.localStorage, harness.sessionStorage]) {
    const setItem = storage.setItem.bind(storage);
    storage.setItem = (requestedKey, value) => {
      if (requestedKey === key) throw new Error("Storage write denied");
      return setItem(requestedKey, value);
    };
  }

  assert.equal(harness.localProgress.writeCourseProgress(course.id, "one", [], USER_ID), false);
  assert.equal(harness.localProgress.writeCoursePlaybackPosition(course.id, "one", 80, [], USER_ID), false);
  assert.equal(harness.localStorage.getItem(key), raw);
  assert.equal(harness.sessionStorage.getItem(key), raw);
});

test("notes cleanup denied by storage preserves raw copies and remains pending", async () => {
  const harness = createHarness();
  const raw = JSON.stringify([note("blocked-cleanup", "Uploaded but retained safely")]);
  seedRaw(harness, harness.noteKey, raw);
  seedRaw(harness, harness.noteKey, raw, "sessionStorage");
  for (const storage of [harness.localStorage, harness.sessionStorage]) {
    const removeItem = storage.removeItem.bind(storage);
    storage.removeItem = (key) => {
      if (key === harness.noteKey) throw new Error("Storage cleanup denied");
      return removeItem(key);
    };
  }

  await harness.remote.migrateLocalNotes(USER_ID, course, course.syllabus[0]);
  assert.equal(harness.localStorage.getItem(harness.noteKey), raw);
  assert.equal(harness.sessionStorage.getItem(harness.noteKey), raw);
  assert.equal(harness.rows.notes.length, 1);
  assert.equal(harness.ownership.getLocalLearnerMigrationOutcome(USER_ID), "pending");
  await harness.remote.migrateLocalNotes(USER_ID, course, course.syllabus[0]);
  assert.equal(harness.rows.notes.length, 1);
});

test("progress cleanup denied by storage preserves raw copies and remains pending", async () => {
  const harness = createHarness();
  const key = harness.ownership.LOCAL_PROGRESS_KEY;
  const raw = JSON.stringify({ [course.id]: progress });
  seedRaw(harness, key, raw);
  seedRaw(harness, key, raw, "sessionStorage");
  for (const storage of [harness.localStorage, harness.sessionStorage]) {
    const removeItem = storage.removeItem.bind(storage);
    storage.removeItem = (requestedKey) => {
      if (requestedKey === key) throw new Error("Storage cleanup denied");
      return removeItem(requestedKey);
    };
  }

  assert.equal(await harness.remote.migrateLocalCourseProgress(USER_ID, course), false);
  assert.equal(harness.localStorage.getItem(key), raw);
  assert.equal(harness.sessionStorage.getItem(key), raw);
  assert.equal(harness.rows.lecture_progress.length, 3);
  assert.equal(harness.ownership.getLocalLearnerMigrationOutcome(USER_ID), "pending");
});

for (const storageName of ["localStorage", "sessionStorage"]) {
  test(`one-scope ${storageName} notes cleanup failure retains both raw copies`, async () => {
    const harness = createHarness();
    const raw = JSON.stringify([note("cleanup-failure", "Keep both copies after failed cleanup")]);
    seedRaw(harness, harness.noteKey, raw);
    seedRaw(harness, harness.noteKey, raw, "sessionStorage");
    const storage = harness[storageName];
    const removeItem = storage.removeItem.bind(storage);
    storage.removeItem = (key) => {
      if (key === harness.noteKey) throw new Error("One storage cleanup denied");
      return removeItem(key);
    };

    await harness.remote.migrateLocalNotes(USER_ID, course, course.syllabus[0]);
    assert.equal(harness.localStorage.getItem(harness.noteKey), raw);
    assert.equal(harness.sessionStorage.getItem(harness.noteKey), raw);
    assert.equal(harness.ownership.getLocalLearnerMigrationOutcome(USER_ID), "pending");
  });

  test(`one-scope ${storageName} progress cleanup failure retains both raw copies`, async () => {
    const harness = createHarness();
    const key = harness.ownership.LOCAL_PROGRESS_KEY;
    const raw = JSON.stringify({ [course.id]: progress });
    seedRaw(harness, key, raw);
    seedRaw(harness, key, raw, "sessionStorage");
    const storage = harness[storageName];
    const removeItem = storage.removeItem.bind(storage);
    storage.removeItem = (requestedKey) => {
      if (requestedKey === key) throw new Error("One storage cleanup denied");
      return removeItem(requestedKey);
    };

    assert.equal(await harness.remote.migrateLocalCourseProgress(USER_ID, course), false);
    assert.equal(harness.localStorage.getItem(key), raw);
    assert.equal(harness.sessionStorage.getItem(key), raw);
    assert.equal(harness.ownership.getLocalLearnerMigrationOutcome(USER_ID), "pending");
  });
}

for (const [label, changedRaw] of [
  ["whitespace-only byte change", (original) => `  ${JSON.stringify([original])}\n`],
  ["invalid record appended", (original) => JSON.stringify([original, { id: "invalid", body: "" }])],
]) {
  test(`note cleanup compares exact raw snapshot after ${label} during upload`, async () => {
    const uploadStarted = deferred();
    const releaseUpload = deferred();
    const harness = createHarness(async (request) => {
      if (isNoteCreate(request)) {
        uploadStarted.resolve();
        await releaseUpload.promise;
      }
    });
    const original = note("same-parsed-note", "Original note body");
    harness.writeNotes([original]);
    const migrating = harness.remote.migrateLocalNotes(USER_ID, course, course.syllabus[0]);
    await uploadStarted.promise;
    const updatedRaw = changedRaw(original);
    harness.localStorage.setItem(harness.noteKey, updatedRaw);
    releaseUpload.resolve();
    await migrating;

    assert.equal(harness.localStorage.getItem(harness.noteKey), updatedRaw);
    assert.deepEqual(harness.rows.notes.map((row) => row.body), [original.body]);
    assert.equal(harness.ownership.getLocalLearnerMigrationOutcome(USER_ID), "pending");
  });
}

test("progress cleanup compares exact raw bytes after a whitespace-only change during upload", async () => {
  const uploadStarted = deferred();
  const releaseUpload = deferred();
  const harness = createHarness(async (request) => {
    if (request.table === "lecture_progress" && request.action === "insert") {
      uploadStarted.resolve();
      await releaseUpload.promise;
    }
  });
  harness.writeProgress(progress);
  const key = harness.ownership.LOCAL_PROGRESS_KEY;
  const migrating = harness.remote.migrateLocalCourseProgress(USER_ID, course);
  await uploadStarted.promise;
  const changedRaw = ` ${JSON.stringify({ [course.id]: progress }, null, 2)}\n`;
  harness.localStorage.setItem(key, changedRaw);
  releaseUpload.resolve();

  assert.equal(await migrating, false);
  assert.equal(harness.localStorage.getItem(key), changedRaw);
});

test("an invalid progress sibling added during upload prevents any raw cleanup", async () => {
  const uploadStarted = deferred();
  const releaseUpload = deferred();
  const harness = createHarness(async (request) => {
    if (request.table === "lecture_progress" && request.action === "insert") {
      uploadStarted.resolve();
      await releaseUpload.promise;
    }
  });
  harness.writeProgress(progress);
  const key = harness.ownership.LOCAL_PROGRESS_KEY;
  const migrating = harness.remote.migrateLocalCourseProgress(USER_ID, course);
  await uploadStarted.promise;
  const changedRaw = JSON.stringify({ [course.id]: progress, "future-course": { unsupported: true } });
  harness.localStorage.setItem(key, changedRaw);
  releaseUpload.resolve();

  assert.equal(await migrating, false);
  assert.equal(harness.localStorage.getItem(key), changedRaw);
});

for (const source of ["notes", "progress"]) {
  test(`${source} owner-marker byte change during upload prevents raw cleanup`, async () => {
    const uploadStarted = deferred();
    const releaseUpload = deferred();
    const harness = createHarness(async (request) => {
      if (source === "notes" ? isNoteCreate(request) : request.action === "insert" && request.table === "lecture_progress") {
        uploadStarted.resolve();
        await releaseUpload.promise;
      }
    });
    if (source === "notes") harness.writeNotes([note("owner-check", "Keep the owner snapshot")]);
    else harness.writeProgress(progress);
    const key = source === "notes" ? harness.noteKey : harness.ownership.LOCAL_PROGRESS_KEY;
    const raw = harness.localStorage.getItem(key);
    const migrating = source === "notes"
      ? harness.remote.migrateLocalNotes(USER_ID, course, course.syllabus[0])
      : harness.remote.migrateLocalCourseProgress(USER_ID, course);
    await uploadStarted.promise;
    const markerKey = harness.ownership.LOCAL_LEARNER_OWNER_KEY;
    const changedMarker = ` ${harness.localStorage.getItem(markerKey)}\n`;
    harness.localStorage.setItem(markerKey, changedMarker);
    releaseUpload.resolve();
    const migrated = await migrating;

    if (source === "progress") assert.equal(migrated, false);
    assert.equal(harness.localStorage.getItem(key), raw);
    assert.equal(harness.localStorage.getItem(markerKey), changedMarker);
    assert.equal(harness.ownership.getLocalLearnerMigrationOutcome(USER_ID), "pending");
  });
}

test("a valid empty notes array changed only in whitespace during the remote read is retained", async () => {
  const readStarted = deferred();
  const releaseRead = deferred();
  const harness = createHarness(async (request) => {
    if (request.table === "notes" && request.action === "select") {
      readStarted.resolve();
      await releaseRead.promise;
    }
  });
  harness.localStorage.setItem(harness.noteKey, "[]");
  const migrating = harness.remote.migrateLocalNotes(USER_ID, course, course.syllabus[0]);
  await readStarted.promise;
  harness.localStorage.setItem(harness.noteKey, "  []\n");
  releaseRead.resolve();
  await migrating;

  assert.equal(harness.localStorage.getItem(harness.noteKey), "  []\n");
  assert.equal(harness.rows.notes.length, 0);
});

test("a session note copy created during upload prevents cleanup of both raw sources", async () => {
  const uploadStarted = deferred();
  const releaseUpload = deferred();
  const harness = createHarness(async (request) => {
    if (isNoteCreate(request)) {
      uploadStarted.resolve();
      await releaseUpload.promise;
    }
  });
  const original = note("original-copy", "Initially valid local note");
  harness.writeNotes([original]);
  const localRaw = harness.localStorage.getItem(harness.noteKey);
  const migrating = harness.remote.migrateLocalNotes(USER_ID, course, course.syllabus[0]);
  await uploadStarted.promise;
  const sessionRaw = JSON.stringify([original, { id: "unsupported", body: "" }]);
  harness.sessionStorage.setItem(harness.noteKey, sessionRaw);
  releaseUpload.resolve();
  await migrating;

  assert.equal(harness.localStorage.getItem(harness.noteKey), localRaw);
  assert.equal(harness.sessionStorage.getItem(harness.noteKey), sessionRaw);
  assert.equal(harness.rows.notes.length, 1);
});

test("normal valid note migration uploads all notes and clears matching device copies", async () => {
  const harness = createHarness();
  const notes = [note("first", "First valid note"), note("second", "Second valid note")];
  const raw = JSON.stringify(notes);
  seedRaw(harness, harness.noteKey, raw);
  seedRaw(harness, harness.noteKey, raw, "sessionStorage");

  const migrated = await harness.remote.migrateLocalNotes(USER_ID, course, course.syllabus[0]);

  assert.deepEqual(Array.from(migrated, (item) => item.body), notes.map((item) => item.body));
  assert.deepEqual(harness.rows.notes.map((row) => row.body), notes.map((item) => item.body));
  assert.equal(harness.localStorage.getItem(harness.noteKey), null);
  assert.equal(harness.sessionStorage.getItem(harness.noteKey), null);
  assert.equal(harness.ownership.getLocalLearnerMigrationOutcome(USER_ID), "settled");
});

test("legacy missing optional fields and historical UI metadata remain migratable", async () => {
  const harness = createHarness();
  const notes = [
    { id: "legacy", body: "Legacy note without timestamp or dates" },
    { ...note("ui-local", "UI-created device note"), remoteId: null, syncVersion: 1 },
  ];
  harness.writeNotes(notes);

  await harness.remote.migrateLocalNotes(USER_ID, course, course.syllabus[0]);

  assert.deepEqual(harness.rows.notes.map((row) => [row.body, row.timestamp_seconds]), [
    [notes[0].body, null], [notes[1].body, null],
  ]);
  assert.equal(harness.localStorage.getItem(harness.noteKey), null);
});

test("a fully valid empty notes array is safely cleaned up without uploads", async () => {
  const harness = createHarness();
  harness.localStorage.setItem(harness.noteKey, " [] \n");
  harness.sessionStorage.setItem(harness.noteKey, " [] \n");

  const loaded = await harness.remote.migrateLocalNotes(USER_ID, course, course.syllabus[0]);

  assert.equal(loaded.length, 0);
  assert.equal(harness.calls.filter((request) => request.action === "insert").length, 0);
  assert.equal(harness.localStorage.getItem(harness.noteKey), null);
  assert.equal(harness.sessionStorage.getItem(harness.noteKey), null);
});

test("partial note upload failure retains raw data and retry preserves intentional duplicate multiplicity", async () => {
  const uploadError = { code: "offline", message: "Final note upload failed" };
  let failFinal = true;
  const harness = createHarness(async (request) => {
    if (failFinal && isNoteCreate(request) && request.data.requested_body === "Final note") {
      return { data: null, error: uploadError };
    }
  });
  harness.rows.notes.push({
    id: 100,
    user_id: USER_ID,
    learning_object_id: 1,
    course_revision_id: 3,
    lecture_id: 11,
    body: "Intentional duplicate",
    timestamp_seconds: null,
    created_at: NOW,
    updated_at: NOW,
    sync_version: 1,
  });
  const localNotes = [
    note("duplicate-one", "Intentional duplicate"),
    note("duplicate-two", "Intentional duplicate"),
    note("final", "Final note"),
  ];
  harness.writeNotes(localNotes);
  const raw = harness.localStorage.getItem(harness.noteKey);

  await assert.rejects(
    harness.remote.migrateLocalNotes(USER_ID, course, course.syllabus[0]),
    (error) => error === uploadError,
  );
  assert.equal(harness.localStorage.getItem(harness.noteKey), raw);
  assert.deepEqual(harness.rows.notes.map((row) => row.body), ["Intentional duplicate", "Intentional duplicate"]);

  failFinal = false;
  await harness.remote.migrateLocalNotes(USER_ID, course, course.syllabus[0]);
  assert.deepEqual(harness.rows.notes.map((row) => row.body), [
    "Intentional duplicate", "Intentional duplicate", "Final note",
  ]);
  assert.equal(harness.localStorage.getItem(harness.noteKey), null);
  await harness.remote.migrateLocalNotes(USER_ID, course, course.syllabus[0]);
  assert.equal(harness.rows.notes.length, 3);
});

test("a lost note insert acknowledgement retains raw data and retry observes the stored row without duplication", async () => {
  const acknowledgementError = { code: "offline", message: "Insert acknowledgement lost" };
  let loseAcknowledgement = true;
  const harness = createHarness(async (request) => {
    if (loseAcknowledgement && isNoteCreate(request)) {
      loseAcknowledgement = false;
      harness.rows.notes.push({
        ...structuredClone(noteInsertData(request)),
        id: 77,
        created_at: NOW,
        updated_at: NOW,
        sync_version: 1,
      });
      return { data: null, error: acknowledgementError };
    }
  });
  const localNote = note("ambiguous-acknowledgement", "Stored remotely before the reply was lost");
  harness.writeNotes([localNote]);
  const raw = harness.localStorage.getItem(harness.noteKey);

  await assert.rejects(
    harness.remote.migrateLocalNotes(USER_ID, course, course.syllabus[0]),
    (error) => error === acknowledgementError,
  );
  assert.equal(harness.localStorage.getItem(harness.noteKey), raw);
  assert.equal(harness.rows.notes.length, 1);
  assert.equal(harness.ownership.getLocalLearnerMigrationOutcome(USER_ID), "pending");

  await harness.remote.migrateLocalNotes(USER_ID, course, course.syllabus[0]);
  assert.deepEqual(harness.rows.notes.map((row) => row.body), [localNote.body]);
  assert.equal(harness.calls.filter((request) => isNoteCreate(request)).length, 1);
  assert.equal(harness.localStorage.getItem(harness.noteKey), null);
});

test("a restarted document retries the same local-note UUID while the original create is still uncommitted", async () => {
  const started = deferred(), release = deferred();
  const first = createHarness(async request => {
    if (isNoteCreate(request)) { started.resolve(); await release.promise; }
  });
  const restarted = createHarness();
  const serverNotes = [];
  first.rows.notes = serverNotes; restarted.rows.notes = serverNotes;
  const deviceNote = note("stable-device-note-id", "One note after a process restart");
  first.writeNotes([deviceNote]); restarted.writeNotes([deviceNote]);
  const originalRequest = first.remote.migrateLocalNotes(USER_ID, course, course.syllabus[0]);
  await started.promise;
  await restarted.remote.migrateLocalNotes(USER_ID, course, course.syllabus[0]);
  assert.equal(serverNotes.length, 1);
  const originalId = first.calls.find(isNoteCreate).data.requested_request_id;
  const restartId = restarted.calls.find(isNoteCreate).data.requested_request_id;
  assert.equal(originalId, restartId, "independent documents derive the same request identity without sharing memory");
  release.resolve(); await originalRequest;
  assert.equal(serverNotes.length, 1, "the delayed original cannot create another row after the restarted request commits");
  assert.equal(serverNotes[0].body, deviceNote.body);
  assert.equal(first.localStorage.getItem(first.noteKey), null);
  assert.equal(restarted.localStorage.getItem(restarted.noteKey), null);
});

test("note migration preserves a note appended while upload is pending and retries without duplicates", async () => {
  const uploadStarted = deferred();
  const releaseUpload = deferred();
  let delay = true;
  const harness = createHarness(async (request) => {
    if (delay && isNoteCreate(request)) {
      uploadStarted.resolve();
      await releaseUpload.promise;
    }
  });
  const first = note("first", "Original device note");
  const second = note("second", "Added during upload");
  harness.writeNotes([first]);
  const migrating = harness.remote.migrateLocalNotes(USER_ID, course, course.syllabus[0]);
  await uploadStarted.promise;
  harness.writeNotes([first, second]);
  releaseUpload.resolve();
  await migrating;

  assert.deepEqual(JSON.parse(harness.localStorage.getItem(harness.noteKey)), [first, second]);
  assert.deepEqual(harness.rows.notes.map((row) => row.body), [first.body]);
  assert.equal(harness.ownership.getLocalLearnerOwnership(USER_ID).kind, "owned");

  delay = false;
  await harness.remote.migrateLocalNotes(USER_ID, course, course.syllabus[0]);
  assert.deepEqual(harness.rows.notes.map((row) => row.body), [first.body, second.body]);
  assert.equal(harness.localStorage.getItem(harness.noteKey), null);
  assert.equal(harness.localStorage.getItem(harness.ownership.LOCAL_LEARNER_OWNER_KEY), null);
});

test("note migration preserves a device edit made while the original body is uploading", async () => {
  const uploadStarted = deferred();
  const releaseUpload = deferred();
  const harness = createHarness(async (request) => {
    if (isNoteCreate(request)) {
      uploadStarted.resolve();
      await releaseUpload.promise;
    }
  });
  const original = note("same-note", "Original body");
  const edited = { ...original, body: "Edited during upload", updatedAt: "2026-09-30T00:01:00.000Z" };
  harness.writeNotes([original]);
  const migrating = harness.remote.migrateLocalNotes(USER_ID, course, course.syllabus[0]);
  await uploadStarted.promise;
  harness.writeNotes([edited]);
  releaseUpload.resolve();
  await migrating;

  assert.deepEqual(JSON.parse(harness.localStorage.getItem(harness.noteKey)), [edited]);
  assert.deepEqual(harness.rows.notes.map((row) => row.body), [original.body]);
  assert.equal(harness.ownership.getLocalLearnerMigrationOutcome(USER_ID), "pending");
});

test("an initially empty notes migration keeps a note created before the remote read finishes", async () => {
  const readStarted = deferred();
  const releaseRead = deferred();
  const harness = createHarness(async (request) => {
    if (request.table === "notes" && request.action === "select") {
      readStarted.resolve();
      await releaseRead.promise;
    }
  });
  const migrating = harness.remote.migrateLocalNotes(USER_ID, course, course.syllabus[0]);
  await readStarted.promise;
  const lateNote = note("late", "Created while account notes are loading");
  harness.writeNotes([lateNote]);
  releaseRead.resolve();
  const loaded = await migrating;

  assert.equal(loaded.length, 0);
  assert.deepEqual(JSON.parse(harness.localStorage.getItem(harness.noteKey)), [lateNote]);
  assert.equal(harness.rows.notes.length, 0);
  assert.equal(harness.ownership.getLocalLearnerMigrationOutcome(USER_ID), "pending");
});

test("a partial progress upload failure keeps the original device snapshot and a retry finishes every lesson", async () => {
  const uploadError = { code: "offline", message: "Position upload failed" };
  let failSecondPosition = true;
  const harness = createHarness(async (request) => {
    if (
      failSecondPosition && request.table === "lecture_progress" &&
      request.action === "insert" && request.data.lecture_id === 12
    ) {
      return { data: null, error: uploadError };
    }
  });
  harness.writeProgress(progress);
  const originalRaw = harness.localStorage.getItem(harness.ownership.LOCAL_PROGRESS_KEY);

  await assert.rejects(
    harness.remote.migrateLocalCourseProgress(USER_ID, course),
    (error) => error === uploadError,
  );
  assert.equal(harness.localStorage.getItem(harness.ownership.LOCAL_PROGRESS_KEY), originalRaw);
  assert.deepEqual(harness.rows.lecture_progress.map((row) => row.lecture_id), [11]);
  assert.equal(harness.rows.course_enrollments.length, 0);
  assert.equal(harness.ownership.getLocalLearnerMigrationOutcome(USER_ID), "pending");

  failSecondPosition = false;
  assert.equal(await harness.remote.migrateLocalCourseProgress(USER_ID, course), true);
  assert.deepEqual(harness.rows.lecture_progress.map((row) => [row.lecture_id, row.position_seconds]), [
    [11, 75], [12, 125], [13, 40],
  ]);
  assert.equal(harness.rows.course_enrollments[0].last_lecture_id, 13);
  assert.equal(harness.localStorage.getItem(harness.ownership.LOCAL_PROGRESS_KEY), null);
  assert.equal(harness.ownership.getLocalLearnerMigrationOutcome(USER_ID), "settled");
});

test("progress migration leaves a newer device snapshot in place after uploading its earlier snapshot", async () => {
  const uploadStarted = deferred();
  const releaseUpload = deferred();
  const harness = createHarness(async (request) => {
    if (request.table === "lecture_progress" && request.action === "insert" && request.data.lecture_id === 11) {
      uploadStarted.resolve();
      await releaseUpload.promise;
    }
  });
  harness.writeProgress(progress);
  const migrating = harness.remote.migrateLocalCourseProgress(USER_ID, course);
  await uploadStarted.promise;
  const newerProgress = {
    ...progress,
    positionSecondsByLesson: { ...progress.positionSecondsByLesson, three: 90 },
    updatedAt: "2026-09-30T00:01:00.000Z",
  };
  harness.writeProgress(newerProgress);
  releaseUpload.resolve();

  assert.equal(await migrating, false);
  assert.deepEqual(JSON.parse(harness.localStorage.getItem(harness.ownership.LOCAL_PROGRESS_KEY)), {
    [course.id]: newerProgress,
  });
  assert.deepEqual(harness.rows.lecture_progress.map((row) => [row.lecture_id, row.position_seconds]), [
    [11, 75], [12, 125], [13, 40],
  ]);
  assert.equal(harness.ownership.getLocalLearnerMigrationOutcome(USER_ID), "pending");
});

test("a second migration merges concurrently advanced device progress without regressing the account", async () => {
  const uploadStarted = deferred();
  const releaseUpload = deferred();
  let delay = true;
  const harness = createHarness(async (request) => {
    if (delay && request.table === "lecture_progress" && request.action === "insert" && request.data.lecture_id === 12) {
      uploadStarted.resolve();
      await releaseUpload.promise;
    }
  });
  harness.rows.lecture_progress.push({
    user_id: USER_ID,
    course_edition_id: 2,
    course_revision_id: 3,
    lecture_id: 11,
    position_seconds: 200,
    completion_status: "in_progress",
    sync_version: 1,
    duration_seconds: null,
  });
  harness.writeProgress(progress);
  const firstMigration = harness.remote.migrateLocalCourseProgress(USER_ID, course);
  await uploadStarted.promise;
  const newerProgress = {
    ...progress,
    positionSecondsByLesson: { ...progress.positionSecondsByLesson, two: 180 },
    updatedAt: "2026-09-30T00:01:00.000Z",
  };
  harness.writeProgress(newerProgress);
  releaseUpload.resolve();

  assert.equal(await firstMigration, false);
  assert.deepEqual(JSON.parse(harness.localStorage.getItem(harness.ownership.LOCAL_PROGRESS_KEY)), {
    [course.id]: newerProgress,
  });
  assert.deepEqual(harness.rows.lecture_progress.map((row) => [row.lecture_id, row.position_seconds]), [
    [11, 200], [12, 125], [13, 40],
  ]);

  delay = false;
  assert.equal(await harness.remote.migrateLocalCourseProgress(USER_ID, course), true);
  assert.deepEqual(harness.rows.lecture_progress.map((row) => [row.lecture_id, row.position_seconds]), [
    [11, 200], [12, 180], [13, 40],
  ]);
  assert.equal(harness.localStorage.getItem(harness.ownership.LOCAL_PROGRESS_KEY), null);
  assert.equal(harness.ownership.getLocalLearnerMigrationOutcome(USER_ID), "settled");
});

test("migration rechecks concurrent account advances and completion before importing a stale device position", async () => {
  for (const concurrentState of [
    { position: 300, completion: "in_progress" },
    { position: 40, completion: "completed" },
  ]) {
    let changedBetweenReads = false;
    const harness = createHarness(async (request) => {
      if (
        request.table === "lecture_progress" && request.action === "select" &&
        request.single && request.filters.some(([key, value]) => key === "lecture_id" && value === 12)
      ) {
        const current = harness.rows.lecture_progress[0];
        current.position_seconds = concurrentState.position;
        current.completion_status = concurrentState.completion;
        current.sync_version = 2;
        changedBetweenReads = true;
      }
    });
    harness.rows.lecture_progress.push({
      user_id: USER_ID,
      course_edition_id: 2,
      course_revision_id: 3,
      lecture_id: 12,
      position_seconds: 100,
      completion_status: "in_progress",
      sync_version: 1,
      duration_seconds: null,
    });
    harness.writeProgress({
      lessonId: "two",
      completedLessonIds: [],
      positionSecondsByLesson: { two: 180 },
      updatedAt: NOW,
    });

    assert.equal(await harness.remote.migrateLocalCourseProgress(USER_ID, course), true);
    assert.equal(changedBetweenReads, true);
    const accountRow = harness.rows.lecture_progress[0];
    assert.equal(accountRow.position_seconds, concurrentState.position);
    assert.equal(accountRow.completion_status, concurrentState.completion);
    assert.equal(accountRow.sync_version, 2);
    assert.equal(harness.calls.filter((request) => request.action === "update").length, 0);
    assert.equal(harness.localStorage.getItem(harness.ownership.LOCAL_PROGRESS_KEY), null);
    assert.equal(harness.ownership.getLocalLearnerMigrationOutcome(USER_ID), "settled");
  }
});
