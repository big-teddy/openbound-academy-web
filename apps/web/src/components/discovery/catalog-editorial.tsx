"use client";

import Link from "next/link";
import Image from "next/image";
import {
  ArrowRight,
  BookmarkSimple,
  CaretLeft,
  CaretRight,
  Check,
  Play,
  ShieldCheck,
} from "@phosphor-icons/react";
import { useCallback, useEffect, useRef, useState } from "react";
import { CourseThumbnailImage } from "@/components/media/course-thumbnail-image";
import { CourseSaveButton } from "@/components/ui/course-save-button";
import { prefersReducedMotion } from "@/lib/motion-preferences";
import { getCollectionSections, orderUndergraduateChoices } from "@/data/catalog-collections";
import { getCourseTitle } from "@/data/course-localization";
import {
  type Course,
  type HomeCatalog,
  type Spotlight,
} from "@/data/catalog";
import {
  buildCourseDetailHref,
  courseReturnAnchorId,
  placementReturnAnchorId,
  prepareCourseEntryNavigation,
  type CourseEntryContext,
  withCourseReturnAnchor,
} from "@/data/course-entry-context";
import {
  RECENTLY_VERIFIED_COURSES_HREF,
  buildCatalogScopeHref,
  type CatalogQueryState,
  getAcademicStageLabel,
  getCatalogFormatLabel,
  getCourseCardMeta,
  getNormalizedLevelLabel,
  getSubjectEntryByName,
  getUniversitySlug,
  isAcademicEvent,
  matchesDirectoryStage,
  isCompleteCourse,
  subjectDirectory,
} from "@/data/catalog-navigation";
import { getCourseStudyFacts } from "@/data/course-study-facts";
import { hasStudyRecording } from "@/data/course-coverage";
import { canLeadHomeWithFullCourse } from "@/data/home-spotlight";

type BrowseLens = "recommended" | "subjects" | "universities" | "all";
type FeaturedCatalogCourse = Course & Partial<Pick<Spotlight, "eyebrow" | "headline" | "shortDescription">>;

function isStudyChoiceChannel(kind: CourseEntryContext["kind"]) {
  return kind === "undergraduate" || kind === "graduate" || kind === "seminars";
}



export function CatalogLocalNavigation({
  active,
  stage = "",
  activeHref,
  rootPath = stage ? `/${stage}` : "/browse",
}: {
  active: BrowseLens;
  stage?: CatalogQueryState["stage"];
  activeHref?: string;
  rootPath?: string;
}) {
  const stageQuery = stage ? `?stage=${stage}` : "";
  const items = [
    {
      id: "recommended",
      label: "추천",
      href: rootPath,
    },
    { id: "subjects", label: "전공", href: `/subjects${stageQuery}` },
    { id: "universities", label: "대학", href: `/universities${stageQuery}` },
    {
      id: "all",
      label: "전체 강의",
      href: `${rootPath}?view=all`,
    },
  ] as const;

  return (
    <nav className="catalog-local-navigation" aria-label="강의 둘러보기">
      {items.map((item) => (
        <Link
          className={active === item.id ? "is-active" : ""}
          aria-current={active === item.id ? "page" : undefined}
          href={active === item.id && activeHref ? activeHref : item.href}
          key={item.id}
        >
          {item.label}
        </Link>
      ))}
    </nav>
  );
}

function courseHref(
  course: Course,
  context: CourseEntryContext,
  placementId: string,
) {
  return buildCourseDetailHref(
    course.id,
    withCourseReturnAnchor(context, course.id, placementId),
  );
}

function useHorizontalRail() {
  const trackRef = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState({ canPrevious: false, canNext: false });

  const updatePosition = useCallback(() => {
    const track = trackRef.current;
    if (!track) return;
    const end = track.scrollWidth - track.clientWidth;
    const next = {
      canPrevious: track.scrollLeft > 4,
      canNext: end - track.scrollLeft > 4,
    };
    setPosition((current) => (
      current.canPrevious === next.canPrevious && current.canNext === next.canNext
        ? current
        : next
    ));
  }, []);

  useEffect(() => {
    const track = trackRef.current;
    if (!track) return;

    const frame = window.requestAnimationFrame(updatePosition);
    const observer = new ResizeObserver(updatePosition);
    observer.observe(track);
    track.addEventListener("scroll", updatePosition, { passive: true });

    return () => {
      window.cancelAnimationFrame(frame);
      observer.disconnect();
      track.removeEventListener("scroll", updatePosition);
    };
  }, [updatePosition]);

  const scroll = useCallback((direction: -1 | 1) => {
    const track = trackRef.current;
    if (!track) return;
    const reducedMotion = prefersReducedMotion();
    track.scrollBy({
      left: direction * Math.max(track.clientWidth * 0.82, 280),
      behavior: reducedMotion ? "auto" : "smooth",
    });
  }, []);

  return { trackRef, ...position, scroll };
}

function RailScrollButtons({
  label,
  canPrevious,
  canNext,
  onPrevious,
  onNext,
}: {
  label: string;
  canPrevious: boolean;
  canNext: boolean;
  onPrevious: () => void;
  onNext: () => void;
}) {
  if (!canPrevious && !canNext) return null;

  return (
    <div className="editorial-rail-controls" role="group" aria-label={`${label} 이동`}>
      <button type="button" aria-disabled={!canPrevious} onClick={canPrevious ? onPrevious : undefined} aria-label={`${label} 이전 항목`}>
        <CaretLeft weight="bold" aria-hidden="true" />
      </button>
      <button type="button" aria-disabled={!canNext} onClick={canNext ? onNext : undefined} aria-label={`${label} 다음 항목`}>
        <CaretRight weight="bold" aria-hidden="true" />
      </button>
    </div>
  );
}

function EditorialCourseTile({
  actionLabel,
  course,
  context,
  eager,
  hrefForCourse,
  meta,
  saved,
  onToggleSaved,
  placementId,
  restoreFocusToLink,
}: {
  actionLabel?: string;
  course: Course;
  context: CourseEntryContext;
  eager?: boolean;
  hrefForCourse?: (
    course: Course,
    context: CourseEntryContext,
    placementId: string,
  ) => string;
  meta?: string;
  saved: boolean;
  onToggleSaved: (course: Course) => void;
  placementId: string;
  restoreFocusToLink?: boolean;
}) {
  const href = hrefForCourse
    ? hrefForCourse(course, context, placementId)
    : courseHref(course, context, placementId);
  const contextId = `${courseReturnAnchorId(course.id, placementId)}-context`;
  const channel = isStudyChoiceChannel(context.kind);
  const study = channel || (context.kind === "home" && !restoreFocusToLink) ? getCourseStudyFacts(course) : null;
  const runtime = channel ? study?.videoRuntimeLabel ?? study?.durationLabel : study?.durationLabel;

  return (
    <article
      className="editorial-course-tile"
      id={courseReturnAnchorId(course.id, placementId)}
      tabIndex={-1}
      data-course-return-container
    >
      <Link
        className="editorial-course-art"
        data-course-return-focus
        href={href}
        onClick={(event) => prepareCourseEntryNavigation(href, event)}
        aria-label={`${getCourseTitle(course)} ${actionLabel ?? "자세히 보기"}`}
        aria-describedby={`${contextId}-identity ${contextId}-level ${contextId}`}
      >
        <span className="editorial-course-frame">
          <CourseThumbnailImage
            thumbnail={course.thumbnail}
            alt=""
            fill
            loading={eager ? "eager" : "lazy"}
            fetchPriority={eager ? "high" : "auto"}
            sizes="(max-width: 720px) 82vw, (max-width: 1180px) 42vw, 330px"
          />
        </span>
        <span className="editorial-course-copy">
          <strong>{getCourseTitle(course)}</strong>
          <span className="editorial-course-identity" id={`${contextId}-identity`}>{course.university} · {course.courseCode}</span>
          <span className="editorial-course-facts" id={`${contextId}-level`}>{getCatalogFormatLabel(course.catalogFormat)} · {getNormalizedLevelLabel(course.normalizedLevel)}</span>
        </span>
      </Link>
      <div className="editorial-course-footer">
        <span className="editorial-course-context" id={contextId}>
          {!channel ? <span>{course.instructors.join(" · ")}</span> : null}
          {study ? (
            <>
              <span className="course-study-coverage">{study.coverageLabel}{runtime ? ` · ${runtime}` : ""}</span>
              <span>{study.prerequisiteLabel}</span>
              {channel ? <span>{course.instructors.join(" · ")}</span> : <span>{study.audioLabel} · {study.captionsLabel}</span>}
              {meta ? <span>{meta}</span> : null}
            </>
          ) : <span>{meta ?? getCourseCardMeta(course)}</span>}
          <span className="editorial-source-credit">{course.thumbnail.kind === "youtube-original" ? `YouTube · ${course.thumbnail.attribution}` : course.source}</span>
        </span>
        <CourseSaveButton className="editorial-course-save" label={getCourseTitle(course)} saved={saved}
          onToggle={() => onToggleSaved(course)} />
      </div>
    </article>
  );
}

export function EditorialRail({
  actionLabel,
  actionLabelForCourse,
  title,
  description,
  courses,
  context,
  hrefForCourse,
  metaForCourse,
  savedIds,
  onToggleSaved,
  allHref,
  eagerCount = 0,
  variant = "standard",
}: {
  actionLabel?: string;
  actionLabelForCourse?: (course: Course) => string | undefined;
  title: string;
  description?: string;
  courses: Course[];
  context: CourseEntryContext;
  hrefForCourse?: (
    course: Course,
    context: CourseEntryContext,
    placementId: string,
  ) => string;
  metaForCourse?: (course: Course) => string;
  savedIds: Set<string>;
  onToggleSaved: (course: Course) => void;
  allHref?: string;
  eagerCount?: number;
  variant?: "standard" | "continue";
}) {
  const { trackRef, canPrevious, canNext, scroll } = useHorizontalRail();
  if (!courses.length) return null;
  const placementId = `rail-${context.kind}-${title}`;

  return (
    <section className={`editorial-course-rail${variant === "continue" ? " is-continue" : ""}`} aria-labelledby={`${context.kind}-${title.replaceAll(" ", "-")}`}>
      <div className="editorial-rail-heading">
        <div>
          <h2 id={`${context.kind}-${title.replaceAll(" ", "-")}`}>{title}</h2>
          {description ? <p>{description}</p> : null}
        </div>
        <div className="editorial-rail-actions">
          <RailScrollButtons
            label={title}
            canPrevious={canPrevious}
            canNext={canNext}
            onPrevious={() => scroll(-1)}
            onNext={() => scroll(1)}
          />
          {allHref ? (
            <Link href={allHref} aria-label={`${title} 전체 보기`}>
              전체 보기 <ArrowRight weight="bold" aria-hidden="true" />
            </Link>
          ) : null}
        </div>
      </div>
      <div
        className="editorial-rail-track"
        ref={trackRef}
        onFocus={(event) => {
          // Native Tab scrolling can leave a partially visible tile behind a snap point.
          if (!event.target.matches(":focus-visible")) return;
          const track = event.currentTarget;
          const tile = event.target.closest(".editorial-course-tile");
          if (!tile || tile.parentElement !== track) return;
          const bounds = track.getBoundingClientRect();
          const card = tile.getBoundingClientRect();
          if (card.left >= bounds.left && card.right <= bounds.right) return;
          const gutter = Number.parseFloat(getComputedStyle(track).paddingLeft) || 0;
          track.scrollBy({ left: card.left - bounds.left - gutter, behavior: "instant" });
        }}
      >
        {courses.map((course, index) => (
          <EditorialCourseTile
            actionLabel={actionLabelForCourse?.(course) ?? actionLabel}
            course={course}
            context={context}
            eager={index < eagerCount}
            hrefForCourse={hrefForCourse}
            meta={metaForCourse?.(course)}
            saved={savedIds.has(course.id)}
            onToggleSaved={onToggleSaved}
            placementId={placementId}
            restoreFocusToLink={variant === "continue"}
            key={course.id}
          />
        ))}
      </div>
    </section>
  );
}

function getFeatureBackdrop(course: FeaturedCatalogCourse) {
  return course.image.startsWith("/images/") ? course.image
    : course.thumbnail.kind === "editorial" && course.thumbnail.url.startsWith("/images/") ? course.thumbnail.url : null;
}

function FeaturedCourseCarousel({
  courses,
  context,
  headingLevel = 1,
  carouselLabel = "추천 공개강의",
  proofLabel = "대학이 직접 공개한 추천 강의",
  actionLabel = "강의 보기",
  savedIds,
  onToggleSaved,
}: {
  courses: FeaturedCatalogCourse[];
  context: CourseEntryContext;
  headingLevel?: 1 | 2;
  carouselLabel?: string;
  proofLabel?: string;
  actionLabel?: string;
  savedIds: Set<string>;
  onToggleSaved: (course: Course) => void;
}) {
  const [activeIndex, setActiveIndex] = useState(0);
  const placementId = `featured-${context.kind}`;
  const courseAnchors = courses.map(({ id }) => courseReturnAnchorId(id, placementId)).join(" ");
  useEffect(() => {
    // Match a specific slide from Back, Forward or a course-detail return link.
    // Scope this to the ordered IDs, not new course object identities.
    const anchors = courseAnchors.split(" ");
    const restoreSlide = () => {
      const hash = window.location.hash.slice(1);
      if (!hash) return;
      const index = anchors.indexOf(hash);
      if (index >= 0) setActiveIndex(index);
    };
    const frame = window.requestAnimationFrame(restoreSlide);
    window.addEventListener("popstate", restoreSlide);
    window.addEventListener("hashchange", restoreSlide);
    window.addEventListener("pageshow", restoreSlide);
    return () => {
      window.cancelAnimationFrame(frame);
      window.removeEventListener("popstate", restoreSlide);
      window.removeEventListener("hashchange", restoreSlide);
      window.removeEventListener("pageshow", restoreSlide);
    };
  }, [courseAnchors]);
  const displayedIndex = activeIndex < courses.length ? activeIndex : 0;
  const course = courses[displayedIndex];
  if (!course) return null;
  const channel = isStudyChoiceChannel(context.kind);
  // Wide local artwork may be a backdrop. A raw remote Course.image is not
  // permission to fetch an expired thumbnail or to crop the original slide.
  const backdrop = getFeatureBackdrop(course);
  const sourceFrame = !backdrop && course.thumbnail.kind !== "editorial";

  const activeAnchor = courseReturnAnchorId(course.id, placementId);
  const href = courseHref(course, context, placementId);
  const saved = savedIds.has(course.id);
  const showPrevious = () => setActiveIndex((displayedIndex - 1 + courses.length) % courses.length);
  const showNext = () => setActiveIndex((displayedIndex + 1) % courses.length);

  return (
    <section
      id={placementReturnAnchorId(placementId)}
      className="catalog-feature-carousel"
      aria-roledescription="carousel"
      aria-label={carouselLabel}
      tabIndex={-1}
      data-course-return-container
    >
      <div className="catalog-feature-stage" id={activeAnchor}>
        <div className="catalog-feature-visual">
          <div className="catalog-feature-media">
            {backdrop ? <div className="catalog-feature-backdrop-frame">
              <Image className="catalog-feature-backdrop" src={backdrop} alt="" fill loading="eager" fetchPriority="high"
                sizes="(max-width: 760px) 100vw, 1280px"
                style={{ objectPosition: backdrop === course.image ? course.imagePosition ?? "center" : "center" }} />
              <span className="catalog-feature-scrim" aria-hidden="true" />
            </div> : sourceFrame ? (
              <div className="catalog-feature-source">
                <CourseThumbnailImage thumbnail={course.thumbnail} alt="" fill loading="eager" fetchPriority="high"
                  sizes="(max-width: 760px) 90vw, 42vw" style={{ objectFit: "contain" }} />
              </div>
            ) : null}
          </div>
          <div className="catalog-feature-credits">
            {courses.map((item, index) => !getFeatureBackdrop(item) && item.thumbnail.kind !== "editorial" ? (
              <p key={item.id} aria-hidden={index !== displayedIndex} className={index === displayedIndex ? "is-active" : undefined}>
                {item.thumbnail.kind === "youtube-original" ? "YouTube · " : ""}{item.thumbnail.attribution}
              </p>
            ) : null)}
          </div>
        </div>
        <div className="catalog-feature-copy" aria-live="polite" aria-atomic="true">
          {courses.map((item, index) => {
            const active = index === displayedIndex;
            const headline = !channel && item.headline && item.headline !== item.title
              ? item.headline : getCourseTitle(item);
            const study = channel ? getCourseStudyFacts(item) : null;
            const runtime = study?.videoRuntimeLabel ?? study?.durationLabel;
            const Heading = headingLevel === 1 ? "h1" : "h2";
            // Size shared text tracks from the whole set, including wrapped Korean copy.
            // Inactive slides contribute no images, focus targets, or accessible text.
            return <div className="catalog-feature-slide-copy" aria-hidden={!active} key={item.id}>
              {!channel ? <p className="catalog-feature-proof"><ShieldCheck weight="fill" aria-hidden="true" /> {item.eyebrow ?? proofLabel}</p> : null}
              <Heading id={active ? "catalog-feature-title" : undefined}>{headline}</Heading>
              <p className="catalog-feature-meta">{item.source} · {getCatalogFormatLabel(item.catalogFormat)} · {getNormalizedLevelLabel(item.normalizedLevel)}</p>
              <p className="catalog-feature-description">{item.shortDescription ?? item.description}</p>
              {study ? (
                <div className="catalog-feature-fit">
                  <p>{study.prerequisiteLabel}</p>
                  <p>{study.coverageLabel}{runtime ? ` · ${runtime}` : ""}</p>
                </div>
              ) : null}
            </div>;
          })}
        </div>
        <div className="catalog-feature-actions">
          <Link
            href={href}
            data-course-return-focus
            onClick={(event) => prepareCourseEntryNavigation(href, event)}
          >
            {channel ? <ArrowRight aria-hidden="true" /> : <Play weight="fill" aria-hidden="true" />} {actionLabel}
          </Link>
          <button type="button" aria-pressed={saved} className={saved ? "is-saved" : ""} onClick={() => onToggleSaved(course)}>
            {saved ? <Check weight="bold" aria-hidden="true" /> : <BookmarkSimple aria-hidden="true" />}
            {saved ? "저장됨" : "저장"}
          </button>
        </div>
        {courses.length > 1 ? (
          <div className="catalog-feature-navigation">
            <button type="button" onClick={showPrevious} aria-label="이전 추천 강의"><CaretLeft weight="bold" /></button>
            <div className="catalog-feature-pagination" role="group" aria-label="추천 강의 선택">
              {courses.map((item, index) => (
                <button
                  type="button"
                  className={index === displayedIndex ? "is-active" : ""}
                  aria-label={`${index + 1}번 추천: ${getCourseTitle(item)}`}
                  aria-current={index === displayedIndex ? "true" : undefined}
                  onClick={() => setActiveIndex(index)}
                  key={item.id}
                />
              ))}
            </div>
            <button type="button" onClick={showNext} aria-label="다음 추천 강의"><CaretRight weight="bold" /></button>
          </div>
        ) : null}
      </div>
    </section>
  );
}

export function CatalogHubRail({
  title,
  description,
  allHref,
  items,
}: {
  title: string;
  description?: string;
  allHref: string;
  items: Array<{
    href: string;
    title: string;
    eyebrow: string;
    detail: string;
  }>;
}) {
  const { trackRef, canPrevious, canNext, scroll } = useHorizontalRail();
  if (!items.length) return null;

  return (
    <section className="editorial-course-rail editorial-hub-rail" aria-labelledby={`${title.replaceAll(" ", "-")}-heading`}>
      <div className="editorial-rail-heading">
        <div>
          <h2 id={`${title.replaceAll(" ", "-")}-heading`}>{title}</h2>
          {description ? <p>{description}</p> : null}
        </div>
        <div className="editorial-rail-actions">
          <RailScrollButtons
            label={title}
            canPrevious={canPrevious}
            canNext={canNext}
            onPrevious={() => scroll(-1)}
            onNext={() => scroll(1)}
          />
          <Link href={allHref} aria-label={`${title} 전체 보기`}>
            전체 보기 <ArrowRight weight="bold" aria-hidden="true" />
          </Link>
        </div>
      </div>
      <div className="editorial-hub-track" ref={trackRef}>
        {items.map((item) => (
          <Link className="editorial-hub-tile" href={item.href} key={item.href}>
            <span className="editorial-hub-copy">
              <strong>{item.title}</strong>
              <small>{item.eyebrow}</small>
              <span>{item.detail}</span>
            </span>
            <ArrowRight aria-hidden="true" />
          </Link>
        ))}
      </div>
    </section>
  );
}

export function CatalogEditorialLanding({
  catalog,
  savedIds,
  onToggleSaved,
}: {
  catalog: HomeCatalog;
  savedIds: Set<string>;
  onToggleSaved: (course: Course) => void;
}) {
  const ranked = catalog.courses.filter(hasStudyRecording).toSorted((a, b) => {
    const completeness = Number(isCompleteCourse(b)) - Number(isCompleteCourse(a));
    return completeness || b.lastVerified.localeCompare(a.lastVerified);
  });
  const featured: FeaturedCatalogCourse[] = ranked.filter(canLeadHomeWithFullCourse).slice(0, 4);
  // The legacy /browse link remains usable without showing the same course
  // in each row of a small catalog. Keep directory counts independent.
  const shown = new Set(featured.map((course) => course.id));
  function take(candidates: Course[], limit = 6) {
    const selected = candidates.filter((course) => !shown.has(course.id)).slice(0, limit);
    selected.forEach((course) => shown.add(course.id));
    return selected;
  }
  const undergraduate = take(orderUndergraduateChoices(ranked.filter((course) =>
    course.academicStage === "undergraduate" && course.normalizedLevel === "introductory" && !isAcademicEvent(course))));
  const graduate = take(ranked.filter((course) => course.academicStage === "graduate" && !isAcademicEvent(course)));
  const complete = take(ranked.filter(isCompleteCourse));
  const recent = take(ranked.toSorted((a, b) => b.lastVerified.localeCompare(a.lastVerified)));
  const context: CourseEntryContext = { kind: "courses", label: "강의 추천", href: "/browse" };
  const subjectItems = subjectDirectory.flatMap((entry) => {
    const courses = ranked.filter((course) => course.subject === entry.name);
    const representative = courses.find(isCompleteCourse) ?? courses[0];
    if (!representative) return [];
    return [{
      href: buildCatalogScopeHref(`/subjects/${entry.slug}`, { view: "all" }),
      title: entry.name,
      eyebrow: `${courses.length}개의 검증된 콘텐츠`,
      detail: entry.subfields.slice(0, 3).join(" · "),
    }];
  });
  const universityItems = catalog.universities.flatMap((university) => {
    const courses = ranked.filter((course) => course.university === university.shortName);
    const representative = courses.find(isCompleteCourse) ?? courses[0];
    if (!representative) return [];
    return [{
      href: `/universities/${getUniversitySlug(university.shortName)}`,
      title: university.name,
      eyebrow: university.source,
      detail: `${courses.length}개의 공식 공개 콘텐츠`,
    }];
  });

  return (
    <main id="main-content" className="catalog-editorial-main">
      <h1 className="sr-only">강의 둘러보기</h1>
      <CatalogLocalNavigation active="recommended" />
      <CatalogHubRail
        title="주제로 강의 찾기"
        description="관심 주제를 선택한 다음, 난이도와 전편 연결 여부로 좁힐 수 있습니다."
        allHref="/subjects"
        items={subjectItems}
      />
      {featured.length ? <FeaturedCourseCarousel courses={featured} context={context} headingLevel={2} savedIds={savedIds} onToggleSaved={onToggleSaved} /> : null}
      <EditorialRail
        title="원본 편성이 완결된 강의"
        description="공식 출처에서 전체 강의 편성이 공개된 과정을 우선했습니다. Openbound 학습 가능 범위는 카드에 따로 표시합니다."
        courses={complete}
        context={context}
        savedIds={savedIds}
        onToggleSaved={onToggleSaved}
        allHref="/browse?view=all&completeness=complete"
      />
      <EditorialRail
        title="최근 공식 채널에서 확인했어요"
        description="업데이트와 출처 상태를 최근에 다시 확인한 강의입니다."
        courses={recent}
        context={context}
        savedIds={savedIds}
        onToggleSaved={onToggleSaved}
        allHref={RECENTLY_VERIFIED_COURSES_HREF}
      />
      <EditorialRail
        title="학부 기초 과정"
        description="전공의 기본 개념과 도구를 대학 강의 순서로 배웁니다."
        courses={undergraduate}
        context={context}
        savedIds={savedIds}
        onToggleSaved={onToggleSaved}
        allHref="/undergraduate?level=introductory"
      />
      <EditorialRail
        title="대학원 강의"
        description="대학원 과정의 주제와 선수 요건을 비교해 보세요."
        courses={graduate}
        context={context}
        savedIds={savedIds}
        onToggleSaved={onToggleSaved}
        allHref="/graduate"
      />
      <CatalogHubRail
        title="대학의 공식 프로그램"
        description="학교 이름보다 공식 공개교육 프로그램과 강의 구성을 함께 봅니다."
        allHref="/universities"
        items={universityItems}
      />
    </main>
  );
}



function CatalogLensEmptyState({
  title,
  description,
  directoryHref,
  recommendationHref,
  eventsHref,
}: {
  title: string;
  description: string;
  directoryHref: string;
  recommendationHref: string;
  eventsHref?: string | null;
}) {
  return (
    <section className="catalog-empty-state">
      <ShieldCheck weight="duotone" aria-hidden="true" />
      <h2>{title}</h2>
      <p>{eventsHref ? "정규 강의는 아직 없지만, 같은 범위의 공식 세미나·특강은 볼 수 있습니다." : description}</p>
      <div className="catalog-empty-actions">
        {eventsHref ? <Link href={eventsHref}>같은 범위의 세미나·특강 보기</Link> : null}
        <Link className={eventsHref ? "is-secondary" : undefined} href={directoryHref}>다른 항목 살펴보기</Link>
        <Link className="is-secondary" href={recommendationHref}>{recommendationHref === "/search" ? "검색으로 돌아가기" : "추천으로 돌아가기"}</Link>
      </div>
    </section>
  );
}

function CollectionFeaturedCourse({ course, context, savedIds, onToggleSaved, compact = false }: {
  course: Course;
  context: CourseEntryContext;
  savedIds: Set<string>;
  onToggleSaved: (course: Course) => void;
  compact?: boolean;
}) {
  const placementId = "featured-collection";
  const href = courseHref(course, context, placementId);
  const study = getCourseStudyFacts(course);
  return (
    <section
      className={`editorial-start-course${compact ? " is-university-compact" : ""}`}
      aria-labelledby="editorial-start-heading"
      id={courseReturnAnchorId(course.id, placementId)}
      tabIndex={-1}
      data-course-return-container
    >
      <Link
        className="editorial-start-art"
        href={href}
        aria-label={`${getCourseTitle(course)} 자세히 보기`}
        onClick={(event) => prepareCourseEntryNavigation(event.currentTarget.href, event)}
      >
        <CourseThumbnailImage thumbnail={course.thumbnail} alt="" fill loading="eager" fetchPriority="high" compactFallback={compact}
          sizes={compact ? "(max-width: 760px) 95vw, (max-width: 980px) 42vw, 24vw" : "(max-width: 700px) 100vw, 50vw"} />
      </Link>
      <div>
        <p>{course.source} · {getCatalogFormatLabel(course.catalogFormat)}</p>
        <h2 id="editorial-start-heading">{getCourseTitle(course)}</h2>
        <span>{getAcademicStageLabel(course.academicStage)} · {getNormalizedLevelLabel(course.normalizedLevel)} · {getCourseCardMeta(course)}</span>
        <p className="collection-start-facts">{study.prerequisiteLabel}{study.videoRuntimeLabel ? ` · ${study.videoRuntimeLabel}` : ""}</p>
        <p>{course.description}</p>
        <div className="catalog-feature-actions is-on-light">
          <Link href={href} data-course-return-focus onClick={(event) => prepareCourseEntryNavigation(event.currentTarget.href, event)}>
            <ArrowRight aria-hidden="true" /> {isAcademicEvent(course) ? "프로그램 살펴보기" : "과정 살펴보기"}
          </Link>
          <button type="button" className={savedIds.has(course.id) ? "is-saved" : ""} onClick={() => onToggleSaved(course)} aria-label={`${getCourseTitle(course)} ${savedIds.has(course.id) ? "저장 취소" : "저장"}`} aria-pressed={savedIds.has(course.id)}>
            {savedIds.has(course.id) ? <Check weight="bold" aria-hidden="true" /> : <BookmarkSimple aria-hidden="true" />}
            {savedIds.has(course.id) ? "저장됨" : "저장"}
          </button>
        </div>
      </div>
    </section>
  );
}

export function SubjectEditorialLanding({
  catalog,
  subject,
  stage = "",
  savedIds,
  onToggleSaved,
}: {
  catalog: HomeCatalog;
  subject: string;
  stage?: CatalogQueryState["stage"];
  savedIds: Set<string>;
  onToggleSaved: (course: Course) => void;
}) {
  const entry = getSubjectEntryByName(subject);
  const scoped = catalog.courses.filter((course) => course.subject === subject && (!stage || course.academicStage === stage));
  const courses = scoped.filter((course) => matchesDirectoryStage(course, stage))
    .toSorted((a, b) => Number(isCompleteCourse(b)) - Number(isCompleteCourse(a)) || getCourseTitle(a).localeCompare(getCourseTitle(b), "ko"));
  const featured = stage === "undergraduate" ? orderUndergraduateChoices(courses)[0]
    : courses.find((course) => course.normalizedLevel === "introductory") ?? courses[0];
  const basePath = entry ? `/subjects/${entry.slug}` : "/subjects";
  const path = buildCatalogScopeHref(basePath, { stage });
  const directoryPath = buildCatalogScopeHref("/subjects", { stage });
  const recommendationPath = stage ? `/${stage}` : "/search";
  const stageLabel = stage ? getAcademicStageLabel(stage) : "";
  const context: CourseEntryContext = {
    kind: "subject",
    label: stageLabel ? `${subject} · ${stageLabel}` : subject,
    href: path,
  };
  const sections = getCollectionSections(courses, "subject", featured?.id);
  const eventsHref = stage && scoped.some(isAcademicEvent)
    ? buildCatalogScopeHref("/seminars", { view: "all", subject, stage })
    : null;

  return (
    <main id="main-content" className="catalog-editorial-main is-lens">
      <header className="editorial-lens-header">
        <p><Link href={recommendationPath}>{stageLabel || "검색"}</Link> / <Link href={directoryPath}>전공</Link></p>
        <div className="collection-heading-row">
          <h1>{subject}</h1>
          {courses.length ? <Link href={buildCatalogScopeHref(basePath, { stage, view: "all" })}>이 주제의 강의 좁혀보기 <ArrowRight aria-hidden="true" /></Link> : null}
        </div>
        {entry ? <span>{entry.description}</span> : null}
        <small>{stageLabel ? `${stageLabel} · ` : ""}{courses.length}{stage ? "개 강의" : "개 과정·강연"}</small>
      </header>
      {eventsHref && courses.length > 0 ? (
        <nav className="university-scope-links" aria-label="이 주제에서 찾기">
          <ul><li><Link href={eventsHref}>이 주제의 세미나·특강 <ArrowRight size={14} aria-hidden="true" /></Link></li></ul>
        </nav>
      ) : null}
      {featured ? (
        <CollectionFeaturedCourse course={featured} context={context} savedIds={savedIds} onToggleSaved={onToggleSaved} />
      ) : null}
      {courses.length ? (
        sections.map((section) => <EditorialRail key={section.id} title={section.title} courses={section.courses} context={context} savedIds={savedIds} onToggleSaved={onToggleSaved} />)
      ) : (
        <CatalogLensEmptyState
          title={`${stageLabel || "현재 범위"}에서 확인된 ${subject} 강의가 아직 없습니다`}
          description="학사 단계와 공식 출처가 함께 확인된 과정만 표시합니다. 다른 전공을 선택하거나 추천 화면에서 범위를 넓혀 보세요."
          eventsHref={eventsHref}
          directoryHref={directoryPath}
          recommendationHref={recommendationPath}
        />
      )}
    </main>
  );
}

function UniversityCourseAlternatives({ courses, context }: { courses: Course[]; context: CourseEntryContext }) {
  const placement = "university-first-look";
  return (
    <section className="university-course-alternatives" aria-labelledby="university-other-courses">
      <h2 id="university-other-courses">다른 과정</h2>
      <ul>
        {courses.map((course) => {
          const href = courseHref(course, context, placement);
          return (
            <li key={course.id} id={courseReturnAnchorId(course.id, placement)} data-course-return-container tabIndex={-1}>
              <Link href={href} data-course-return-focus onClick={(event) => prepareCourseEntryNavigation(href, event)}>
                <span className="university-alternate-frame">
                  <CourseThumbnailImage thumbnail={course.thumbnail} fill alt="" compactFallback sizes="108px" />
                </span>
                <span className="university-alternate-copy">
                  <strong>{getCourseTitle(course)}</strong>
                  <small>{getAcademicStageLabel(course.academicStage)} · {course.subject}</small>
                </span>
                <CaretRight aria-hidden="true" />
              </Link>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

export function UniversityEditorialLanding({
  catalog,
  universityName,
  stage = "",
  savedIds,
  onToggleSaved,
}: {
  catalog: HomeCatalog;
  universityName: string;
  stage?: CatalogQueryState["stage"];
  savedIds: Set<string>;
  onToggleSaved: (course: Course) => void;
}) {
  const university = catalog.universities.find((item) => item.shortName === universityName);
  const scoped = catalog.courses.filter((course) => course.university === universityName && (!stage || course.academicStage === stage));
  const courses = scoped.filter((course) => matchesDirectoryStage(course, stage))
    .toSorted((a, b) => Number(isCompleteCourse(b)) - Number(isCompleteCourse(a)) || b.lastVerified.localeCompare(a.lastVerified));
  const featured = stage === "undergraduate" ? orderUndergraduateChoices(courses)[0] : courses[0];
  const alternatives = featured
    ? courses.filter((course) => course.id !== featured.id && !isAcademicEvent(course)).slice(0, 2) : [];
  const hasAlternatives = alternatives.length > 0;
  const basePath = university ? `/universities/${getUniversitySlug(university.shortName)}` : "/universities";
  const path = buildCatalogScopeHref(basePath, { stage });
  const directoryPath = buildCatalogScopeHref("/universities", { stage });
  const recommendationPath = stage ? `/${stage}` : "/search";
  const stageLabel = stage ? getAcademicStageLabel(stage) : "";
  const context: CourseEntryContext = {
    kind: "university",
    label: stageLabel ? `${universityName} · ${stageLabel}` : universityName,
    href: path,
  };
  const subjects = Array.from(new Set(courses.map((course) => course.subject)));
  const eventsHref = scoped.some(isAcademicEvent)
    ? buildCatalogScopeHref("/seminars", { university: universityName, stage, view: "all" })
    : null;
  const previewedAlternatives = new Set(alternatives.map(({ id }) => id));
  const sections = getCollectionSections(
    courses.filter(({ id }) => !previewedAlternatives.has(id)),
    "university",
    featured?.id,
  );
  const listedSources = stage ? [...new Set(courses.map((course) => course.source))].join(" · ") : university?.source;
  const countLabel = `${courses.length}${stage ? "개 강의" : "개 과정·강연"}`;

  return (
    <main id="main-content" className={`catalog-editorial-main is-lens${hasAlternatives ? " has-university-alternatives" : ""}`}>
      <header className="editorial-lens-header">
        <p><Link href={recommendationPath}>{stageLabel || "검색"}</Link> / <Link href={directoryPath}>대학</Link></p>
        <div className="collection-heading-row">
          <h1>{university?.name ?? universityName}</h1>
          {courses.length > 1 ? <Link href={buildCatalogScopeHref(basePath, { stage, view: "all" })}>전체 {courses.length}개 보기 <ArrowRight aria-hidden="true" /></Link> : null}
        </div>
        {hasAlternatives ? (
          <div className="university-collection-identity">
            {listedSources ? <span>{listedSources}</span> : null}
            <span>{stageLabel ? `${stageLabel} · ` : ""}{countLabel}</span>
          </div>
        ) : <>
          {listedSources ? <span>{listedSources}</span> : null}
          <small>{stageLabel ? `${stageLabel} · ` : ""}{countLabel}</small>
        </>}
      </header>
      {subjects.length > 1 || (eventsHref && courses.length > 0) ? (
        <nav className="university-scope-links" aria-label="이 대학에서 찾기">
          {subjects.length > 1 ? <span>주제별</span> : null}
          <ul>
            {subjects.length > 1 ? subjects.map((subject) => (
              <li key={subject}><Link href={buildCatalogScopeHref(basePath, { stage, subject, view: "all" })}>{subject}</Link></li>
            )) : null}
            {eventsHref ? <li><Link href={eventsHref}>세미나·특강 <ArrowRight size={14} aria-hidden="true" /></Link></li> : null}
          </ul>
        </nav>
      ) : null}
      {featured && hasAlternatives ? (
        <div className="university-program-preview has-alternatives">
          <CollectionFeaturedCourse course={featured} context={context} savedIds={savedIds} onToggleSaved={onToggleSaved} compact />
          <UniversityCourseAlternatives courses={alternatives} context={context} />
        </div>
      ) : featured ? (
        <CollectionFeaturedCourse course={featured} context={context} savedIds={savedIds} onToggleSaved={onToggleSaved} />
      ) : null}
      {courses.length ? (
        sections.map((section) => <EditorialRail key={section.id} title={section.title} courses={section.courses} context={context} savedIds={savedIds} onToggleSaved={onToggleSaved} />)
      ) : (
        <CatalogLensEmptyState
          title={`${stageLabel || "현재 범위"}에서 확인된 ${university?.name ?? universityName} 강의가 아직 없습니다`}
          description="학사 단계와 공식 출처가 함께 확인된 콘텐츠만 표시합니다. 다른 대학을 선택하거나 추천 화면에서 범위를 넓혀 보세요."
          eventsHref={eventsHref}
          directoryHref={directoryPath}
          recommendationHref={recommendationPath}
        />
      )}
    </main>
  );
}
