"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type RefObject } from "react";
import type { Course, Lesson } from "@/data/catalog";
import { displayOutlineLabel } from "@/data/course-outline";
import { buildLearningHref, prepareCourseEntryNavigation, type CourseEntryContext } from "@/data/course-entry-context";
import { loadCourseNoteIndex, matchCourseNotes, noteResultKey, rememberNoteVisit, type NoteGroup, type SearchHit } from "@/lib/learning/course-note-search";
import { formatPlaybackPosition } from "@/lib/learning/learning-progress-model";
import { readAccountCourseNotes } from "@/lib/learning/course-note-account-reader";

type Scope = "device" | "account";
type Index = Awaited<ReturnType<typeof loadCourseNoteIndex>>;
export function CourseNoteResults({ course, lessons, query, viewerId, scope, entryContext, read, expected,
  restoreKey, onRestored, input }: {
  course: Course; lessons: Lesson[]; query: string; viewerId: string | null; scope: Scope;
  entryContext: CourseEntryContext; expected: number;
  read: (course: Course, lesson: Lesson, viewer: string | null, scope: Scope, signal: AbortSignal) => Promise<NoteGroup>;
  restoreKey: string | null; onRestored: () => void; input: RefObject<HTMLInputElement | null>;
}) {
  const router = useRouter();
  const [loaded, setLoaded] = useState<{ course: Course; lessons: Lesson[]; viewerId: string | null; scope: Scope; index: Index } | null>(null);
  const index = loaded?.course === course && loaded.lessons === lessons && loaded.viewerId === viewerId && loaded.scope === scope
    ? loaded.index : null;
  const [attempt, setAttempt] = useState(0);
  const returnTarget = useRef<HTMLButtonElement>(null);
  const statusRef = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    const controller = new AbortController();
    const accept = (index: Index) => {
      if (!controller.signal.aborted) setLoaded({ course, lessons, viewerId, scope, index });
    };
    const loading = scope === "account"
      ? (viewerId ? readAccountCourseNotes(course, lessons, viewerId, controller.signal) : Promise.reject(new Error("note_owner_required")))
      : loadCourseNoteIndex(lessons, (lesson) => read(course, lesson, viewerId, scope, controller.signal), controller.signal);
    void loading.then(accept, () => accept({ hits: [], readable: 0, incomplete: true }));
    return () => controller.abort();
  }, [attempt, course, lessons, read, scope, viewerId]);

  useEffect(() => {
    if (!index || !restoreKey) return;
    const target = returnTarget.current ?? input.current;
    target?.focus({ preventScroll: true });
    target?.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "instant" });
    onRestored();
  }, [index, restoreKey, onRestored, input]);

  const hits = index ? matchCourseNotes(index.hits, query) : [];
  const partial = !!index && (index.incomplete || index.hits.length < expected);
  const status = !index ? "과정의 노트를 불러오는 중…" : hits.length ? `검색 결과 ${hits.length}개`
    : partial ? "확인한 노트에서 일치하는 결과가 없습니다." : "일치하는 노트가 없습니다. 다른 단어로 검색해 보세요.";

  function open(hit: SearchHit) {
    const returnTo = rememberNoteVisit(course, hit, viewerId, scope, entryContext.href, query);
    const href = buildLearningHref(course.id, hit.lesson.id, { ...entryContext, href: returnTo });
    prepareCourseEntryNavigation(href);
    router.push(href);
  }

  return <div className="course-note-matches">
    <p role="status" ref={statusRef} tabIndex={-1}>{index?.readable === 0 && partial ? "노트를 불러오지 못했습니다." : status}</p>
    {hits.length ? <ul className="course-note-result-list" role="list">
      {hits.map((hit) => {
        const { lesson, note } = hit;
        const key = noteResultKey(hit);
        const unavailable = lesson.availability === "temporarily-unavailable";
        const action = unavailable ? "지금 열 수 없는 회차" : lesson.playback.kind === "external" ? "공식 출처 안내 보기"
          : note.timestampSeconds === null ? "시간 미지정 · 회차 열기" : `${formatPlaybackPosition(note.timestampSeconds)} 시점으로 이동`;
        const content = <>
          <span className="course-note-excerpt">{markedExcerpt(excerpt(note.body, query), query)}</span>
          <span className="course-note-lesson">{displayOutlineLabel(lesson.sourceLabel)} · {lesson.title}</span>
          <span className="course-note-action">{action}</span>
        </>;
        return <li key={key}>{unavailable ? <div className="course-note-result">{content}</div>
          : <button type="button" className="course-note-result" ref={key === restoreKey ? returnTarget : undefined}
              onClick={() => open(hit)}>{content}</button>}</li>;
      })}
    </ul> : null}
    {partial ? <div className="course-note-read-warning">
      {index?.readable ? <p>일부 노트는 확인하지 못해 결과에서 빠졌을 수 있습니다.</p> : null}
      <button type="button" className="learning-note-review-action" onClick={() => {
        statusRef.current?.focus({ preventScroll: true }); setLoaded(null); setAttempt((n) => n + 1);
      }}>노트 다시 불러오기</button>
    </div> : null}
  </div>;
}

function markedExcerpt(snippet: string, query: string) {
  const terms = Array.from(new Set(query.slice(0, 200).trim().split(/\s+/u).filter(Boolean)))
    .sort((a, b) => b.length - a.length);
  if (!terms.length) return snippet;
  const literal = terms.map(term => Array.from(term, character => "\\^$.*+?()[]{}|".includes(character) ? "\\" + character : character).join(""));
  const chunks = snippet.split(new RegExp("(" + literal.join("|") + ")", "iu"));
  return chunks.map((chunk, index) => index % 2 ? <mark key={index}>{chunk}</mark> : chunk);
}

function excerpt(body: string, query: string) {
  if (body.length <= 170) return body;
  const normalized = body.normalize("NFKC");
  const match = normalized.toLowerCase().indexOf(query.trim().split(/\s+/)[0].normalize("NFKC").toLowerCase());
  const start = Math.max(0, match - 45), end = start + 165;
  return (start ? "…" : "") + normalized.slice(start, end) + (end < normalized.length ? "…" : "");
}
