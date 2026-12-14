"use client";

import Link from "next/link";
import { CaretDown, NotePencil, X } from "@phosphor-icons/react";
import { useEffect, useMemo, useRef, useState } from "react";
import type { Course, Lesson } from "@/data/catalog";
import { displayOutlineLabel } from "@/data/course-outline";
import { buildLearningHref, prepareCourseEntryNavigation, type CourseEntryContext } from "@/data/course-entry-context";
import { withLearningRequestDeadline } from "@/lib/learning/learning-request-deadline";
import { inspectLearnerDeviceSnapshotValue, isLearnerDeviceSnapshotAccessible, readAvailableLearnerDeviceSnapshot } from "@/lib/learning/local-learner-data";
import { getLocalNotesKey, inspectLocalNotes } from "@/lib/learning/local-note-schema";
import { loadRemoteNotes } from "@/lib/learning/remote-learning";
import type { MyLearningItem } from "@/lib/learning/use-my-learning";
import type { NoteGroup } from "@/lib/learning/course-note-search";
import { CourseNoteResults } from "./course-note-results";

type ReviewNote = { id: string | number; body: string; timestampSeconds: number | null };
type ReviewResult =
  | { kind: "loading" | "error" }
  | { kind: "ready"; notes: ReviewNote[]; partial?: boolean };

function readDeviceNotes(course: Course, lesson: Lesson, viewerId: string | null): NoteGroup {
  // Read-only: never promote a session value, claim ownership, or repair storage.
  const snapshot = readAvailableLearnerDeviceSnapshot(getLocalNotesKey(course.id, lesson.id));
  if (!snapshot || !isLearnerDeviceSnapshotAccessible(snapshot, viewerId)) return { kind: "error" };
  const value = inspectLearnerDeviceSnapshotValue(snapshot);
  const storageIncomplete = snapshot.scopes.length < 2;
  if (value.kind !== "available" || (storageIncomplete && value.value === null)) return { kind: "error" };
  const { kind, notes } = inspectLocalNotes(value.value);
  if (kind === "invalid" || kind === "unsupported" || (storageIncomplete && notes.length === 0)) return { kind: "error" };
  return { kind: "ready", notes, partial: storageIncomplete || kind === "mixed" };
}

async function readNoteGroup(course: Course, lesson: Lesson, viewerId: string | null,
  scope: MyLearningItem["storageScope"], cancel: AbortSignal): Promise<NoteGroup> {
  cancel.throwIfAborted();
  if (scope === "device") return readDeviceNotes(course, lesson, viewerId);
  if (!viewerId) return { kind: "error" };
  const notes = await withLearningRequestDeadline((deadline) =>
    loadRemoteNotes(viewerId, course, lesson, AbortSignal.any([deadline, cancel])));
  return { kind: "ready", notes };
}

function formatNoteTime(seconds: number) {
  const whole = Math.floor(seconds);
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}`;
}

function LessonNoteReview({ course, lesson, viewerId, storageScope, entryContext }: {
  course: Course;
  lesson: Lesson;
  viewerId: string | null;
  storageScope: MyLearningItem["storageScope"];
  entryContext: CourseEntryContext;
}) {
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<ReviewResult>({ kind: "loading" });
  const statusRef = useRef<HTMLParagraphElement>(null);

  useEffect(() => {
    let current = true;
    const controller = new AbortController();
    void readNoteGroup(course, lesson, viewerId, storageScope, controller.signal).then(
      (next) => { if (current) setResult(next); },
      () => { if (current) setResult({ kind: "error" }); },
    );
    return () => { current = false; controller.abort(); };
  }, [attempt, course, lesson, storageScope, viewerId]);

  const canOpenLesson = lesson.availability !== "temporarily-unavailable";
  const href = canOpenLesson ? buildLearningHref(course.id, lesson.id, entryContext) : null;
  const statusText = result.kind === "loading" ? "노트를 불러오는 중…"
    : result.kind === "ready" ? (result.notes.length ? `노트 ${result.notes.length}개` : "이 회차에 표시할 저장 노트가 없습니다.")
    : "노트를 불러오지 못했습니다.";
  return (
    <>
      {href ? <Link
        className="learning-note-review-action"
        href={href}
        aria-label={`${lesson.title} 회차 열기`}
        prefetch={false}
        onClick={(event) => prepareCourseEntryNavigation(href, event)}
      >
        회차 열기
      </Link> : <p>이 회차는 현재 열 수 없습니다.</p>}

      <p ref={statusRef} tabIndex={-1} role="status">{statusText}</p>
      {result.kind === "ready" ? <>
        {result.notes.length ? <ul className="learning-note-review-list" role="list">
          {result.notes.map((note) => <li key={note.id}>
            {note.timestampSeconds !== null ? <span>{formatNoteTime(note.timestampSeconds)}</span> : null}
            <p>{note.body}</p>
          </li>)}
        </ul> : null}
        {result.partial ? <p>이 기기에 저장된 모든 노트를 확인하지 못했습니다.</p> : null}
      </> : result.kind === "error" ? <button
        type="button"
        className="learning-note-review-action"
        onClick={() => {
          statusRef.current?.focus({ preventScroll: true });
          setResult({ kind: "loading" });
          setAttempt((value) => value + 1);
        }}
      >
        노트 다시 불러오기
      </button> : null}
    </>
  );
}

export function LearningNoteReview({ item, currentCourse, courseTitle, viewerId, entryContext, restored }: {
  item: MyLearningItem;
  currentCourse: Course | undefined;
  courseTitle: string;
  viewerId: string | null;
  entryContext: CourseEntryContext;
  restored?: { query: string; resultKey: string } | null;
}) {
  const [open, setOpen] = useState(!!restored);
  const [selectedId, setSelectedId] = useState<string>();
  const [query, setQuery] = useState(restored?.query ?? "");
  const [restoreKey, setRestoreKey] = useState<string | null>(restored?.resultKey ?? null);
  const input = useRef<HTMLInputElement>(null);
  const projectedBinding = item.course.catalogBinding;
  const currentBinding = currentCourse?.catalogBinding;
  // An account read failure can leave an older card visible during catalog
  // refresh. Never use its stale lesson bindings to fetch private note bodies.
  const sameEdition = projectedBinding?.learningObjectId === currentBinding?.learningObjectId
    && projectedBinding?.courseEditionId === currentBinding?.courseEditionId
    && projectedBinding?.courseRevisionId === currentBinding?.courseRevisionId;
  const { lessons, count } = useMemo(() => {
    const counts = new Map(item.noteLessons.map(({ lessonId, count }) => [lessonId, count]));
    const lessons = sameEdition ? currentCourse?.syllabus.filter((lesson) => counts.has(lesson.id)
      && (item.storageScope === "device" || (currentCourse.catalogBinding && lesson.catalogBinding))) ?? [] : [];
    return { lessons, count: lessons.reduce((total, lesson) => total + (counts.get(lesson.id) ?? 0), 0) };
  }, [item.noteLessons, item.storageScope, currentCourse, sameEdition]);
  const selected = lessons.find((lesson) => lesson.id === selectedId) ?? lessons[0];
  const searchLessons = useMemo(() => sameEdition && currentCourse ? currentCourse.syllabus
    .filter((lesson) => item.storageScope === "device" || (currentCourse.catalogBinding && lesson.catalogBinding))
    : [], [currentCourse, item.storageScope, sameEdition]);
  const outsideSyllabus = item.hasNotesOutsideSyllabus || lessons.length < item.noteLessons.length;
  const searching = query.trim().length > 0;

  return (
    <details open={open} className="learning-note-review" onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary aria-label={`${courseTitle} 노트 보기${count ? `, ${count}개` : ""}`}>
        <NotePencil aria-hidden="true" /> 노트 보기
        {count > 0 ? <span>{count}개</span> : null}
        <CaretDown className="learning-note-review-caret" aria-hidden="true" />
      </summary>
      {open ? <div className="learning-note-review-content">
        <p>{item.storageScope === "account" ? "계정에 저장된 노트" : "이 기기에 저장된 노트"}</p>
        {lessons.length ? <div className="course-note-search">
          <label>
            이 과정의 노트 검색
            <input ref={input} type="search" name="noteQuery" value={query} maxLength={250}
              autoComplete="off" spellCheck={false} placeholder="노트에 적은 단어나 문장"
              onChange={(event) => { setRestoreKey(null); setQuery(event.target.value); }} />
          </label>
          {query ? <button type="button" className="course-note-clear" aria-label="검색 지우기" title="검색 지우기" onClick={() => {
            setQuery(""); setRestoreKey(null); input.current?.focus();
          }}><X aria-hidden="true" /></button> : null}
        </div> : null}
        {searching && currentCourse ? <CourseNoteResults
          course={currentCourse} lessons={searchLessons} viewerId={viewerId} scope={item.storageScope}
          query={query} entryContext={entryContext} read={readNoteGroup} expected={count}
          restoreKey={restoreKey} onRestored={() => setRestoreKey(null)} input={input}
        /> : null}
        {!searching && lessons.length > 1 && selected ? <label>
          회차
          <select name="noteLesson" value={selected.id} onChange={(event) => setSelectedId(event.target.value)}>
            {lessons.map((lesson) => <option key={lesson.id} value={lesson.id}>
              {displayOutlineLabel(lesson.sourceLabel)} · {lesson.title}
            </option>)}
          </select>
        </label> : !searching && selected ? <p><strong>{displayOutlineLabel(selected.sourceLabel)} · {selected.title}</strong></p> : null}
        {!searching && currentCourse && selected ? <LessonNoteReview
          key={JSON.stringify([viewerId, item.storageScope, currentBinding?.courseRevisionId, selected.id, selected.catalogBinding?.lectureId])}
          course={currentCourse}
          lesson={selected}
          viewerId={viewerId}
          storageScope={item.storageScope}
          entryContext={entryContext}
        /> : null}
        {outsideSyllabus ? <p>이전 개정판 또는 현재 목차에 없는 회차의 노트는 여기에서 열 수 없습니다. 저장 기록은 그대로 유지됩니다.</p> : null}
      </div> : null}
    </details>
  );
}
