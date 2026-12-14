import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";
import * as volatileDrafts from "../src/lib/learning/volatile-note-drafts.ts";

const course = "qa-course", lesson = "lecture-18";
const video = "N_qno8u4K9I", replacedVideo = "yLb_a1EE888", otherVideo = "i4u7SZjoAs4";
const progressKey = "openbound.learning:v1", videoKey = "openbound.learning:youtube:v1";
const notesKey = `openbound.notes:v2:${course}:${lesson}`;
const progress = { lessonId: "lecture-2", completedLessonIds: ["lecture-1"],
  positionSecondsByLesson: { [lesson]: 19 }, updatedAt: "2026-11-20T00:00:00Z" };

function compile(file) {
  const source = readFileSync(new URL(`../src/lib/learning/${file}.ts`, import.meta.url), "utf8");
  return ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
}

const ownershipSource = compile("local-learner-data");
const progressSource = compile("local-progress");

function createHarness() {
  const writes = [];
  const storage = (scope) => {
    const values = new Map();
    return {
      get length() { return values.size; },
      key: (index) => [...values.keys()][index] ?? null,
      getItem: (key) => values.get(key) ?? null,
      setItem(key, value) { writes.push([scope, key]); values.set(key, value); },
      removeItem(key) { writes.push([scope, key]); values.delete(key); },
    };
  };
  const local = storage("local"), session = storage("session");
  const window = { localStorage: local, sessionStorage: session };
  const load = (source, require) => {
    const loaded = { exports: {} };
    vm.runInNewContext(source, { module: loaded, exports: loaded.exports, window, require });
    return loaded.exports;
  };
  const ownerApi = load(ownershipSource, (specifier) => {
    assert.equal(specifier, "./volatile-note-drafts.ts");
    return volatileDrafts;
  });
  const api = load(progressSource, (specifier) => {
    assert.equal(specifier, "@/lib/learning/local-learner-data");
    return ownerApi;
  });
  const read = (media = video, viewer = null) => JSON.parse(JSON.stringify(api.readDeviceVideoCheckpoint(course, lesson, media, viewer)));
  const guardedWrite = (expectedPositionSeconds, seconds, media = video, viewer = null) => api.writeCoursePlaybackPositionIfCurrent(
    course, lesson, seconds, ["not-the-latest-completion"], viewer,
    { youtubeVideoId: media, expectedPositionSeconds, preserveCompletion: true, preserveLastLesson: true },
  );
  return { local, session, writes, ownerApi, api, read, guardedWrite };
}

test("an older same-video checkpoint is superseded without any writes; a current lower seek is accepted", () => {
  const h = createHarness();
  h.local.setItem(progressKey, JSON.stringify({ [course]: progress }));
  h.local.setItem(videoKey, JSON.stringify({ [course]: { [lesson]: { [video]: 37 } } }));
  h.local.setItem(notesKey, "saved-note-bytes");
  assert.deepEqual(h.read(), { kind: "available", seconds: 37 });
  assert.equal(h.guardedWrite(37, 43), "saved");
  const fresh = [h.local.getItem(progressKey), h.local.getItem(videoKey), h.local.getItem(notesKey)];
  h.writes.length = 0;
  assert.equal(h.guardedWrite(37, 38), "superseded");
  assert.deepEqual(h.writes, []);
  assert.deepEqual([h.local.getItem(progressKey), h.local.getItem(videoKey), h.local.getItem(notesKey)], fresh);
  assert.equal(h.guardedWrite(43, 21), "saved");
  assert.deepEqual(h.read(), { kind: "available", seconds: 21 });
  assert.deepEqual(JSON.parse(h.local.getItem(progressKey))[course], progress);
  assert.equal(h.local.getItem(notesKey), fresh[2]);
});

test("known empty compares separately from untagged legacy and other video identities", () => {
  const h = createHarness();
  h.local.setItem(progressKey, JSON.stringify({ [course]: progress, unrelated: progress }));
  h.local.setItem(videoKey, JSON.stringify({ [course]: { "lecture-2": { [otherVideo]: 51 },
    [lesson]: { [video]: 43 } }, unrelated: { [lesson]: { [video]: 90 } } }));
  assert.deepEqual(h.read(replacedVideo), { kind: "available", seconds: null });
  assert.equal(h.guardedWrite(null, 11, replacedVideo), "saved");
  assert.equal(h.guardedWrite(null, 12, replacedVideo), "superseded");
  assert.deepEqual(JSON.parse(h.local.getItem(videoKey)), { [course]: { "lecture-2": { [otherVideo]: 51 },
    [lesson]: { [video]: 43, [replacedVideo]: 11 } }, unrelated: { [lesson]: { [video]: 90 } } });
  assert.deepEqual(JSON.parse(h.local.getItem(progressKey)), { [course]: progress, unrelated: progress });
  assert.equal(h.api.writeCoursePlaybackPosition(course, lesson, 56, [], null, {
    youtubeVideoId: video, preserveCompletion: true, preserveLastLesson: true,
  }), true, "legacy writer keeps its boolean contract");
  assert.deepEqual(h.read(), { kind: "available", seconds: 56 });
});

test("unreadable, conflicting or foreign scope never appears known empty", () => {
  const h = createHarness();
  assert.deepEqual(h.read(), { kind: "available", seconds: null });
  h.local.setItem(videoKey, "not-json");
  assert.deepEqual(h.read(), { kind: "unavailable" });
  h.writes.length = 0;
  assert.equal(h.guardedWrite(null, 11), "unavailable");
  assert.deepEqual(h.writes, []);
  h.local.setItem(videoKey, JSON.stringify({ [course]: { [lesson]: { [video]: 43 } } }));
  h.session.setItem(videoKey, JSON.stringify({ [course]: { [lesson]: { [video]: 37 } } }));
  assert.deepEqual(h.read(), { kind: "unavailable" });
  h.session.removeItem(videoKey);
  h.local.setItem(h.ownerApi.LOCAL_LEARNER_OWNER_KEY, JSON.stringify({ ownerId: "learner-a" }));
  assert.deepEqual(h.read(), { kind: "unavailable" });
  assert.deepEqual(h.read(video, "learner-b"), { kind: "unavailable" });
  assert.deepEqual(h.read(video, "learner-a"), { kind: "available", seconds: 43 });
  h.writes.length = 0;
  assert.equal(h.guardedWrite(null, 11), "unavailable");
  assert.deepEqual(h.writes, []);
  const readItem = h.session.getItem;
  h.session.getItem = (key) => { if (key === videoKey) throw new Error("unreadable"); return readItem(key); };
  assert.deepEqual(h.read(video, "learner-a"), { kind: "unavailable" });
});

test("older tagged inline locations compare exactly before any compatibility migration", () => {
  const h = createHarness();
  const inline = { ...progress, youtubePositionsByLesson: { [lesson]: { [video]: 43 } } };
  h.local.setItem(progressKey, JSON.stringify({ [course]: inline }));
  h.writes.length = 0;
  assert.deepEqual(h.read(), { kind: "available", seconds: 43 });
  assert.equal(h.guardedWrite(37, 38), "superseded");
  assert.deepEqual(h.writes, []);
  assert.equal(h.local.getItem(videoKey), null);
  assert.deepEqual(JSON.parse(h.local.getItem(progressKey)), { [course]: inline });
  assert.equal(h.guardedWrite(43, 21), "saved");
  assert.deepEqual(JSON.parse(h.local.getItem(progressKey)), { [course]: progress });
  assert.deepEqual(JSON.parse(h.local.getItem(videoKey)), { [course]: { [lesson]: { [video]: 21 } } });
});
