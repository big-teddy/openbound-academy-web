import type { Course, Lesson } from "@/data/catalog";
import { createClient } from "@/lib/supabase/client";
import { withLearningRequestDeadline } from "./learning-request-deadline";
import { NOTE_READ_PAGE_SIZE, readNotePages } from "./note-read-pages";
import type { SearchHit } from "./course-note-search";

// The query text stays local: fetch only this viewer's course, revision and lectures.
export async function readAccountCourseNotes(course: Course, lessons: Lesson[], viewerId: string, signal: AbortSignal) {
  const client = createClient(), binding = course.catalogBinding;
  if (!client || !binding) throw new Error("note_search_unavailable");
  const ordered = new Map(lessons.flatMap((lesson) => lesson.catalogBinding
    ? [[lesson.catalogBinding.lectureId, lesson] as const] : []));
  const ids = [...ordered.keys()];
  if (!ids.length) return { hits: [], incomplete: false, readable: 0 };
  type Row = { id: number; lecture_id: number; body: string; timestamp_seconds: number | null };
  const { data, error } = await readNotePages<Row>((after) => withLearningRequestDeadline(async (deadline) => {
    let query = client.from("notes").select("id, lecture_id, body, timestamp_seconds")
      .eq("user_id", viewerId).eq("learning_object_id", binding.learningObjectId)
      .eq("course_revision_id", binding.courseRevisionId).in("lecture_id", ids)
      .is("deleted_at", null).order("id", { ascending: true }).limit(NOTE_READ_PAGE_SIZE);
    if (after !== null) query = query.gt("id", after);
    return await query.abortSignal(AbortSignal.any([signal, deadline]));
  }), () => !signal.aborted);
  signal.throwIfAborted();
  const groups = new Map<number, SearchHit[]>();
  for (const row of data) {
    const lesson = ordered.get(row.lecture_id);
    if (!lesson) continue;
    const hits = groups.get(row.lecture_id) ?? [];
    hits.push({ lesson, note: { id: row.id, body: row.body, timestampSeconds: row.timestamp_seconds } });
    groups.set(row.lecture_id, hits);
  }
  return { hits: ids.flatMap((id) => groups.get(id) ?? []), incomplete: !!error,
    readable: error ? groups.size : ids.length };
}
