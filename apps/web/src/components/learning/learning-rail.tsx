"use client";

import {
  ArrowSquareOut,
  Check,
  FileText,
  List,
  Notebook,
  PencilSimple,
  Trash,
  X,
} from "@phosphor-icons/react";
import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useAccessibleDialog } from "@/components/ui/use-accessible-dialog";
import { NavigationSelectionIndicator } from "@/components/ui/navigation-selection-indicator";
import { getLearningOutlineScrollTop } from "@/components/learning/learning-rail-scroll";
import type { Course, Lesson, LearningResource } from "@/data/catalog";
import { displayOutlineLabel } from "@/data/course-outline";
import { isLearnerMaterialLabel, isLearnerResource } from "@/data/learner-materials";
import { MAX_LEARNING_NOTE_LENGTH } from "@/lib/learning/local-note-schema";
import type { NoteEditDraft, NoteMutationResult } from "@/lib/learning/note-mutation-scope";

export type LearningRailMode = "outline" | "notes" | "resources";
export type NoteMutationState =
  | "idle"
  | "loading"
  | "saving"
  | "conflict"
  | "saved"
  | "error";

export type LearningNoteItem = {
  id: string;
  remoteId: number | null;
  body: string;
  timestampSeconds: number | null;
  createdAt: string;
  updatedAt: string;
  syncVersion: number;
};

export type LearningRailHandle = {
  focusActiveTab: () => void;
  resetScroll: () => void;
};

type LearningRailProps = {
  activeLesson: Lesson;
  activeMode: LearningRailMode;
  captureTimestamp: boolean;
  completedLessonIds: Set<string>;
  course: Course;
  currentPlaybackTime: number | null;
  noteDraft: string;
  noteEditDraft: NoteEditDraft | null;
  noteState: NoteMutationState;
  notes: LearningNoteItem[];
  onAddNote: () => Promise<NoteMutationResult>;
  onClose: () => void;
  onDeleteNote: (note: LearningNoteItem) => Promise<NoteMutationResult>;
  onDraftChange: (value: string) => void;
  onNoteEditDraftChange: (draft: NoteEditDraft | null) => void;
  onSelectLesson: (lessonId: string) => void;
  onSelectMode: (mode: LearningRailMode) => void;
  onSeekToTimestamp: (seconds: number) => void;
  onTimestampToggle: (checked: boolean) => void;
  onUpdateNote: (note: LearningNoteItem, body: string) => Promise<NoteMutationResult>;
  completedCount: number;
  requiredCount: number;
  progressPercent: number;
  accountSynced: boolean;
  modal: boolean;
  notice?: ReactNode;
  onRestoreFocus: () => void;
};

const railModes: LearningRailMode[] = ["outline", "notes", "resources"];

const modeLabels: Record<LearningRailMode, string> = {
  outline: "목차",
  notes: "노트",
  resources: "자료",
};

const modeIcons = {
  outline: List,
  notes: Notebook,
  resources: FileText,
};

export function formatTimestamp(seconds: number) {
  const safeSeconds = Math.max(0, Math.floor(seconds));
  const hours = Math.floor(safeSeconds / 3600);
  const minutes = Math.floor((safeSeconds % 3600) / 60);
  const remainder = safeSeconds % 60;
  return hours
    ? `${hours}:${String(minutes).padStart(2, "0")}:${String(remainder).padStart(2, "0")}`
    : `${minutes}:${String(remainder).padStart(2, "0")}`;
}

export const LearningRail = forwardRef<LearningRailHandle, LearningRailProps>(
  function LearningRail(
    {
      activeLesson,
      activeMode,
      captureTimestamp,
      completedLessonIds,
      course,
      currentPlaybackTime,
      noteDraft,
      noteEditDraft,
      noteState,
      notes,
      onAddNote,
      onClose,
      onDeleteNote,
      onDraftChange,
      onNoteEditDraftChange,
      onSelectLesson,
      onSelectMode,
      onSeekToTimestamp,
      onTimestampToggle,
      onUpdateNote,
      completedCount,
      requiredCount,
      progressPercent,
      accountSynced,
      modal,
      notice,
      onRestoreFocus,
    },
    ref,
  ) {
    const scrollRef = useRef<HTMLDivElement>(null);
    const tabRefs = useRef<Partial<Record<LearningRailMode, HTMLButtonElement>>>({});
    const activeTabRef = useRef<HTMLButtonElement>(null);
    const editingId = noteEditDraft?.noteId ?? null;
    const editingBody = noteEditDraft?.body ?? "";
    const { dialogRef } = useAccessibleDialog({
      open: modal,
      onClose,
      initialFocusRef: activeTabRef,
      restoreFocus: onRestoreFocus,
    });

    const restorePanelPosition = useCallback(() => {
      const container = scrollRef.current;
      if (!container) return;
      const currentLesson = activeMode === "outline"
        ? container.querySelector<HTMLElement>('[aria-current="step"]') : null;
      if (!currentLesson) {
        container.scrollTo({ top: 0 });
        return;
      }
      const viewport = container.getBoundingClientRect();
      const item = currentLesson.getBoundingClientRect();
      const top = getLearningOutlineScrollTop({
        scrollTop: container.scrollTop,
        scrollHeight: container.scrollHeight,
        viewportHeight: container.clientHeight,
        viewportTop: viewport.top + container.clientTop,
        itemTop: item.top,
        itemBottom: item.bottom,
      });
      if (top !== container.scrollTop) container.scrollTo({ top, behavior: "instant" });
    }, [activeMode]);

    useImperativeHandle(ref, () => ({
      focusActiveTab: () => tabRefs.current[activeMode]?.focus(),
      resetScroll: restorePanelPosition,
    }));

    useLayoutEffect(restorePanelPosition, [restorePanelPosition, activeLesson.id]);

    const onTabKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>) => {
      const currentIndex = railModes.indexOf(activeMode);
      let nextIndex: number | null = null;
      if (event.key === "ArrowRight") {
        nextIndex = (currentIndex + 1) % railModes.length;
      }
      if (event.key === "ArrowLeft") {
        nextIndex = (currentIndex - 1 + railModes.length) % railModes.length;
      }
      if (event.key === "Home") nextIndex = 0;
      if (event.key === "End") nextIndex = railModes.length - 1;
      if (nextIndex === null) return;
      event.preventDefault();
      const nextMode = railModes[nextIndex];
      onSelectMode(nextMode);
      window.requestAnimationFrame(() => tabRefs.current[nextMode]?.focus());
    };

    return (
      <aside
        id="learning-tools-panel"
        className="learning-rail"
        aria-label="학습 도구"
        aria-modal={modal ? "true" : undefined}
        data-openbound-dialog={modal ? "true" : undefined}
        role={modal ? "dialog" : undefined}
        ref={dialogRef}
        tabIndex={modal ? -1 : undefined}
      >
        <div className="learning-rail-head">
          <div className="learning-rail-tabs" role="tablist" aria-label="학습 도구">
            <NavigationSelectionIndicator activeKey={activeMode} selection="tab" />
            {railModes.map((mode) => {
              const Icon = modeIcons[mode];
              return (
                <button
                  type="button"
                  role="tab"
                  id={`learning-rail-tab-${mode}`}
                  aria-controls={`learning-rail-panel-${mode}`}
                  aria-selected={activeMode === mode}
                  tabIndex={activeMode === mode ? 0 : -1}
                  onClick={() => onSelectMode(mode)}
                  onKeyDown={onTabKeyDown}
                  ref={(node) => {
                    tabRefs.current[mode] = node ?? undefined;
                    if (mode === activeMode) activeTabRef.current = node;
                  }}
                  key={mode}
                >
                  <Icon />
                  <span>{modeLabels[mode]}</span>
                </button>
              );
            })}
          </div>
          <button
            type="button"
            className="learning-rail-close"
            onClick={onClose}
            aria-label="학습 도구 패널 닫기"
          >
            <X weight="bold" />
          </button>
        </div>

        {notice}

        <div className="learning-rail-scroll" ref={scrollRef}>
          {railModes.filter((mode) => mode !== activeMode).map((mode) => (
            <div key={mode} id={`learning-rail-panel-${mode}`} role="tabpanel" aria-labelledby={`learning-rail-tab-${mode}`} hidden />
          ))}
          {activeMode === "outline" ? (
            <CourseOutline
              activeLesson={activeLesson}
              completedLessonIds={completedLessonIds}
              course={course}
              onSelectLesson={onSelectLesson}
              completedCount={completedCount}
              requiredCount={requiredCount}
              progressPercent={progressPercent}
            />
          ) : null}

          {activeMode === "notes" ? (
            <LectureNotes
              activeLesson={activeLesson}
              captureTimestamp={captureTimestamp}
              currentPlaybackTime={currentPlaybackTime}
              editingBody={editingBody}
              editingId={editingId}
              editingConflict={noteEditDraft?.conflict ?? false}
              editingRestored={noteEditDraft?.restored ?? false}
              noteDraft={noteDraft}
              noteState={noteState}
              notes={notes}
              onAddNote={onAddNote}
              onCancelEdit={() => {
                onNoteEditDraftChange(null);
              }}
              onDeleteNote={onDeleteNote}
              onDraftChange={onDraftChange}
              onEditingBodyChange={(body) => {
                if (editingId) onNoteEditDraftChange({ ...noteEditDraft, noteId: editingId, body });
              }}
              onSeekToTimestamp={onSeekToTimestamp}
              onStartEdit={(note) => {
                onNoteEditDraftChange({ noteId: note.id, body: note.body,
                  baseBody: note.body, baseVersion: note.syncVersion });
              }}
              onTimestampToggle={onTimestampToggle}
              onUpdateNote={async (note) => {
                const result = await onUpdateNote(note, editingBody);
                if (result.kind === "saved") onNoteEditDraftChange(null);
                return result;
              }}
              accountSynced={accountSynced}
            />
          ) : null}

          {activeMode === "resources" ? (
            <LectureResources activeLesson={activeLesson} course={course} />
          ) : null}
        </div>
      </aside>
    );
  },
);

function CourseOutline({
  activeLesson,
  completedLessonIds,
  course,
  onSelectLesson,
  completedCount,
  requiredCount,
  progressPercent,
}: {
  activeLesson: Lesson;
  completedLessonIds: Set<string>;
  course: Course;
  onSelectLesson: (lessonId: string) => void;
  completedCount: number;
  requiredCount: number;
  progressPercent: number;
}) {
  return (
    <section
      className="rail-panel course-outline"
      role="tabpanel"
      id="learning-rail-panel-outline"
      aria-labelledby="learning-rail-tab-outline"
      tabIndex={0}
    >
      <div className="outline-head">
        <div>
          <small>{course.catalogFormat === "conference" ? "콘퍼런스 발표 목록" : "Openbound 학습 경로"}</small>
          {course.catalogFormat !== "conference" ? <strong>{progressPercent}%</strong> : null}
        </div>
        {course.catalogFormat !== "conference" ? <p>
          {course.releaseStatus === "ongoing" ? "현재 공개분" : "필수 회차"} {completedCount}/{requiredCount} 완료
          {course.syllabus.length > requiredCount ? ` · 선택 ${course.syllabus.length - requiredCount}편 제외` : null}
        </p> : null}
      </div>
      {course.catalogFormat !== "conference" ? <div
        className="outline-progress"
        role="progressbar"
        aria-label="과정 진행률"
        aria-valuenow={progressPercent}
        aria-valuemin={0}
        aria-valuemax={100}
      >
        <span style={{ width: `${progressPercent}%` }} />
      </div> : null}
      <div className="outline-list">
        {course.syllabus.map((lesson, index) => {
          const selected = lesson.id === activeLesson.id;
          const completed = completedLessonIds.has(lesson.id);
          const unavailable = lesson.availability === "temporarily-unavailable";
          const ageRestricted = lesson.playback.kind === "external" && lesson.playback.reason === "age-restricted";
          const playableDuration = !unavailable && lesson.playback.kind !== "external" ? lesson.duration : undefined;
          return (
            <button
              type="button"
              className={selected ? "is-active" : ""}
              disabled={unavailable}
              onClick={unavailable ? undefined : () => onSelectLesson(lesson.id)}
              aria-current={selected ? "step" : undefined}
              key={lesson.id}
            >
              <span className={completed ? "lesson-state is-complete" : "lesson-state"}>
                {completed ? <Check weight="bold" /> : index + 1}
              </span>
              <span>
                <small>
                  {displayOutlineLabel(lesson.sourceLabel)}
                  {lesson.optional && requiredCount < course.syllabus.length ? " · 선택 영상" : null}
                  {playableDuration ? <>
                    <span aria-hidden="true"> · </span>
                    <span className="outline-lesson-duration"><span className="visually-hidden">길이 </span>{playableDuration}</span>
                  </> : null}
                  {selected ? " · 현재 회차" : ""}{completed ? " · 완료" : ""}{unavailable ? " · 현재 재생 불가" : ageRestricted ? " · 연령 제한 · 공식 대본" : ""}
                </small>
                <strong>{lesson.title}</strong>
              </span>
            </button>
          );
        })}
      </div>
    </section>
  );
}

function LectureNotes({
  activeLesson,
  captureTimestamp,
  currentPlaybackTime,
  editingBody,
  editingId,
  editingConflict,
  editingRestored,
  noteDraft,
  noteState,
  notes,
  onAddNote,
  onCancelEdit,
  onDeleteNote,
  onDraftChange,
  onEditingBodyChange,
  onSeekToTimestamp,
  onStartEdit,
  onTimestampToggle,
  onUpdateNote,
  accountSynced,
}: {
  activeLesson: Lesson;
  captureTimestamp: boolean;
  currentPlaybackTime: number | null;
  editingBody: string;
  editingId: string | null;
  editingConflict: boolean;
  editingRestored: boolean;
  noteDraft: string;
  noteState: NoteMutationState;
  notes: LearningNoteItem[];
  onAddNote: () => Promise<NoteMutationResult>;
  onCancelEdit: () => void;
  onDeleteNote: (note: LearningNoteItem) => Promise<NoteMutationResult>;
  onDraftChange: (value: string) => void;
  onEditingBodyChange: (value: string) => void;
  onSeekToTimestamp: (seconds: number) => void;
  onStartEdit: (note: LearningNoteItem) => void;
  onTimestampToggle: (checked: boolean) => void;
  onUpdateNote: (note: LearningNoteItem) => Promise<NoteMutationResult>;
  accountSynced: boolean;
}) {
  const saving = noteState === "saving";
  const loading = noteState === "loading";
  const composerRef = useRef<HTMLTextAreaElement>(null);
  const editorRef = useRef<HTMLTextAreaElement>(null);
  const editButtonRefs = useRef(new Map<string, HTMLButtonElement>());
  const deleteButtonRefs = useRef(new Map<string, HTMLButtonElement>());
  const previousEditingId = useRef<string | null>(null);
  const previousDeletingId = useRef<string | null>(null);
  const deleteCancelRef = useRef<HTMLButtonElement>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  useEffect(() => {
    if (editingId) {
      editorRef.current?.focus();
    } else if (previousEditingId.current) {
      (editButtonRefs.current.get(previousEditingId.current) ?? composerRef.current)?.focus();
    }
    previousEditingId.current = editingId;
  }, [editingId]);

  useEffect(() => {
    if (deletingId) {
      deleteCancelRef.current?.focus();
    } else if (previousDeletingId.current) {
      (deleteButtonRefs.current.get(previousDeletingId.current) ?? composerRef.current)?.focus();
    }
    previousDeletingId.current = deletingId;
  }, [deletingId]);

  return (
    <section
      className="rail-panel note-panel"
      role="tabpanel"
      id="learning-rail-panel-notes"
      aria-labelledby="learning-rail-tab-notes"
      tabIndex={0}
    >
      <div className="note-composer">
        <div className="rail-panel-title">
          <div>
            <small>{displayOutlineLabel(activeLesson.sourceLabel)} · {activeLesson.title}</small>
            <h2>노트</h2>
          </div>
          <span className={`note-state is-${noteState}`}>
            {noteState === "loading" ? "불러오는 중" : null}
            {noteState === "saving" ? "저장 중" : null}
            {noteState === "saved" ? (editingId ? "수정 초안" : accountSynced ? "계정에 저장됨" : "이 기기에 저장됨") : null}
            {noteState === "error" ? "저장 확인 필요" : null}
            {noteState === "conflict" ? "충돌 · 요청 미적용" : null}
            {noteState === "idle" && (editingId || noteDraft.trim()) ? (editingId ? "수정 초안" : "초안") : null}
          </span>
        </div>
        <label htmlFor="lesson-note">새 노트</label>
        <textarea
          id="lesson-note"
          ref={composerRef}
          value={noteDraft}
          disabled={saving || loading}
          onChange={(event) => onDraftChange(event.target.value)}
          placeholder="핵심 개념이나 다시 볼 지점을 기록하세요."
          maxLength={MAX_LEARNING_NOTE_LENGTH}
          aria-describedby={noteDraft.trim() ? "lesson-note-draft-hint" : undefined}
        />
        {noteDraft.trim() ? (
          <p id="lesson-note-draft-hint" className="note-draft-hint">
            {noteState === "error"
              ? "초안 보관 상태를 확인해주세요. 화면을 닫기 전에 내용을 복사하거나 다시 저장해주세요."
              : "새 노트 초안은 이 브라우저에 임시 보관됩니다. 노트 추가를 눌러 저장하세요."}
          </p>
        ) : null}
        <div className="note-composer-actions">
          {activeLesson.playback.kind === "external" ? (
            <p className="note-timestamp-unavailable">이 회차에서도 일반 노트를 남길 수 있습니다. 재생 위치는 기록되지 않습니다.</p>
          ) : (
            <label className="timestamp-option">
              <input
                type="checkbox"
                name="captureTimestamp"
                checked={captureTimestamp}
                disabled={saving}
                onChange={(event) => onTimestampToggle(event.target.checked)}
              />
              <span>
                현재 위치 추가
                {captureTimestamp && currentPlaybackTime !== null
                  ? ` · ${formatTimestamp(currentPlaybackTime)}`
                  : ""}
              </span>
            </label>
          )}
          <button
            type="button"
            onClick={(event) => {
              const invoker = event.currentTarget;
              const composer = composerRef.current;
              void onAddNote().then((result) => {
                if (result.kind !== "saved" || !composer) return;
                window.requestAnimationFrame(() => {
                  // The cleared submit action becomes disabled. Return to the
                  // editor only if the learner has not moved elsewhere.
                  if (composerRef.current === composer &&
                    (document.activeElement === invoker || document.activeElement === document.body)) {
                    composer.focus({ preventScroll: true });
                  }
                });
              }).catch(() => undefined);
            }}
            disabled={!noteDraft.trim() || saving || loading}
          >
            {saving ? "저장 중…" : "노트 추가"}
          </button>
        </div>
      </div>

      {noteState === "conflict" || editingConflict ? (
        <p className="rail-empty">
          다른 화면의 변경과 충돌해 요청을 적용하지 않았습니다.
          {editingId
            ? " 작성한 수정 내용은 유지됩니다. 최신 내용을 확인한 뒤 다시 저장하거나 취소해주세요."
            : " 현재 노트 내용을 확인한 뒤 다시 시도해주세요."}
        </p>
      ) : null}

      {editingId && !loading && !notes.some((note) => note.id === editingId) ? (
        <div className="note-edit-form">
          <p role="alert">수정 중인 노트를 찾을 수 없습니다. 작성한 내용은 아래에 유지했습니다.</p>
          <small id="recovered-note-edit-hint">보관한 수정 초안입니다. 새 노트로 옮긴 뒤 저장할 수 있습니다.</small>
          <label htmlFor="recovered-note-edit">보관한 수정 내용</label>
          <textarea
            id="recovered-note-edit"
            ref={editorRef}
            value={editingBody}
            aria-describedby="recovered-note-edit-hint"
            onChange={(event) => onEditingBodyChange(event.target.value)}
            maxLength={MAX_LEARNING_NOTE_LENGTH}
            disabled={saving}
          />
          <button
            type="button"
            disabled={saving || !editingBody.trim() ||
              noteDraft.length + editingBody.length + (noteDraft ? 2 : 0) > MAX_LEARNING_NOTE_LENGTH}
            onClick={() => {
              onDraftChange(noteDraft ? `${noteDraft}\n\n${editingBody}` : editingBody);
              onCancelEdit();
              composerRef.current?.focus();
            }}
          >
            새 노트 초안으로 옮기기
          </button>
          <button type="button" onClick={onCancelEdit} disabled={saving}>수정 취소</button>
        </div>
      ) : null}

      <div className="note-list-head">
        <strong>노트 {notes.length}개</strong>
        <small>타임스탬프를 누르면 영상 위치로 이동합니다.</small>
      </div>

      {noteState === "loading" ? (
        <p className="rail-empty">계정의 노트를 불러오는 중입니다.</p>
      ) : notes.length ? (
        <div className="note-list">
          {notes.map((note) => (
            <article className="note-row" key={note.id}>
              {editingId === note.id ? (
                <div className="note-edit-form">
                  <label htmlFor={`edit-note-${note.id}`}>노트 수정</label>
                  <small id={`edit-note-hint-${note.id}`}>
                    {editingRestored ? "이 탭에 보관한 수정 초안을 복원했습니다. " : ""}
                    저장을 눌러야 노트에 반영됩니다. 수정 초안은 이 탭에서만 보관되므로 닫기 전에 저장해주세요.
                  </small>
                  {noteState === "conflict" || editingConflict ? (
                    <div className="note-edit-comparison">
                      <small>현재 불러온 노트</small>
                      <p>{note.body}</p>
                      <small>작성 중인 수정 내용</small>
                    </div>
                  ) : null}
                  <textarea
                    id={`edit-note-${note.id}`}
                    ref={editorRef}
                    value={editingBody}
                    aria-describedby={`edit-note-hint-${note.id}`}
                    disabled={saving}
                    onChange={(event) => onEditingBodyChange(event.target.value)}
                    maxLength={MAX_LEARNING_NOTE_LENGTH}
                  />
                  <div className="note-edit-actions">
                    <button type="button" onClick={onCancelEdit} disabled={saving}>취소</button>
                    <button
                      type="button"
                      onClick={() => {
                        void onUpdateNote(note).catch(() => undefined);
                      }}
                      disabled={!editingBody.trim() || saving}
                    >
                      저장
                    </button>
                  </div>
                </div>
              ) : (
                <>
                  <div className="note-row-meta">
                    {note.timestampSeconds !== null ? (
                      <button
                        type="button"
                        aria-label={`${formatTimestamp(note.timestampSeconds)} 시점으로 이동`}
                        onClick={() => onSeekToTimestamp(note.timestampSeconds as number)}
                      >
                        {formatTimestamp(note.timestampSeconds)}
                      </button>
                    ) : (
                      <span>일반 노트</span>
                    )}
                    <div className="note-row-actions">
                      <button
                        type="button"
                        onClick={() => onStartEdit(note)}
                        aria-label="노트 수정"
                        aria-describedby={`note-action-context-${note.id}`}
                        disabled={saving || deletingId !== null || editingId !== null}
                        ref={(node) => {
                          if (node) editButtonRefs.current.set(note.id, node);
                          else editButtonRefs.current.delete(note.id);
                        }}
                      >
                        <PencilSimple />
                      </button>
                      <button
                        type="button"
                        onClick={() => setDeletingId(note.id)}
                        aria-label="노트 삭제"
                        aria-describedby={`note-action-context-${note.id}`}
                        aria-expanded={deletingId === note.id}
                        aria-controls={deletingId === note.id ? `delete-note-${note.id}` : undefined}
                        disabled={saving || deletingId !== null || editingId !== null}
                        ref={(node) => {
                          if (node) deleteButtonRefs.current.set(note.id, node);
                          else deleteButtonRefs.current.delete(note.id);
                        }}
                      >
                        <Trash />
                      </button>
                    </div>
                  </div>
                  <p>{note.body}</p>
                  <span id={`note-action-context-${note.id}`} hidden>
                    {note.timestampSeconds === null ? "일반 노트" : `${formatTimestamp(note.timestampSeconds)} 노트`}
                    {" · "}{note.body.trim().slice(0, 80).replace(/\s+/gu, " ")}{note.body.trim().length > 80 ? "…" : ""}
                  </span>
                  {deletingId === note.id ? (
                    <div
                      className="note-delete-confirmation"
                      id={`delete-note-${note.id}`}
                      role="group"
                      data-dialog-escape-local
                      aria-labelledby={`delete-note-label-${note.id}`}
                      aria-describedby={`note-action-context-${note.id}`}
                      onKeyDown={(event) => {
                        if (event.key === "Escape") {
                          event.stopPropagation();
                          if (!saving) setDeletingId(null);
                        }
                      }}
                    >
                      <strong id={`delete-note-label-${note.id}`}>이 노트를 삭제할까요?</strong>
                      <span>삭제한 노트는 복구할 수 없습니다.</span>
                      <div>
                        <button
                          type="button"
                          ref={deleteCancelRef}
                          onClick={() => setDeletingId(null)}
                          disabled={saving}
                        >
                          취소
                        </button>
                        <button
                          type="button"
                          className="note-delete-confirm"
                          onClick={() => {
                            void onDeleteNote(note)
                              .then((result) => {
                                if (result.kind === "saved" || result.kind === "conflict") setDeletingId(null);
                              })
                              .catch(() => undefined);
                          }}
                          disabled={saving}
                        >
                          {saving ? "삭제 중…" : "삭제"}
                        </button>
                      </div>
                    </div>
                  ) : null}
                </>
              )}
            </article>
          ))}
        </div>
      ) : (
        <p className="rail-empty">이 회차에 노트가 없습니다</p>
      )}
    </section>
  );
}

const resourceTypeLabels = new Map([
  ["official_lecture_page", "공식 회차 페이지"],
  ["course_resource_index", "과정 안내"],
  ["course_information", "과정 안내"],
  ["course_materials", "과정 자료"],
  ["online_textbook", "온라인 교재"],
  ["readings", "읽기 자료"],
  ["lecture_notes", "강의 노트"],
  ["lecture_videos", "강의 영상"],
  ["slides", "슬라이드"],
  ["assignments", "과제"],
  ["exams", "시험"],
  ["projects", "프로젝트"],
  ["review", "복습 자료"],
  ["official_program", "프로그램 안내"],
  ["study_materials", "학습 자료"],
]);

function getResourceDestination(value: string) {
  if (!/^https:\/\//i.test(value)) return null;
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" || !url.hostname || url.username || url.password) return null;
    return { href: url.href, host: url.host };
  } catch {
    return null;
  }
}

function toResourceRow(resource: LearningResource) {
  return {
    resource,
    unavailable: resource.availability === "unavailable",
    destination: resource.availability === "available" ? getResourceDestination(resource.officialUrl) : null,
  };
}

function LectureResources({
  activeLesson,
  course,
}: {
  activeLesson: Lesson;
  course: Course;
}) {
  const sourceResources = [...(activeLesson.resources ?? []), ...(course.resources ?? [])];
  const lectureResources = ([
    {
      id: `${activeLesson.id}-official-page`,
      title: activeLesson.title,
      officialUrl: activeLesson.playback.sourceUrl,
      resourceType: "official_lecture_page",
      scope: "lecture",
      fileType: "웹",
      availability:
        activeLesson.availability === "official-source"
          ? "available"
          : "unavailable",
    },
    ...(activeLesson.resources ?? []).filter(isLearnerResource),
  ] satisfies LearningResource[]).map(toResourceRow);

  const courseResources = (course.resources ?? []).filter(isLearnerResource).map(toResourceRow);
  const learningMaterials = course.materials.filter(isLearnerMaterialLabel);
  const parent = getResourceDestination(course.sourceUrl);
  const allRows = [...lectureResources, ...courseResources];
  if (parent) {
    const parentRows = allRows.filter(({ resource }) => getResourceDestination(resource.officialUrl)?.href === parent.href);
    const parentUnavailable = parentRows.some(({ unavailable }) => unavailable) ||
      sourceResources.some((resource) => resource.availability === "unavailable" &&
        getResourceDestination(resource.officialUrl)?.href === parent.href);
    if (parentUnavailable) {
      // A recovery link must not reopen the same known-unavailable destination.
      for (const row of parentRows) {
        row.unavailable = true;
        row.destination = null;
      }
    }
    const needsRecovery = allRows.some(({ destination }) => !destination);
    if (!parentUnavailable && !parentRows.length && (!courseResources.length || needsRecovery)) {
      courseResources.unshift(toResourceRow({
        id: `${course.id}-resource-index`,
        title: needsRecovery ? "공식 과정 페이지에서 확인" : "공식 과정 페이지",
        officialUrl: course.sourceUrl,
        resourceType: "course_resource_index",
        scope: "course",
        fileType: "웹",
        availability: "available",
      }));
    }
  }

  return (
    <section
      className="rail-panel resource-panel"
      role="tabpanel"
      id="learning-rail-panel-resources"
      aria-labelledby="learning-rail-tab-resources"
      tabIndex={0}
    >
      <div className="rail-panel-title">
        <div>
          <small>{displayOutlineLabel(activeLesson.sourceLabel)}</small>
          <h2>자료</h2>
        </div>
      </div>
      <ResourceGroup title="현재 회차" rows={lectureResources} />
      {courseResources.length ? <ResourceGroup title="과정 자료" rows={courseResources} /> : null}
      {learningMaterials.length ? (
        <div className="resource-inventory" aria-label="공식 페이지에서 확인된 자료 유형">
          <h3>공식 페이지에서 확인됨</h3>
          <ul>
            {learningMaterials.map((material) => (
              <li key={material}>
                <Check weight="bold" aria-hidden="true" />
                <span>{material}</span>
              </li>
            ))}
          </ul>
          <p>원문과 파일은 공식 출처에서 확인하세요.</p>
        </div>
      ) : null}
    </section>
  );
}

function ResourceGroup({
  rows,
  title,
}: {
  rows: ReturnType<typeof toResourceRow>[];
  title: string;
}) {
  return (
    <div className="resource-group">
      <h3>{title}</h3>
      <div>
        {rows.map(({ resource, destination, unavailable }) => {
          const type = resourceTypeLabels.get(resource.resourceType) ?? "공식 자료";
          const format = [type === resource.title ? null : type, resource.fileType].filter(Boolean).join(" · ");
          const content = (
            <>
              <FileText weight="duotone" aria-hidden="true" />
              <span>
                <strong>{resource.title}</strong>
                {format ? <small>{format}</small> : null}
                <small>
                  {destination ? `${destination.host} · 새 탭에서 열림` :
                    unavailable ? "현재 이용할 수 없음" : "링크를 확인할 수 없음"}
                </small>
              </span>
              {destination ? <ArrowSquareOut weight="bold" aria-hidden="true" /> : null}
            </>
          );

          return !destination ? (
            <div className="resource-link is-unavailable" key={resource.id}>
              {content}
            </div>
          ) : (
            <a
              className="resource-link"
              href={destination.href}
              target="_blank"
              rel="noopener noreferrer"
              key={resource.id}
            >
              {content}
            </a>
          );
        })}
      </div>
    </div>
  );
}
