"use client";

import { useSearchParams } from "next/navigation";
import { Check } from "@phosphor-icons/react";
import { HomeSpotlight } from "@/components/home/home-spotlight";
import { getHomeSpotlightDeck } from "@/data/home-spotlight";
import { mixedOutlineCue } from "@/data/course-outline";
import { type HomeCatalog } from "@/data/catalog";
import { getHomeCourseCollections } from "@/data/catalog-collections";
import {
  getUniversitySlug,
  subjectDirectory,
} from "@/data/catalog-navigation";
import {
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { AuthSheet } from "@/components/auth/auth-sheet";
import {
  CatalogHubRail,
  EditorialRail,
} from "@/components/discovery/catalog-editorial";
import { GlobalCourseSearch } from "@/components/discovery/global-course-search";
import { CatalogConnectionNotice } from "@/components/discovery/catalog-connection-notice";
import { useGlobalSearchShortcut } from "@/components/navigation/use-global-search-shortcut";
import { useCourseReturnFocus } from "@/components/navigation/use-course-return-focus";
import { DiscoveryTopShell } from "@/components/navigation/discovery-top-shell";
import {
  buildCourseDetailHref,
  buildLearningHref,
  type CourseEntryContext,
  withCourseReturnAnchor,
} from "@/data/course-entry-context";
import { formatPlaybackPosition, getPlayableResumePosition } from "@/lib/learning/learning-progress-model";
import { useMyLearning } from "@/lib/learning/use-my-learning";
import { useSavedCourses } from "@/lib/learning/use-saved-courses";

type ViewerState =
  | { configured: false; user: null }
  | {
      configured: true;
      user: { id: string; email: string | null; displayName: string | null } | null;
    };

export function HomeExperience({
  viewer,
  catalog,
  deploymentFingerprint,
}: {
  viewer: ViewerState;
  catalog: HomeCatalog;
  deploymentFingerprint?: string | null;
}) {
  const { courses, universities } = catalog;
  // Read the live URL, not cached server props: native Back may restore the
  // original RSC tree after prepareCourseEntryNavigation replaced its URL.
  const initialSpotlightId = useSearchParams().get("featured") ?? undefined;
  const { savedIds, ready: saveReady, setCourseSaved } = useSavedCourses(viewer.user?.id ?? null);
  const [pendingSaveIds, setPendingSaveIds] = useState<Set<string>>(new Set());
  const pendingSaveRef = useRef(new Set<string>());
  const { snapshot: learningSnapshot, status: learningStatus } = useMyLearning(
    viewer.user?.id ?? null,
    courses,
  );
  const [searchOpen, setSearchOpen] = useState(false);
  const [authOpen, setAuthOpen] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const loadingProgress = learningStatus === "idle" || learningStatus === "loading";
  useCourseReturnFocus(undefined, !loadingProgress && saveReady);

  useEffect(() => {
    const searchParams = new URLSearchParams(window.location.search);
    const authStatus = searchParams.get("auth");
    const accountStatus = searchParams.get("account");
    const frame = window.requestAnimationFrame(() => {
      if (window.location.hash === "#account") setAuthOpen(true);
      if (authStatus === "success") setNotice("로그인되었습니다.");
      if (authStatus === "failed") {
        setNotice("링크를 요청한 브라우저에서 가장 최근 이메일 링크를 열거나 새 링크를 요청해주세요.");
      }
      if (authStatus === "unavailable") {
        setNotice("Supabase 연결 후 로그인을 사용할 수 있습니다.");
      }
      if (accountStatus === "deleted") {
        setNotice(searchParams.get("deviceData") === "preserved"
          ? "서버 계정과 계정 학습 데이터가 삭제되었습니다. 기기에 남은 기록은 유지됩니다. 삭제 전에 받은 별도 기기 백업이 있다면 수동 복구할 수 있습니다."
          : "서버 계정과 계정 학습 데이터가 삭제되었습니다.");
      }
      if (authStatus || accountStatus) {
        searchParams.delete("auth");
        searchParams.delete("account");
        searchParams.delete("deviceData");
        const remainingSearch = searchParams.toString();
        window.history.replaceState(
          {},
          "",
          `${window.location.pathname}${remainingSearch ? `?${remainingSearch}` : ""}${window.location.hash}`,
        );
      }
    });
    return () => window.cancelAnimationFrame(frame);
  }, []);

  useGlobalSearchShortcut(setSearchOpen);

  useEffect(() => {
    if (!notice) return;
    const timeout = window.setTimeout(() => setNotice(null), 2600);
    return () => window.clearTimeout(timeout);
  }, [notice]);

  const { spotlights, homeCollections } = useMemo(() => {
    const reserved = new Set(learningSnapshot.inProgress.map(({ course }) => course.id));
    const spotlights = getHomeSpotlightDeck(catalog, initialSpotlightId, reserved);
    for (const course of spotlights) reserved.add(course.id);
    return { spotlights, homeCollections: getHomeCourseCollections(catalog, reserved) };
  }, [catalog, initialSpotlightId, learningSnapshot.inProgress]);

  const directories = useMemo(() => {
    const subjectItems = subjectDirectory.flatMap((entry) => {
      const matching = courses.filter((course) => course.subject === entry.name);
      if (!matching.length) return [];
      return [{
        href: `/subjects/${entry.slug}`,
        title: entry.name,
        eyebrow: `과정·공개 강연 ${matching.length}개`,
        detail: entry.subfields.slice(0, 3).join(" · "),
      }];
    });
    const universityItems = universities.flatMap((university) => {
      const matching = courses.filter(
        (course) => course.university === university.shortName,
      );
      if (!matching.length) return [];
      return [{
        href: `/universities/${getUniversitySlug(university.shortName)}`,
        title: university.name,
        eyebrow: university.source,
        detail: `${matching.length}개의 공식 공개강의`,
      }];
    });

    return { subjectItems, universityItems };
  }, [courses, universities]);

  const toggleSaved = async (id: string) => {
    if (!saveReady || pendingSaveRef.current.has(id)) return;
    pendingSaveRef.current.add(id);
    setPendingSaveIds(new Set(pendingSaveRef.current));
    const shouldSave = !savedIds.has(id);
    try {
      const result = await setCourseSaved(id, shouldSave);
      if (!result.ok) {
        setNotice("저장 상태를 반영하지 못했습니다. 다시 시도해주세요.");
        return;
      }
      if (result.synced) {
        setNotice(
          shouldSave
            ? "계정의 내 학습에 저장했습니다."
            : "계정의 저장 목록에서 제거했습니다.",
        );
        return;
      }
      setNotice(
        shouldSave
          ? "이 기기에 저장했습니다. 로그인하면 계정과 동기화합니다."
          : "이 기기의 저장 목록에서 제거했습니다.",
      );
    } catch {
      setNotice("저장 상태를 확인하지 못했습니다. 다시 시도해주세요.");
    } finally {
      pendingSaveRef.current.delete(id);
      setPendingSaveIds(new Set(pendingSaveRef.current));
    }
  };

  const inProgressByCourse = new Map(
    learningSnapshot.inProgress.map((item) => {
      // A retained progress snapshot can predate the current catalog's media or availability.
      const currentCourse = courses.find((course) => course.id === item.course.id);
      const currentLesson = currentCourse?.syllabus.find((lesson) => lesson.id === item.lessonId);
      const unavailableLesson = currentLesson?.availability === "temporarily-unavailable"
        ? currentLesson : undefined;
      const externalPlayback = currentLesson?.availability === "official-source" && currentLesson.playback.kind === "external";
      const projectedLesson = item.course.syllabus.find((lesson) => lesson.id === item.lessonId);
      const position = getPlayableResumePosition(currentLesson, projectedLesson, item.positionSeconds);
      const cue = mixedOutlineCue(currentCourse, currentLesson, {
        hasRequiredCompletion: item.completedCount !== 0, hasPosition: position !== null,
      });
      return [item.course.id, { item, unavailableLesson, externalPlayback, position, cue }] as const;
    }),
  );
  const inProgressCourseIds = new Set(inProgressByCourse.keys());
  const resumeContext: CourseEntryContext = {
    kind: "home",
    label: "이어 학습하기",
    href: "/",
  };
  const feedback = notice ? (
    <div className="toast" role="status">
      <Check weight="bold" aria-hidden="true" /> {notice}
    </div>
  ) : null;
  if (!courses.length) {
    return (
      <div className="home-experience" id="top">
        <DiscoveryTopShell
          active="home"
          viewer={viewer.user}
          onProfile={viewer.configured ? () => setAuthOpen(true) : undefined}
          surface="solid"
          searchActive={searchOpen}
          savedCount={savedIds.size}
        />
        <main id="main-content" className="discovery-main route-error-main">
          <CatalogConnectionNotice source={catalog.source} localPreview={catalog.localPreview} emptyHome={!courses.length} />
        </main>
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
        {feedback}
      </div>
    );
  }

  const publishedHome = catalog.source === "supabase" && courses.length > 0;
  return (
    <div className={spotlights.length ? "home-experience" : "home-experience discovery-experience"} id="top">
      <DiscoveryTopShell
        active="home"
        viewer={viewer.user}
        onProfile={viewer.configured ? () => setAuthOpen(true) : undefined}
        surface={spotlights.length ? "media" : "solid"}
        searchActive={searchOpen}
        savedCount={savedIds.size}
      />
      <main
        id="main-content"
        className={spotlights.length ? undefined : "discovery-main"}
        data-openbound-home={publishedHome ? "published" : undefined}
        data-openbound-deployment={publishedHome ? deploymentFingerprint ?? undefined : undefined}
      >
        <CatalogConnectionNotice source={catalog.source} localPreview={catalog.localPreview} />
        {spotlights.length ? <HomeSpotlight key={initialSpotlightId ?? "default"} courses={spotlights}
          initialCourseId={initialSpotlightId} savedIds={savedIds} saveReady={saveReady}
          pendingIds={pendingSaveIds} onToggleSaved={toggleSaved} /> :
          <header className="discovery-header"><h1>강의 둘러보기</h1></header>}

        <div className={spotlights.length ? "content-shell" : undefined} id="courses">
          {loadingProgress ? <p role="status">이어갈 강의를 확인하고 있습니다.</p> : null}
          {learningSnapshot.inProgress.length ? (
            <EditorialRail
              actionLabel="이어서 학습"
              actionLabelForCourse={(course) => {
                const resume = inProgressByCourse.get(course.id);
                if (resume?.unavailableLesson) return "과정 정보 보기";
                if (resume?.cue?.kind === "start") return resume.cue.label;
                return resume?.externalPlayback ? "공식 출처 안내 보기" : undefined;
              }}
              variant="continue"
              title="이어 학습하기"
              courses={learningSnapshot.inProgress.map((item) => item.course)}
              context={resumeContext}
              hrefForCourse={(course, context, placementId) => {
                const resume = inProgressByCourse.get(course.id);
                const returnContext = withCourseReturnAnchor(context, course.id, placementId);
                return resume?.unavailableLesson
                  ? buildCourseDetailHref(course.id, returnContext)
                  : buildLearningHref(course.id, resume?.item.lessonId ?? course.syllabus[0].id, returnContext);
              }}
              metaForCourse={(course) => {
                const resume = inProgressByCourse.get(course.id);
                if (resume?.unavailableLesson) return `현재 재생 불가 · ${resume.unavailableLesson.title}`;
                if (!resume) return course.courseCode;
                const progress = `${resume.item.progressPercent}% 완료 · ${resume.item.lessonTitle}`;
                if (resume.externalPlayback) return `공식 출처에서 재생 · ${progress}`;
                if (resume.cue?.kind === "start") return `${resume.cue.label} · ${progress}`;
                const context = resume.cue?.kind === "intro" ? `${resume.cue.label} · ${progress}` : progress;
                return resume.position !== null ? `${formatPlaybackPosition(resume.position)}부터 이어보기 · ${context}` : context;
              }}
              savedIds={savedIds}
              onToggleSaved={(course) => toggleSaved(course.id)}
              allHref="/my-learning?tab=in-progress"
            />
          ) : null}

          {savedIds.size ? (
            <div id="saved-courses">
              <EditorialRail
                title="내 학습에 저장한 강의"
                courses={courses.filter(
                  (course) =>
                    savedIds.has(course.id) &&
                    !inProgressCourseIds.has(course.id),
                )}
                context={{ kind: "home", label: "내 학습에 저장한 강의", href: "/" }}
                savedIds={savedIds}
                onToggleSaved={(course) => toggleSaved(course.id)}
                allHref="/my-learning?tab=saved"
              />
            </div>
          ) : null}

          <EditorialRail
            title="관심 분야에서 시작하기"
            description={viewer.user ? "학부 강의의 선수 지식과 연결된 분량을 비교해 보세요."
              : "학부 강의의 선수 지식과 연결된 분량을 비교해 보세요. 가입 없이 들을 수 있어요."}
            courses={homeCollections.undergraduateCourses}
            context={{ kind: "home", label: "관심 분야에서 시작하기", href: "/" }}
            savedIds={savedIds}
            onToggleSaved={(course) => toggleSaved(course.id)}
            allHref="/undergraduate"
          />

          <EditorialRail
            title="새 콘텐츠"
            description="새로 연결된 강의와 업데이트. 강의 제작 시기는 각 과정에서 확인할 수 있습니다."
            courses={homeCollections.newlyChangedCourses}
            context={{ kind: "home", label: "새 콘텐츠", href: "/" }}
            savedIds={savedIds}
            onToggleSaved={(course) => toggleSaved(course.id)}
            allHref="/new"
          />

          <EditorialRail
            title="대학원과정으로 깊이 들어가기"
            courses={homeCollections.graduateCourses}
            context={{ kind: "home", label: "대학원과정으로 깊이 들어가기", href: "/" }}
            savedIds={savedIds}
            onToggleSaved={(course) => toggleSaved(course.id)}
            allHref="/graduate"
          />

          {homeCollections.seminarCourses.length ? (
            <EditorialRail
              title="더 살펴볼 공개 강연"
              courses={homeCollections.seminarCourses}
              context={{ kind: "home", label: "더 살펴볼 공개 강연", href: "/" }}
              savedIds={savedIds}
              onToggleSaved={(course) => toggleSaved(course.id)}
              allHref="/seminars"
            />
          ) : null}

          <CatalogHubRail
            title="전공에서 시작하기"
            allHref="/subjects"
            items={directories.subjectItems}
          />

          <div id="universities">
            <CatalogHubRail
              title="대학과 공식 프로그램"
              allHref="/universities"
              items={directories.universityItems}
            />
          </div>

        </div>
      </main>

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

      {feedback}
    </div>
  );
}
