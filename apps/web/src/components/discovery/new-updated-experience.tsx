"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type MouseEvent } from "react";
import { ArrowRight } from "@phosphor-icons/react";
import { DiscoveryShell, type DiscoveryViewer } from "@/components/discovery/discovery-shell";
import { CourseThumbnailImage } from "@/components/media/course-thumbnail-image";
import { CourseSaveButton } from "@/components/ui/course-save-button";
import { useCourseReturnFocus } from "@/components/navigation/use-course-return-focus";
import type { HomeCatalog } from "@/data/catalog";
import { getCourseTitle } from "@/data/course-localization";
import { getCatalogFormatLabel, getCourseCardEditionLabel, isAcademicEvent } from "@/data/catalog-navigation";
import { getCourseStudyFacts } from "@/data/course-study-facts";
import {
  getNewContentDates, getNewContentEntries, getVisibleNewContentScopes, groupNewContentByMonth, isNewCourseEntry,
  getNewContentEventLabel, getNewContentEventMonth, getNewContentActionLabel, getNewContentCollectionTitle,
  matchesNewContentScope, type NewContentEntry, type NewUpdatedScope,
} from "@/data/new-content";
import {
  buildCatalogChangeHref, courseReturnAnchorId, isSameTabCourseNavigation, prepareCourseEntryNavigation,
  withCourseReturnAnchor, type CourseEntryContext,
} from "@/data/course-entry-context";
import { useSavedCourses } from "@/lib/learning/use-saved-courses";

export type { NewUpdatedScope } from "@/data/new-content";

function NewContentCard({ entry, context, featured = false, saved, saveReady, pending, onSave }: {
  entry: NewContentEntry;
  context: CourseEntryContext;
  featured?: boolean;
  saved: boolean;
  saveReady: boolean;
  pending: boolean;
  onSave: (courseId: string) => void;
}) {
  const { course, event } = entry;
  const thumbnail = course.thumbnail;
  const placement = `new-${event.id}`;
  const anchor = courseReturnAnchorId(course.id, placement);
  const href = buildCatalogChangeHref(course.id, event, withCourseReturnAnchor(context, course.id, placement));
  const wholeCourse = isNewCourseEntry(event);
  const courseTitle = getCourseTitle(course);
  const title = wholeCourse ? courseTitle : event.title;
  const action = wholeCourse && isAcademicEvent(course) ? "프로그램 살펴보기" : getNewContentActionLabel(event);
  const eventLabel = getNewContentEventLabel(event);
  const study = wholeCourse || event.eventType === "new_edition" ? getCourseStudyFacts(course) : null;
  // For a changed lesson name its parent; never present the length of a whole
  // program as the runtime of the one new lesson.
  const metadata = [!wholeCourse && title !== courseTitle ? courseTitle : null, getCourseCardEditionLabel(course),
    study?.coverageLabel].filter(Boolean).join(" · ");
  const facts = <p className="new-content-facts" id={`${anchor}-meta`}>
    {metadata ? <span>{metadata}</span> : null}{" "}
    {study?.videoRuntimeLabel ? <span className="new-content-runtime">{study.videoRuntimeLabel}</span> : null}
    <span>{getNewContentDates(event)}</span>
  </p>;
  const image = <CourseThumbnailImage thumbnail={thumbnail} alt="" fill loading={featured ? "eager" : "lazy"} fetchPriority={featured ? "high" : "auto"} sizes={featured ? "(max-width: 800px) 90vw, 52vw" : "(max-width: 680px) 90vw, (max-width: 1050px) 43vw, 29vw"} />;
  const attribution = thumbnail.kind === "youtube-original" ? `YouTube · ${thumbnail.attribution}` : course.source;
  const saveButton = <CourseSaveButton className="new-content-save" label={courseTitle}
    saved={saved} disabled={!saveReady} pending={pending} onToggle={() => onSave(course.id)} />;

  if (!featured) {
    return (
      <article className={`new-content-card is-poster${thumbnail.kind !== "editorial" ? " has-source-art" : ""}`} id={anchor} tabIndex={-1} data-course-return-container>
        <Link className="new-content-poster" href={href} data-course-return-focus aria-label={`${title} ${action}`} aria-describedby={`${anchor}-meta`} onClick={(activation) => prepareCourseEntryNavigation(href, activation)}>
          <span className="new-content-image">{image}</span>
          <div className="new-content-copy">
            <p className="new-content-event">{eventLabel}</p>
            <h3>{title}</h3>
            <p className="new-content-source">{course.university} · {course.courseCode} · {getCatalogFormatLabel(course.catalogFormat)}</p>
            {facts}
            {!wholeCourse ? <p className="new-content-change">{event.learnerImpact || event.summary}</p> : null}
          </div>
        </Link>
        <div className="new-content-card-footer">
          <span className="new-content-attribution">{attribution}</span>
          {saveButton}
        </div>
      </article>
    );
  }

  const eventMonth = getNewContentEventMonth(event.occurredAt);
  return (
    <article className={`new-content-card is-featured${thumbnail.kind !== "editorial" ? " has-source-art" : ""}`} id={anchor} tabIndex={-1} data-course-return-container>
      <span className="new-content-image">{image}</span>
      {thumbnail.kind === "editorial" ? <span className="new-content-scrim" aria-hidden="true" /> : null}
      <div className="new-content-copy">
        <p className="new-content-event">{eventLabel}{eventMonth ? <> · <time dateTime={eventMonth.key}>{eventMonth.label}</time></> : null}</p>
        <h2>{title}</h2>
        <p className="new-content-source">{course.university} · {course.courseCode} · {getCatalogFormatLabel(course.catalogFormat)}</p>
        <div className="new-content-study-summary">
          {facts}
          {study ? <p className="new-content-prerequisite">{study.prerequisiteLabel}</p> : null}
        </div>
        <p className="new-content-description">{wholeCourse ? course.learningOutcomes[0] || course.description : event.learnerImpact || event.summary}</p>
        <div className="new-content-actions">
          <Link className="new-content-cta" href={href} data-course-return-focus aria-label={`${title} ${action}`} aria-describedby={`${anchor}-meta`} onClick={(activation) => prepareCourseEntryNavigation(href, activation)}>
            <span>{action}</span><ArrowRight aria-hidden="true" weight="bold" />
          </Link>
          {saveButton}
        </div>
        <p className="new-content-attribution">{attribution}</p>
      </div>
    </article>
  );
}

export function NewUpdatedExperience({ catalog, viewer, scope }: { catalog: HomeCatalog; viewer: DiscoveryViewer; scope: NewUpdatedScope }) {
  useCourseReturnFocus();
  const { savedIds, ready, setCourseSaved } = useSavedCourses(viewer.user?.id ?? null);
  const [notice, setNotice] = useState("");
  const [pendingIds, setPendingIds] = useState<Set<string>>(new Set());
  const pendingRef = useRef(new Set<string>());
  const pageTitle = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (!notice) return;
    const timeout = window.setTimeout(() => setNotice(""), 6000);
    return () => window.clearTimeout(timeout);
  }, [notice]);
  const entries = getNewContentEntries(catalog);
  const visibleScopes = getVisibleNewContentScopes(entries, scope);
  const visibleEntries = entries.filter(({ event }) => matchesNewContentScope(event, scope));
  const [featured, ...remaining] = visibleEntries;
  const monthGroups = groupNewContentByMonth(remaining);
  const context: CourseEntryContext = { kind: "new", label: "새 콘텐츠", href: scope === "all" ? "/new" : `/new?scope=${scope}` };

  function focusTitleOnScopeReturn(event: MouseEvent<HTMLAnchorElement>) {
    if (isSameTabCourseNavigation(event)) pageTitle.current?.focus({ preventScroll: true });
  }

  async function toggleSaved(id: string) {
    if (pendingRef.current.has(id)) return;
    pendingRef.current.add(id);
    setPendingIds(new Set(pendingRef.current));
    const shouldSave = !savedIds.has(id);
    try {
      const result = await setCourseSaved(id, shouldSave);
      setNotice(!result.ok ? "저장하지 못했습니다. 다시 시도해주세요." : !shouldSave ? "저장 목록에서 제거했습니다." : result.synced ? "내 학습에 저장했습니다." : "이 기기의 내 학습에 저장했습니다.");
    } catch {
      setNotice("저장 상태를 확인하지 못했습니다. 다시 시도해주세요.");
    } finally {
      pendingRef.current.delete(id);
      setPendingIds(new Set(pendingRef.current));
    }
  }

  const card = (entry: NewContentEntry, isFeatured = false) => (
    <NewContentCard key={entry.event.id} entry={entry} context={context} featured={isFeatured} saved={savedIds.has(entry.course.id)} saveReady={ready} pending={pendingIds.has(entry.course.id)} onSave={toggleSaved} />
  );

  return (
    <DiscoveryShell viewer={viewer} catalog={catalog} active="new">
      <main id="main-content" className="new-updated-main">
        <header className="new-updated-header">
          <div className="new-updated-title-row">
            <h1 ref={pageTitle} tabIndex={-1}>새 콘텐츠</h1>
            <Link className="new-updated-library-link" href="/my-learning?tab=saved">
              저장한 강의 <ArrowRight aria-hidden="true" />
            </Link>
          </div>
          <p>새로 등록한 과정과 새 회차를 모았습니다. 등록일은 강의 촬영일과 다를 수 있습니다.</p>
          {visibleScopes.length ? <nav className="new-updated-scopes" aria-label="새 콘텐츠 종류">
            {visibleScopes.map((item) => <Link key={item.value} href={item.value === "all" ? "/new" : `/new?scope=${item.value}`} className={scope === item.value ? "is-active" : ""} aria-current={scope === item.value ? "page" : undefined}
              onClick={item.value === "all" && scope !== "all" && !getVisibleNewContentScopes(entries, "all").length ? focusTitleOnScopeReturn : undefined}>{item.label}</Link>)}
          </nav> : null}
          {monthGroups.length > 1 ? <nav className="release-index" aria-label="월별 콘텐츠 바로가기"><details><summary>월별 목록으로 이동</summary><ul>{monthGroups.map(group => <li key={group.key}><a href={`#new-content-${group.key}`}>{group.label}</a></li>)}</ul></details></nav> : null}
        </header>
        {featured ? <>
          <section className="new-content-feature" aria-label="새로 만나는 대표 콘텐츠">{card(featured, true)}</section>
          {monthGroups.map((group) => <section key={group.key} className="new-content-collection" aria-labelledby={`new-content-${group.key}`}>
            <header className="new-content-month-heading">
              <h2 tabIndex={-1} id={`new-content-${group.key}`}><time dateTime={group.key}>{group.label}</time></h2>
              <span>{getNewContentCollectionTitle(group.entries)} · {group.entries.length}개</span>
            </header>
            <div className="new-content-grid">{group.entries.map((entry) => card(entry))}</div>
          </section>)}
          <details className="new-content-context"><summary>어떤 날짜를 기준으로 하나요?</summary>
            <p>새로 등록한 강의는 Openbound 등록일, 원본의 새 강의·회차·판은 원본 공개일, 수정 사항은 반영일로 표시합니다.</p>
          </details>
        </> : <section className="new-updated-empty">
          <h2>{scope === "sessions" ? "새 회차가 도착하면 여기서 만나보세요" : scope === "updates" ? "새 에디션과 업데이트를 기다리고 있어요" : "새로운 강의를 준비하고 있습니다"}</h2>
          <p>{scope === "all" ? "지금 공개된 강의는 검색에서 만나볼 수 있습니다." : "그동안 새로 추가된 다른 강의들을 살펴보세요."}</p>
          <Link href={scope === "all" ? "/search" : "/new"} onClick={scope === "all" ? undefined : focusTitleOnScopeReturn}>
            {scope === "all" ? "강의 찾아보기" : "새 콘텐츠 둘러보기"}<ArrowRight aria-hidden="true" />
          </Link>
        </section>}
        <p className={`new-content-notice${notice ? " is-visible" : ""}`} role="status">{notice}</p>
      </main>
    </DiscoveryShell>
  );
}
