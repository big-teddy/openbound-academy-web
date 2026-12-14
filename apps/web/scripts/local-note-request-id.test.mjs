import assert from "node:assert/strict";
import test from "node:test";
import { localNoteRequestId } from "../src/lib/learning/local-note-request-id.ts";

const note = { id: "device-note-a", body: "Same intentional text", timestampSeconds: 42 };

test("a device-note migration retry derives exactly the same request UUID without storing credentials", async () => {
  const first = await localNoteRequestId("learner-a", 10, "one", note);
  const retry = await localNoteRequestId("learner-a", 10, "one", { ...note });
  assert.equal(first, retry);
  assert.match(first, /^[0-9a-f]{8}-[0-9a-f]{4}-8[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  assert.equal(await localNoteRequestId("learner-a", 10, "one", { ...note, body: ` ${note.body} ` }), first);
});

test("identical content with distinct local note IDs remains two independent create intents", async () => {
  assert.notEqual(await localNoteRequestId("learner-a", 10, "one", note),
    await localNoteRequestId("learner-a", 10, "one", { ...note, id: "device-note-b" }));
});

test("different owners, revisions, lessons, edited bodies, and timestamps never reuse the same intent UUID", async () => {
  const original = await localNoteRequestId("learner-a", 10, "one", note);
  const alternatives = await Promise.all([
    localNoteRequestId("learner-b", 10, "one", note),
    localNoteRequestId("learner-a", 11, "one", note),
    localNoteRequestId("learner-a", 10, "two", note),
    localNoteRequestId("learner-a", 10, "one", { ...note, body: "Edited body" }),
    localNoteRequestId("learner-a", 10, "one", { ...note, timestampSeconds: null }),
  ]);
  assert.equal(new Set([original, ...alternatives]).size, alternatives.length + 1);
});
