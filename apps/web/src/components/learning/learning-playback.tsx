"use client";

import { readNoteEntrySeconds } from "@/lib/learning/course-note-search";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  ArrowLeft,
  ArrowRight,
  BookmarkSimple,
  CheckCircle,
  SidebarSimple,
} from "@phosphor-icons/react";
import { type MouseEvent, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { AuthSheet } from "@/components/auth/auth-sheet";
import { CHECK_LEARNING_SESSION_EVENT, isLearningAuthError } from "@/lib/auth/learning-auth-error";
import { subscribeToLearningSessionResume } from "@/lib/auth/learning-resume";
import { withLearningRequestDeadline } from "@/lib/learning/learning-request-deadline";
import { buildLearningHistoryHref, getLearningLessonId } from "@/lib/learning/learning-history";
import { reconcilePlaybackPositions } from "@/lib/learning/playback-position-reconciliation";
import { beginPendingLearningWrite, clearPendingLearningWrite, readPendingLearningWrites, replacePendingLearningWrite, type PendingLearningWrite } from "@/lib/learning/pending-learning-writes";
import { acknowledgePendingLearningWrite, learningWriteScope, recoverPendingLearningWrites } from "@/lib/learning/pending-write-recovery";
import {
  EmbeddedLecturePlayer,
  type LecturePlayerHandle,
} from "@/components/learning/embedded-lecture-player";
import {
  LearningNoticeToast,
  getLearningNoticeTimeout,
  isLearningNoticeVisible,
  type LearningNotice,
} from "@/components/learning/learning-notice";
import {
  LearningRail,
  type LearningNoteItem,
  type LearningRailHandle,
  type LearningRailMode,
  type NoteMutationState,
  formatTimestamp,
} from "@/components/learning/learning-rail";
import type { Course } from "@/data/catalog";
import { displayOutlineLabel } from "@/data/course-outline";
import { getCourseTitle } from "@/data/course-localization";
import {
  buildCourseDetailHref,
  courseReturnAnchorId,
  isSameTabCourseNavigation,
  isCourseEntryContextCompatibleWithStage,
  type CourseEntryContext,
} from "@/data/course-entry-context";
import {
  readCourseProgress,
  readDeviceVideoCheckpoint,
  setLocalLessonCompletion,
  writeCoursePlaybackPosition,
  writeCoursePlaybackPositionIfCurrent,
  writeCourseProgress,
} from "@/lib/learning/local-progress";
import {
  MAX_LEARNING_NOTE_LENGTH,
  getLocalNotesKey,
  readLocalNotes,
  writeLocalNotes,
} from "@/lib/learning/local-notes";
import {
  canAccessLocalLearnerData,
  getLocalLearnerOwnership,
  claimLocalLearnerData,
  readLearnerDeviceValue,
  removeLearnerDeviceValue,
  writeLearnerDeviceValue,
} from "@/lib/learning/local-learner-data";
import { hasVolatileNoteEditDraft, readLocalNoteEditDraft, writeLocalNoteEditDraft } from "@/lib/learning/local-note-edit-draft";
import { readVolatileNoteDraft, keepVolatileNoteDraft, clearVolatileNoteDraft } from "@/lib/learning/volatile-note-drafts";
import { subscribeToDeviceLearningChanges } from "@/lib/learning/device-learning-events";
import { LearningStorageRecovery } from "@/components/learning/learning-storage-recovery";
import {
  createRemoteNote,
  deleteRemoteNote,
  hasRemoteLearningBindings,
  loadRemoteCourseProgress,
  loadRemoteNotes,
  migrateLocalCourseProgress,
  migrateLocalNotes,
  saveRemoteLastLesson,
  saveRemotePlaybackPosition,
  setRemoteLessonCompletion,
  updateRemoteNote,
  type RemoteLearningNote,
} from "@/lib/learning/remote-learning";
import { getCourseProgressLessons, getCourseResumeLesson, getDevicePlaybackPositions, getYouTubePlaybackId, summarizeCourseCompletion } from "@/lib/learning/learning-progress-model";
import {
  createNoteMutationScope,
  updateScopedNoteEditDraft,
  type NoteEditDraft,
  type NoteMutationResult,
  type NoteMutationToken,
  type ScopedNoteEditDrafts,
} from "@/lib/learning/note-mutation-scope";

type SyncState = "device" | "loading" | "syncing" | "synced" | "error" | "account-required";
type CompletionOperation = { scopeKey: string };

type ViewerState = {
  configured: boolean;
  user: {
    id: string;
    email: string | null;
    displayName: string | null;
  } | null;
};

function remoteNoteToItem(note: RemoteLearningNote): LearningNoteItem {
  return {
    id: `remote-${note.id}`,
    remoteId: note.id,
    body: note.body,
    timestampSeconds: note.timestampSeconds,
    createdAt: note.createdAt,
    updatedAt: note.updatedAt,
    syncVersion: note.syncVersion,
  };
}

function itemToRemoteNote(note: LearningNoteItem): RemoteLearningNote {
  if (note.remoteId === null) throw new Error("Remote note binding is missing.");
  return {
    id: note.remoteId,
    body: note.body,
    timestampSeconds: note.timestampSeconds,
    createdAt: note.createdAt,
    updatedAt: note.updatedAt,
    syncVersion: note.syncVersion,
  };
}

function hasLearningConflict(error: unknown, kind: "progress" | "note") {
  if (!(error instanceof Error)) return false;
  return error.message === (
    kind === "progress" ? "learning_progress_conflict" : "learning_note_conflict"
  );
}

export function LearningPlayback({
  course,
  initialLessonId,
  viewerState,
  entryContext,
}: {
  course: Course;
  initialLessonId: string;
  viewerState: ViewerState;
  entryContext: CourseEntryContext | null;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const courseTitle = getCourseTitle(course);
  const routeLessonId = getLearningLessonId(pathname, course.id, course.syllabus.map((lesson) => lesson.id));
  // Native history keeps Next's earlier server tree. Returning from a different
  // page must start at the URL's lecture, not that cached tree's old prop.
  const [activeLessonId, setActiveLessonId] = useState(routeLessonId ?? initialLessonId);
  const activeLessonIdRef = useRef(activeLessonId);
  const selectionEpochRef = useRef(0);
  const [completedLessonIds, setCompletedLessonIds] = useState<Set<string>>(
    new Set(),
  );
  const [railMode, setRailMode] = useState<LearningRailMode | null>(null);
  const previousRailMode = useRef<LearningRailMode>("outline");
  const [notes, setNotes] = useState<LearningNoteItem[]>([]);
  const [noteDraft, setNoteDraft] = useState("");
  const [noteEditDrafts, setNoteEditDrafts] = useState<ScopedNoteEditDrafts>({});
  const [captureTimestamp, setCaptureTimestamp] = useState(false);
  const [currentPlaybackTime, setCurrentPlaybackTime] = useState<number | null>(
    null,
  );
  const [initialPositionSeconds, setInitialPositionSeconds] = useState(0);
  const [noteState, setNoteState] = useState<NoteMutationState>("idle");
  const [notesStorageScope, setNotesStorageScope] = useState<
    "account" | "device"
  >(viewerState.user ? "account" : "device");
  const [syncState, setSyncState] = useState<SyncState>(
    viewerState.user ? "loading" : "device",
  );
  const [notice, setNotice] = useState<LearningNotice | null>(null);
  const [authOpen, setAuthOpen] = useState(false);
  const [compactRailModal, setCompactRailModal] = useState(false);
  const [lectureAnnouncement, setLectureAnnouncement] = useState("");
  const [pendingCompletion, setPendingCompletion] = useState<CompletionOperation | null>(null);
  const [progressReady, setProgressReady] = useState(false);
  const [storageFailures, setStorageFailures] = useState<Set<string>>(new Set());
  const markStorageFailure = useCallback((key: string, failed: boolean) => {
    setStorageFailures((current) => {
      if (current.has(key) === failed) return current;
      const next = new Set(current);
      if (failed) next.add(key);
      else next.delete(key);
      return next;
    });
  }, []);
  const [progressLoadAttempt, setProgressLoadAttempt] = useState<{
    version: number; lessonId: string; initialLessonId: string;
  } | null>(null);
  const [lessonNavigationEpoch, setLessonNavigationEpoch] = useState(0);
  const [pendingWrites, setPendingWrites] = useState<PendingLearningWrite[]>([]);
  const [recoveryAttempt, setRecoveryAttempt] = useState(0);
  const [recoveryConflicts, setRecoveryConflicts] = useState<PendingLearningWrite[]>([]);
  const [noteViewScope, setNoteViewScope] = useState<string | null>(null);
  const [completionArrivalKey, setCompletionArrivalKey] = useState<string | null>(null);
  const rememberPendingWrite = useCallback((operation: PendingLearningWrite) => setPendingWrites((current) =>
    [...current.filter((item) => item.id !== operation.id), operation]), []);
  const forgetPendingWrite = useCallback((operation: PendingLearningWrite) => setPendingWrites((current) => current.filter((item) => item.id !== operation.id)), []);
  const updateRecoveredWrites = useCallback((lessonId: string, kinds: PendingLearningWrite["kind"][], remaining: PendingLearningWrite[], conflicts: PendingLearningWrite[]) => {
    setPendingWrites((current) => [...current.filter((item) => item.lessonId !== lessonId || !kinds.includes(item.kind)), ...remaining]);
    setRecoveryConflicts((current) => [...current.filter((item) => item.lessonId !== lessonId || !kinds.includes(item.kind)), ...conflicts]);
  }, []);

  const playerRef = useRef<LecturePlayerHandle>(null);
  const lessonWorkspaceRef = useRef<HTMLElement>(null);
  const displayedLessonIdRef = useRef<string | null>(null);
  const completionSummaryRef = useRef<HTMLElement>(null);
  const completionSummaryRequestedRef = useRef(false);
  const railRef = useRef<LearningRailHandle>(null);
  const lastRailInvokerRef = useRef<HTMLButtonElement | null>(null);
  const toolsButtonRef = useRef<HTMLButtonElement>(null);
  const inlineToolsButtonRef = useRef<HTMLButtonElement>(null);
  const openedFromInlineTools = useRef(false);
  const railRestoreTargetRef = useRef<"invoker" | "player">("invoker");
  const positionSecondsByLessonRef = useRef<Record<string, number>>({});
  const positionSaveInFlightRef = useRef<Set<string>>(new Set());
  const lastPersistedPositionRef = useRef<Record<string, number>>({});
  const deviceVideoBaseRef = useRef<{
    courseId: string;
    lessonId: string;
    videoId: string;
    checkpoint: ReturnType<typeof readDeviceVideoCheckpoint>;
  } | null>(null);
  const noteMutationScopeRef = useRef(createNoteMutationScope());
  const draftStorageErrorScopesRef = useRef(new Set<string>());
  const unpersistedNoteDraftsRef = useRef<Record<string, string>>({});
  const positionStorageErrorScopesRef = useRef(new Set<string>());
  const activeNoticeScopeRef = useRef<string | null>(null);
  const completionOperationRef = useRef<CompletionOperation | null>(null);
  const completionRevisionRef = useRef(0);
  const completionOwnerRef = useRef<object | null>(null);
  const accountProgressKnownRef = useRef(false);
  // A read-only visit changes UI selection, but must not orphan a real save.
  const courseActivityRevisionRef = useRef(0);
  const completionScopeKey = JSON.stringify([
    viewerState.user?.id ?? null, course.id, course.catalogBinding?.courseRevisionId ?? null,
  ]);
  const completionIsPending = pendingCompletion?.scopeKey === completionScopeKey;
  const confirmedCompletedLessonIdsRef = useRef(completedLessonIds);
  useLayoutEffect(() => {
    if (!completionIsPending) confirmedCompletedLessonIdsRef.current = completedLessonIds;
  }, [completedLessonIds, completionIsPending]);

  useLayoutEffect(() => {
    const owner = {};
    completionOwnerRef.current = owner;
    accountProgressKnownRef.current = false;
    return () => {
      if (completionOwnerRef.current === owner) completionOwnerRef.current = null;
      completionOperationRef.current = null;
    };
  }, [completionScopeKey]);

  const activeIndex = useMemo(
    () => course.syllabus.findIndex((item) => item.id === activeLessonId),
    [activeLessonId, course.syllabus],
  );
  const activeLesson = course.syllabus[Math.max(activeIndex, 0)];
  const completionVisitKey = JSON.stringify([completionScopeKey, activeLesson.id, lessonNavigationEpoch]);
  const entryNoteSeconds = lessonNavigationEpoch === 0 && entryContext?.kind === "learning"
    ? readNoteEntrySeconds(entryContext.href, course, activeLesson, viewerState.user?.id ?? null) : null;
  const noteReviewReturnHref = entryNoteSeconds !== null ? entryContext?.href ?? null : null;
  // A validated note cue is a review visit, not a new resume selection.
  const noteReviewActive = noteReviewReturnHref !== null;
  const noteReviewActiveRef = useRef(noteReviewActive);
  useLayoutEffect(() => { noteReviewActiveRef.current = noteReviewActive; }, [noteReviewActive]);
  const activeVideoId = getYouTubePlaybackId(activeLesson);
  const captureDeviceVideoBase = useCallback((playbackStarted = false) => {
    if (viewerState.user || !activeVideoId) {
      deviceVideoBaseRef.current = null;
      return;
    }
    const checkpoint = readDeviceVideoCheckpoint(course.id, activeLesson.id, activeVideoId);
    deviceVideoBaseRef.current = { courseId: course.id, lessonId: activeLesson.id, videoId: activeVideoId, checkpoint };
    if (playbackStarted && checkpoint.kind === "available") {
      // A new playing run can intentionally rewind. Dedupe against the new
      // base, not a previous clock this tab recorded before it went inactive.
      const seconds = checkpoint.seconds;
      if (seconds === null) delete lastPersistedPositionRef.current[activeLesson.id];
      else lastPersistedPositionRef.current[activeLesson.id] = seconds;
    }
  }, [activeLesson.id, activeVideoId, course.id, viewerState.user]);
  useLayoutEffect(() => { captureDeviceVideoBase(); }, [captureDeviceVideoBase]);

  const checkpointDeviceVideo = useCallback((lessonId: string, videoId: string, seconds: number) => {
    const base = deviceVideoBaseRef.current;
    // A delayed callback from the former room must not use the active
    // episode's base. A genuine storage error is separate from supersession.
    if (!base || base.courseId !== course.id || base.lessonId !== lessonId || base.videoId !== videoId) return "superseded";
    if (base.checkpoint.kind !== "available") return "unavailable";
    const result = writeCoursePlaybackPositionIfCurrent(
      course.id, lessonId, seconds, [...confirmedCompletedLessonIdsRef.current], null,
      { preserveCompletion: true, preserveLastLesson: true, youtubeVideoId: videoId,
        expectedPositionSeconds: base.checkpoint.seconds },
    );
    if (result === "saved") {
      base.checkpoint = { kind: "available", seconds };
      lastPersistedPositionRef.current[lessonId] = seconds;
    }
    return result;
  }, [course.id]);
  useLayoutEffect(() => {
    displayedLessonIdRef.current = activeLesson.id;
    return () => { displayedLessonIdRef.current = null; };
  }, [activeLesson.id, course.id]);
  const compatibleEntryContext =
    entryContext &&
    isCourseEntryContextCompatibleWithStage(entryContext, course.academicStage)
      ? entryContext
      : null;
  const courseDetailHref = compatibleEntryContext
    ? buildCourseDetailHref(course.id, compatibleEntryContext)
    : `/courses/${course.id}`;
  const sessionListHref = course.catalogFormat === "seminar_series" || course.catalogFormat === "conference"
    ? `${courseDetailHref}#syllabus`
    : null;

  const noteStorageKey = getLocalNotesKey(course.id, activeLesson.id);
  const noteDraftStorageKey = `openbound.note-draft:v1:${course.id}:${activeLesson.id}`;
  const noteScopeKey = JSON.stringify([
    viewerState.user?.id ?? null, course.id, activeLesson.id,
  ]);
  // A new lesson can render before its note effect replaces the previous data.
  const noteViewIsCurrent = noteViewScope === noteScopeKey;
  const visibleNoteState = noteViewIsCurrent ? noteState : "loading";
  const noteEditDraft = noteEditDrafts[noteScopeKey] ?? null;
  const accountNotesEnabled = Boolean(
    viewerState.user && activeLesson.catalogBinding,
  );

  useLayoutEffect(() => {
    const scope = noteMutationScopeRef.current;
    const generation = scope.activate(noteScopeKey);
    activeNoticeScopeRef.current = noteScopeKey;
    return () => {
      scope.deactivate(generation);
      if (activeNoticeScopeRef.current === noteScopeKey) activeNoticeScopeRef.current = null;
    };
  }, [lessonNavigationEpoch, noteScopeKey]);
  useLayoutEffect(() => () => { noteMutationScopeRef.current.invalidate(); }, []);

  const updateNoteEditDraft = (draft: NoteEditDraft | null) => {
    setNoteEditDrafts((current) =>
      updateScopedNoteEditDraft(current, noteScopeKey, draft)
    );
    const errorScope = `${noteScopeKey}:edit`;
    const stored = writeLocalNoteEditDraft({
      viewerId: viewerState.user?.id ?? null, courseId: course.id, lessonId: activeLesson.id,
    }, draft);
    if (!stored) {
      markStorageFailure(`${errorScope}:input`, Boolean(draft));
      if (draftStorageErrorScopesRef.current.has(errorScope)) return;
      draftStorageErrorScopesRef.current.add(errorScope);
      setNotice({ tone: "error", source: "note-edit-draft", scopeKey: noteScopeKey,
        message: draft
          ? "수정 초안을 이 탭에 보관하지 못했습니다. 이동하기 전에 내용을 복사하거나 저장해주세요."
          : "보관한 수정 초안을 정리하지 못했습니다. 다시 표시되더라도 저장된 노트는 변경되지 않습니다.",
      });
    } else {
      markStorageFailure(`${errorScope}:input`, false);
      if (draftStorageErrorScopesRef.current.delete(errorScope)) {
        setNotice((current) => current?.source === "note-edit-draft" && current.scopeKey === noteScopeKey
          ? { tone: "success", source: "note-edit-draft", scopeKey: noteScopeKey,
            message: draft ? "수정 초안을 이 탭에 다시 보관했습니다." : "보관한 수정 초안을 정리했습니다." }
          : current);
      }
    }
  };

  useEffect(() => {
    const query = window.matchMedia("(max-width: 1179px)");
    const applyLayout = () => {
      setCompactRailModal(query.matches);
    };
    const frame = window.requestAnimationFrame(() => {
      applyLayout();
      // Open the outline on the initial wide-screen arrival only. Resizing
      // changes the panel presentation, not the learner's chosen tool/state.
      if (!query.matches) {
        setRailMode("outline");
      }
    });
    query.addEventListener("change", applyLayout);
    return () => {
      window.cancelAnimationFrame(frame);
      query.removeEventListener("change", applyLayout);
    };
  }, []);

  useEffect(() => {
    document.title = `${activeLesson.title} · ${courseTitle} | Openbound Academy`;
  }, [activeLesson.title, courseTitle]);

  useEffect(() => {
    let active = true;
    const loadProgress = async () => {
      setProgressReady(false);
      const entryLessonId = progressLoadAttempt?.initialLessonId === initialLessonId
        ? progressLoadAttempt.lessonId : activeLessonIdRef.current;
      if (viewerState.user && hasRemoteLearningBindings(course)) {
        accountProgressKnownRef.current = false;
        const activityRevision = ++courseActivityRevisionRef.current;
        setSyncState("loading");
        try {
          let pendingCompletionRecovery = false;
          for (const lesson of course.syllabus) {
            const recovery = await recoverPendingLearningWrites(viewerState.user.id, course, lesson, ["completion", "position"], () => active);
            if (!active) return;
            updateRecoveredWrites(lesson.id, ["completion", "position"], recovery.remaining, recovery.conflicts);
            pendingCompletionRecovery ||= recovery.blocked || recovery.remaining.length > 0;
          }
          // An interrupted completion keeps its original CAS version. Importing
          // an old device checkpoint here could otherwise replay that intent.
          await migrateLocalCourseProgress(viewerState.user.id, course, () => active, { positionsOnly: pendingCompletionRecovery });
          if (!active) return;
          const positionsBeforeRead = { ...lastPersistedPositionRef.current };
          const completionRevision = completionRevisionRef.current;
          const progress = await loadRemoteCourseProgress(
            viewerState.user.id,
            course,
          );
          if (!active) return;
          const completionStillCurrent = completionRevisionRef.current === completionRevision && !completionOperationRef.current;
          if (completionStillCurrent) {
            const confirmed = new Set(progress.completedLessonIds);
            confirmedCompletedLessonIdsRef.current = confirmed;
            setCompletedLessonIds(confirmed);
          }
          const reconciled = reconcilePlaybackPositions({
            loaded: progress.positionSecondsByLesson,
            current: positionSecondsByLessonRef.current,
            confirmed: lastPersistedPositionRef.current,
            beforeRead: positionsBeforeRead,
            inFlight: positionSaveInFlightRef.current,
          });
          positionSecondsByLessonRef.current = reconciled.positions;
          lastPersistedPositionRef.current = reconciled.confirmed;
          const livePosition = displayedLessonIdRef.current === activeLessonIdRef.current
            ? playerRef.current?.getCurrentTime() ?? null : null;
          if (livePosition !== null && Number.isFinite(livePosition) && livePosition >= 5) {
            positionSecondsByLessonRef.current[activeLessonIdRef.current] = Math.floor(livePosition);
          } else {
            setInitialPositionSeconds(progress.completedLessonIds.includes(activeLessonIdRef.current)
              ? 0 : reconciled.positions[activeLessonIdRef.current] ?? 0);
          }
          accountProgressKnownRef.current = true;
          const entryLesson = course.syllabus.find((lesson) => lesson.id === activeLessonIdRef.current);
          let activitySaveFailed = false;
          // Only an unfinished, confirmed selection claims the course's resume pointer.
          // The outline can change selection while account progress is still loading.
          if (completionStillCurrent && entryLesson &&
            !noteReviewActiveRef.current && !progress.completedLessonIds.includes(entryLesson.id)) {
            try {
              await saveRemoteLastLesson(viewerState.user.id, course, entryLesson);
            } catch {
              activitySaveFailed = true;
            }
          }
          if (!active) return;
          if (courseActivityRevisionRef.current === activityRevision) {
            setSyncState(pendingCompletionRecovery || activitySaveFailed ? "error" : "synced");
            if (activitySaveFailed && entryLesson?.id === activeLessonIdRef.current) {
              setNotice({
                tone: "error",
                scopeKey: JSON.stringify([viewerState.user.id, course.id, entryLesson.id]),
                message: "선택한 회차를 계정에 저장하지 못했습니다. 잠시 후 다시 시도해주세요.",
              });
            }
          }
          setProgressReady(true);
        } catch {
          if (active) {
            const deviceProgress = readCourseProgress(
              course.id,
              viewerState.user.id,
            );
            setCompletedLessonIds(
              new Set(deviceProgress?.completedLessonIds ?? []),
            );
            positionSecondsByLessonRef.current =
              { ...getDevicePlaybackPositions(course, deviceProgress), ...positionSecondsByLessonRef.current };
            const livePosition = displayedLessonIdRef.current === activeLessonIdRef.current
              ? playerRef.current?.getCurrentTime() ?? null : null;
            if (livePosition !== null && Number.isFinite(livePosition) && livePosition >= 5) {
              positionSecondsByLessonRef.current[activeLessonIdRef.current] = Math.floor(livePosition);
            } else {
              setInitialPositionSeconds(deviceProgress?.completedLessonIds.includes(activeLessonIdRef.current)
                ? 0 : positionSecondsByLessonRef.current[activeLessonIdRef.current] ?? 0);
            }
            setSyncState("error");
            setProgressReady(deviceProgress !== null);
            setNotice({
              tone: "error",
              message: deviceProgress
                ? "계정 연결을 확인하는 동안 이 기기의 진행률을 표시합니다."
                : "계정의 학습 기록을 불러오지 못했습니다. 다시 시도해주세요.",
            });
          }
        }
        return;
      }

      const ownership = getLocalLearnerOwnership(null);
      if (ownership.kind === "owned" && !ownership.ownedByViewer) {
        // Protected account records are not a failed guest save. The shared
        // recovery prompt explains re-login without a competing error toast.
        if (active) setSyncState("account-required");
        return;
      }
      const progress = readCourseProgress(course.id);
      const completedIds = progress?.completedLessonIds ?? [];
      const positions = getDevicePlaybackPositions(course, progress);
      positionSecondsByLessonRef.current = positions;
      lastPersistedPositionRef.current = { ...positions };
      setInitialPositionSeconds(
        completedIds.includes(entryLessonId)
          ? 0
          : positions[entryLessonId] ?? 0,
      );
      const entryLesson =
        course.syllabus.find((lesson) => lesson.id === entryLessonId) ??
        course.syllabus[0];
      const entryScopeKey = JSON.stringify([viewerState.user?.id ?? null, course.id, entryLesson?.id]);
      // Opening a completed lecture is a review, not a new resume selection.
      if (entryLesson && !noteReviewActiveRef.current && !completedIds.includes(entryLesson.id)
        && !writeCourseProgress(course.id, entryLesson.id, completedIds, null, { preserveCompletion: true })) {
        if (active) {
          // A denied write does not invalidate the saved completion we just read.
          if (progress) setCompletedLessonIds(new Set(completedIds));
          setSyncState("error");
          setNotice((current) =>
            current?.tone === "error" && current.source !== "entry-position" && isLearningNoticeVisible(current, entryScopeKey)
              ? current
              : { tone: "error", source: "entry-position", scopeKey: entryScopeKey, message: "이 기기에 학습 시작 위치를 저장하지 못했습니다." },
          );
        }
        return;
      }
      if (active) {
        setCompletedLessonIds(new Set(completedIds));
        setSyncState("device");
        setProgressReady(true);
        if (entryLesson) {
          setNotice((current) => current?.source === "entry-position" && current.scopeKey === entryScopeKey ? null : current);
        }
      }
    };

    void loadProgress();
    return () => {
      active = false;
    };
  }, [course, initialLessonId, progressLoadAttempt, recoveryAttempt, updateRecoveredWrites, viewerState.user]);

  useEffect(() => {
    let active = true;

    const scope = noteMutationScopeRef.current;
    const snapshot = scope.snapshot(noteScopeKey);
    const isCurrent = () => active && snapshot !== null &&
      scope.isSnapshotCurrent(snapshot);

    const loadNotes = async () => {
      if (!isCurrent()) return;
      setNoteViewScope(noteScopeKey);
      setCaptureTimestamp(false);
      setCurrentPlaybackTime(null);
      const editScope = {
        viewerId: viewerState.user?.id ?? null, courseId: course.id, lessonId: activeLesson.id,
      };
      const recoveredEdit = readLocalNoteEditDraft(editScope);
      if (recoveredEdit) setNoteEditDrafts((current) => current[noteScopeKey] ? current
        : updateScopedNoteEditDraft(current, noteScopeKey, recoveredEdit));
      if (recoveredEdit && hasVolatileNoteEditDraft(editScope)) {
        markStorageFailure(`${noteScopeKey}:edit:input`, true);
        draftStorageErrorScopesRef.current.add(`${noteScopeKey}:edit`);
        setNotice({ tone: "error", source: "note-edit-draft", scopeKey: noteScopeKey,
          message: "수정 초안은 현재 탭 메모리에만 복원했습니다. 새로고침하거나 탭을 닫기 전에 내용을 복사하거나 저장해주세요." });
      }
      const volatileDraft = readVolatileNoteDraft(noteScopeKey);
      if (volatileDraft !== undefined) {
        unpersistedNoteDraftsRef.current[noteScopeKey] = volatileDraft;
        draftStorageErrorScopesRef.current.add(noteScopeKey);
        markStorageFailure(`${noteScopeKey}:input`, Boolean(volatileDraft.trim()));
      }
      try {
        setNoteDraft(
          unpersistedNoteDraftsRef.current[noteScopeKey] ?? (canAccessLocalLearnerData(viewerState.user?.id ?? null)
            ? readLearnerDeviceValue(noteDraftStorageKey) ?? ""
            : ""),
        );
      } catch {
        setNoteDraft("");
      }

      if (
        viewerState.user &&
        hasRemoteLearningBindings(course) &&
        activeLesson.catalogBinding
      ) {
        setNoteState("loading");
        try {
          const recovery = await recoverPendingLearningWrites(viewerState.user.id, course, activeLesson,
            ["note-create", "note-edit", "note-delete"], isCurrent);
          if (!isCurrent()) return;
          updateRecoveredWrites(activeLesson.id, ["note-create", "note-edit", "note-delete"], recovery.remaining, recovery.conflicts);
          // Recovery may retire an acknowledged composer or rebuild an edit.
          const restoredEdit = readLocalNoteEditDraft(editScope);
          if (restoredEdit) setNoteEditDrafts((current) => current[noteScopeKey] ? current
            : updateScopedNoteEditDraft(current, noteScopeKey, restoredEdit));
          const inMemoryDraft = unpersistedNoteDraftsRef.current[noteScopeKey];
          if (inMemoryDraft !== undefined && recovery.recovered.some((operation) => operation.kind === "note-create" && operation.draftBody === inMemoryDraft)) {
            delete unpersistedNoteDraftsRef.current[noteScopeKey];
          }
          const restoredComposer = unpersistedNoteDraftsRef.current[noteScopeKey] ?? readVolatileNoteDraft(noteScopeKey) ?? (canAccessLocalLearnerData(viewerState.user.id)
            ? readLearnerDeviceValue(noteDraftStorageKey) ?? "" : "");
          setNoteDraft(restoredComposer);
          if (recovery.recovered.some((operation) => operation.kind === "note-create") && !restoredComposer) {
            delete unpersistedNoteDraftsRef.current[noteScopeKey];
            draftStorageErrorScopesRef.current.delete(noteScopeKey);
            markStorageFailure(`${noteScopeKey}:input`, false);
          }
          const remoteNotes = await migrateLocalNotes(
            viewerState.user.id,
            course,
            activeLesson,
            isCurrent,
          );
          if (!isCurrent()) return;
          setNotes(remoteNotes.map(remoteNoteToItem));
          setNotesStorageScope("account");
          setNoteState(recovery.blocked || recovery.remaining.length > 0 || unpersistedNoteDraftsRef.current[noteScopeKey] !== undefined ? "error" : "saved");
        } catch {
          if (isCurrent()) {
            setNotes(
              readLocalNotes(
                course.id,
                activeLesson.id,
                viewerState.user.id,
              ).map((note) => ({
                ...note,
                remoteId: null,
                syncVersion: 1,
              } satisfies LearningNoteItem)),
            );
            setNotesStorageScope("device");
            setNoteState("error");
            setNotice({
              tone: "error", scopeKey: noteScopeKey,
              message: "계정의 노트를 불러오지 못했습니다. 이 기기의 기록을 표시하며 계정 저장은 확인이 필요합니다.",
            });
          }
        }
        return;
      }

      try {
        const localNotes = readLocalNotes(course.id, activeLesson.id).map(
          (note) => ({
            ...note,
            remoteId: null,
            syncVersion: 1,
          } satisfies LearningNoteItem),
        );
        if (isCurrent()) {
          setNotes(localNotes);
          setNotesStorageScope("device");
        }
      } catch {
        if (isCurrent()) setNotes([]);
      }
      if (isCurrent()) setNoteState(unpersistedNoteDraftsRef.current[noteScopeKey] !== undefined ? "error" : "idle");
    };

    void loadNotes();
    return () => {
      active = false;
    };
  }, [activeLesson, course, lessonNavigationEpoch, markStorageFailure, noteDraftStorageKey, noteScopeKey, noteStorageKey, recoveryAttempt, updateRecoveredWrites, viewerState.user]);

  useEffect(() => {
    if (viewerState.user) return;
    return subscribeToDeviceLearningChanges(() => {
      if (!canAccessLocalLearnerData(null)) return;
      const latest = readCourseProgress(course.id);
      if (latest) {
        setCompletedLessonIds((current) => {
          const next = new Set(latest.completedLessonIds);
          return current.size === next.size && [...current].every((id) => next.has(id)) ? current : next;
        });
        positionSecondsByLessonRef.current = getDevicePlaybackPositions(course, latest);
      }
      setNotes(readLocalNotes(course.id, activeLesson.id).map((note) => ({
        ...note, remoteId: null, syncVersion: 1,
      })));
      // Do not seek a running player or replace unsaved composer/edit drafts.
    }, {
      onActivate: () => {
        if (noteReviewActiveRef.current) return;
        const latest = readCourseProgress(course.id);
        if (!latest || latest.lessonId === activeLesson.id || latest.completedLessonIds.includes(activeLesson.id)) return;
        // Storage notifications from another tab must never claim this selection.
        if (!writeCourseProgress(course.id, activeLesson.id, latest.completedLessonIds, null, { preserveCompletion: true })) {
          setSyncState("error");
          setNotice({ tone: "error", scopeKey: noteScopeKey,
            message: "현재 회차를 이 기기에 저장하지 못했습니다. 학습 기록을 다시 확인해주세요." });
        }
      },
    });
  }, [activeLesson.id, course, noteScopeKey, viewerState.user]);

  useEffect(() => {
    const userId = viewerState.user?.id;
    if (!userId || !hasRemoteLearningBindings(course) || !activeLesson.catalogBinding) return;
    const owner = completionOwnerRef.current;
    let active = true;
    let request = 0;
    const stop = subscribeToLearningSessionResume(userId, () => {
      const currentRequest = ++request;
      const completionRevision = completionRevisionRef.current;
      const activityRevision = courseActivityRevisionRef.current;
      const noteScope = noteMutationScopeRef.current;
      const noteSnapshot = noteScope.snapshot(noteScopeKey);
      const progressAvailable = progressReady && !completionOperationRef.current;
      // Read-only reconciliation: no migration, last-lesson write, seek, draft
      // reload, or replay of a potentially already committed mutation.
      void Promise.allSettled([
        progressAvailable ? loadRemoteCourseProgress(userId, course) : Promise.resolve(null),
        noteSnapshot ? loadRemoteNotes(userId, course, activeLesson) : Promise.resolve(null),
      ]).then(([progress, noteList]) => {
        if (!active || request !== currentRequest || completionOwnerRef.current !== owner) return;
        if (progress.status === "fulfilled" && progress.value &&
          courseActivityRevisionRef.current === activityRevision &&
          completionRevisionRef.current === completionRevision && !completionOperationRef.current) {
          const confirmed = new Set(progress.value.completedLessonIds);
          confirmedCompletedLessonIdsRef.current = confirmed;
          accountProgressKnownRef.current = true;
          setCompletedLessonIds(confirmed);
          for (const lesson of course.syllabus) {
            if (lesson.id === activeLesson.id || positionSaveInFlightRef.current.has(lesson.id)) continue;
            const localPosition = positionSecondsByLessonRef.current[lesson.id];
            const confirmedPosition = lastPersistedPositionRef.current[lesson.id];
            if (localPosition !== undefined && localPosition !== confirmedPosition) continue;
            const nextPosition = progress.value.positionSecondsByLesson[lesson.id] ?? 0;
            positionSecondsByLessonRef.current[lesson.id] = nextPosition;
            lastPersistedPositionRef.current[lesson.id] = nextPosition;
          }
          // Do not seek the current media clock or replace an unsynced device
          // checkpoint. Other lesson positions apply on explicit selection.
        }
        if (noteList.status === "fulfilled" && noteList.value && noteSnapshot && noteScope.isSnapshotCurrent(noteSnapshot)) {
          const remoteNotes = noteList.value.map(remoteNoteToItem);
          setNotes((current) => [...remoteNotes, ...current.filter((note) => note.remoteId === null)]);
          setNotesStorageScope("account");
        }
        if (progress.status === "rejected" || noteList.status === "rejected") {
          setNotice((current) => current?.tone === "error" ? current : {
            tone: "error", scopeKey: noteScopeKey, action: "check-session",
            message: "최신 학습 기록을 확인하지 못했습니다. 현재 기록과 작성 중 초안은 유지됩니다. 계정 연결을 확인해주세요.",
          });
        }
      });
    });
    return () => { active = false; request += 1; stop(); };
  }, [activeLesson, course, noteScopeKey, progressReady, viewerState.user]);

  useEffect(() => {
    const authStatus = new URLSearchParams(window.location.search).get("auth");
    if (!authStatus) return;
    const frame = window.requestAnimationFrame(() => {
      if (authStatus === "success") setNotice({ tone: "success", message: "로그인되었습니다." });
      if (authStatus === "failed") {
        setNotice({ tone: "error", message: "로그인을 완료하지 못했습니다. 다시 로그인해주세요." });
      }
      if (authStatus === "unavailable") {
        setNotice({ tone: "error", message: "현재 로그인에 연결할 수 없습니다. 잠시 후 다시 시도해주세요." });
      }
      const url = new URL(window.location.href);
      url.searchParams.delete("auth");
      window.history.replaceState(
        {},
        "",
        `${url.pathname}${url.search}${url.hash}`,
      );
    });
    return () => window.cancelAnimationFrame(frame);
  }, []);

  useEffect(() => {
    const delay = getLearningNoticeTimeout(notice);
    if (delay === null) return;
    const timeout = window.setTimeout(() => setNotice(null), delay);
    return () => window.clearTimeout(timeout);
  }, [notice]);

  useEffect(() => {
    if (railMode !== "notes" || !captureTimestamp) return;
    const updatePlaybackTime = () => {
      setCurrentPlaybackTime(playerRef.current?.getCurrentTime() ?? null);
    };
    updatePlaybackTime();
    const interval = window.setInterval(updatePlaybackTime, 1000);
    return () => window.clearInterval(interval);
  }, [captureTimestamp, railMode]);

  const persistPlaybackPosition = useCallback(
    (lessonId: string, rawPosition: number | null, checkpoint = false) => {
      if (noteReviewActiveRef.current) return;
      // Native playback can start before account hydration. Until we know
      // which lectures are complete, don't turn a review into a checkpoint.
      if (viewerState.user && !accountProgressKnownRef.current && hasRemoteLearningBindings(course)) return;
      const positionOwner = completionOwnerRef.current;
      if (!positionOwner) return;
      if (!viewerState.user) {
        const ownership = getLocalLearnerOwnership(null);
        if (ownership.kind === "owned" && !ownership.ownedByViewer) return;
      }
      if (rawPosition === null || !Number.isFinite(rawPosition)) return;
      if (confirmedCompletedLessonIdsRef.current.has(lessonId)) return;
      const positionSeconds = Math.max(0, Math.floor(rawPosition));
      if (positionSeconds < 5) return;
      // A pending network request must never prevent remembering the latest
      // real media clock for the synchronous hide/exit checkpoint.
      positionSecondsByLessonRef.current[lessonId] = positionSeconds;
      const previous = lastPersistedPositionRef.current[lessonId] ?? 0;
      if (Math.abs(positionSeconds - previous) < (checkpoint ? 1 : 5)) return;
      const lesson = course.syllabus.find((item) => item.id === lessonId);
      if (!lesson) return;
      const positionScopeKey = JSON.stringify([viewerState.user?.id ?? null, course.id, lessonId]);
      const reportPositionError = (message: string) => {
        if (completionOwnerRef.current !== positionOwner) return;
        markStorageFailure(`${positionScopeKey}:position`, true);
        setSyncState("error");
        // Dismissal acknowledges the notice, not recovery. Only a successful
        // write below re-arms this episode for the next background failure.
        if (activeNoticeScopeRef.current !== positionScopeKey ||
          positionStorageErrorScopesRef.current.has(positionScopeKey)) return;
        positionStorageErrorScopesRef.current.add(positionScopeKey);
        setNotice({ tone: "error", scopeKey: positionScopeKey, source: "playback-position", message });
      };
      const resolvePositionError = (saved = true) => {
        if (completionOwnerRef.current !== positionOwner) return;
        markStorageFailure(`${positionScopeKey}:position`, false);
        if (!positionStorageErrorScopesRef.current.delete(positionScopeKey)) return;
        if (activeNoticeScopeRef.current !== positionScopeKey) return;
        setSyncState(viewerState.user ? "synced" : "device");
        setNotice((current) => current && !(current.source === "playback-position" &&
          current.scopeKey === positionScopeKey) ? current : !saved ? null : {
          tone: "success", source: "playback-position", scopeKey: positionScopeKey,
          message: "재생 위치 저장이 다시 정상화되었습니다.",
        });
      };

      const positionUser = viewerState.user;
      if (positionUser && lesson.catalogBinding) {
        const youtubeVideoId = getYouTubePlaybackId(lesson);
        let journal: PendingLearningWrite;
        try {
          const durableScope = learningWriteScope(positionUser.id, course, lesson);
          const source = readPendingLearningWrites(durableScope);
          if (source.blocked) throw new Error("learning_recovery_storage_unavailable");
          journal = source.operations.find((item) => item.kind === "position" && item.positionSeconds === positionSeconds && item.youtubeVideoId === youtubeVideoId)
            ?? beginPendingLearningWrite(durableScope, { kind: "position", positionSeconds, youtubeVideoId });
        } catch {
          reportPositionError("이어보기 복구 기록을 보관하지 못했습니다. 브라우저 저장 공간을 확인해주세요.");
          return;
        }
        // Even while an older PATCH is in flight, this latest clock is now
        // durable. A process termination need not run pagehide/catch to keep it.
        if (positionSaveInFlightRef.current.has(lessonId)) return;
        positionSaveInFlightRef.current.add(lessonId);
        void withLearningRequestDeadline((signal) => saveRemotePlaybackPosition(
          positionUser.id,
          course,
          lesson,
          positionSeconds,
          { isCurrent: () => completionOwnerRef.current === positionOwner && !signal.aborted, signal },
        ))
          .then(() => {
            if (completionOwnerRef.current !== positionOwner) return;
            lastPersistedPositionRef.current[lessonId] = positionSeconds;
            const source = readPendingLearningWrites(journal);
            for (const pending of source.operations) {
              if (pending.kind === "position" && pending.youtubeVideoId === youtubeVideoId &&
                pending.positionSeconds <= positionSeconds && acknowledgePendingLearningWrite(pending)) forgetPendingWrite(pending);
            }
            resolvePositionError();
          })
          .catch(() => {
            if (completionOwnerRef.current !== positionOwner) return;
            rememberPendingWrite(journal);
            const deviceSaved = writeCoursePlaybackPosition(
              course.id,
              lessonId,
              positionSecondsByLessonRef.current[lessonId] ?? positionSeconds,
              [...confirmedCompletedLessonIdsRef.current],
              viewerState.user?.id ?? null,
              { preserveCompletion: true, preserveLastLesson: true, youtubeVideoId: getYouTubePlaybackId(lesson) },
            );
            reportPositionError(deviceSaved
              ? "재생 위치를 계정에 동기화하지 못했습니다. 이 기기에는 임시 저장했습니다."
              : "재생 위치를 저장하지 못했습니다. 잠시 후 다시 시도해주세요.");
          })
          .finally(() => {
            positionSaveInFlightRef.current.delete(lessonId);
          });
        return;
      }

      const youtubeVideoId = getYouTubePlaybackId(lesson);
      const result = !positionUser && youtubeVideoId
        ? checkpointDeviceVideo(lessonId, youtubeVideoId, positionSeconds)
        : writeCoursePlaybackPosition(
        course.id,
        lessonId,
        positionSeconds,
        [...confirmedCompletedLessonIdsRef.current],
        viewerState.user?.id ?? null,
        { preserveCompletion: true, preserveLastLesson: true, youtubeVideoId },
      ) ? "saved" : "unavailable";
      if (result === "unavailable") {
        reportPositionError("재생 위치를 이 기기에 저장하지 못했습니다. 잠시 후 다시 시도해주세요.");
      } else if (result === "superseded") {
        // Do not rebase an old clock from this result. Only intentional new
        // playback can obtain a new base; all passive paths share this guard.
        resolvePositionError(false);
      } else {
        lastPersistedPositionRef.current[lessonId] = positionSeconds;
        resolvePositionError();
      }
    },
    [checkpointDeviceVideo, course, forgetPendingWrite, markStorageFailure, rememberPendingWrite, viewerState.user],
  );

  const persistPlaybackPositionRef = useRef(persistPlaybackPosition);
  useLayoutEffect(() => { persistPlaybackPositionRef.current = persistPlaybackPosition; }, [persistPlaybackPosition]);

  const exitCheckpointRef = useRef<(() => void) | null>(null);
  useLayoutEffect(() => {
    exitCheckpointRef.current = () => {
      if (noteReviewActiveRef.current) return;
      // Identity changes unmount this room without pagehide. Capture before
      // the child's layout cleanup destroys the player; never start an auth
      // request using what may already be the next account's session.
      const confirmedCompleted = confirmedCompletedLessonIdsRef.current;
      if (!progressReady || confirmedCompleted.has(activeLesson.id)) return;
      const rawPosition = playerRef.current?.getCurrentTime()
        ?? positionSecondsByLessonRef.current[activeLesson.id] ?? null;
      if (rawPosition === null || !Number.isFinite(rawPosition)) return;
      const position = Math.max(0, Math.floor(rawPosition));
      if (position < 5 || lastPersistedPositionRef.current[activeLesson.id] === position) return;
      positionSecondsByLessonRef.current[activeLesson.id] = position;
      if (!viewerState.user && activeVideoId) {
        checkpointDeviceVideo(activeLesson.id, activeVideoId, position);
        return;
      }
      writeCoursePlaybackPosition(course.id, activeLesson.id, position,
        [...confirmedCompleted], viewerState.user?.id ?? null,
        { preserveCompletion: true, preserveLastLesson: true, youtubeVideoId: getYouTubePlaybackId(activeLesson) });
    };
  }, [activeLesson, activeVideoId, checkpointDeviceVideo, course.id, progressReady, viewerState.user]);
  useLayoutEffect(() => () => { exitCheckpointRef.current?.(); }, []);

  useEffect(() => {
    const saveCurrentPosition = () => {
      persistPlaybackPositionRef.current(
        activeLesson.id,
        playerRef.current?.getCurrentTime() ?? null,
        true,
      );
    };
    const saveBeforeSuspension = () => {
      // Browser suspension/pagehide can stop the network before it settles.
      // This owner-protected device write is synchronous and independent of
      // the in-flight account save; only confirmed completion is included.
      exitCheckpointRef.current?.();
      saveCurrentPosition();
    };
    const interval = window.setInterval(saveCurrentPosition, 15_000);
    const handleVisibilityChange = () => {
      if (document.visibilityState === "hidden") saveBeforeSuspension();
    };
    window.addEventListener("pagehide", saveBeforeSuspension);
    document.addEventListener("visibilitychange", handleVisibilityChange);
    return () => {
      window.clearInterval(interval);
      window.removeEventListener("pagehide", saveBeforeSuspension);
      document.removeEventListener("visibilitychange", handleVisibilityChange);
    };
  }, [activeLesson.id]);

  const selectLesson = useCallback(
    (lessonId: string, addToHistory = true) => {
      const selectedLesson = course.syllabus.find(
        (lesson) => lesson.id === lessonId,
      );
      if (!selectedLesson || activeLessonIdRef.current === lessonId) return;
      const owner = completionOwnerRef.current;
      const selectionEpoch = ++selectionEpochRef.current;
      // Save the displayed player's exact clock before a keyed player unmount,
      // even when the previous account request has not finished yet.
      exitCheckpointRef.current?.();
      persistPlaybackPosition(
        activeLesson.id,
        playerRef.current?.getCurrentTime() ?? null,
        true,
      );
      activeLessonIdRef.current = lessonId;
      setLessonNavigationEpoch((current) => current + 1);
      const nextNoteScope = JSON.stringify([viewerState.user?.id ?? null, course.id, lessonId]);
      // Activate the intent immediately. Batched A -> B -> A can finish at the
      // same React key; it still needs a fresh, usable note generation.
      noteMutationScopeRef.current.activate(nextNoteScope);
      activeNoticeScopeRef.current = nextNoteScope;
      setNotice(null);
      setActiveLessonId(lessonId);
      setInitialPositionSeconds(
        completedLessonIds.has(lessonId)
          ? 0
          : positionSecondsByLessonRef.current[lessonId] ?? 0,
      );
      const viewerId = viewerState.user?.id ?? null;
      const selectionUsesAccount = Boolean(viewerId && selectedLesson.catalogBinding);
      const deviceProgress = selectionUsesAccount ? null : readCourseProgress(course.id, viewerId);
      const selectedIsCompleted = selectionUsesAccount
        ? confirmedCompletedLessonIdsRef.current.has(lessonId)
        : deviceProgress?.completedLessonIds.includes(lessonId)
          ?? confirmedCompletedLessonIdsRef.current.has(lessonId);
      const waitingForAccount = selectionUsesAccount && hasRemoteLearningBindings(course) && !accountProgressKnownRef.current;
      // Restoring an already-selected device lecture doesn't require a write.
      const restoringSavedSelection = !addToHistory && deviceProgress?.lessonId === lessonId;
      const recordSelection = !selectedIsCompleted && !waitingForAccount && !restoringSavedSelection;
      if (recordSelection && viewerState.user && selectedLesson.catalogBinding) {
        const activityRevision = ++courseActivityRevisionRef.current;
        writeCourseProgress(course.id, lessonId, [...confirmedCompletedLessonIdsRef.current], viewerState.user.id, { preserveCompletion: true });
        setSyncState("syncing");
        void saveRemoteLastLesson(viewerState.user.id, course, selectedLesson)
          .then(() => {
            if (completionOwnerRef.current === owner && courseActivityRevisionRef.current === activityRevision) setSyncState("synced");
          })
          .catch(() => {
            if (completionOwnerRef.current !== owner || courseActivityRevisionRef.current !== activityRevision) return;
            setSyncState("error");
            const selectionScopeKey = JSON.stringify([viewerState.user?.id ?? null, course.id, lessonId]);
            if (activeNoticeScopeRef.current === selectionScopeKey) {
              setNotice({
                tone: "error", scopeKey: selectionScopeKey,
                message: "선택한 회차를 계정에 저장하지 못했습니다. 잠시 후 다시 시도해주세요.",
              });
            }
          });
      } else if (recordSelection) {
        const ownership = getLocalLearnerOwnership(viewerState.user?.id ?? null);
        if (!viewerState.user && ownership.kind === "owned" && !ownership.ownedByViewer) {
          setSyncState("account-required");
        } else if (!writeCourseProgress(
          course.id,
          lessonId,
          [...completedLessonIds],
          viewerState.user?.id ?? null,
          { preserveCompletion: true },
        )) {
          setSyncState("error");
          setNotice({
            tone: "error",
            scopeKey: JSON.stringify([viewerState.user?.id ?? null, course.id, lessonId]),
            message: "선택한 회차를 이 기기에 저장하지 못했습니다.",
          });
        }
      }
      if (addToHistory) {
        window.history.pushState(
          {},
          "",
          buildLearningHistoryHref(course.id, lessonId, window.location.search, window.location.hash),
        );
      }
      if (selectedLesson) {
        setLectureAnnouncement(
          `${displayOutlineLabel(selectedLesson.sourceLabel)}, ${selectedLesson.title} 회차로 이동했습니다.`,
        );
      }
      const compactLearningLayout = window.matchMedia("(max-width: 1179px)").matches;
      if (compactLearningLayout && railMode !== null) {
        previousRailMode.current = railMode;
        railRestoreTargetRef.current = "player";
        setRailMode(null);
      } else {
        window.requestAnimationFrame(() => {
          if (completionOwnerRef.current !== owner || selectionEpochRef.current !== selectionEpoch) return;
          railRef.current?.resetScroll();
          playerRef.current?.focus({ reveal: true });
        });
      }
    },
    [
      activeLesson.id,
      completedLessonIds,
      course,
      persistPlaybackPosition,
      railMode,
      viewerState.user,
    ],
  );

  useEffect(() => {
    const onPopState = () => {
      const lessonId = getLearningLessonId(window.location.pathname, course.id, course.syllabus.map((item) => item.id));
      if (lessonId) {
        // Browser Back/Forward is a real lesson transition. Reuse the same
        // persistence path so My Learning resumes what is currently visible.
        selectLesson(lessonId, false);
      }
    };
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, [course.id, course.syllabus, selectLesson]);

  useLayoutEffect(() => {
    // Also runs when the room is remounted from a cached Next tree, where the
    // old room was not mounted to receive the browser's popstate event.
    // Next publishes native history's usePathname through a transition. The
    // synchronous address must win over a briefly stale pathname hook.
    const currentRouteLessonId = getLearningLessonId(window.location.pathname, course.id, course.syllabus.map((lesson) => lesson.id));
    if (currentRouteLessonId && currentRouteLessonId !== activeLessonIdRef.current) selectLesson(currentRouteLessonId, false);
  }, [course.id, course.syllabus, routeLessonId, selectLesson]);

  const toggleComplete = () => {
    if (!progressReady || completionOperationRef.current) return;
    completionRevisionRef.current += 1;
    const nextCompleted = new Set(completedLessonIds);
    const isCompleted = nextCompleted.has(activeLesson.id);
    const markCompletionArrival = (confirmed: Set<string>) => {
      const reachedEnd = !isCompleted && !summarizeCourseCompletion(course, completedLessonIds).complete
        && summarizeCourseCompletion(course, confirmed).complete;
      completionSummaryRequestedRef.current = reachedEnd;
      setCompletionArrivalKey(reachedEnd ? completionVisitKey : null);
    };
    if (isCompleted) nextCompleted.delete(activeLesson.id);
    else nextCompleted.add(activeLesson.id);

    setCompletedLessonIds(nextCompleted);
    const remoteUser = viewerState.user;
    if (remoteUser && activeLesson.catalogBinding) {
      const durableScope = learningWriteScope(remoteUser.id, course, activeLesson);
      if (readPendingLearningWrites(durableScope).operations.some((item) => item.kind === "completion")) {
        setCompletedLessonIds(completedLessonIds);
        setNotice({ tone: "info", scopeKey: noteScopeKey, message: "이전 완료 요청의 저장 결과를 먼저 확인해주세요." });
        setRecoveryAttempt((attempt) => attempt + 1);
        return;
      }
      let journal: PendingLearningWrite;
      try {
        journal = beginPendingLearningWrite(durableScope, { kind: "completion", completed: !isCompleted, baseVersion: "unprepared" });
        rememberPendingWrite(journal);
      } catch {
        setCompletedLessonIds(completedLessonIds);
        setSyncState("error");
        setNotice({ tone: "error", scopeKey: noteScopeKey, message: "복구 기록을 이 브라우저에 보관하지 못해 완료 요청을 보내지 않았습니다. 브라우저 저장 공간을 확인해주세요." });
        return;
      }
      const operation = { scopeKey: completionScopeKey };
      const owner = completionOwnerRef.current;
      completionOperationRef.current = operation;
      const isCurrent = () => completionOwnerRef.current === owner && completionOperationRef.current === operation;
      const confirmCompletion = (confirmed: Set<string>, message: string) => {
        if (!isCurrent()) return;
        if (acknowledgePendingLearningWrite(journal, activeLesson)) forgetPendingWrite(journal);
        setCompletedLessonIds(confirmed);
        markCompletionArrival(confirmed);
        setSyncState("synced");
        setNotice({ tone: "success", scopeKey: noteScopeKey, message });
      };
      setPendingCompletion(operation);
      setSyncState("syncing");
      // A timeout ends the UI wait, not necessarily the write. Keep the
      // original journal and CAS version until the account confirms the result.
      void withLearningRequestDeadline((signal) => setRemoteLessonCompletion(
        remoteUser.id,
        course,
        activeLesson,
        !isCompleted,
        () => isCurrent() && !signal.aborted,
        { beforeWrite: (baseVersion) => {
          const prepared = replacePendingLearningWrite(journal, { kind: "completion", completed: !isCompleted, baseVersion });
          if (!prepared) throw new Error("learning_recovery_storage_unavailable");
          journal = prepared;
          rememberPendingWrite(journal);
        } },
      ))
        .then(() => confirmCompletion(nextCompleted, isCompleted
          ? "계정의 완료 표시를 취소했습니다."
          : "계정에 학습 완료로 저장했습니다."))
        .catch(async (error) => {
          if (!isCurrent()) return;
          if (isLearningAuthError(error)) {
            setCompletedLessonIds(completedLessonIds);
            setSyncState("error");
            setNotice({ tone: "error", scopeKey: noteScopeKey, action: "check-session",
              message: "계정 연결을 확인해야 합니다. 완료 표시는 아직 확정되지 않았습니다. 연결 확인 후 진행률을 확인해주세요." });
            return;
          }
          try {
            const latest = await withLearningRequestDeadline(() => {
              if (!isCurrent()) throw new Error("learning_session_changed");
              return loadRemoteCourseProgress(remoteUser.id, course);
            });
            if (!isCurrent()) return;
            const confirmed = new Set(latest.completedLessonIds);
            if (confirmed.has(activeLesson.id) === !isCompleted) {
              confirmCompletion(confirmed, isCompleted
                ? "계정에서 완료 표시가 취소된 상태를 확인했습니다."
                : "계정에서 학습 완료를 확인했습니다.");
              return;
            }
            setCompletedLessonIds(confirmed);
            setSyncState("error");
            setNotice({
              tone: "error", scopeKey: noteScopeKey,
              message: hasLearningConflict(error, "progress")
                ? "다른 화면의 최신 진행률을 불러왔습니다."
                : "요청한 완료 상태를 확인하지 못했습니다. 계정에서 확인한 진행률을 표시합니다.",
            });
          } catch {
            if (!isCurrent()) return;
            setCompletedLessonIds(completedLessonIds);
            setSyncState("error");
            setNotice({ tone: "error", scopeKey: noteScopeKey,
              message: "완료 요청의 저장 결과를 확인하지 못했습니다. 이전에 확인한 진행률을 표시합니다." });
          }
        })
        .finally(() => {
          if (!isCurrent()) return;
          completionOperationRef.current = null;
          setPendingCompletion((current) => current === operation ? null : current);
        });
    } else {
      const savedProgress = setLocalLessonCompletion(
        course.id,
        activeLesson.id,
        !isCompleted,
        viewerState.user?.id ?? null,
      );
      if (!savedProgress) {
        setCompletedLessonIds(completedLessonIds);
        setSyncState("error");
        setNotice({ tone: "error", scopeKey: noteScopeKey, message: "이 기기에 진행률을 저장하지 못했습니다." });
        return;
      }
      const confirmed = new Set(savedProgress.completedLessonIds);
      setCompletedLessonIds(confirmed);
      setNotice({
        tone: "success", scopeKey: noteScopeKey,
        message: isCompleted ? "완료 표시를 취소했습니다." : "학습 완료로 표시했습니다.",
      });
      markCompletionArrival(confirmed);
    }
  };

  const storeLocalNotes = (nextNotes: LearningNoteItem[]) => {
    const viewerId = viewerState.user?.id ?? null;
    if (!canAccessLocalLearnerData(viewerId)) {
      setNotice({ tone: "error", scopeKey: noteScopeKey, message: "다른 계정에 연결된 기기 기록은 변경할 수 없습니다." });
      return false;
    }
    try {
      const localNotes = nextNotes.filter((note) => note.remoteId === null);
      const expectedLocalNotes = notes.filter((note) => note.remoteId === null);
      if (!writeLocalNotes(course.id, activeLesson.id, localNotes, viewerId, expectedLocalNotes)) {
        const recoveredLocal = readLocalNotes(course.id, activeLesson.id, viewerId).map((note) => ({
          ...note, remoteId: null, syncVersion: 1,
        }));
        setNotes((current) => [...current.filter((note) => note.remoteId !== null), ...recoveredLocal]);
        throw new Error("Device note storage failed.");
      }
      if (viewerId) claimLocalLearnerData(viewerId);
      return true;
    } catch {
      setNotice({ tone: "error", scopeKey: noteScopeKey, message: "이 기기에 노트를 저장하지 못했습니다." });
      return false;
    }
  };

  const updateNoteDraft = (value: string) => {
    setNoteDraft(value);
    setNoteState("idle");
    const reportDraftError = (message: string) => {
      unpersistedNoteDraftsRef.current[noteScopeKey] = value;
      keepVolatileNoteDraft(noteScopeKey, value);
      markStorageFailure(`${noteScopeKey}:input`, Boolean(value.trim()));
      setNoteState("error");
      if (draftStorageErrorScopesRef.current.has(noteScopeKey)) return;
      draftStorageErrorScopesRef.current.add(noteScopeKey);
      setNotice({ tone: "error", scopeKey: noteScopeKey, source: "note-draft", message });
    };
    if (!canAccessLocalLearnerData(viewerState.user?.id ?? null)) {
      reportDraftError("다른 계정에 연결된 기기 초안은 변경할 수 없습니다. 입력한 내용은 현재 화면에만 유지됩니다.");
      return;
    }
    try {
      if (!writeLearnerDeviceValue(noteDraftStorageKey, value)) {
        throw new Error("Device draft storage failed.");
      }
      if (viewerState.user) claimLocalLearnerData(viewerState.user.id);
      delete unpersistedNoteDraftsRef.current[noteScopeKey];
      clearVolatileNoteDraft(noteScopeKey, value);
      markStorageFailure(`${noteScopeKey}:input`, false);
      if (draftStorageErrorScopesRef.current.delete(noteScopeKey)) {
        setNotice((current) => current && !(current.source === "note-draft" &&
          current.scopeKey === noteScopeKey) ? current : {
          tone: "success", source: "note-draft", scopeKey: noteScopeKey,
          message: "초안을 이 기기에 다시 보관했습니다.",
        });
      }
    } catch {
      // The in-memory draft remains available when session storage is blocked.
      reportDraftError("초안을 이 기기에 보관하지 못했습니다. 화면을 떠나기 전에 입력한 내용을 복사하거나 노트 추가를 다시 시도해주세요.");
    }
  };

  const addNote = async (): Promise<NoteMutationResult> => {
    const body = noteDraft.trim();
    if (noteState === "loading" || !body || body.length > MAX_LEARNING_NOTE_LENGTH) return { kind: "ignored" };
    const mutationScope = noteMutationScopeRef.current;
    const token = mutationScope.begin(noteScopeKey);
    if (!token) return { kind: "ignored" };
    const exactTime = captureTimestamp
      ? playerRef.current?.getCurrentTime() ?? null
      : null;
    const timestampSeconds =
      exactTime !== null && Number.isFinite(exactTime)
        ? Math.max(0, Math.floor(exactTime))
        : null;

    setNoteState("saving");
    try {
      let addedNote: LearningNoteItem;
      if (
        viewerState.user &&
        activeLesson.catalogBinding &&
        notesStorageScope === "account"
      ) {
        const durableScope = learningWriteScope(viewerState.user.id, course, activeLesson);
        if (readPendingLearningWrites(durableScope).operations.some((item) => item.kind === "note-create")) {
          setRecoveryAttempt((attempt) => attempt + 1);
          throw new Error("learning_write_pending");
        }
        const journal = beginPendingLearningWrite(durableScope, { kind: "note-create", body, timestampSeconds, draftBody: noteDraft });
        rememberPendingWrite(journal);
        const saved = await createRemoteNote(
          viewerState.user.id,
          course,
          activeLesson,
          body,
          timestampSeconds,
          journal.id,
        );
        if (!mutationScope.isCurrent(token)) return { kind: "stale" };
        if (saved.deletedAt) throw new Error("learning_note_conflict");
        if (acknowledgePendingLearningWrite(journal)) forgetPendingWrite(journal);
        addedNote = remoteNoteToItem(saved);
        setNotesStorageScope("account");
      } else {
        const now = new Date().toISOString();
        const localNote: LearningNoteItem = {
          id: `local-${window.crypto.randomUUID()}`,
          remoteId: null,
          body,
          timestampSeconds,
          createdAt: now,
          updatedAt: now,
          syncVersion: 1,
        };
        addedNote = localNote;
        const nextNotes = [...notes, localNote];
        if (!storeLocalNotes(nextNotes)) throw new Error("Device note storage failed.");
        setNotesStorageScope("device");
      }
      setNotes((current) => [...current, addedNote]);
      setNoteDraft((current) => current === noteDraft ? "" : current);
      if (unpersistedNoteDraftsRef.current[noteScopeKey] === noteDraft) {
        delete unpersistedNoteDraftsRef.current[noteScopeKey];
        clearVolatileNoteDraft(noteScopeKey, noteDraft);
        draftStorageErrorScopesRef.current.delete(noteScopeKey);
        markStorageFailure(`${noteScopeKey}:input`, false);
      }
      if (
        canAccessLocalLearnerData(viewerState.user?.id ?? null) &&
        readLearnerDeviceValue(noteDraftStorageKey) === noteDraft
      ) {
        removeLearnerDeviceValue(noteDraftStorageKey);
      }
      setNoteState("saved");
      setNotice({
        tone: captureTimestamp && timestampSeconds === null ? "info" : "success",
        scopeKey: noteScopeKey,
        message: captureTimestamp && timestampSeconds === null
          ? "재생 위치를 확인하지 못해 일반 노트로 저장했습니다."
          : timestampSeconds === null
            ? "노트를 저장했습니다."
            : `${formatTimestamp(timestampSeconds)}에 노트를 저장했습니다.`,
      });
      return { kind: "saved" };
    } catch (error) {
      if (!mutationScope.isCurrent(token)) return { kind: "stale" };
      setNoteState("error");
      if (!viewerState.user) {
        setNotice({ tone: "error", scopeKey: noteScopeKey,
          message: "이 기기에 노트가 저장됐는지 확인하지 못했습니다. 초안은 화면에 남아 있습니다. 목록에 없다면 ‘노트 추가’를 다시 누르세요. 화면을 닫기 전에는 내용을 복사해 두세요." });
        return { kind: "failed" };
      }
      setNotice({ tone: "error", scopeKey: noteScopeKey, action: isLearningAuthError(error) ? "check-session" : undefined,
        message: isLearningAuthError(error)
          ? "계정 연결을 확인해야 합니다. 입력한 초안은 유지됩니다. 연결 확인 후 노트 목록을 확인하고 다시 저장해주세요."
          : "저장 결과를 확인하지 못했습니다. 초안과 복구 요청은 유지됩니다. ‘저장 결과 다시 확인’으로 확인해주세요." });
      return { kind: "failed" };
    } finally {
      mutationScope.finish(token);
    }
  };

  const reloadActiveRemoteNotes = async (
    token: NoteMutationToken,
  ): Promise<"reloaded" | "failed" | "stale"> => {
    const mutationScope = noteMutationScopeRef.current;
    if (!mutationScope.isCurrent(token)) return "stale";
    if (!viewerState.user || !activeLesson.catalogBinding) return "failed";
    try {
      const latest = await loadRemoteNotes(
        viewerState.user.id,
        course,
        activeLesson,
      );
      if (!mutationScope.isCurrent(token)) return "stale";
      setNotes((current) => [...latest.map(remoteNoteToItem), ...current.filter((note) => note.remoteId === null)]);
      setNotesStorageScope("account");
      return "reloaded";
    } catch {
      return mutationScope.isCurrent(token) ? "failed" : "stale";
    }
  };

  const editNote = async (
    note: LearningNoteItem,
    body: string,
  ): Promise<NoteMutationResult> => {
    const normalizedBody = body.trim();
    if (!normalizedBody || normalizedBody.length > MAX_LEARNING_NOTE_LENGTH) return { kind: "ignored" };
    if (noteEditDraft?.noteId === note.id &&
      ((noteEditDraft.baseBody !== undefined && noteEditDraft.baseBody !== note.body) ||
        (note.remoteId !== null && noteEditDraft.baseVersion !== undefined && noteEditDraft.baseVersion !== note.syncVersion))) {
      updateNoteEditDraft({ ...noteEditDraft, restored: false, conflict: true,
        baseBody: note.body, baseVersion: note.syncVersion });
      setNoteState("conflict");
      setNotice({ tone: "error", scopeKey: noteScopeKey,
        message: "초안을 보관한 뒤 원본 노트가 변경되었습니다. 현재 내용과 수정 초안을 비교한 뒤 다시 저장해주세요." });
      return { kind: "conflict", latestAvailable: true };
    }
    const mutationScope = noteMutationScopeRef.current;
    const token = mutationScope.begin(noteScopeKey);
    if (!token) return { kind: "ignored" };
    setNoteState("saving");
    try {
      let updated: LearningNoteItem;
      if (viewerState.user && note.remoteId !== null) {
        const durableScope = learningWriteScope(viewerState.user.id, course, activeLesson);
        if (readPendingLearningWrites(durableScope).operations.some((item) =>
          (item.kind === "note-edit" || item.kind === "note-delete") && item.noteId === note.remoteId)) {
          setRecoveryAttempt((attempt) => attempt + 1);
          throw new Error("learning_write_pending");
        }
        const journal = beginPendingLearningWrite(durableScope, { kind: "note-edit", noteId: note.remoteId,
          baseVersion: note.syncVersion, body, baseBody: note.body });
        rememberPendingWrite(journal);
        updated = remoteNoteToItem(
          await updateRemoteNote(
            viewerState.user.id,
            itemToRemoteNote(note),
            normalizedBody,
          ),
        );
        if (!mutationScope.isCurrent(token)) return { kind: "stale" };
        if (acknowledgePendingLearningWrite(journal)) forgetPendingWrite(journal);
        setNotesStorageScope("account");
      } else {
        updated = {
          ...note,
          body: normalizedBody,
          updatedAt: new Date().toISOString(),
          syncVersion: note.syncVersion + 1,
        };
        setNotesStorageScope("device");
      }
      const nextNotes = notes.map((candidate) =>
        candidate.id === note.id ? updated : candidate,
      );
      if (note.remoteId === null && !storeLocalNotes(nextNotes)) {
        throw new Error("Device note storage failed.");
      }
      setNotes((current) => current.map((candidate) =>
        candidate.id === note.id ? updated : candidate
      ));
      setNoteState("saved");
      setNotice({ tone: "success", scopeKey: noteScopeKey, message: "노트를 수정했습니다." });
      return { kind: "saved" };
    } catch (error) {
      if (!mutationScope.isCurrent(token)) return { kind: "stale" };
      if (hasLearningConflict(error, "note")) {
        const reload = await reloadActiveRemoteNotes(token);
        if (reload === "stale") return { kind: "stale" };
        setNoteEditDrafts((current) => updateScopedNoteEditDraft(
          current,
          noteScopeKey,
          { ...(current[noteScopeKey] ?? { noteId: note.id, body }), conflict: true },
        ));
        setNoteState("conflict");
        setNotice({ tone: "error", scopeKey: noteScopeKey, message: "다른 화면의 변경과 충돌했습니다. 작성한 수정 내용은 유지했습니다." });
        return { kind: "conflict", latestAvailable: reload === "reloaded" };
      }
      setNoteState("error");
      setNotice({ tone: "error", scopeKey: noteScopeKey, message: "노트를 수정하지 못했습니다. 작성한 수정 내용은 유지됩니다." });
      return { kind: "failed" };
    } finally {
      mutationScope.finish(token);
    }
  };

  const removeNote = async (note: LearningNoteItem): Promise<NoteMutationResult> => {
    const mutationScope = noteMutationScopeRef.current;
    const token = mutationScope.begin(noteScopeKey);
    if (!token) return { kind: "ignored" };
    setNoteState("saving");
    try {
      if (viewerState.user && note.remoteId !== null) {
        const durableScope = learningWriteScope(viewerState.user.id, course, activeLesson);
        if (readPendingLearningWrites(durableScope).operations.some((item) =>
          (item.kind === "note-edit" || item.kind === "note-delete") && item.noteId === note.remoteId)) {
          setRecoveryAttempt((attempt) => attempt + 1);
          throw new Error("learning_write_pending");
        }
        const journal = beginPendingLearningWrite(durableScope, { kind: "note-delete", noteId: note.remoteId, baseVersion: note.syncVersion });
        rememberPendingWrite(journal);
        await deleteRemoteNote(viewerState.user.id, itemToRemoteNote(note));
        if (!mutationScope.isCurrent(token)) return { kind: "stale" };
        if (acknowledgePendingLearningWrite(journal)) forgetPendingWrite(journal);
        setNotesStorageScope("account");
      } else {
        setNotesStorageScope("device");
      }
      const nextNotes = notes.filter((candidate) => candidate.id !== note.id);
      if (note.remoteId === null && !storeLocalNotes(nextNotes)) {
        throw new Error("Device note storage failed.");
      }
      setNotes((current) => current.filter((candidate) => candidate.id !== note.id));
      setNoteState("saved");
      setNotice({ tone: "success", scopeKey: noteScopeKey, message: "노트를 삭제했습니다." });
      return { kind: "saved" };
    } catch (error) {
      if (!mutationScope.isCurrent(token)) return { kind: "stale" };
      if (hasLearningConflict(error, "note")) {
        const reload = await reloadActiveRemoteNotes(token);
        if (reload === "stale") return { kind: "stale" };
        setNoteState("conflict");
        setNotice({ tone: "error", scopeKey: noteScopeKey, message: "다른 화면에서 변경된 노트는 삭제하지 않았습니다. 최신 내용을 확인해주세요." });
        return { kind: "conflict", latestAvailable: reload === "reloaded" };
      }
      setNoteState("error");
      setNotice({ tone: "error", scopeKey: noteScopeKey, message: "노트를 삭제하지 못했습니다." });
      return { kind: "failed" };
    } finally {
      mutationScope.finish(token);
    }
  };

  const openRail = (
    mode: LearningRailMode,
    invoker: HTMLButtonElement | null,
  ) => {
    previousRailMode.current = mode;
    lastRailInvokerRef.current = invoker;
    openedFromInlineTools.current = invoker !== null && invoker === inlineToolsButtonRef.current;
    railRestoreTargetRef.current = "invoker";
    setRailMode(mode);
    window.requestAnimationFrame(() => railRef.current?.focusActiveTab());
  };

  const restoreRailInvokerFocus = () => {
    const invoker = lastRailInvokerRef.current;
    if (invoker?.isConnected && invoker.getClientRects().length) {
      invoker.focus();
    } else if (openedFromInlineTools.current && inlineToolsButtonRef.current?.getClientRects().length) {
      inlineToolsButtonRef.current.focus();
    } else {
      toolsButtonRef.current?.focus();
    }
  };

  const closeRail = () => {
    if (railMode) previousRailMode.current = railMode;
    railRestoreTargetRef.current = "invoker";
    setRailMode(null);
    window.requestAnimationFrame(restoreRailInvokerFocus);
  };

  const seekToTimestamp = (seconds: number) => {
    const result = playerRef.current?.seekTo(seconds);
    if (result === "seeked" || result === "cued") {
      if (compactRailModal && railMode !== null) {
        previousRailMode.current = railMode;
        railRestoreTargetRef.current = "player";
        setRailMode(null);
      } else {
        playerRef.current?.focus();
      }
      setNotice({ tone: "info", scopeKey: noteScopeKey, message: result === "cued"
        ? `시작 위치를 ${formatTimestamp(seconds)}로 지정했습니다. 영상의 재생 버튼을 눌러 주세요.`
        : `${formatTimestamp(seconds)} 위치로 이동했습니다.` });
      return;
    }
    const cannotSeekInApp = activeLesson.playback.kind === "external" || activeLesson.availability === "temporarily-unavailable";
    const message = cannotSeekInApp
      ? "이 회차에서는 재생 위치 이동을 사용할 수 없습니다."
      : "지금은 시점을 옮길 수 없습니다. 영상이 준비되면 시간을 다시 선택해 주세요.";
    setNotice({ tone: "info", scopeKey: noteScopeKey, message });
  };

  const completion = summarizeCourseCompletion(course, completedLessonIds);
  const requiredLessons = getCourseProgressLessons(course);
  const requiredIndex = requiredLessons.indexOf(activeLesson);
  const outlinePosition = requiredLessons.length === course.syllabus.length
    ? `목차 ${activeIndex + 1}/${course.syllabus.length}`
    : requiredIndex === -1 ? "선택 영상 · 진도 제외" : `필수 ${requiredIndex + 1}/${requiredLessons.length}`;
  const visiblePendingWrites = pendingWrites.filter((operation) => operation.viewerId === viewerState.user?.id &&
    operation.courseId === course.id && operation.courseRevisionId === course.catalogBinding?.courseRevisionId &&
    (!operation.kind.startsWith("note-") || operation.lessonId === activeLesson.id));
  const visibleRecoveryConflicts = recoveryConflicts.filter((operation) => visiblePendingWrites.some((pending) => pending.id === operation.id));
  const keepLatestAccountState = () => {
    for (const operation of visibleRecoveryConflicts) {
      if (operation.kind === "note-create") {
        const originalDraft = operation.draftBody ?? operation.body;
        if (noteDraft && noteDraft !== originalDraft) {
          setNotice({ tone: "error", scopeKey: noteScopeKey, message: "새로 작성한 초안이 있습니다. 내용을 보관하고 입력을 비운 뒤 이전 요청을 정리해주세요. 이전 복구 요청은 유지됩니다." });
          continue;
        }
        updateNoteDraft(originalDraft);
      }
      // Retire only the exact reviewed intent, never newer requests. Conflicting
      // edit drafts stay available for comparison and an explicit new save.
      const cleared = operation.kind === "completion"
        ? acknowledgePendingLearningWrite(operation, course.syllabus.find((lesson) => lesson.id === operation.lessonId))
        : clearPendingLearningWrite(operation);
      if (cleared) forgetPendingWrite(operation);
    }
    setRecoveryAttempt((attempt) => attempt + 1);
  };
  const retryLearningStorage = () => {
    // Retry checkpoints only, never replay note creation/deletion or completion
    // mutations: those may have reached the server before a response was lost.
    for (const [lessonId, seconds] of Object.entries(positionSecondsByLessonRef.current)) {
      const scope = JSON.stringify([viewerState.user?.id ?? null, course.id, lessonId]);
      if (lessonId !== activeLesson.id && storageFailures.has(`${scope}:position`)) {
        persistPlaybackPosition(lessonId, seconds, true);
      }
    }
    persistPlaybackPosition(activeLesson.id,
      playerRef.current?.getCurrentTime() ?? positionSecondsByLessonRef.current[activeLesson.id] ?? null,
      true);
    if (draftStorageErrorScopesRef.current.has(noteScopeKey)) updateNoteDraft(noteDraft);
    if (noteEditDraft && draftStorageErrorScopesRef.current.has(`${noteScopeKey}:edit`)) {
      updateNoteEditDraft(noteEditDraft);
    }
  };
  const hasStorageFailure = storageFailures.has(`${noteScopeKey}:position`)
    || storageFailures.has(`${noteScopeKey}:input`)
    || storageFailures.has(`${noteScopeKey}:edit:input`);
  const storageFailureLabel = [
    storageFailures.has(`${noteScopeKey}:position`) ? "이어보기" : null,
    storageFailures.has(`${noteScopeKey}:input`) ? "새 노트 초안" : null,
    storageFailures.has(`${noteScopeKey}:edit:input`) ? "수정 중인 노트" : null,
  ].filter(Boolean).join(" · ");
  const viewerCourseScopePrefix = `${JSON.stringify([viewerState.user?.id ?? null, course.id]).slice(0, -1)},`;
  const hasUnstoredInput = [...storageFailures].some((scope) =>
    scope.startsWith(viewerCourseScopePrefix) && scope.endsWith(":input"));
  const canLeaveLearning = () => {
    if (!hasUnstoredInput) return true;
    setNotice({ tone: "error", scopeKey: noteScopeKey,
      message: "보관하지 못한 노트 입력이 있습니다. 해당 회차에서 다시 보관하거나, 내용을 복사하고 입력을 비운 뒤 이동해주세요." });
    return false;
  };
  const onLearningExit = (event: MouseEvent<HTMLAnchorElement>) => {
    if (!isSameTabCourseNavigation(event)) return;
    if (!canLeaveLearning()) {
      event.preventDefault();
      return;
    }
    persistPlaybackPosition(activeLesson.id, playerRef.current?.getCurrentTime() ?? null, true);
  };

  useEffect(() => {
    if (!hasUnstoredInput) return;
    const warnBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", warnBeforeUnload);
    return () => window.removeEventListener("beforeunload", warnBeforeUnload);
  }, [hasUnstoredInput]);
  const remainingLesson = requiredLessons.find(
    (lesson) => lesson.id !== activeLesson.id && !completedLessonIds.has(lesson.id),
  );
  const confirmedProgress = progressReady && !completionIsPending;
  const confirmedPathComplete = !sessionListHref && confirmedProgress && completion.complete;
  const nextInSyllabus = course.syllabus[activeIndex + 1];
  const finishedRequiredPath = confirmedPathComplete && requiredLessons.includes(activeLesson) && (
    completionArrivalKey === completionVisitKey || activeLesson.id === requiredLessons.at(-1)?.id ||
    (nextInSyllabus && !requiredLessons.includes(nextInSyllabus))
  );
  // After a confirmed completion, use the same required-gap order as resume.
  // The visit that finished the path leads to the completed library. Later
  // review still follows the syllabus without advancing into optional extras.
  // Optional lessons are always reachable in the outline.
  const nextRequiredLesson = !sessionListHref && confirmedProgress && remainingLesson && completedLessonIds.has(activeLesson.id)
    ? getCourseResumeLesson(course, activeLesson.id, completedLessonIds) : null;
  // Seminar/conference playback has no verified filtered or track-order context.
  // Return to the list instead of treating earlier sessions as required gaps.
  const nextLesson = sessionListHref || finishedRequiredPath ? null
    : nextRequiredLesson ?? nextInSyllabus ?? remainingLesson ?? null;
  const blockedNextLesson = confirmedProgress && nextLesson?.availability === "temporarily-unavailable"
    ? nextLesson : null;
  let nextAvailableLesson: Course["syllabus"][number] | undefined;
  if (blockedNextLesson && course.catalogFormat === "course") {
    const requiredIds = new Set(requiredLessons.map((lesson) => lesson.id));
    const isAvailableRequiredGap = (lesson: Course["syllabus"][number]) =>
      requiredIds.has(lesson.id) && !completedLessonIds.has(lesson.id) &&
      lesson.availability === "official-source" && lesson.playback.kind !== "external";
    nextAvailableLesson = course.syllabus.slice(activeIndex + 1).find(isAvailableRequiredGap);
    // Only the existing required-gap path may wrap; manual next stays forward.
    if (!nextAvailableLesson && nextRequiredLesson && activeIndex > 0) {
      nextAvailableLesson = course.syllabus.slice(0, activeIndex).find(isAvailableRequiredGap);
    }
  }
  const nextLabel = sessionListHref ? course.catalogFormat === "conference" ? "발표 목록으로" : "회차 목록 보기" : blockedNextLesson
    ? nextAvailableLesson ? `다음 가능 회차: ${nextAvailableLesson.title}` : "목차 보기"
    : nextLesson
    ? `${course.syllabus.indexOf(nextLesson) > activeIndex ? "다음" : "미완료"}: ${displayOutlineLabel(nextLesson.sourceLabel)}`
    : confirmedPathComplete ? "완료한 학습 보기" : "내 학습으로";
  const learningLibraryHref = `/my-learning?tab=${completion.complete ? "completed" : "in-progress"}#${courseReturnAnchorId(course.id, "learning")}`;

  useEffect(() => {
    if (!confirmedPathComplete || completionArrivalKey !== completionVisitKey || !completionSummaryRequestedRef.current) return;
    completionSummaryRequestedRef.current = false;
    const frame = window.requestAnimationFrame(() => {
      completionSummaryRef.current?.scrollIntoView({ block: "nearest", behavior: "instant" });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [completionArrivalKey, completionVisitKey, confirmedPathComplete]);

  const noticeInRail = compactRailModal && railMode !== null;
  const visibleNoticeToast = notice && isLearningNoticeVisible(notice, noteScopeKey) ? (
    <LearningNoticeToast notice={notice} onCheckSession={() => window.dispatchEvent(new Event(CHECK_LEARNING_SESSION_EVENT))} onDismiss={() => {
      setNotice(null);
      if (railMode !== null) railRef.current?.focusActiveTab();
      else toolsButtonRef.current?.focus();
    }} />
  ) : null;

  return (
    <div
      className="learning-experience"
      data-tools-open={railMode ? "true" : undefined}
    >
      <a className="top-shell-skip-link" href="#lesson-workspace">강의 영상으로 건너뛰기</a>
      <main className="learning-main" id="main-content">
        <header className="learning-context-bar">
          <Link
            aria-label="과정 정보로 돌아가기"
            href={courseDetailHref}
            className="context-back"
            onClick={onLearningExit}
          >
            <ArrowLeft weight="bold" />
            <span>과정 정보</span>
          </Link>
          <div className="context-course">
            <small>
              {course.university} · {course.courseCode}
            </small>
            <strong>{courseTitle}</strong>
          </div>
          <p className="context-lecture">
            <small>{displayOutlineLabel(activeLesson.sourceLabel)} · {outlinePosition}</small>
            <a className="lesson-context-jump" href="#active-lesson-title">{activeLesson.title}</a>
          </p>
          <div className="context-tools">
            <Link className="context-tool context-library-link" href={noteReviewReturnHref ?? learningLibraryHref} prefetch={false} onClick={onLearningExit}>
              <BookmarkSimple aria-hidden="true" />
              <span>내 학습</span>
            </Link>
            <button
              ref={toolsButtonRef}
              className={railMode ? "context-tool learning-tools-toggle is-active" : "context-tool learning-tools-toggle"}
              type="button"
              onClick={(event) => {
                if (railMode) {
                  lastRailInvokerRef.current = event.currentTarget;
                  closeRail();
                } else {
                  openRail(previousRailMode.current, event.currentTarget);
                }
              }}
              aria-controls="learning-tools-panel"
              aria-expanded={railMode !== null}
              aria-label={railMode ? "학습 도구 닫기" : "학습 도구 열기"}
            >
              <SidebarSimple />
              <span>{railMode ? "도구 닫기" : "학습 도구"}</span>
            </button>
          </div>
          <span className={`sync-status is-${syncState}`}>
            <span aria-hidden="true" />
            {syncState === "device" ? "학습 기록 · 이 기기" : null}
            {syncState === "loading" ? "학습 기록 불러오는 중" : null}
            {syncState === "syncing" ? "학습 기록 동기화 중" : null}
            {syncState === "synced" ? "학습 기록 · 계정 동기화됨" : null}
            {syncState === "error" ? "학습 기록 저장 확인 필요" : null}
            {syncState === "account-required" ? "학습 기록 · 다시 로그인 필요" : null}
          </span>
        </header>

        <div className={railMode ? "learning-grid rail-open" : "learning-grid rail-closed"}>
          <section id="lesson-workspace" ref={lessonWorkspaceRef} tabIndex={-1} className="lesson-workspace" aria-label="과정 학습 영역">
            {syncState === "error" || syncState === "account-required" ? (
              <p className="learning-compact-sync-alert" role="status">
                {syncState === "error" ? "학습 기록 저장 확인 필요" : "학습 기록 · 다시 로그인 필요"}
              </p>
            ) : null}
            <EmbeddedLecturePlayer
              ref={playerRef}
              key={entryNoteSeconds === null ? activeLesson.id : JSON.stringify([activeLesson.id, entryContext?.href])}
              course={course}
              lesson={activeLesson}
              completed={completedLessonIds.has(activeLesson.id)}
              completionPending={completionIsPending}
              progressReady={progressReady}
              accountRequired={syncState === "account-required"}
              initialPositionSeconds={initialPositionSeconds}
              entryNoteSeconds={entryNoteSeconds}
              previousDisabled={activeIndex <= 0 || !progressReady}
              onPrevious={() => {
                if (activeIndex > 0) selectLesson(course.syllabus[activeIndex - 1].id);
              }}
              nextLabel={nextLabel}
              nextDescriptionId={blockedNextLesson ? "learning-next-recovery-note" : undefined}
              onNext={(invoker) => {
                if (!confirmedProgress) return;
                if (blockedNextLesson) {
                  if (nextAvailableLesson) {
                    if (canLeaveLearning()) selectLesson(nextAvailableLesson.id);
                  } else {
                    openRail("outline", invoker ?? toolsButtonRef.current);
                  }
                } else if (nextLesson) {
                  selectLesson(nextLesson.id);
                } else {
                  if (!canLeaveLearning()) return;
                  if (course.catalogFormat === "seminar_series") persistPlaybackPosition(
                    activeLesson.id, playerRef.current?.getCurrentTime() ?? null, true,
                  );
                  router.push(sessionListHref ?? learningLibraryHref);
                }
              }}
              onToggleComplete={toggleComplete}
              onPositionCheckpoint={(seconds) => persistPlaybackPosition(activeLesson.id, seconds, true)}
              onPlaybackRunStart={() => captureDeviceVideoBase(true)}
            />
            {blockedNextLesson ? (
              <section className="learning-progress-recovery" aria-label="다음 회차 안내">
                <p id="learning-next-recovery-note">
                  ‘{blockedNextLesson.title}’ 회차는 현재 재생할 수 없습니다.
                  {nextAvailableLesson
                    ? " 다른 회차를 열어도 이 회차의 완료 여부는 그대로입니다."
                    : " 목차를 열어 다른 회차를 확인하거나 과정의 공식 출처를 확인하세요."}
                </p>
                {!nextAvailableLesson ? (
                  <Link
                    className="learning-recovery-source"
                    href={`${courseDetailHref}#source`}
                    prefetch={false}
                    onClick={onLearningExit}
                  >
                    과정 공식 출처
                  </Link>
                ) : null}
              </section>
            ) : null}
            <LearningStorageRecovery failed={hasStorageFailure} failureLabel={storageFailureLabel} onRetry={retryLearningStorage} />
            {visiblePendingWrites.length > 0 && !completionIsPending && noteState !== "saving" ? (
              <section className="learning-progress-recovery" aria-label="중단된 저장 요청 복구">
                <p role="status">{visibleRecoveryConflicts.length > 0
                  ? "다른 화면의 변경과 충돌한 요청이 있습니다. 계정의 최신 상태는 덮어쓰지 않으며, 수정 초안은 유지됩니다."
                  : `결과를 확인할 저장 요청이 ${visiblePendingWrites.length}개 있습니다. 다시 확인해도 같은 노트를 중복 생성하지 않습니다.`}</p>
                <button type="button" disabled={noteState === "loading" || syncState === "loading"}
                  onClick={() => setRecoveryAttempt((attempt) => attempt + 1)}>저장 결과 다시 확인</button>
                {visibleRecoveryConflicts.length > 0 ? <button type="button" onClick={keepLatestAccountState}>계정의 최신 상태 유지</button> : null}
              </section>
            ) : null}
            {syncState === "account-required" ? <section className="learning-progress-recovery" aria-label="학습 계정 복원">
              <p>이전 계정의 기록은 보호되어 있습니다. 원래 계정으로 로그인하면 저장된 위치와 진행률을 복원할 수 있습니다.</p>
              <button type="button" onClick={() => window.dispatchEvent(new Event(CHECK_LEARNING_SESSION_EVENT))}>원래 계정으로 로그인</button>
            </section> : null}
            {!progressReady && syncState === "error" ? (
              <section className="learning-progress-recovery" aria-label="학습 기록 재확인">
                <p>학습 기록을 확인하기 전에는 완료 상태를 변경하지 않습니다. 영상과 강의 목차는 계속 이용할 수 있습니다.</p>
                <button type="button" onClick={(event) => {
                  if (document.activeElement === event.currentTarget) {
                    lessonWorkspaceRef.current?.focus({ preventScroll: true });
                  }
                  setProgressLoadAttempt((attempt) => ({
                    version: (attempt?.version ?? 0) + 1, lessonId: activeLesson.id, initialLessonId,
                  }));
                }}>학습 기록 다시 확인</button>
              </section>
            ) : null}
            {confirmedPathComplete ? (
              <section ref={completionSummaryRef} className="learning-completion-summary" aria-label="학습 경로 완료 안내">
                <CheckCircle weight="fill" aria-hidden="true" />
                <div>
                  <h2>{course.releaseStatus === "ongoing" ? "현재 공개된 회차를 모두 마쳤습니다" : "연결된 필수 회차를 모두 마쳤습니다"}</h2>
                  <p>{course.releaseStatus === "ongoing"
                    ? `${completion.requiredCount}강 완료 · 새 회차가 추가되면 이어서 학습할 수 있습니다.`
                    : `Openbound 학습 경로 ${completion.requiredCount}개 회차 완료 · 원본 강의의 전체 구성과는 다를 수 있습니다.`}</p>
                </div>
                <Link href={learningLibraryHref} onClick={(event) => {
                  if (isSameTabCourseNavigation(event) && !canLeaveLearning()) event.preventDefault();
                }}>완료한 학습 보기 <ArrowRight aria-hidden="true" /></Link>
              </section>
            ) : null}
            {!railMode ? (
              <aside
                className="mobile-learning-tools-prompt"
                aria-label="학습 도구 안내"
              >
                <div>
                  <strong>학습 도구</strong>
                  <span>목차 · 노트 · 자료를 한곳에서 확인하세요.</span>
                </div>
                <button
                  type="button"
                  ref={inlineToolsButtonRef}
                  onClick={(event) =>
                    openRail(previousRailMode.current, event.currentTarget)
                  }
                  aria-controls="learning-tools-panel"
                  aria-expanded="false"
                >
                  <SidebarSimple /> 열기
                </button>
              </aside>
            ) : null}
          </section>

          {railMode ? (
            <LearningRail
              key={activeLesson.id}
              ref={railRef}
              activeLesson={activeLesson}
              activeMode={railMode}
              captureTimestamp={noteViewIsCurrent && captureTimestamp}
              completedLessonIds={completedLessonIds}
              course={course}
              currentPlaybackTime={noteViewIsCurrent ? currentPlaybackTime : null}
              noteDraft={noteViewIsCurrent ? noteDraft : ""}
              noteEditDraft={noteViewIsCurrent ? noteEditDraft : null}
              noteState={visibleNoteState}
              notes={visibleNoteState === "loading" ? [] : notes}
              modal={compactRailModal}
              notice={noticeInRail ? visibleNoticeToast : undefined}
              onAddNote={addNote}
              onClose={closeRail}
              onRestoreFocus={() => {
                if (railRestoreTargetRef.current === "player") {
                  playerRef.current?.focus({ reveal: true });
                } else {
                  restoreRailInvokerFocus();
                }
                railRestoreTargetRef.current = "invoker";
              }}
              onDeleteNote={removeNote}
              onDraftChange={updateNoteDraft}
              onNoteEditDraftChange={updateNoteEditDraft}
              onSelectLesson={selectLesson}
              onSelectMode={(mode) => {
                previousRailMode.current = mode;
                setRailMode(mode);
              }}
              onSeekToTimestamp={seekToTimestamp}
              onTimestampToggle={(checked) => {
                setCaptureTimestamp(checked);
                if (!checked) setCurrentPlaybackTime(null);
              }}
              onUpdateNote={editNote}
              completedCount={completion.completedCount}
              requiredCount={completion.requiredCount}
              progressPercent={completion.progressPercent}
              accountSynced={
                visibleNoteState !== "loading" && accountNotesEnabled && notesStorageScope === "account"
              }
            />
          ) : null}
        </div>
      </main>

      <p className="visually-hidden" aria-live="polite">
        {lectureAnnouncement}
      </p>

      {noticeInRail ? null : visibleNoticeToast}

      <AuthSheet
        open={authOpen}
        onClose={() => setAuthOpen(false)}
        configured={viewerState.configured}
        viewer={viewerState.user}
      />
    </div>
  );
}
