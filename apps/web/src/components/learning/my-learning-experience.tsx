"use client";

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import {
  ArrowRight,
  BookmarkSimple,
  Books,
  CaretDown,
  CheckCircle,
  ClockCounterClockwise,
  Columns,
  Desktop,
  FunnelSimple,
  MagnifyingGlass,
  NotePencil,
  Play,
  ShieldCheck,
  SignIn,
  StackSimple,
  Trash,
  X,
} from "@phosphor-icons/react";
import { FormEvent, useEffect, useRef, useState, type RefObject } from "react";
import { AuthSheet } from "@/components/auth/auth-sheet";
import { CatalogConnectionNotice } from "@/components/discovery/catalog-connection-notice";
import { GlobalCourseSearch } from "@/components/discovery/global-course-search";
import { useGlobalSearchShortcut } from "@/components/navigation/use-global-search-shortcut";
import { useCourseReturnFocus } from "@/components/navigation/use-course-return-focus";
import { DiscoveryTopShell } from "@/components/navigation/discovery-top-shell";
import { LearningNoteReview } from "@/components/learning/learning-note-review";
import { readNoteReturn } from "@/lib/learning/course-note-search";
import { SavedCourseComparison } from "@/components/learning/saved-course-comparison";
import { getSavedCardDecision, savedComparisonChoices } from "@/data/saved-course-comparison";
import type { Course, HomeCatalog } from "@/data/catalog";
import { getCourseTitle } from "@/data/course-localization";
import { mixedOutlineCue, outlineActionNumber } from "@/data/course-outline";
import { CourseThumbnailImage } from "@/components/media/course-thumbnail-image";
import { NavigationSelectionIndicator } from "@/components/ui/navigation-selection-indicator";
import {
  courseMatchesQuery,
  getCatalogFormatLabel,
  getCourseEditionLabel,
  normalizeSearchValue,
} from "@/data/catalog-navigation";
import {
  buildCourseDetailHref,
  buildLearningHref,
  courseReturnAnchorId,
  prepareCourseEntryNavigation,
  readLearningCardReturn,
  type CourseEntryContext,
  withCourseReturnAnchor,
} from "@/data/course-entry-context";
import {
  type MyLearningItem,
  type MyLearningTab,
  useMyLearning,
} from "@/lib/learning/use-my-learning";
import { formatPlaybackPosition, getCourseProgressLessons, getPlayableResumePosition } from "@/lib/learning/learning-progress-model";

type ViewerState =
  | { configured: false; user: null }
  | {
      configured: true;
      user: {
        id: string;
        email: string | null;
        displayName: string | null;
      } | null;
    };

type LearningFeedback = {
  message: string;
  bookmarkScope?: { libraryScope: object; viewerId: string | null };
  undo?: MyLearningItem;
};

const tabs: Array<{
  id: MyLearningTab;
  label: string;
  icon: typeof Play;
}> = [
  { id: "in-progress", label: "진행 중", icon: Play },
  { id: "saved", label: "저장됨", icon: BookmarkSimple },
  {
    id: "completed",
    label: "완료",
    icon: CheckCircle,
  },
];

function normalizeTab(value: string | null): MyLearningTab {
  if (value === "completed-watched") return "completed";
  return tabs.some((tab) => tab.id === value)
    ? (value as MyLearningTab)
    : "in-progress";
}

function formatDate(value: string) {
  if (!Number.isFinite(Date.parse(value)) || Date.parse(value) === 0) {
    return "날짜 확인 중";
  }
  return new Intl.DateTimeFormat("ko-KR", {
    month: "short",
    day: "numeric",
    year: "numeric",
  }).format(new Date(value));
}

function recordTime(value: string | null) {
  const parsed = value ? Date.parse(value) : NaN;
  return Number.isFinite(parsed) ? parsed : -Infinity;
}

function LearningCard({
  currentCourse,
  eager,
  entryContext,
  item,
  onRemoveSaved,
  removingSaved = false,
  noteReturnPath,
  viewerId,
}: {
  currentCourse: Course | undefined;
  eager?: boolean;
  entryContext: CourseEntryContext;
  item: MyLearningItem;
  onRemoveSaved: (item: MyLearningItem, invoker?: HTMLButtonElement) => void;
  removingSaved?: boolean;
  noteReturnPath?: string;
  viewerId: string | null;
}) {
  const { course } = item;
  const title = getCourseTitle(course);
  const catalogFormatLabel = getCatalogFormatLabel(course.catalogFormat);
  const anchoredContext = withCourseReturnAnchor(
    entryContext,
    course.id,
    "learning",
  );
  const detailHref = buildCourseDetailHref(course.id, anchoredContext);
  const savedDecision = getSavedCardDecision(item, currentCourse, entryContext);
  // The rendered catalog is authoritative, even when the progress read is retained.
  const currentLesson = currentCourse?.syllabus.find((lesson) => lesson.id === item.lessonId);
  const projectedLesson = course.syllabus.find((lesson) => lesson.id === item.lessonId);
  // List offsets change when a missing lecture is inserted or a week becomes optional.
  const sourceNumber = currentLesson ? outlineActionNumber(currentLesson.sourceLabel) : "";
  const unavailableLesson = currentLesson?.availability === "temporarily-unavailable"
    ? currentLesson : undefined;
  const externalPlayback = item.state === "in-progress" && currentLesson?.availability === "official-source"
    && currentLesson.playback.kind === "external";
  const position = getPlayableResumePosition(currentLesson, projectedLesson, item.positionSeconds);
  const entryCue = item.state === "in-progress" ? mixedOutlineCue(currentCourse, currentLesson, {
    hasRequiredCompletion: item.completedCount !== 0, hasPosition: position !== null,
  }) : null;
  const arrival = currentCourse?.releaseStatus === "ongoing" && currentLesson?.availability === "official-source"
    && currentLesson.playback.kind === "youtube" && projectedLesson?.playback.kind === "youtube"
    && currentLesson.playback.videoId === projectedLesson.playback.videoId ? item.rollingArrival : undefined;
  const primaryHref = unavailableLesson ? detailHref
    : savedDecision?.href ?? buildLearningHref(course.id, item.lessonId, anchoredContext);
  const requiredCount = getCourseProgressLessons(course).length;
  const showNoteReview = (item.notesCount > 0 || item.hasNotesOutsideSyllabus)
    && (item.storageScope === "device" || viewerId !== null);
  const restored = currentCourse && noteReturnPath
    ? readNoteReturn(noteReturnPath, currentCourse, viewerId, item.storageScope) : null;
  const primaryLabel = unavailableLesson ? "과정 정보 보기"
    : externalPlayback ? "공식 출처 안내 보기"
    : savedDecision
      ? savedDecision.label
      : item.state === "completed"
        ? "다시 보기"
        : arrival ? `${arrival.lectureNumber}강 열기`
        : entryCue?.kind === "start" ? entryCue.label
        : position !== null
          ? `${formatPlaybackPosition(position)}부터 이어보기`
          : item.completedCount > 0 && sourceNumber
            ? `${sourceNumber} 이어서 학습`
            : "이어서 학습";
  const normalStateLine = item.storageScope === "device" && item.state === "saved"
      ? "이 기기에 저장"
      : item.storageScope === "device" && item.state === "completed"
        ? course.releaseStatus === "ongoing" ? "이 기기에서 공개분 완료" : "이 기기에서 학습 완료"
        : item.state === "saved"
          ? `${formatDate(item.activityAt)} 저장`
          : item.state === "completed"
            ? `${formatDate(item.activityAt)} ${course.releaseStatus === "ongoing" ? "공개분 완료" : "학습 완료"}`
            : arrival ? `새 회차 추가 · ${arrival.lectureNumber}강 ${item.lessonTitle}`
              : [entryCue?.kind === "intro" ? entryCue.label : sourceNumber, currentLesson?.optional && "선택", currentLesson?.title ?? item.lessonTitle,
                item.storageScope === "device" && "이 기기"].filter(Boolean).join(" · ");
  const stateLine = unavailableLesson
    ? item.state === "in-progress"
      ? `${unavailableLesson.title} · 현재 재생 불가${item.positionSeconds > 0 ? ` · 저장 위치 ${formatPlaybackPosition(item.positionSeconds)}` : ""}${item.storageScope === "device" ? " · 이 기기" : ""}`
      : `${normalStateLine} · 현재 재생 불가`
    : normalStateLine;
  const stateLineId = unavailableLesson && !removingSaved ? `${courseReturnAnchorId(course.id, "learning")}-availability` : undefined;

  return (
    <article
      className={`learning-library-card is-${item.state}`}
      id={courseReturnAnchorId(course.id, "learning")}
      tabIndex={-1}
      data-course-return-container
    >
      <Link
        className="learning-card-art"
        data-course-return-action="art"
        href={detailHref}
        onClick={(event) => prepareCourseEntryNavigation(detailHref, event)}
        aria-label={`${title} ${catalogFormatLabel} 상세 보기`}
      >
        <CourseThumbnailImage
          thumbnail={course.thumbnail}
          alt=""
          fill
          loading={eager ? "eager" : "lazy"}
          fetchPriority={eager ? "high" : "auto"}
          sizes="(max-width: 1179px) 34vw, 260px"
        />
        {course.thumbnail.kind !== "youtube-original" ? (
          <>
            <span className="learning-card-art-shade" />
            <span className="learning-card-format">{catalogFormatLabel} · {course.university}</span>
          </>
        ) : null}
      </Link>

      <div className="learning-card-copy">
        <div className="learning-card-heading">
          <p>
            {course.courseCode} · {getCourseEditionLabel(course.edition)}
            {course.thumbnail.kind === "youtube-original"
              ? " · YouTube 원본"
              : ""}
          </p>
          <Link
            href={detailHref}
            data-course-return-action="title"
            onClick={(event) => prepareCourseEntryNavigation(detailHref, event)}
          >
            {title}
          </Link>
        </div>

        <div className="learning-card-actions">
          <Link
            className="learning-primary-action"
            data-course-return-focus
            data-course-return-action="primary"
            href={primaryHref}
            onClick={(event) => prepareCourseEntryNavigation(primaryHref, event)}
            aria-label={`${title} ${primaryLabel}`}
            aria-describedby={stateLineId}
          >
            {unavailableLesson || externalPlayback || savedDecision?.starts === false ? <ArrowRight aria-hidden="true" /> : <Play weight="fill" aria-hidden="true" />} {primaryLabel}
          </Link>
          {!unavailableLesson ? <Link
            className="learning-secondary-action"
            data-course-return-action="details"
            href={detailHref}
            onClick={(event) => prepareCourseEntryNavigation(detailHref, event)}
          >
            상세 보기
          </Link> : null}
          {item.state === "saved" ? (
            <button
              className="learning-remove-action"
              type="button"
              onClick={(event) => { if (!removingSaved) onRemoveSaved(item, event.currentTarget); }}
              aria-disabled={removingSaved || undefined}
              aria-label={`${title} ${removingSaved ? "저장 해제 확인 중" : "저장에서 제거"}`}
              title={removingSaved ? "저장 해제 확인 중" : "저장에서 제거"}
            >
              <Trash />
            </button>
          ) : null}
        </div>

        <div id={stateLineId} className="learning-state-line">
          <ClockCounterClockwise weight="fill" aria-hidden="true" />
          <span>{removingSaved ? "저장 해제 확인 중…" : stateLine}</span>
        </div>

        {item.state === "in-progress" && requiredCount > 0 ? (
          <div className="learning-progress-block">
            <div>
              <span>{course.releaseStatus === "ongoing" ? "현재 공개분" : "필수 회차"} {item.completedCount} / {requiredCount} 완료</span>
              <strong>{item.progressPercent}%</strong>
            </div>
            <span
              className="learning-progress-track"
              role="progressbar"
              aria-label={`${title} 학습 진행률`}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={item.progressPercent}
            >
              <span style={{ width: `${item.progressPercent}%` }} />
            </span>
          </div>
        ) : item.state === "completed" && requiredCount > 0 ? (
          <p className="learning-complete-line">
            <CheckCircle weight="fill" /> {course.releaseStatus === "ongoing" ? "현재 공개분" : "필수 회차"} {item.completedCount}개 완료
          </p>
        ) : item.state === "saved" ? (
          <p className="learning-saved-line">
            <StackSimple /> {savedDecision?.coverage}{savedDecision?.level ? ` · ${savedDecision.level}` : ""}
          </p>
        ) : null}

        <div className="learning-card-proof">
          <span><ShieldCheck weight="fill" /> {course.source}</span>
          {!showNoteReview && item.state !== "completed" && item.notesCount > 0 ? (
            <span><NotePencil /> 노트 {item.notesCount}</span>
          ) : null}
        </div>

      </div>
      {showNoteReview ? <LearningNoteReview
        key={JSON.stringify([viewerId, item.storageScope, course.id, currentCourse?.catalogBinding?.courseRevisionId, restored ? noteReturnPath : null])}
        restored={restored}
        item={item}
        currentCourse={currentCourse}
        courseTitle={title}
        viewerId={viewerId}
        entryContext={anchoredContext}
      /> : null}
    </article>
  );
}

function LoadingCards() {
  return (
    <div className="learning-card-grid" aria-label="내 학습 불러오는 중">
      {[0, 1, 2, 3].map((index) => (
        <div className="learning-card-skeleton" key={index} aria-hidden="true">
          <span />
          <div><i /><i /><i /><i /></div>
        </div>
      ))}
    </div>
  );
}

function LearningSearch({
  initialQuery,
  inputRef,
  onSubmit,
  onClear,
}: {
  initialQuery: string;
  inputRef: RefObject<HTMLInputElement | null>;
  onSubmit: (value: string) => void;
  onClear: () => void;
}) {
  const [value, setValue] = useState(initialQuery);
  const committedQuery = useRef(initialQuery);
  const confirmingComposition = useRef(false);

  useEffect(() => {
    if (committedQuery.current === initialQuery) return;
    committedQuery.current = initialQuery;
    const frame = window.requestAnimationFrame(() => setValue(initialQuery));
    return () => window.cancelAnimationFrame(frame);
  }, [initialQuery]);

  return (
    <form
      className="my-learning-search"
      role="search"
      onSubmit={(event: FormEvent<HTMLFormElement>) => {
        event.preventDefault();
        if (confirmingComposition.current) return;
        onSubmit(value.trim());
      }}
    >
      <MagnifyingGlass />
      <input
        ref={inputRef}
        type="search"
        name="query"
        autoComplete="off"
        enterKeyHint="search"
        spellCheck={false}
        autoCapitalize="none"
        value={value}
        onChange={(event) => setValue(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter") confirmingComposition.current = event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229;
        }}
        onKeyUp={(event) => { if (event.key === "Enter") confirmingComposition.current = false; }}
        onBlur={() => { confirmingComposition.current = false; }}
        placeholder="내 학습에서 검색"
        aria-label="내 학습에서 검색"
      />
      {value ? (
        <button
          type="button"
          onClick={() => {
            setValue("");
            inputRef.current?.focus();
            onClear();
          }}
          aria-label="검색어 지우기"
        >
          <X />
        </button>
      ) : null}
      <button
        className="my-learning-search-submit"
        type="submit"
        aria-label="검색 적용"
      >
        <ArrowRight />
      </button>
    </form>
  );
}

function EmptyLearningState({
  tab,
  filtered,
  emptyLibrary,
  onClear,
  alternateView,
  deviceRecordsProtected = false,
  onSignIn,
}: {
  tab: MyLearningTab;
  filtered: boolean;
  emptyLibrary: boolean;
  onClear: () => void;
  alternateView?: { href: string; label: string };
  deviceRecordsProtected?: boolean;
  onSignIn?: () => void;
}) {
  if (deviceRecordsProtected) {
    return <section className="learning-empty-state">
      <Desktop weight="duotone" />
      <h2>로그인하면 학습 기록을 다시 볼 수 있습니다</h2>
      <p>이전 계정의 이어보기·노트·진행률은 삭제되지 않았습니다. 원래 계정으로 로그인해주세요.</p>
      <div>{onSignIn ? <button type="button" onClick={onSignIn}>원래 계정으로 로그인</button> : null}
        <Link href="/">강의 둘러보기</Link></div>
    </section>;
  }
  if (filtered) {
    return (
      <section className="learning-empty-state">
        <MagnifyingGlass weight="duotone" />
        <h2>이 조건과 일치하는 항목이 없습니다</h2>
        <p>검색어와 필터를 지우면 현재 탭의 전체 항목을 다시 볼 수 있습니다.</p>
        {alternateView ? <Link href={alternateView.href}>{alternateView.label}</Link> : null}
        <button type="button" onClick={onClear}>검색 및 필터 지우기</button>
      </section>
    );
  }

  const copy = emptyLibrary ? {
    icon: Play,
    title: "강의를 시작하면 여기서 이어볼 수 있어요",
    description: "나중에 들을 강의는 북마크를 눌러 저장하세요.",
  } : {
    "in-progress": {
      icon: Play,
      title: "아직 진행 중인 학습이 없습니다",
      description: "강의를 시작하면 여기에서 마지막으로 본 회차부터 이어볼 수 있습니다.",
    },
    saved: {
      icon: BookmarkSimple,
      title: "아직 저장한 강의가 없습니다",
      description: "강의 카드의 북마크를 누르면 여기에 모입니다. 시작한 강의는 ‘진행 중’에서 이어보세요.",
    },
    completed: {
      icon: CheckCircle,
      title: "완료한 학습이 없습니다",
      description: "필수 회차를 모두 마친 과정이 여기에 쌓입니다.",
    },
  }[tab];
  const Icon = copy.icon;

  return (
    <section className="learning-empty-state">
      <Icon weight="duotone" />
      <h2>{copy.title}</h2>
      <p>{copy.description}</p>
      <div>
        <Link className="learning-empty-primary" href={alternateView?.href ?? "/search"}>{alternateView?.label ?? "강의 찾기"} <ArrowRight aria-hidden="true" /></Link>
        <Link className="learning-empty-secondary" href={alternateView ? "/search" : "/subjects"}>{alternateView ? "강의 찾기" : "전공 둘러보기"}</Link>
      </div>
    </section>
  );
}

export function MyLearningExperience({
  viewer,
  catalog,
}: {
  viewer: ViewerState;
  catalog: HomeCatalog;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const courses = catalog.courses;
  const activeTab = normalizeTab(searchParams.get("tab"));
  const selectedUniversity = searchParams.get("university") ?? "all";
  const selectedSubject = searchParams.get("subject") ?? "all";
  const selectedSort = searchParams.get("sort") ?? "activity";
  const queryFromUrl = searchParams.get("query") ?? "";
  const learningSearch = searchParams.toString();
  const learningReturnPath = `${pathname}${learningSearch ? `?${learningSearch}` : ""}`;
  const learningEntryContext: CourseEntryContext = {
    kind: "learning",
    label: "내 학습",
    href: learningReturnPath,
  };
  const [authOpen, setAuthOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [comparisonScope, setComparisonScope] = useState<object | null>(null);
  const [feedback, setFeedback] = useState<LearningFeedback | null>(null);
  const learningSearchInput = useRef<HTMLInputElement>(null);
  const learningTitle = useRef<HTMLHeadingElement>(null);
  const [returnAnchor, setReturnAnchor] = useState("");
  const [heldUndoNotice, setHeldUndoNotice] = useState<LearningFeedback | null>(null);
  const learningContentHeading = useRef<HTMLHeadingElement>(null);
  const { snapshot, status, deviceRecordsProtected, catalogSourceProjected, accountReadFailed, retry, removeSaved, restoreSaved, removingSavedIds, libraryScope } =
    useMyLearning(viewer.user?.id ?? null, courses, catalog.source, catalog.changeEvents);
  const currentViewerId = viewer.user?.id ?? null;
  const notice = feedback && (!feedback.bookmarkScope ||
    (feedback.bookmarkScope.libraryScope === libraryScope && feedback.bookmarkScope.viewerId === currentViewerId))
    ? feedback : null;
  const catalogIncomplete = viewer.configured && catalog.source === "local-fixture";
  const awaitingProjection = !catalogIncomplete && !catalogSourceProjected;
  const libraryIncomplete = catalogIncomplete || accountReadFailed || awaitingProjection;
  const showResultCounts = (status === "ready" || status === "degraded")
    && !libraryIncomplete;
  const canOfferComparison = activeTab === "saved" && showResultCounts && !deviceRecordsProtected && snapshot.saved.length > 0;
  const comparisonOpen = canOfferComparison && comparisonScope !== null && comparisonScope === libraryScope;
  const canShowEmptyState = deviceRecordsProtected || !libraryIncomplete;

  useCourseReturnFocus(
    undefined,
    status === "ready" || status === "degraded",
    `${learningReturnPath}:${returnAnchor}`,
  );

  useGlobalSearchShortcut(setSearchOpen);

  useEffect(() => {
    let frame = 0;
    const readReturnAnchor = () => {
      window.cancelAnimationFrame(frame);
      frame = window.requestAnimationFrame(() => {
        const anchor = window.location.hash.slice(1);
        if (anchor.startsWith("course-learning-")) {
          const card = readLearningCardReturn();
          if (card) setFiltersOpen(card.expanded);
        }
        setReturnAnchor(anchor.startsWith("course-learning-") || /^note-review-[a-f0-9-]{36}$/.test(anchor) ? anchor : "");
      });
    };
    readReturnAnchor();
    window.addEventListener("popstate", readReturnAnchor);
    window.addEventListener("hashchange", readReturnAnchor);
    window.addEventListener("pageshow", readReturnAnchor);
    return () => {
      window.cancelAnimationFrame(frame);
      window.removeEventListener("popstate", readReturnAnchor);
      window.removeEventListener("hashchange", readReturnAnchor);
      window.removeEventListener("pageshow", readReturnAnchor);
    };
  }, [learningReturnPath]);

  useEffect(() => {
    const authStatus = searchParams.get("auth");
    if (!authStatus) return;
    const frame = window.requestAnimationFrame(() => {
      if (authStatus === "success") {
        setFeedback({ message: "로그인되었습니다. 기기 기록과 계정 기록을 확인합니다." });
      }
      if (authStatus === "failed") {
        setFeedback({ message: "링크를 요청한 브라우저에서 가장 최근 이메일 링크를 열거나 새 링크를 요청해주세요." });
      }
      if (authStatus === "unavailable") setFeedback({ message: "로그인 연결을 사용할 수 없습니다." });
      const next = new URLSearchParams(searchParams.toString());
      next.delete("auth");
      if (next.get("tab") === "completed-watched") next.set("tab", "completed");
      router.replace(`${pathname}?${next.toString()}`, { scroll: false });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [pathname, router, searchParams]);

  useEffect(() => {
    if (searchParams.get("tab") !== "completed-watched") return;
    const next = new URLSearchParams(searchParams.toString());
    next.set("tab", "completed");
    router.replace(`${pathname}?${next.toString()}`, { scroll: false });
  }, [pathname, router, searchParams]);

  useEffect(() => {
    if (!notice || (notice.undo && heldUndoNotice === notice)) return;
    const timeout = window.setTimeout(() => {
      setFeedback((current) => current === notice ? null : current);
    }, notice.undo ? 6000 : 3200);
    return () => window.clearTimeout(timeout);
  }, [notice, heldUndoNotice]);

  const makeHref = (updates: Record<string, string | null>) => {
    const next = new URLSearchParams(searchParams.toString());
    for (const [key, value] of Object.entries(updates)) {
      if (!value || value === "all" || (key === "sort" && value === "activity")) {
        next.delete(key);
      } else {
        next.set(key, value);
      }
    }
    if (!next.has("tab")) next.set("tab", "in-progress");
    return `${pathname}?${next.toString()}`;
  };

  const replaceParams = (updates: Record<string, string | null>) => {
    router.replace(makeHref(updates), { scroll: false });
  };

  const counts = {
    "in-progress": snapshot.inProgress.length,
    saved: snapshot.saved.length,
    completed: snapshot.completed.length,
  };
  const hasLibraryItems = counts["in-progress"] + counts.saved + counts.completed > 0;
  const showDeviceNotice = !viewer.user && hasLibraryItems
    && (status === "ready" || status === "degraded");
  const sortLabel = selectedSort === "title"
    ? "제목순"
    : activeTab === "saved" ? "최근 저장 순"
      : activeTab === "completed" ? "최근 완료 순" : "최근 학습 순";
  const tabItems =
    activeTab === "in-progress"
      ? snapshot.inProgress
      : activeTab === "saved"
        ? snapshot.saved
        : activeTab === "completed"
          ? snapshot.completed
          : [];
  const universities = [...new Set(courses.map((course) => course.university))].sort();
  const subjects = [...new Set(courses.map((course) => course.subject))].sort();
  const normalizedQuery = normalizeSearchValue(queryFromUrl);
  const matchesSearch = (item: MyLearningItem) =>
    courseMatchesQuery(item.course, queryFromUrl, [item.lessonTitle]);
  const matchesCriteria = (item: MyLearningItem) =>
    (selectedUniversity === "all" || item.course.university === selectedUniversity)
    && (selectedSubject === "all" || item.course.subject === selectedSubject)
    && matchesSearch(item);
  const visibleItems = tabItems
    .filter(matchesCriteria)
    .sort((left, right) =>
      selectedSort === "title"
        ? getCourseTitle(left.course).localeCompare(getCourseTitle(right.course), "ko")
        : recordTime(right.activityAt) - recordTime(left.activityAt),
    );
  const noteReturnPath = returnAnchor.startsWith("note-review-") ? learningReturnPath + "#" + returnAnchor : undefined;
  const renderCards = (items: MyLearningItem[]) => (
    <div className="learning-card-grid">
      {items.map((item, index) => (
        <LearningCard
          currentCourse={courses.find((course) => course.id === item.course.id)}
          eager={index < 2}
          entryContext={learningEntryContext}
          noteReturnPath={noteReturnPath}
          item={item}
          key={`${item.state}:${item.course.id}`}
          onRemoveSaved={handleRemoveSaved}
          removingSaved={removingSavedIds?.has(item.course.id)}
          viewerId={viewer.user?.id ?? null}
        />
      ))}
    </div>
  );
  const hasFilters = Boolean(
    normalizedQuery || selectedUniversity !== "all" || selectedSubject !== "all",
  );
  const appliedCriteria = [
    normalizedQuery ? `검색어 “${queryFromUrl.trim()}”` : "",
    selectedUniversity !== "all" ? `대학 ${selectedUniversity}` : "",
    selectedSubject !== "all" ? `전공 ${selectedSubject}` : "",
    selectedSort !== "activity" ? sortLabel : "",
  ].filter(Boolean);
  const confirmedEmptyTab = status === "ready" && showResultCounts && !deviceRecordsProtected && tabItems.length === 0;
  const confirmedEmptyLibrary = confirmedEmptyTab && !hasLibraryItems;
  const showListTools = !confirmedEmptyTab || hasFilters || selectedSort !== "activity" || filtersOpen;
  const emptyLibrary = confirmedEmptyLibrary && !showListTools;
  const itemsByTab = {
    "in-progress": snapshot.inProgress,
    saved: snapshot.saved,
    completed: snapshot.completed,
  };
  const alternateTab = tabs.find((tab) => tab.id !== activeTab
    && itemsByTab[tab.id].some(matchesCriteria));
  const alternateView = alternateTab ? {
    href: makeHref({ tab: alternateTab.id }),
    label: `${alternateTab.label}에서 ${itemsByTab[alternateTab.id].filter(matchesCriteria).length}개 보기`,
  } : undefined;
  const returnedItem = [...tabItems, ...snapshot.inProgress, ...snapshot.saved, ...snapshot.completed]
    .find((item) => courseReturnAnchorId(item.course.id, "learning") === returnAnchor);
  const hiddenReturnItem = returnedItem
    && !visibleItems.some((item) => item.course.id === returnedItem.course.id)
    ? returnedItem : null;
  const movedNoteCourse = noteReturnPath && !libraryIncomplete
    ? [...snapshot.inProgress, ...snapshot.saved, ...snapshot.completed].find((item) =>
      !visibleItems.some((shown) => shown.course.id === item.course.id) &&
      readNoteReturn(noteReturnPath, item.course, currentViewerId, item.storageScope)) : null;
  const returnTabLabel = tabs.find((tab) => tab.id === hiddenReturnItem?.state)?.label;
  // Keep the selected Completed tab. Announce displaced courses without
  // counting them as complete or duplicating their in-progress cards.
  const arrivalsFromCompleted = activeTab === "completed" && !awaitingProjection
    ? snapshot.inProgress.filter((item) => item.rollingArrival
      && item.course.id !== hiddenReturnItem?.course.id && matchesCriteria(item)) : [];
  const arrivalFromCompleted = arrivalsFromCompleted.length === 1 ? arrivalsFromCompleted[0] : null;
  const completedArrivalHref = arrivalsFromCompleted.length
    ? `${makeHref({ tab: "in-progress" })}${arrivalFromCompleted ? `#${courseReturnAnchorId(arrivalFromCompleted.course.id, "learning")}` : ""}` : null;
  // Keep valid criteria, and relax only the conditions hiding this exact course.
  // The user chooses the destination; never silently switch their selected tab.
  const recoveryHref = hiddenReturnItem ? `${makeHref({
    tab: hiddenReturnItem.state,
    university: selectedUniversity === "all" || selectedUniversity === hiddenReturnItem.course.university
      ? selectedUniversity : null,
    subject: selectedSubject === "all" || selectedSubject === hiddenReturnItem.course.subject
      ? selectedSubject : null,
    query: matchesSearch(hiddenReturnItem) ? queryFromUrl : null,
  })}#${returnAnchor}` : "";

  const clearFilters = () => {
    if (confirmedEmptyLibrary && !filtersOpen) {
      learningTitle.current?.focus();
    } else {
      learningSearchInput.current?.focus();
    }
    replaceParams({ query: null, university: null, subject: null, sort: null });
  };

  const submitSearch = (query: string) => {
    if (!query && confirmedEmptyLibrary && !filtersOpen &&
      selectedUniversity === "all" && selectedSubject === "all" && selectedSort === "activity") {
      learningTitle.current?.focus();
    }
    replaceParams({ query: query || null });
  };

  const handleRemoveSaved = (item: MyLearningItem, invoker?: HTMLButtonElement) => {
    const bookmarkScope = { libraryScope, viewerId: currentViewerId };
    void removeSaved(item).then((ok) => {
      if (ok === null) return;
      if (ok && invoker && (document.activeElement === invoker ||
        (!invoker.isConnected && document.activeElement === document.body))) {
        (learningContentHeading.current ?? learningTitle.current)?.focus();
      }
      setFeedback({
        bookmarkScope,
        undo: ok ? item : undefined,
        message: ok
          ? `${getCourseTitle(item.course)}을(를) 저장 목록에서 제거했습니다.`
          : viewer.user
            ? "저장 해제 결과를 확인하지 못했습니다. 목록을 확인한 뒤 다시 시도해주세요."
            : "저장 상태를 변경하지 못했습니다. 다시 시도해주세요.",
      });
    });
  };

  const undoRemoveSaved = () => {
    if (!notice?.undo || !notice.bookmarkScope) return;
    const { undo: item, bookmarkScope } = notice;
    (learningContentHeading.current ?? learningTitle.current)?.focus();
    setFeedback({ message: notice.message, bookmarkScope });
    void restoreSaved(item).then((ok) => {
      if (ok === null) return;
      setFeedback({
        bookmarkScope,
        message: ok
          ? `${getCourseTitle(item.course)}을(를) 저장 목록에 복원했습니다.`
          : "저장 항목을 복원하지 못했습니다. 다시 저장해주세요.",
      });
    });
  };

  return (
    <div className="my-learning-experience">
      <DiscoveryTopShell
        active="learning"
        viewer={viewer.user}
        onProfile={viewer.configured ? () => setAuthOpen(true) : undefined}
        searchActive={searchOpen}
      />

      <main id="main-content" className="my-learning-main">
        <header className="my-learning-header">
          <div>
            <h1 tabIndex={-1} ref={learningTitle}>내 학습</h1>
            {!emptyLibrary ? <p>
              {deviceRecordsProtected
                ? "원래 계정으로 로그인해 학습을 이어가세요."
                : viewer.user
                ? "시작·저장·완료한 학습을 정확히 구분합니다."
                : "시작하거나 저장한 강의를 여기에서 이어보세요."}
            </p> : null}
          </div>
          {!emptyLibrary ? <LearningSearch
            initialQuery={queryFromUrl}
            inputRef={learningSearchInput}
            onSubmit={submitSearch}
            onClear={() => submitSearch("")}
          /> : null}
        </header>

        {!emptyLibrary ? <nav className="my-learning-tabs" aria-label="내 학습 보기">
          <NavigationSelectionIndicator activeKey={activeTab} />
          {tabs.map((tab) => {
            const Icon = tab.icon;
            const selected = activeTab === tab.id;
            return (
              <Link
                key={tab.id}
                href={makeHref({ tab: tab.id })}
                aria-current={selected ? "page" : undefined}
                className={selected ? "is-active" : ""}
                scroll={false}
              >
                <Icon weight={selected ? "fill" : "regular"} />
                <span>{tab.label}</span>
                {showResultCounts ? (
                  <em>{counts[tab.id]}</em>
                ) : null}
              </Link>
            );
          })}
        </nav> : null}

        {showDeviceNotice ? (
          <section
            className="my-learning-device-notice is-guest"
            aria-label="기기 학습 기록 안내"
          >
            <span aria-hidden="true"><Desktop /></span>
            <div>
              <strong>이 브라우저에 보관된 학습 기록</strong>
              <p>
                {viewer.configured
                  ? "다른 기기에서도 이어보려면 로그인하세요."
                  : "현재 기록은 이 브라우저에서만 볼 수 있습니다."}
              </p>
            </div>
            {viewer.configured ? <button
              type="button"
              onClick={() => setAuthOpen(true)}
              aria-label="로그인해 학습 기록 동기화하기"
            >
              <SignIn weight="bold" />
              로그인
            </button> : null}
          </section>
        ) : null}

        {viewer.user && status === "degraded" ? (
          <section
            className="my-learning-device-notice"
            aria-label="계정 학습 기록 연결 안내"
          >
            <span aria-hidden="true"><Desktop /></span>
            <div>
              <h2>계정 동기화를 확인해주세요</h2>
              <p>
                계정 기록을 불러오지 못했거나 아직 동기화되지 않은 기기 기록이 있습니다.
                표시된 기록은 유지되며, 동기화를 다시 시도할 수 있습니다.
              </p>
            </div>
            <button type="button" onClick={retry}>
              <ClockCounterClockwise weight="bold" /> 동기화 다시 시도
            </button>
          </section>
        ) : null}

        {viewer.configured ? <CatalogConnectionNotice source={catalog.source} context="learning" /> : null}

        <section className="my-learning-content" aria-labelledby={emptyLibrary ? undefined : "learning-content-heading"}>
          {!emptyLibrary ? <div className="my-learning-section-heading">
            <h2 id="learning-content-heading" ref={learningContentHeading} tabIndex={-1}>
              {activeTab === "in-progress"
                ? "이어 학습하기"
                : activeTab === "saved" ? "저장한 강의" : "완료한 학습"}
            </h2>
            {showListTools ? <div className="my-learning-section-actions">
              {status === "ready" || status === "degraded" ? <p>
                <Books weight="fill" /> {sortLabel}
                {showResultCounts ? <><span aria-hidden="true"> · </span>{visibleItems.length}개</> : null}
              </p> : null}
              <button
                className="my-learning-filter-toggle"
                type="button"
                aria-expanded={filtersOpen}
                aria-controls="my-learning-filter-panel"
                onClick={() => setFiltersOpen((open) => !open)}
              >
                <span>
                  <FunnelSimple weight="fill" />
                  <strong>필터 및 정렬</strong>
                  {hasFilters ? <>
                    <span className="my-learning-filter-indicator" aria-hidden="true" />
                    <span className="sr-only">선택한 조건 적용 중</span>
                  </> : null}
                </span>
                <CaretDown weight="bold" />
              </button>
              {canOfferComparison ? <button type="button" className="saved-compare-toggle"
                aria-expanded={comparisonOpen} aria-controls={comparisonOpen ? "saved-course-comparison" : undefined}
                onClick={() => setComparisonScope(comparisonOpen ? null : libraryScope)}>
                <Columns aria-hidden="true" />{comparisonOpen ? "비교 닫기" : "두 과정 비교"}
              </button> : null}
            </div> : null}
          </div> : null}

            {comparisonOpen ? <SavedCourseComparison
              key={currentViewerId ?? "device"}
              options={savedComparisonChoices(snapshot.saved, courses, removingSavedIds)}
              entry={learningEntryContext}
              filtered={hasFilters}
            /> : null}
            {showListTools ? <section
              id="my-learning-filter-panel"
              className={`my-learning-toolbar${filtersOpen ? " is-open" : ""}`}
              aria-label="내 학습 필터와 정렬"
            >
              <div className="my-learning-filter-label">
                <FunnelSimple weight="fill" /> 필터
              </div>
              <label>
                <span>대학</span>
                <select
                  name="university"
                  aria-label="대학 필터"
                  value={selectedUniversity}
                  onChange={(event) => replaceParams({ university: event.target.value })}
                >
                  <option value="all">모든 대학</option>
                  {universities.map((university) => (
                    <option value={university} key={university}>{university}</option>
                  ))}
                </select>
              </label>
              <label>
                <span>전공</span>
                <select
                  name="subject"
                  aria-label="전공 필터"
                  value={selectedSubject}
                  onChange={(event) => replaceParams({ subject: event.target.value })}
                >
                  <option value="all">모든 전공</option>
                  {subjects.map((subject) => (
                    <option value={subject} key={subject}>{subject}</option>
                  ))}
                </select>
              </label>
              <label className="my-learning-sort">
                <span>정렬</span>
                <select
                  name="sort"
                  aria-label="정렬"
                  value={selectedSort}
                  onChange={(event) => replaceParams({ sort: event.target.value })}
                >
                  <option value="activity">
                    {activeTab === "saved"
                      ? "최근 저장"
                      : activeTab === "completed"
                        ? "최근 완료"
                        : "최근 학습"}
                  </option>
                  <option value="title">제목순</option>
                </select>
              </label>
              {hasFilters ? (
                <button className="my-learning-clear" type="button" onClick={clearFilters}>
                  <X /> 모두 지우기
                </button>
              ) : null}
            </section> : null}

            {showListTools && !filtersOpen && appliedCriteria.length ? (
              <p className="my-learning-applied-criteria">
                <strong>적용 중</strong><span>{appliedCriteria.join(" · ")}</span>
              </p>
            ) : null}
            <div className="my-learning-result-status sr-only" aria-live="polite">
              {emptyLibrary ? "아직 시작하거나 저장한 강의가 없습니다." : showResultCounts
                ? `${tabs.find((tab) => tab.id === activeTab)?.label} ${visibleItems.length}개`
                : status === "loading" || (awaitingProjection && status !== "error")
                  ? "내 학습을 불러오는 중"
                  : ""}
            </div>

              {status === "loading" || status === "idle" ? (
                <LoadingCards />
              ) : status === "error" ? (
                <section className="learning-empty-state is-error">
                  <ClockCounterClockwise weight="duotone" />
                  <h2>내 학습을 불러오지 못했습니다</h2>
                  <p>공개강의 탐색은 계속 사용할 수 있으며 개인 데이터는 변경되지 않았습니다.</p>
                  <button type="button" onClick={retry}>다시 시도</button>
                </section>
              ) : <>
                {movedNoteCourse ? <section aria-label="방금 열었던 노트">
                  <h3>방금 열었던 노트</h3>
                  <p>과정의 학습 상태가 바뀌었습니다. 이전 검색 결과를 여기에서 다시 볼 수 있습니다.</p>
                  {renderCards([movedNoteCourse])}
                </section> : null}
                {hiddenReturnItem ? (
                  <section
                    className="learning-return-notice"
                    aria-label="방금 본 강의 위치 안내"
                    id={returnAnchor}
                    tabIndex={-1}
                    data-course-return-container
                  >
                    <span aria-hidden="true"><ClockCounterClockwise /></span>
                    <div>
                      <h3>{getCourseTitle(hiddenReturnItem.course)}</h3>
                      <p>
                        {hiddenReturnItem.state !== activeTab
                          ? activeTab === "completed" && hiddenReturnItem.rollingArrival
                            ? `공개분 ${hiddenReturnItem.rollingArrival.previousCompletedCount}강 완료 기록은 그대로입니다. 새 ${hiddenReturnItem.rollingArrival.lectureNumber}강은 ‘진행 중’에서 열 수 있습니다.`
                            : `방금 본 강의는 ‘${returnTabLabel}’에 있습니다.`
                          : "선택한 검색·필터 조건에서 이 강의가 숨겨져 있습니다."}
                        {hiddenReturnItem.state === "in-progress" && activeTab === "saved"
                          ? " 학습을 시작하면 저장 목록에서 진행 중으로 이동합니다." : ""}
                      </p>
                      {!matchesCriteria(hiddenReturnItem)
                        ? <p>이 강의를 가린 조건만 해제해서 다시 볼 수 있습니다.</p> : null}
                    </div>
                    <Link href={recoveryHref} scroll={false} data-course-return-focus>
                      {hiddenReturnItem.state === activeTab
                        ? "조건을 풀고 강의 보기"
                        : hiddenReturnItem.state === "in-progress"
                          ? "진행 중에서 이어보기" : `${returnTabLabel}에서 보기`}
                      <ArrowRight aria-hidden="true" />
                    </Link>
                  </section>
                ) : null}
                {completedArrivalHref ? (
                  <section className="learning-return-notice" aria-label="새 회차가 추가된 과정">
                    <span aria-hidden="true"><Play weight="fill" /></span>
                    <div>
                      <h3>{arrivalFromCompleted?.rollingArrival
                        ? `${getCourseTitle(arrivalFromCompleted.course)} · ${arrivalFromCompleted.rollingArrival.lectureNumber}강 추가`
                        : `${arrivalsFromCompleted.length}개 과정에 새 회차가 추가되었습니다`}</h3>
                      <p>{arrivalFromCompleted?.rollingArrival
                        ? `기존 공개분 ${arrivalFromCompleted.rollingArrival.previousCompletedCount}강 완료 기록은 그대로입니다.`
                        : "이미 마친 회차의 완료 기록은 그대로입니다."}</p>
                    </div>
                    <Link href={completedArrivalHref} scroll={!arrivalFromCompleted}>진행 중에서 보기 <ArrowRight aria-hidden="true" /></Link>
                  </section>
                ) : null}
                {visibleItems.length ? (
                renderCards(visibleItems)
              ) : !hiddenReturnItem && !completedArrivalHref && canShowEmptyState ? (
                <EmptyLearningState
                  tab={activeTab}
                  filtered={hasFilters}
                  emptyLibrary={emptyLibrary}
                  onClear={clearFilters}
                  alternateView={alternateView}
                  deviceRecordsProtected={deviceRecordsProtected}
                  onSignIn={viewer.configured ? () => setAuthOpen(true) : undefined}
                />
              ) : !hiddenReturnItem && awaitingProjection ? <LoadingCards /> : null}
              </>}
            </section>
      </main>

      {notice ? (
        <div className="toast learning-toast" role="status">
          <span>{notice.message}</span>
          {notice.undo ? (
            <button
              type="button"
              onClick={undoRemoveSaved}
              onFocus={() => setHeldUndoNotice(notice)}
              onBlur={() => setHeldUndoNotice(null)}
            >실행 취소</button>
          ) : null}
        </div>
      ) : null}
      <GlobalCourseSearch
        open={searchOpen}
        onClose={() => setSearchOpen(false)}
        catalog={catalog}
      />
      <AuthSheet
        open={authOpen}
        onClose={() => setAuthOpen(false)}
        configured={viewer.configured}
        viewer={viewer.user}
      />
    </div>
  );
}
