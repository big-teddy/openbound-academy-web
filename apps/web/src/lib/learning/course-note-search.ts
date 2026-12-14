import type { Course, Lesson } from "@/data/catalog";

export type SearchableNote = { id: string | number; body: string; timestampSeconds: number | null };
export type NoteGroup = { kind: "error" } | { kind: "ready"; notes: SearchableNote[]; partial?: boolean };
export type SearchHit = { lesson: Lesson; note: SearchableNote };

const normalize = (text: string) => text.normalize("NFKC").toLowerCase().trim();
export function matchCourseNotes(hits: SearchHit[], query: string) {
  const words = normalize(query).split(/\s+/).filter(Boolean);
  return words.length ? hits.filter(({ note }) => {
    const body = normalize(note.body);
    return words.every((word) => body.includes(word));
  }) : [];
}

// Preserve syllabus order regardless of response order, and keep readable notes
// when one lesson fails. Typing only filters the returned in-memory index.
export async function loadCourseNoteIndex(lessons: Lesson[], read: (lesson: Lesson) => Promise<NoteGroup>, signal: AbortSignal) {
  const groups: SearchHit[][] = [];
  let next = 0, readable = 0, incomplete = false;
  async function worker() {
    while (!signal.aborted && next < lessons.length) {
      const i = next++;
      try {
        const group = await read(lessons[i]);
        if (signal.aborted) return;
        if (group.kind === "ready") {
          readable++;
          incomplete ||= !!group.partial;
          groups[i] = group.notes.map((note) => ({ lesson: lessons[i], note }));
        } else incomplete = true;
      } catch { incomplete = true; }
    }
  }
  await Promise.all(Array.from({ length: Math.min(3, lessons.length) }, worker));
  signal.throwIfAborted();
  return { hits: groups.flat(), readable, incomplete };
}

export const noteResultKey = (hit: SearchHit) => JSON.stringify([hit.lesson.id, hit.note.id]);
const edition = (course: Course) => JSON.stringify([course.id, course.catalogBinding?.learningObjectId,
  course.catalogBinding?.courseEditionId, course.catalogBinding?.courseRevisionId]);
const medium = (lesson: Lesson) => JSON.stringify([lesson.id, lesson.catalogBinding?.lectureId,
  lesson.catalogBinding?.sourceItemId, lesson.playback.kind === "youtube" ? lesson.playback.videoId
    : lesson.playback.kind === "video" ? lesson.playback.mediaUrl : null]);

// Only an opaque handle travels through Next/history. Private search terms,
// record identifiers and precise times never enter URLs or persistent storage.
type Visit = { viewerId: string | null; scope: "device" | "account"; edition: string; medium: string;
  returnTo: string; query: string; resultKey: string; seconds: number | null };
const visits = new Map<string, Visit>();
export function rememberNoteVisit(course: Course, hit: SearchHit, viewerId: string | null,
  scope: Visit["scope"], listing: string, query: string) {
  const returnTo = listing.split("#")[0] + "#note-review-" + crypto.randomUUID();
  if (visits.size >= 12) visits.delete(visits.keys().next().value!);
  visits.set(returnTo, { viewerId, scope, edition: edition(course), medium: medium(hit.lesson), returnTo,
    query, resultKey: noteResultKey(hit), seconds: hit.note.timestampSeconds });
  return returnTo;
}
export function readNoteReturn(path: string, course: Course, viewerId: string | null, scope: Visit["scope"]) {
  const visit = visits.get(path);
  return visit && visit.viewerId === viewerId && visit.scope === scope && visit.edition === edition(course)
    ? { query: visit.query, resultKey: visit.resultKey } : null;
}
export function readNoteEntrySeconds(path: string | undefined, course: Course, lesson: Lesson, viewerId: string | null) {
  const visit = path ? visits.get(path) : undefined;
  return visit && visit.viewerId === viewerId && visit.edition === edition(course) && visit.medium === medium(lesson)
    && lesson.availability !== "temporarily-unavailable" && lesson.playback.kind !== "external"
    ? visit.seconds : null;
}
