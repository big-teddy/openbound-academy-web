"use client";

import Image from "next/image";
import Link from "next/link";
import {
  ArrowRight,
  ArrowSquareOut,
  Check,
  GraduationCap,
  ListNumbers,
  Play,
  ShieldCheck,
  WarningCircle,
} from "@phosphor-icons/react";
import { useEffect, useReducer, useRef, useState } from "react";
import { DiscoveryTopShell } from "@/components/navigation/discovery-top-shell";
import { AuthSheet } from "@/components/auth/auth-sheet";
import { GlobalCourseSearch } from "@/components/discovery/global-course-search";
import { CatalogConnectionNotice } from "@/components/discovery/catalog-connection-notice";
import { useGlobalSearchShortcut } from "@/components/navigation/use-global-search-shortcut";
import { CourseThumbnailImage } from "@/components/media/course-thumbnail-image";
import { CourseSaveButton } from "@/components/ui/course-save-button";
import { CourseOutlineFinder } from "@/components/course/course-outline-finder";
import { displayOutlineLabel, mixedOutlineCue, outlineActionNumber, readOutlineNumber } from "@/data/course-outline";
import { NavigationSelectionIndicator } from "@/components/ui/navigation-selection-indicator";
import {
  createCourseResumeLoadingState,
  getCourseResumeScopeKey,
  reduceCourseResumeState,
  selectCourseResumeState,
  type CourseResumeTarget,
} from "@/components/course/course-resume-state";
import type { Course, CourseRecommendation, HomeCatalog } from "@/data/catalog";
import { getCourseCoverage, isStudyRecording, isReviewedCourseIntroduction, needsLectureReview } from "@/data/course-coverage";
import { getCourseStudyFacts } from "@/data/course-study-facts";
import { isLearnerMaterialLabel, isLearnerResource, isMediaLicence } from "@/data/learner-materials";
import type { CourseStudyTiming } from "@/data/course-study-timing";
import { getCourseTitle, getCourseTitlePresentation } from "@/data/course-localization";
import {
  getCatalogFormatLabel,
  getCourseEditionLabel,
  getSubjectEntryByName,
} from "@/data/catalog-navigation";
import {
  buildCourseDetailHref,
  buildLearningHref,
  courseDetailReturnHref,
  getCourseEntryGlobalSection,
  isCourseEntryContextCompatibleWithStage,
  isSameTabCourseNavigation,
  rememberCourseDetailReturn,
  forgetCourseDetailReturn,
  restoreCourseDetailReturn,
  jumpToLibraryCourseOutline,
  type CourseEntryContext,
} from "@/data/course-entry-context";
import {
  inspectLearningProgress,
  LEARNING_PROGRESS_KEY,
} from "@/lib/learning/local-progress";
import {
  hasRemoteLearningBindings,
  loadRemoteCourseProgress,
  migrateLocalCourseProgress,
} from "@/lib/learning/remote-learning";
import {
  getLocalLearnerOwnership,
  inspectLearnerDeviceSnapshotValue,
  isLearnerDeviceSnapshotAccessible,
  readAvailableLearnerDeviceSnapshot,
} from "@/lib/learning/local-learner-data";
import { subscribeToDeviceLearningChanges } from "@/lib/learning/device-learning-events";
import {
  formatPlaybackPosition,
  getCourseProgressLessons,
  getCourseResumeLesson,
  getDeviceCourseResume,
  getDevicePlaybackPosition,
  getPlaybackCheckpointSource,
  isVideoScopedCheckpointSource,
  summarizeCourseCompletion,
} from "@/lib/learning/learning-progress-model";
import { useSavedCourses } from "@/lib/learning/use-saved-courses";

type Viewer = {
  id: string;
  email: string | null;
  displayName: string | null;
} | null;

const detailSectionIds = ["overview", "syllabus", "materials", "source"] as const;
type DetailSectionId = (typeof detailSectionIds)[number];

function isDetailSectionId(value: string): value is DetailSectionId {
  return detailSectionIds.includes(value as DetailSectionId);
}

function StudyTimingSource({ source }: { source: { label: string; href: string } }) {
  return (
    <a className="course-timing-source" href={source.href} target="_blank" rel="noreferrer">
      {source.label} <ArrowSquareOut weight="bold" aria-hidden="true" />
      <span className="visually-hidden"> (새 탭에서 열림)</span>
    </a>
  );
}

const courseGuidanceLabels: Record<NonNullable<CourseStudyTiming["courseGuidance"]>["kind"], string> = {
  "intended-year": "대상 학년",
  "typical-timing": "일반 수강 시점",
  "program-timing": "전공별 권장 시점",
};

function CourseStudyTimingDetails({ timing }: { timing: CourseStudyTiming }) {
  const { courseGuidance, roadmapExamples } = timing;
  if (!courseGuidance && !roadmapExamples?.length) return null;
  return (
    <section className="course-study-timing" aria-labelledby="course-study-timing-heading">
      <h3 id="course-study-timing-heading">공식 수강 안내</h3>
      <dl>
        {courseGuidance ? (
          <div>
            <dt>{courseGuidanceLabels[courseGuidance.kind]}</dt>
            <dd>
              <p>{courseGuidance.value}</p>
              <StudyTimingSource source={courseGuidance.source} />
            </dd>
          </div>
        ) : null}
        {roadmapExamples?.length ? (
          <div>
            <dt>수강 계획 예시</dt>
            <dd>
              <ul>
                {roadmapExamples.map(({ value, source }) => (
                  <li key={source.href}>
                    <p>{value}</p>
                    <StudyTimingSource source={source} />
                  </li>
                ))}
              </ul>
              <p className="course-timing-qualification">전공별 계획 예시이며, 공개 강의의 대상 학년을 뜻하지 않습니다.</p>
            </dd>
          </div>
        ) : null}
      </dl>
    </section>
  );
}

export function CourseDetail({
  course,
  deploymentFingerprint,
  catalog,
  relatedCourses,
  entryContext,
  initialOutlineQuery = "",
  studyTiming,
  viewer,
  authConfigured,
}: {
  course: Course;
  deploymentFingerprint: string | null;
  catalog: HomeCatalog;
  relatedCourses: CourseRecommendation[];
  entryContext: CourseEntryContext | null;
  initialOutlineQuery?: string;
  studyTiming?: CourseStudyTiming;
  viewer: Viewer;
  authConfigured: boolean;
}) {
  const titlePresentation = getCourseTitlePresentation(course);
  const { savedIds, setCourseSaved, ready: saveReady } = useSavedCourses(viewer?.id ?? null);
  const saved = savedIds.has(course.id);
  const viewerId = viewer?.id ?? null;
  const resumeScopeKey = getCourseResumeScopeKey(course.id, viewerId);
  const [resumeRequestVersion, setResumeRequestVersion] = useState(0);
  const [resumeState, dispatchResume] = useReducer(
    reduceCourseResumeState,
    createCourseResumeLoadingState(resumeScopeKey, resumeRequestVersion),
  );
  const scopedResumeState = selectCourseResumeState(
    resumeState,
    resumeScopeKey,
    resumeRequestVersion,
  );
  const [notice, setNotice] = useState<{ message: string; tone: "success" | "error" } | null>(null);
  const [authOpen, setAuthOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [activeSection, setActiveSection] = useState<DetailSectionId>("overview");
  const manualSectionNavigationUntil = useRef(0);
  const courseActions = useRef<HTMLDivElement>(null);

  useGlobalSearchShortcut(setSearchOpen);

  useEffect(() => {
    let active = true;
    const request = {
      scopeKey: resumeScopeKey,
      requestVersion: resumeRequestVersion,
    };
    const firstLessonId = getCourseProgressLessons(course)[0].id;
    const dispatchResolved = (target: CourseResumeTarget) => {
      if (!active) return;
      dispatchResume({ type: "resolved", ...request, target });
    };
    const dispatchFailed = () => {
      if (!active) return;
      dispatchResume({ type: "failed", ...request });
    };
    const readLocalTarget = (): CourseResumeTarget | null => {
      const ownership = getLocalLearnerOwnership(viewerId);
      if (ownership.kind === "unavailable" || ownership.kind === "corrupt") {
        throw new Error("learner_storage_unreadable");
      }
      if (ownership.kind === "owned" && !ownership.ownedByViewer) return null;
      const snapshot = readAvailableLearnerDeviceSnapshot(LEARNING_PROGRESS_KEY);
      if (!snapshot) throw new Error("learner_storage_unreadable");
      if (!isLearnerDeviceSnapshotAccessible(snapshot, viewerId)) return null;
      const snapshotValue = inspectLearnerDeviceSnapshotValue(snapshot);
      if (snapshotValue.kind !== "available") {
        throw new Error("learner_progress_conflict");
      }
      const inspected = inspectLearningProgress(snapshotValue.value, viewerId);
      if (inspected.kind === "invalid" || inspected.kind === "unsupported") {
        throw new Error("learner_progress_unreadable");
      }
      const progress = inspected.progress[course.id] ?? null;
      if (!progress) return null;
      const completedLessonIds = new Set(progress.completedLessonIds);
      const { hasCurrentProgress, lesson } = getDeviceCourseResume(course, progress, completedLessonIds);
      if (!hasCurrentProgress) return null;
      // Legacy lecture-only clocks remain usable by the player. Do not advertise
      // an exact time unless it belongs to this specific recording.
      const seconds = progress.youtubePositionsByLesson?.[lesson.id]
        ? getDevicePlaybackPosition(lesson, progress) : undefined;
      const source = getPlaybackCheckpointSource(lesson);
      return {
        lessonId: lesson.id,
        checkpoint: source && seconds !== undefined ? { source, seconds } : undefined,
        mode: summarizeCourseCompletion(course, completedLessonIds).complete
          ? "completed"
          : "in-progress",
        completedLessonIds,
      };
    };

    const refreshLocalResume = () => {
      if (!active) return;
      try {
        dispatchResolved(
          readLocalTarget() ?? { lessonId: firstLessonId, mode: "new", completedLessonIds: new Set() },
        );
      } catch {
        dispatchFailed();
      }
    };

    dispatchResume({ type: "started", ...request });
    const loadResume = async () => {
      if (viewer && hasRemoteLearningBindings(course)) {
        try {
          await migrateLocalCourseProgress(viewer.id, course, () => active);
          if (!active) return;
          const progress = await loadRemoteCourseProgress(viewer.id, course, { enrollmentScope: "revision" });
          const completedLessonIds = new Set(progress.completedLessonIds);
          const completion = summarizeCourseCompletion(course, completedLessonIds);
          const enrollmentLessonId = progress.lastLessonId && course.syllabus.some(
            (item) => item.id === progress.lastLessonId,
          )
            ? progress.lastLessonId
            : null;
          // A current-revision checkpoint can exist before its enrollment
          // anchor has been saved. Do not mistake that learner for a new one.
          const resumeAnchor = enrollmentLessonId ?? (completion.complete ? null :
            course.syllabus.find((item) =>
              !completedLessonIds.has(item.id) && (progress.positionSecondsByLesson[item.id] ?? 0) > 0,
            )?.id);
          const lesson = getCourseResumeLesson(course, resumeAnchor, completedLessonIds);
          const source = progress.videoSourcesByLesson?.[lesson.id];
          const seconds = progress.positionSecondsByLesson?.[lesson.id];
          dispatchResolved({
            lessonId: lesson.id,
            checkpoint: source && seconds !== undefined ? { source, seconds } : undefined,
            mode: completion.complete
              ? "completed"
              : resumeAnchor || completedLessonIds.size
                ? "in-progress"
                : "new",
            completedLessonIds,
          });
        } catch {
          // Keep the claimed device position usable while account sync retries.
          try {
            const localTarget = readLocalTarget();
            if (localTarget) {
              dispatchResolved(localTarget);
            } else {
              dispatchFailed();
            }
          } catch {
            dispatchFailed();
          }
        }
        return;
      }

      refreshLocalResume();
    };

    void loadResume();
    // An already open guest page can miss a completion made in another tab or
    // while this page was in the back-forward cache. Re-read without writing.
    const unsubscribe = viewer ? undefined : subscribeToDeviceLearningChanges(refreshLocalResume);
    return () => {
      active = false;
      unsubscribe?.();
    };
  }, [course, resumeRequestVersion, resumeScopeKey, viewer, viewerId]);

  useEffect(() => {
    const authStatus = new URLSearchParams(window.location.search).get("auth");
    if (!authStatus) return;
    const frame = window.requestAnimationFrame(() => {
      if (authStatus === "success") setNotice({ message: "로그인되었습니다.", tone: "success" });
      if (authStatus === "failed") {
        setNotice({ message: "링크를 요청한 브라우저에서 가장 최근 이메일 링크를 열거나 새 링크를 요청해주세요.", tone: "error" });
      }
      if (authStatus === "unavailable") {
        setNotice({ message: "Supabase 연결 후 로그인을 사용할 수 있습니다.", tone: "error" });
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
    if (!notice) return;
    const timeout = window.setTimeout(() => setNotice(null), 6000);
    return () => window.clearTimeout(timeout);
  }, [notice]);

  useEffect(() => {
    const sections = detailSectionIds
      .map((id) => document.getElementById(id))
      .filter((section): section is HTMLElement => section !== null);
    let frame = 0;
    let settleTimer = 0;
    const updateActiveSection = () => {
      frame = 0;
      window.clearTimeout(settleTimer);
      settleTimer = 0;
      const remainingHold = manualSectionNavigationUntil.current - performance.now();
      if (remainingHold > 0) {
        settleTimer = window.setTimeout(queueActiveSectionUpdate, remainingHold);
        return;
      }
      const navigationBoundary = Math.min(window.innerHeight * 0.33, 260);
      const visibleSection = sections.reduce<HTMLElement | null>(
        (current, section) =>
          section.getBoundingClientRect().top <= navigationBoundary
            ? section
            : current,
        null,
      );
      // The source block can be above a short footer and never cross the
      // normal reading line, even after its own anchor is activated.
      const last = sections.at(-1);
      const atPageEnd = last && window.scrollY > 0 &&
        Math.ceil(window.scrollY + window.innerHeight) >= document.documentElement.scrollHeight - 1 &&
        last.getBoundingClientRect().top < window.innerHeight;
      const nextSection = (atPageEnd ? last : visibleSection)?.id ?? sections[0]?.id;
      if (nextSection && isDetailSectionId(nextSection)) {
        setActiveSection(nextSection);
      }
    };
    const queueActiveSectionUpdate = () => {
      if (frame) return;
      frame = window.requestAnimationFrame(updateActiveSection);
    };
    const syncActiveSectionToHash = () => {
      const hash = window.location.hash.slice(1);
      if (isDetailSectionId(hash)) setActiveSection(hash);
      queueActiveSectionUpdate();
    };

    frame = window.requestAnimationFrame(updateActiveSection);
    window.addEventListener("scroll", queueActiveSectionUpdate, {
      passive: true,
    });
    window.addEventListener("resize", queueActiveSectionUpdate);
    window.addEventListener("hashchange", syncActiveSectionToHash);
    return () => {
      window.removeEventListener("scroll", queueActiveSectionUpdate);
      window.removeEventListener("resize", queueActiveSectionUpdate);
      window.removeEventListener("hashchange", syncActiveSectionToHash);
      window.cancelAnimationFrame(frame);
      window.clearTimeout(settleTimer);
    };
  }, []);

  const resumeTarget = scopedResumeState.status === "ready"
    ? scopedResumeState.target
    : null;
  const primaryLink = useRef<HTMLAnchorElement>(null);
  const relatedGrid = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const grid = relatedGrid.current;
    if (!grid) return;
    const returnHref = courseDetailReturnHref("related");
    if (!returnHref) return;
    const link = Array.from(grid.querySelectorAll<HTMLAnchorElement>("a[data-related-course]"))
      .find((candidate) => candidate.href === returnHref);
    return restoreCourseDetailReturn("related", link ?? null);
  }, [course.id]);
  const resumeIndex = resumeTarget
    ? course.syllabus.findIndex((lesson) => lesson.id === resumeTarget.lessonId)
    : -1;
  const resumeLesson = course.syllabus[resumeIndex];
  const browseSessionsFirst = course.catalogFormat === "seminar_series" || course.catalogFormat === "conference";
  const unavailableResumeLesson = resumeLesson?.availability === "temporarily-unavailable" ? resumeLesson : undefined;
  const academicOutline = course.catalogFormat === "course" || course.catalogFormat === "lecture_series";
  const externalStartLesson = resumeTarget?.mode === "new" && academicOutline &&
    resumeLesson?.availability === "official-source" && resumeLesson.playback.kind === "external"
    ? resumeLesson : undefined;
  const recoveryLesson = unavailableResumeLesson ?? externalStartLesson;
  const requiredLessons = getCourseProgressLessons(course);
  // The release probe checks the first required recording, never a learner's
  // saved position, an optional item, a trailer, or an external recovery link.
  const published = catalog.source === "supabase" && Boolean(course.catalogBinding);
  const firstRequired = requiredLessons[0];
  const entryLesson = published && firstRequired && isStudyRecording(course, firstRequired) ? firstRequired : null;
  const requiredLessonCount = requiredLessons.length;
  // Continuing a path should not send the learner back into a completed lecture.
  const completedDuringResume = resumeTarget?.mode === "in-progress" ? resumeTarget.completedLessonIds : null;
  const nextPlayableIndex = recoveryLesson && resumeTarget?.mode !== "new" && course.catalogFormat === "course"
    ? course.syllabus.findIndex((lesson, index) => index > resumeIndex &&
      lesson.availability === "official-source" && lesson.playback.kind !== "external" &&
      requiredLessons.includes(lesson) &&
      !completedDuringResume?.has(lesson.id))
    : -1;
  const nextPlayableLesson = course.syllabus[nextPlayableIndex];
  // Starting a lesson makes it resumable. Keep the same control identity
  // while its label changes, but never follow it to a different lesson.
  const primaryControl = resumeTarget?.mode === "completed" ? "replay" : "entry";
  const primaryLessonId = (recoveryLesson ? nextPlayableLesson : resumeLesson)?.id;
  const rememberPrimary = () => rememberCourseDetailReturn(primaryControl, primaryLink.current);
  useEffect(() => {
    if (primaryLessonId) return restoreCourseDetailReturn(primaryControl, primaryLink.current);
  }, [course.id, primaryControl, primaryLessonId]);
  const allLessonsUnavailable = unavailableResumeLesson &&
    course.syllabus.every((lesson) => lesson.availability === "temporarily-unavailable");
  const studyFacts = getCourseStudyFacts(course);
  const studyRuntime = studyFacts.videoRuntimeLabel ?? "총 영상 시간 미확인";
  const outlineFirst = resumeTarget?.mode === "new" && resumeLesson &&
    (isReviewedCourseIntroduction(resumeLesson) || needsLectureReview(course, resumeLesson));
  const learningResources = (course.resources ?? []).filter(isLearnerResource);
  const mediaLicences = (course.resources ?? []).filter(isMediaLicence);
  const learningMaterials = course.materials.filter(isLearnerMaterialLabel);
  const hasLearningMaterials = learningResources.length > 0 || learningMaterials.length > 0;
  const resumeNumber = resumeLesson ? outlineActionNumber(resumeLesson.sourceLabel) : "";
  const nextNumber = nextPlayableLesson ? outlineActionNumber(nextPlayableLesson.sourceLabel) : "";
  const startNumber = resumeTarget?.mode === "new" && resumeLesson
    ? readOutlineNumber(resumeLesson.sourceLabel) : null;
  const missingFirstLecture = startNumber?.unit === "lecture" && Number(startNumber.number) > 1;
  const checkpoint = resumeTarget?.checkpoint;
  const resumeTime = checkpoint && resumeLesson?.availability === "official-source" &&
    isVideoScopedCheckpointSource(checkpoint.source) && checkpoint.source === getPlaybackCheckpointSource(resumeLesson) &&
    Number.isFinite(checkpoint.seconds) && checkpoint.seconds >= 5
    ? formatPlaybackPosition(checkpoint.seconds) : null;
  const entryCue = mixedOutlineCue(course, resumeLesson, {
    hasRequiredCompletion: requiredLessons.some(row => resumeTarget?.completedLessonIds.has(row.id)),
    hasPosition: resumeTime !== null,
  });
  const lessonLabel = entryCue?.kind === "intro" ? entryCue.label : resumeNumber || "회차";
  let progressLabel = `${lessonLabel} 열기`;
  if (resumeLesson?.playback?.kind === "external") {
    progressLabel = resumeLesson.playback.reason === "age-restricted"
      ? `${lessonLabel} 공식 대본 보기` : `${lessonLabel} 출처 안내`;
  } else if (resumeTarget?.mode === "completed") {
    progressLabel = `${lessonLabel} 다시 보기`;
  } else if (entryCue?.kind === "start") {
    progressLabel = entryCue.label;
  } else if (resumeTarget?.mode === "in-progress") {
    progressLabel = resumeTime ? `${lessonLabel} · ${resumeTime}부터` : `${lessonLabel} 이어서 학습`;
  }
  const coverage = getCourseCoverage(course);
  const hasOptionalLessons = requiredLessonCount < coverage.availableLessonCount;
  const subjectEntry = getSubjectEntryByName(course.subject);
  const compatibleEntryContext =
    entryContext &&
    isCourseEntryContextCompatibleWithStage(entryContext, course.academicStage)
      ? entryContext
      : null;
  const resolvedEntryContext: CourseEntryContext = compatibleEntryContext ?? {
    kind: "subject",
    label: course.subject,
    href: subjectEntry ? `/subjects/${subjectEntry.slug}` : "/subjects",
  };
  const contextPrefix = {
    home: "홈 추천",
    courses: "강의",
    undergraduate: "학부과정",
    graduate: "대학원과정",
    new: "새 강의",
    search: "검색",
    subject: "전공",
    university: "대학",
    seminars: "세미나",
    learning: "내 학습",
  }[resolvedEntryContext.kind];
  const contextBreadcrumbLabel =
    resolvedEntryContext.kind === "search" ||
    resolvedEntryContext.kind === "subject" ||
    resolvedEntryContext.kind === "university"
      ? `${contextPrefix} · ${resolvedEntryContext.label}`
      : resolvedEntryContext.label;
  const globalSection = getCourseEntryGlobalSection(resolvedEntryContext.kind, resolvedEntryContext.href);
  const catalogFormatLabel = getCatalogFormatLabel(course.catalogFormat);
  const contentNoun = course.catalogFormat === "course"
    ? "강의"
    : catalogFormatLabel;
  const outlineHeading = studyFacts.introductionOnly ? "소개 영상" : academicOutline ? "강의 목차" : "행사 프로그램";
  const segmented = studyFacts.isFullyLinked && Boolean(course.segmentReview);
  const firstPart = segmented && firstRequired ? displayOutlineLabel(firstRequired.sourceLabel) : null;
  const outlineCount = studyFacts.introductionOnly ? `소개 영상 ${coverage.recordingLinkCount}편`
    : segmented ? `본강 ${requiredLessonCount}편 · 선택 ${course.syllabus.length - requiredLessonCount}편`
      : undefined;
  // A publisher's description can refer to a full semester even when only
  // part of it is linked. Lead with a study outcome, not a coverage claim.
  const [studyGoal, ...otherGoals] = course.learningOutcomes;
  // A lecture's own frame can contain slide text and faces. It is not a
  // background canvas and must not be cropped, filtered or covered by copy.
  const sourceArtwork = /^https:\/\/i\.ytimg\.com\/vi\/[A-Za-z0-9_-]{11}\//.test(course.image);

  const toggleSaved = async () => {
    const nextSaved = !saved;
    try {
      const result = await setCourseSaved(course.id, nextSaved);
      if (!result.ok) {
        setNotice({ message: "저장 상태를 반영하지 못했습니다. 다시 시도해주세요.", tone: "error" });
      } else if (result.synced) {
        setNotice({ message: nextSaved
            ? "계정의 내 학습에 저장했습니다."
            : "계정의 저장 목록에서 제거했습니다.",
          tone: "success" });
      } else {
        setNotice({ message: nextSaved
            ? "이 기기에 저장했습니다. 로그인하면 계정과 동기화합니다."
            : "이 기기의 저장 목록에서 제거했습니다.",
          tone: "success" });
      }
    } catch {
      setNotice({ message: "저장 상태를 반영하지 못했습니다. 다시 시도해주세요.", tone: "error" });
    }
  };

  return (
    <div className="detail-experience" onClickCapture={(event) => {
      const link = event.target instanceof Element ? event.target.closest<HTMLAnchorElement>("a[href]") : null;
      if (!link || link === primaryLink.current || !isSameTabCourseNavigation(event, link)) return;
      if (link.hasAttribute("data-related-course") && link.origin === window.location.origin) {
        rememberCourseDetailReturn("related", link);
      } else if (link.hasAttribute("data-outline-lesson") && link.origin === window.location.origin) {
        rememberCourseDetailReturn("outline", link);
      } else if (resolvedEntryContext.kind === "learning" && link.getAttribute("href") === "#syllabus" && jumpToLibraryCourseOutline()) {
        event.preventDefault();
        setActiveSection("syllabus");
      } else {
        forgetCourseDetailReturn();
      }
    }}>
      <DiscoveryTopShell
        active={globalSection}
        viewer={viewer}
        onProfile={authConfigured ? () => setAuthOpen(true) : undefined}
        searchActive={searchOpen}
      />
      <CatalogConnectionNotice source={catalog.source} localPreview={catalog.localPreview} />

      <main id="main-content" className="detail-main"
        data-openbound-published-course={published ? course.id : undefined}
        data-openbound-revision={published ? course.catalogBinding?.courseRevisionId : undefined}
        data-openbound-deployment={published ? deploymentFingerprint ?? undefined : undefined}>
        <nav className="detail-breadcrumb" aria-label="현재 위치">
          <Link prefetch={false} href="/">홈</Link>
          <span>/</span>
          <Link prefetch={false} className="detail-context-return" href={resolvedEntryContext.href}>
            <span className="detail-context-label">{contextBreadcrumbLabel}</span>
          </Link>
          <span>/</span>
          <strong aria-current="page">{contentNoun} 정보</strong>
        </nav>

        <section className={`detail-stage${sourceArtwork ? " has-source-art" : ""}`}>
          {sourceArtwork ? <div className="detail-stage-source-image">
            <CourseThumbnailImage
              thumbnail={course.thumbnail}
              alt=""
              fill
              loading="eager"
              fetchPriority="high"
              sizes="(max-width: 1000px) 90vw, 48vw"
              style={{ objectFit: "contain", objectPosition: "center" }}
            />
          </div> : <Image
            src={course.image}
            alt=""
            fill
            loading="eager"
            fetchPriority="high"
            sizes="100vw"
            style={{ objectPosition: course.imagePosition }}
          />}
          {!sourceArtwork ? <div className="detail-stage-scrim" aria-hidden="true" /> : null}
          <div className="detail-stage-copy">
            <p className="detail-university">{course.university} · {course.courseCode}</p>
            <h1>{titlePresentation.title}</h1>
            <p className="detail-code-line">
              {getCourseEditionLabel(course.edition)} · {course.level}
            </p>
            <p className="detail-instructor">
              <GraduationCap weight="fill" /> {course.instructors.join(" · ")}
            </p>
            <p className="detail-description">{studyGoal || course.description}</p>
            <dl className="course-start-facts" id="course-start-facts" aria-label="수강 전 확인">
              <div>
                <dt>플랫폼 학습 분량</dt>
                <dd className={segmented ? "segmented-workload" : undefined}>
                  <span>{studyFacts.coverageLabel}</span>
                  {studyFacts.introductionOnly ? " · 본강 미연결" : segmented ? (
                    <span className="course-start-duration">
                      {studyRuntime}
                      {firstRequired?.duration ? ` · 첫 본강 ${firstRequired.duration}` : null}
                    </span>
                  ) : <> · <span className="course-start-duration">{studyRuntime}</span></>}
                  {studyFacts.ageRestrictedCount > 0 ? <span> · 연령 제한 {studyFacts.ageRestrictedCount}회차</span> : null}
                  {academicOutline && course.syllabus.length > 1 && !recoveryLesson && !missingFirstLecture && !outlineFirst ? (
                    <a className="detail-outline-shortcut" href="#syllabus">목차 보기</a>
                  ) : null}
                </dd>
              </div>
              <div>
                <dt>선수 지식</dt>
                <dd>
                  {studyFacts.prerequisite}
                  {studyFacts.prerequisiteSource ? (
                    <a className="detail-outline-shortcut" href={studyFacts.prerequisiteSource.href} target="_blank" rel="noreferrer">
                      <span className="visually-hidden">선수 지식 근거: </span>
                      {studyFacts.prerequisiteSource.label}
                      <span className="visually-hidden"> (새 탭에서 열림)</span>
                    </a>
                  ) : null}
                </dd>
              </div>
              <div>
                <dt>언어·자막</dt>
                <dd>{studyFacts.audioLabel} · {studyFacts.captionsLabel}</dd>
              </div>
            </dl>
            {scopedResumeState.status === "error" ? (
              <p className="detail-code-line" role="alert">
                학습 기록을 확인하지 못했습니다. 다시 확인하거나 아래 목록에서 회차를 선택해주세요.
              </p>
            ) : null}
            <div className="detail-actions" ref={courseActions} tabIndex={-1} role="group" aria-label="수강 및 저장">
              <span className="visually-hidden" role="status">
                {resumeRequestVersion > 0 && scopedResumeState.status === "loading" ? "학습 기록 확인 중" : ""}
              </span>
              {scopedResumeState.status === "loading" ? (
                <button
                  type="button"
                  className="primary-action"
                  disabled
                  aria-busy="true"
                >
                  학습 기록 확인 중
                </button>
              ) : null}
              {recoveryLesson ? (
                <>
                  {nextPlayableLesson ? (
                    <Link
                      className="primary-action"
                      ref={primaryLink}
                      onNavigate={rememberPrimary}
                      href={buildLearningHref(course.id, nextPlayableLesson.id, resolvedEntryContext)}
                      prefetch={false}
                      aria-label={`${nextNumber || "다음 회차"} 열기: ${nextPlayableLesson.title}`}
                      aria-describedby="course-start-facts detail-unavailable-resume"
                    >
                      <Play weight="fill" aria-hidden="true" /> {`${nextNumber || "다음 회차"} 열기`}
                    </Link>
                  ) : (
                    <a
                      className="primary-action"
                      href={allLessonsUnavailable ? "#source" : "#syllabus"}
                      aria-describedby="course-start-facts detail-unavailable-resume"
                    >
                      {allLessonsUnavailable ? <ShieldCheck aria-hidden="true" /> : <ListNumbers weight="bold" aria-hidden="true" />}
                      {allLessonsUnavailable ? "공식 출처 확인"
                        : resumeTarget?.mode === "new" ? "가능한 회차 보기" : "회차 선택"}
                    </a>
                  )}
                  {nextPlayableLesson || allLessonsUnavailable ? (
                    <a className="secondary-action" href="#syllabus">
                      <ListNumbers weight="bold" aria-hidden="true" /> {allLessonsUnavailable ? "회차 목록 보기" : "회차 선택"}
                    </a>
                  ) : null}
                </>
              ) : outlineFirst ? (
                <a className="primary-action" href="#syllabus" aria-describedby="course-start-facts">
                  <ListNumbers weight="bold" aria-hidden="true" /> {studyFacts.introductionOnly ? "소개 영상 목록" : "목차에서 확인"}
                </a>
              ) : missingFirstLecture ? (
                <a className="primary-action" href="#syllabus" aria-describedby="course-start-facts detail-start-gap">
                  <ListNumbers weight="bold" aria-hidden="true" /> 가능한 회차 보기
                </a>
              ) : browseSessionsFirst && resumeTarget?.mode === "new" ? (
                <a className="primary-action" href="#syllabus" aria-describedby="course-start-facts">
                  <ListNumbers weight="bold" aria-hidden="true" /> 회차 목록 보기
                </a>
              ) : scopedResumeState.status === "ready" && resumeTarget && resumeLesson ? (
                <Link
                  prefetch={false}
                  className="primary-action"
                  aria-describedby="course-start-facts"
                  aria-label={`${progressLabel}: ${resumeLesson.title}`}
                  ref={primaryLink}
                  onNavigate={rememberPrimary}
                  href={buildLearningHref(
                    course.id,
                    resumeTarget.lessonId,
                    resolvedEntryContext,
                  )}
                >
                  <Play weight="fill" aria-hidden="true" /> {progressLabel}
                </Link>
              ) : null}
              {scopedResumeState.status === "error" ? (
                <>
                  <button
                    type="button"
                    className="primary-action"
                    onClick={(event) => {
                      if (document.activeElement === event.currentTarget) {
                        courseActions.current?.focus({ preventScroll: true });
                      }
                      setResumeRequestVersion((version) => version + 1);
                    }}
                  >
                    학습 기록 다시 확인
                  </button>
                  <a className="secondary-action" href="#syllabus">
                    <ListNumbers weight="bold" aria-hidden="true" /> 목차에서 회차 선택
                  </a>
                </>
              ) : null}
              <CourseSaveButton className="secondary-action" label={titlePresentation.title}
                saved={saved} disabled={!saveReady} onToggle={toggleSaved}>
                <span>{saved ? "저장됨" : "내 학습에 저장"}</span>
              </CourseSaveButton>
            </div>
            {saveReady && saved && resumeTarget?.mode === "new" ? (
              <Link className="journey-saved-link" href="/my-learning?tab=saved" prefetch={false}>저장 목록 보기</Link>
            ) : null}
            {recoveryLesson ? (
              <p className="detail-code-line detail-playback-note" id="detail-unavailable-resume">
                {resumeNumber} ‘{recoveryLesson.title}’ 회차는 {externalStartLesson?.playback.kind === "external" && externalStartLesson.playback.reason === "age-restricted"
                  ? "YouTube 연령 제한으로 이곳에서 재생할 수 없습니다. 목차에서 공식 대본을 찾아보세요."
                  : externalStartLesson ? "공식 출처에서만 재생할 수 있습니다." : "현재 재생할 수 없습니다."}
                {resumeTarget?.mode === "new" ? null : " 기존 학습 기록과 노트는 그대로 유지됩니다."}
              </p>
            ) : missingFirstLecture ? (
              <p className="detail-code-line detail-playback-note" id="detail-start-gap">
                이 목차는 {resumeNumber}부터 시작합니다.
              </p>
            ) : null}
          </div>
        </section>

        <nav className="detail-tabs" aria-label={`${contentNoun} 정보 바로가기`}>
          <NavigationSelectionIndicator activeKey={activeSection} selection="location" />
          {([
            ["overview", "개요"],
            ["syllabus", academicOutline ? "목차" : "프로그램"],
            ["materials", "자료"],
            ["source", "공식 출처"],
          ] as const).map(([id, label]) => (
            <a
              className={activeSection === id ? "is-active" : undefined}
              href={`#${id}`}
              aria-current={activeSection === id ? "location" : undefined}
              onClick={(event) => {
                if (!isSameTabCourseNavigation(event)) return;
                manualSectionNavigationUntil.current = performance.now() + 600;
                setActiveSection(id);
              }}
              key={id}
            >
              {label}
            </a>
          ))}
        </nav>

        <div className="detail-content-grid">
          <section className="detail-section" id="overview" tabIndex={-1}>
            <div className="detail-section-heading">
              <h2>무엇을 배우나요?</h2>
              <span className="provenance-label">Openbound 분류</span>
            </div>
            <ul className="course-outcomes">
              {(otherGoals.length ? otherGoals : course.learningOutcomes).map((outcome) => <li key={outcome}>{outcome}</li>)}
            </ul>
          </section>

          <aside className="course-fit-card" aria-labelledby="course-fit-heading">
            <h2 id="course-fit-heading">이런 학습자에게 맞아요</h2>
            <span className="provenance-label">Openbound 분류</span>
            <dl>
              <div>
                <dt>대상</dt>
                <dd>{course.audience}</dd>
              </div>
            </dl>
            {studyTiming ? <CourseStudyTimingDetails timing={studyTiming} /> : null}
          </aside>

          <div className="detail-course-outline">
            <section className="detail-section" id="syllabus" tabIndex={-1} aria-labelledby="detail-syllabus-heading">
              <div className="detail-section-heading">
                <h2 id="detail-syllabus-heading">{outlineHeading}</h2>
                <span className="provenance-label is-official">
                  {studyFacts.introductionOnly ? "본강 미연결" : segmented ? "단원별 분할 영상" : "공식 회차 목록"}
                </span>
              </div>
              {studyFacts.introductionOnly ? (
                <p className="catalog-note">현재 주차별 소개만 볼 수 있습니다. 정규 수업 영상은 아직 연결되지 않았습니다.</p>
              ) : segmented ? (
                <p className="catalog-note">
                  {firstPart ? `본강은 ${firstPart}부터 시작합니다. ` : null}
                  학교에서 수업을 짧은 영상으로 나누어 제공합니다. 선택 영상은 진도에서 제외됩니다.
                </p>
              ) : studyFacts.reviewCount ? (
                <p className="catalog-note">본강인지 확인 중인 영상은 전편 연결로 표시하지 않습니다.</p>
              ) : null}
              <CourseOutlineFinder key={course.id} lessons={course.syllabus} initialQuery={initialOutlineQuery} countLabel={outlineCount}>
                {course.syllabus.map((item) => {
                  const unavailable = item.availability === "temporarily-unavailable";
                  const isResume = resumeTarget?.mode === "in-progress" && resumeTarget.lessonId === item.id;
                  const isCompleted = resumeTarget?.completedLessonIds.has(item.id);
                  const rowClass = `syllabus-row${item.duration ? " has-duration" : ""}${isResume ? " is-resume" : ""}${unavailable ? " is-unavailable" : ""}`;
                  const row = <>
                    <span className="syllabus-index" aria-hidden="true">{readOutlineNumber(item.sourceLabel)?.number ?? <ListNumbers aria-hidden="true" />}</span>
                    <span>
                      <small>
                        {displayOutlineLabel(item.sourceLabel)}
                        {isReviewedCourseIntroduction(item) ? " · 소개" : needsLectureReview(course, item) ? " · 본강 여부 확인 중" : null}
                        {hasOptionalLessons && item.optional ? " · 선택 회차" : null}{isCompleted ? " · 완료" : null}
                      </small>
                      <strong>{item.title}</strong>
                      {unavailable ? <small className="syllabus-availability">
                        {isResume ? "이어보기 회차 · 현재 재생 불가" : "현재 재생 불가"}
                      </small> : isResume ? <span className="syllabus-resume-label">{entryCue?.kind === "start" ? "본강 시작" : "이어서 학습"}</span> : null}
                      {item.availability === "official-source" && item.playback.kind === "external"
                        ? <small className="syllabus-availability">{item.playback.reason === "age-restricted"
                          ? "YouTube 연령 제한 · 공식 대본 제공" : "공식 출처에서만 재생"}</small> : null}
                    </span>
                    {item.duration ? <em>{item.duration}</em> : null}
                    {unavailable ? <WarningCircle aria-hidden="true" /> : <ArrowRight weight="bold" aria-hidden="true" />}
                  </>;
                  return unavailable
                    ? <div className={rowClass} key={item.id}>{row}</div>
                    : <Link
                        prefetch={false}
                        href={buildLearningHref(course.id, item.id, resolvedEntryContext)}
                        data-outline-lesson
                        data-openbound-entry-lesson={item === entryLesson ? item.id : undefined}
                        className={rowClass}
                        key={item.id}
                      >{row}</Link>;
                })}
              </CourseOutlineFinder>
              {course.releaseStatus === "ongoing" ? (
                <p className="catalog-note">공식 공개와 내장 재생이 확인된 강의만 순서대로 추가합니다. 지금 공개된 회차부터 들을 수 있습니다.</p>
              ) : studyFacts.ageRestrictedCount > 0 ? (
                <p className="catalog-note">
                  {studyFacts.coverageLabel}. 연령 제한 회차는 학습 화면에서 공식 대본을 열 수 있습니다.
                </p>
              ) : !studyFacts.introductionOnly && !segmented && !studyFacts.reviewCount && (!coverage.isFullyConnected || hasOptionalLessons) ? (
                <p className="catalog-note">
                  {!coverage.isFullyConnected ? `${studyFacts.coverageLabel}. ` : null}
                  완료 기준은 목차의 필수 {requiredLessonCount}회차입니다.
                </p>
              ) : null}
            </section>

            <section className="detail-section" id="materials" tabIndex={-1}>
              <div className="detail-section-heading">
                <h2>학습 자료</h2>
                {hasLearningMaterials ? <span className="provenance-label is-official">
                  {learningResources.length ? `${learningResources.length}개 링크 확인` : `${learningMaterials.length}종 확인`}
                </span> : null}
              </div>
              <div className="material-overview">
                {hasLearningMaterials ? <ul className="material-inventory">
                  {learningResources.length
                    ? learningResources.map((resource) => (
                        <li key={resource.id}>
                          <span aria-hidden="true">
                            <Check weight="bold" />
                          </span>
                          <a
                            className="material-resource-link"
                            href={resource.officialUrl}
                            target="_blank"
                            rel="noreferrer"
                          >
                            <span>
                              <strong>{resource.title}</strong>
                              <small>{resource.fileType ?? "공식 자료"} · {course.source}</small>
                            </span>
                            <span className="visually-hidden">(새 탭에서 열림)</span>
                            <ArrowSquareOut weight="bold" />
                          </a>
                        </li>
                      ))
                    : learningMaterials.map((material) => (
                        <li key={material}>
                          <span aria-hidden="true">
                            <Check weight="bold" />
                          </span>
                          <div>
                            <strong>{material}</strong>
                            <small>공식 출처에서 제공</small>
                          </div>
                        </li>
                      ))}
                </ul> : <p className="material-scope-note">별도로 연결된 학습 자료가 없습니다.</p>}
                <a
                  className="material-source-action"
                  href={course.sourceUrl}
                  target="_blank"
                  rel="noreferrer"
                >
                  공식 페이지에서 자료 확인
                  <span className="visually-hidden">(새 탭에서 열림)</span>
                  <ArrowSquareOut weight="bold" />
                </a>
              </div>
              {hasLearningMaterials ? <p className="material-scope-note">
                Openbound는 자료 유형을 확인해 안내하며, 원문과 파일은 공식 제공처에서 엽니다.
              </p> : null}
            </section>
          </div>
        </div>

        <section className="source-card" id="source" tabIndex={-1} aria-labelledby="detail-source-heading">
          <div>
            <h2 id="detail-source-heading">{course.source}</h2>
            {titlePresentation.translated ? <p className="course-original-title">
              원제: <span lang="en">{titlePresentation.originalTitle}</span>{" "}
              <span className="course-title-credit"><span aria-hidden="true">· </span>Openbound 한국어 제목</span>
            </p> : null}
            <p>
              {coverage.isFullyConnected && !hasOptionalLessons && course.completeness ? `${course.completeness} · ` : null}
              출처 확인일 {course.lastVerified || "미확인"}
            </p>
            <p>
              Openbound Academy는 대학이 공식 공개한 학습 자료를 발견하고 질서 있게
              학습하도록 돕는 비영리 인덱스입니다. 해당 대학과의 제휴나 학위 제공을
              의미하지 않으며, 저작권과 원본 정보는 각 공식 출처에 귀속됩니다.
            </p>
            {mediaLicences.map((resource) => (
              <p key={resource.id} className="source-licence">
                <a href={resource.officialUrl} target="_blank" rel="noreferrer">
                  {resource.title}
                  <span className="visually-hidden"> (새 탭에서 열림)</span>
                </a>
              </p>
            ))}
          </div>
          <a href={course.sourceUrl} target="_blank" rel="noreferrer">
            공식 출처 열기
            <span className="visually-hidden">(새 탭에서 열림)</span>
            <ArrowSquareOut weight="bold" />
          </a>
        </section>

        {relatedCourses.length ? (
          <section className="related-section">
            <h2>이어 탐색하기</h2>
            <div className="related-grid" ref={relatedGrid}>
              {relatedCourses.map((recommendation) => (
                <Link
                  prefetch={false}
                  data-related-course
                  href={buildCourseDetailHref(
                    recommendation.course.id,
                    resolvedEntryContext,
                  )}
                  key={recommendation.course.id}
                >
                  <span className="related-art">
                    <CourseThumbnailImage
                      thumbnail={recommendation.course.thumbnail}
                      alt=""
                      fill
                      sizes="280px"
                    />
                  </span>
                  <span className={`recommendation-relation is-${recommendation.relation}`}>{recommendation.label}</span>
                  <small>
                    {recommendation.course.university} · {recommendation.course.courseCode}
                    {recommendation.course.thumbnail.kind === "youtube-original"
                      ? " · YouTube 원본"
                      : ""}
                  </small>
                  <strong>{getCourseTitle(recommendation.course)}</strong>
                  <p>{recommendation.reason}</p>
                  <em>{recommendation.evidence}</em>
                </Link>
              ))}
            </div>
          </section>
        ) : null}
      </main>

      {notice ? (
        <div className={`toast${notice.tone === "error" ? " is-error" : ""}`} role="status">
          {notice.tone === "error" ? <WarningCircle weight="bold" /> : <Check weight="bold" />} {notice.message}
        </div>
      ) : null}

      <AuthSheet
        open={authOpen}
        onClose={() => setAuthOpen(false)}
        configured={authConfigured}
        viewer={viewer}
      />
      <GlobalCourseSearch
        open={searchOpen}
        onClose={() => setSearchOpen(false)}
        catalog={catalog}
      />
    </div>
  );
}
