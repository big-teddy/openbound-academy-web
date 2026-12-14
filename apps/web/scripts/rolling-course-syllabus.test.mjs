import assert from "node:assert/strict";
import test from "node:test";
import { reconcileRollingCourseSyllabus as reconcile } from "../src/data/rolling-course-syllabus.ts";

const videos = ["xAcTmDO6NTI", "UdEX0E9lIQM", "lzYrMcI92kw", "fWNZAw5Bmco", "OF2sr5e7PrY"];
function makeLesson(ordinal, options = {}) {
  const videoId = videos[ordinal - 1];
  return Object.freeze({
    id: `lesson-${ordinal}`,
    title: `Reviewed lecture ${ordinal}`,
    sourceLabel: `Lecture ${ordinal}`,
    kind: "강의",
    duration: null,
    availability: "official-source",
    playback: Object.freeze({
      kind: "youtube", videoId, providerLabel: "YouTube", verifiedAt: "2026-11-23",
      sourceUrl: `https://example.edu/course/recording-${ordinal}`,
      watchUrl: `https://www.youtube.com/watch?v=${videoId}`,
    }),
    ...options,
  });
}
const [a, b, c, d, e] = videos.map((_, index) => makeLesson(index + 1));
const observe = (officialPosition, lesson) => Object.freeze({ officialPosition, lesson });
const ids = (lessons) => lessons.map((lesson) => lesson.id);
const reasons = (result) => result.held.map(({ reason }) => reason);

test("out-of-order responses append only in explicit official order, keeping existing lesson and scope identity", () => {
  const existing = Object.freeze([a, b]);
  const changes = Object.freeze([observe(4, d), observe(2, b), observe(3, c), observe(1, a)]);
  const result = reconcile(existing, changes);
  assert.deepEqual(result.held, []);
  assert.deepEqual(result.added, [c, d]);
  assert.deepEqual(ids(result.syllabus), [a.id, b.id, c.id, d.id]);
  assert.equal(result.syllabus[0], a);
  assert.equal(result.syllabus[1], b);
  assert.equal(result.syllabus[2], c);
  assert.equal(result.syllabus[3], d);
  assert.deepEqual(existing, [a, b]);
});

test("exact replay, duplicate same-slot observations and changed presentation text are nonmutating", () => {
  const existing = [a, b];
  const changes = [observe(3, c), observe(3, { ...c, title: "Temporary new display text" })];
  const first = reconcile(existing, changes);
  assert.deepEqual(first.added, [c]);
  assert.deepEqual(first.held, []);
  const replay = reconcile(first.syllabus, [...changes, observe(1, { ...a, title: "Updated presentation" })]);
  assert.equal(replay.syllabus, first.syllabus);
  assert.equal(replay.syllabus[0], a);
  assert.equal(replay.syllabus[2], c);
  assert.deepEqual(replay.added, []);
  assert.deepEqual(replay.held, []);
});

test("a truncated response never deletes, and can still identify a clean next position", () => {
  const existing = [a, b, c];
  for (const subset of [[], [observe(1, a)], [observe(3, c)]]) {
    const { syllabus, added, held } = reconcile(existing, subset);
    assert.equal(syllabus, existing);
    assert.deepEqual(added, []);
    assert.deepEqual(held, []);
  }
  assert.deepEqual(reconcile(existing, [observe(4, d)]).syllabus, [a, b, c, d]);
  const nextOnly = reconcile([a, b], [observe(5, e), observe(3, c)]);
  assert.deepEqual(nextOnly.syllabus, [a, b, c]);
  assert.deepEqual(nextOnly.added, [c]);
  assert.equal(nextOnly.held[0].observation.lesson, e);
  assert.deepEqual(reasons(nextOnly), ["missing-earlier-position"]);
});

test("gaps and invalid official positions never turn a later item into the next lesson", () => {
  const existing = [a, b];
  const result = reconcile(existing, [observe(4, d), observe(0, c), observe(2.2, c), observe(Infinity, c), observe("3", c)]);
  assert.equal(result.syllabus, existing);
  assert.deepEqual(reasons(result), ["missing-earlier-position", "invalid-position", "invalid-position", "invalid-position", "invalid-position"]);
});

test("an old slot cannot be re-keyed, moved, or used to replace its timeline", () => {
  const existing = [a, b];
  const variants = [
    [observe(1, b), "lesson-reordered"],
    [observe(1, { ...a, playback: e.playback }), "occupied-position"],
    [observe(1, { ...a, id: "new-slug-for-first-video" }), "occupied-position"],
    [observe(4, a), "lesson-reordered"],
  ];
  for (const [old, reason] of variants) {
    const result = reconcile(existing, [old, observe(3, c)]);
    assert.equal(result.syllabus, existing);
    assert.deepEqual(reasons(result), [reason, "existing-syllabus-conflict"]);
  }
});

test("ambiguous, unsupported, unknown and reused video identities are held without skipping positions", () => {
  const existing = [a, b];
  const external = { ...c, playback: { kind: "external", reason: "embed-disabled", sourceUrl: c.playback.sourceUrl } };
  const variants = [
    [[observe(3, { ...c, id: "../unstable" })], ["invalid-lesson-id"]],
    [[observe(3, { ...c, playback: { ...c.playback, videoId: "bad!" } })], ["unreviewed-playback"]],
    [[observe(3, { ...c, playback: { ...c.playback, videoId: "not-a-video" } })], ["unreviewed-playback"]],
    [[observe(3, { ...c, playback: { ...c.playback, videoId: 12345678901 } })], ["unreviewed-playback"]],
    [[observe(3, { ...c, playback: { ...c.playback, verifiedAt: "" } })], ["unreviewed-playback"]],
    [[observe(3, { ...c, playback: { ...c.playback, watchUrl: `https://example.edu/watch?v=${c.playback.videoId}` } })], ["unreviewed-playback"]],
    [[observe(3, { ...c, playback: { ...c.playback, watchUrl: `${c.playback.watchUrl}&v=${a.playback.videoId}` } })], ["unreviewed-playback"]],
    [[observe(3, { ...c, availability: "temporarily-unavailable" })], ["unreviewed-playback"]],
    [[observe(3, { ...c, playback: external.playback }), observe(3, c)], ["unreviewed-playback", "position-conflict"]],
    [[observe(3, { ...a, id: "duplicate" })], ["video-already-linked"]],
    [[observe(3, c), observe(3, e)], ["position-conflict", "position-conflict"]],
  ];
  for (const [change, expected] of variants) {
    const result = reconcile(existing, [...change, observe(4, d)]);
    assert.equal(result.syllabus, existing);
    assert.deepEqual(reasons(result), [...expected, "missing-earlier-position"]);
  }
});

test("no first-writer-wins for a new lesson id or video competing across official positions", () => {
  const existing = [a, b];
  for (const [other, reason] of [
    [{ ...d, id: c.id }, "duplicate-lesson-id"],
    [{ ...d, playback: c.playback }, "duplicate-video-id"],
  ]) {
    for (const conflicting of [[observe(3, c), observe(4, other)], [observe(4, other), observe(3, c)]]) {
      const result = reconcile(existing, conflicting);
      assert.equal(result.syllabus, existing);
      assert.deepEqual(reasons(result), [reason, reason]);
    }
  }
});

test("pre-existing ambiguity blocks appending but does not delete or change existing objects", () => {
  const duplicateId = [a, { ...b, id: a.id }];
  const duplicateVideo = [a, { ...b, playback: a.playback }];
  for (const existing of [duplicateId, duplicateVideo]) {
    const result = reconcile(existing, [observe(3, c)]);
    assert.equal(result.syllabus, existing);
    assert.deepEqual(reasons(result), ["existing-syllabus-conflict"]);
  }
});
