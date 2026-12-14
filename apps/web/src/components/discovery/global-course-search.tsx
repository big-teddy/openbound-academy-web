"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowRight,
  Buildings,
  CaretRight,
  ClockCounterClockwise,
  GraduationCap,
  MagnifyingGlass,
  PresentationChart,
  StackSimple,
  Student,
  X,
} from "@phosphor-icons/react";
import { type KeyboardEvent, type MouseEvent, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { useAccessibleDialog } from "@/components/ui/use-accessible-dialog";
import {
  clearRecentCourseSearches,
  COURSE_SEARCH_QUERY_LIMIT,
  readRecentCourseSearches,
  rememberRecentCourseSearch,
  subscribeRecentCourseSearches,
} from "@/lib/recent-course-searches";
import type { HomeCatalog } from "@/data/catalog";
import { getNewContentEntries } from "@/data/new-content";
import { getCourseTitle } from "@/data/course-localization";
import { CourseThumbnailImage } from "@/components/media/course-thumbnail-image";
import {
  ALL_COURSES_HREF,
  getAcademicStageLabel,
  getCatalogFormatLabel,
  getNormalizedLevelLabel,
  getSubjectEntryByName,
  getUniversitySlug,
  isAcademicEvent,
  normalizeSearchValue,
  scoreCourseForQuery,
  universityMatchesQuery,
} from "@/data/catalog-navigation";
import { getCourseStudyFacts } from "@/data/course-study-facts";
import {
  buildCourseDetailHref,
  isSameTabCourseNavigation,
  type CourseEntryContext,
  withCourseReturnAnchor,
} from "@/data/course-entry-context";

const QUICK_SEARCH_RESULT = "a[data-quick-search-result][href]";
const EMPTY_HISTORY: string[] = [];

export function GlobalCourseSearch({
  open,
  onClose,
  catalog,
}: {
  open: boolean;
  onClose: () => void;
  catalog: HomeCatalog;
}) {
  const router = useRouter();
  const inputRef = useRef<HTMLInputElement>(null);
  const focusedResultRef = useRef<HTMLElement | null>(null);
  const suppressRestoreFocusRef = useRef(false);
  const [query, setQuery] = useState("");
  const recentSearches = useSyncExternalStore(subscribeRecentCourseSearches, readRecentCourseSearches, () => EMPTY_HISTORY);

  const closeSearch = useCallback(() => {
    setQuery("");
    onClose();
  }, [onClose]);
  const closeForNavigation = useCallback(() => {
    suppressRestoreFocusRef.current = true;
    closeSearch();
  }, [closeSearch]);
  const shouldRestoreFocus = useCallback(() => !suppressRestoreFocusRef.current, []);

  const { backdropRef, dialogRef } = useAccessibleDialog({
    open,
    onClose: closeSearch,
    initialFocusRef: inputRef,
    shouldRestoreFocus,
  });

  useLayoutEffect(() => {
    if (open) suppressRestoreFocusRef.current = false;
  }, [open]);

  useEffect(() => {
    if (!open) return;
    // History can keep this component mounted or restore the old document.
    // In either case let the returning page own focus.
    const closeOnRestore = (event: PageTransitionEvent) => {
      if (event.persisted) closeForNavigation();
    };
    window.addEventListener("popstate", closeForNavigation);
    window.addEventListener("pageshow", closeOnRestore);
    return () => {
      window.removeEventListener("popstate", closeForNavigation);
      window.removeEventListener("pageshow", closeOnRestore);
    };
  }, [closeForNavigation, open]);

  useLayoutEffect(() => {
    if (!open) {
      focusedResultRef.current = null;
      return;
    }
    if (focusedResultRef.current?.isConnected !== false) return;
    focusedResultRef.current = null;
    // A catalog refresh can remove a focused link. Recover only if focus was
    // lost, not when the learner has already moved to another control.
    if (document.activeElement === document.body) {
      inputRef.current?.focus({ preventScroll: true });
    }
  }, [catalog, open, query]);

  const normalizedQuery = normalizeSearchValue(query);
  const learningResults = useMemo(() => {
    if (!normalizedQuery) return [];
    return catalog.courses
      .filter((course) => scoreCourseForQuery(course, query) > 0)
      .toSorted((a, b) => scoreCourseForQuery(b, query) - scoreCourseForQuery(a, query));
  }, [catalog.courses, normalizedQuery, query]);
  const courseResults = learningResults.filter(
    (course) => !isAcademicEvent(course),
  ).slice(0, 4);
  const seminarResults = learningResults.filter(
    isAcademicEvent,
  ).slice(0, 3);

  const subjectResults = useMemo(() => {
    if (!normalizedQuery) return [];
    return catalog.subjects.flatMap((subject) => {
      if (subject === "전체") return [];
      const entry = getSubjectEntryByName(subject);
      if (!entry || !normalizeSearchValue(`${subject} ${entry.subfields.join(" ")}`).includes(normalizedQuery)) {
        return [];
      }
      return [{ ...entry, courseCount: catalog.courses.filter((course) => course.subject === subject).length }];
    }).slice(0, 2);
  }, [catalog.courses, catalog.subjects, normalizedQuery]);

  const universityResults = useMemo(() => {
    if (!normalizedQuery) return [];
    return catalog.universities.filter((university) =>
      universityMatchesQuery(university, normalizedQuery),
    ).slice(0, 2);
  }, [catalog.universities, normalizedQuery]);

  const instructorResults = useMemo(() => {
    if (!normalizedQuery) return [];
    const matches = new Map<string, { name: string; courseCount: number }>();
    catalog.courses.forEach((course) => {
      course.instructors.forEach((name) => {
        if (!normalizeSearchValue(name).includes(normalizedQuery)) return;
        const key = normalizeSearchValue(name);
        const existing = matches.get(key);
        matches.set(key, {
          name,
          courseCount: (existing?.courseCount ?? 0) + 1,
        });
      });
    });
    return Array.from(matches.values()).slice(0, 3);
  }, [catalog.courses, normalizedQuery]);

  const browseEntries = useMemo(() => {
    const undergraduateCount = catalog.courses.filter(
      (course) => course.academicStage === "undergraduate" && !isAcademicEvent(course),
    ).length;
    const graduateCount = catalog.courses.filter(
      (course) => course.academicStage === "graduate" && !isAcademicEvent(course),
    ).length;
    const seminarCount = catalog.courses.filter(
      isAcademicEvent,
    ).length;

    return [
      {
        href: "/undergraduate",
        label: "학부 강의",
        meta: `${undergraduateCount}개 강의`,
        icon: Student,
        visible: undergraduateCount > 0,
      },
      {
        href: "/graduate",
        label: "대학원 강의",
        meta: `${graduateCount}개 강의`,
        icon: GraduationCap,
        visible: graduateCount > 0,
      },
      {
        href: "/subjects",
        label: "전공별",
        meta: `${catalog.subjects.filter((subject) => subject !== "전체").length}개 전공`,
        icon: StackSimple,
        visible: true,
      },
      {
        href: "/universities",
        label: "대학별",
        meta: `${catalog.universities.length}개 대학`,
        icon: Buildings,
        visible: true,
      },
      {
        href: "/seminars",
        label: "세미나·특강",
        meta: `${seminarCount}개 콘텐츠`,
        icon: PresentationChart,
        visible: true,
      },
      {
        href: "/new",
        label: "새로 추가됨",
        meta: `${getNewContentEntries(catalog).length}개 새 소식`,
        icon: ClockCounterClockwise,
        visible: true,
      },
    ].filter((entry) => entry.visible);
  }, [catalog]);

  if (!open) return null;

  const returnPath = query.trim()
    ? `/search?q=${encodeURIComponent(query.trim())}`
    : catalog.courses.length ? ALL_COURSES_HREF : "/search";
  const courseContext: CourseEntryContext = {
    kind: query.trim() ? "search" : "courses",
    label: query.trim() || "전체 강의",
    href: returnPath,
  };
  const resultCount =
    courseResults.length + seminarResults.length +
    instructorResults.length +
    subjectResults.length +
    universityResults.length;
  const hasResults = resultCount > 0;

  const subjectShortcuts = catalog.subjects.flatMap((subject) => {
    if (subject === "전체") return [];
    const entry = getSubjectEntryByName(subject);
    if (!entry) return [];
    return [{
      ...entry,
      courseCount: catalog.courses.filter((course) => course.subject === subject).length,
    }];
  });

  const rememberSearch = (value: string) => {
    rememberRecentCourseSearch(value);
  };

  const clearRecentSearches = () => {
    clearRecentCourseSearches();
    inputRef.current?.focus();
  };

  const closeForDestination = (href: string) => {
    const current = new URL(window.location.href);
    const destination = new URL(href, current);
    // Repeating the current search can refresh in place. Keep the opener as
    // the focus destination in that case, including equivalent query encoding.
    if (destination.origin === current.origin && destination.pathname === current.pathname &&
        destination.searchParams.toString() === current.searchParams.toString() && destination.hash === current.hash) {
      closeSearch();
    } else {
      closeForNavigation();
    }
  };

  const submitSearch = () => {
    rememberSearch(query);
    closeForDestination(returnPath);
    router.push(returnPath);
  };

  const closeForLink = (event: MouseEvent<HTMLAnchorElement>) => {
    if (isSameTabCourseNavigation(event)) closeForDestination(event.currentTarget.href);
  };

  const moveResultFocus = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey ||
        event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
    const input = inputRef.current;
    if (!input) return;

    // Navigate the actual visible links in reading order. Their native Enter
    // behavior and accessible names stay intact; no result index is saved.
    const results = Array.from(event.currentTarget.querySelectorAll<HTMLAnchorElement>(QUICK_SEARCH_RESULT));
    if (!results.length) return;
    const index = results.findIndex((link) => link === event.target);
    const fromInput = event.target === input;
    if (!fromInput && index < 0) return;
    const forward = event.key === "ArrowDown";
    event.preventDefault();
    const next = fromInput
      ? forward ? results[0] : results.at(-1)
      : forward ? results[index + 1] : results[index - 1] ?? input;
    next?.focus();
  };

  const catalogMessage = catalog.source === "unavailable"
    ? "강의 목록을 불러올 수 없습니다. 검색 화면에서 다시 시도해 주세요."
    : catalog.courses.length === 0 ? "현재 검색할 수 있는 공개 강의가 없습니다." : null;
  const showKeyboardHint = Boolean(normalizedQuery && hasResults && !catalogMessage);

  return (
    <div
      ref={backdropRef}
      className="search-backdrop"
      role="presentation"
      data-openbound-dialog="true"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) closeSearch();
      }}
    >
      <section
        ref={dialogRef}
        className="search-dialog global-course-search"
        data-catalog-empty={catalogMessage ? "true" : undefined}
        role="dialog"
        aria-modal="true"
        aria-labelledby="global-search-heading"
        onKeyDown={moveResultFocus}
        onFocusCapture={(event) => {
          focusedResultRef.current = event.target.matches(QUICK_SEARCH_RESULT) ? event.target : null;
        }}
      >
        <div className="search-dialog-head">
          <div>
            <p className="section-kicker">대학 공식 출처만 검색합니다</p>
            <h2 id="global-search-heading">무엇을 배우고 싶으세요?</h2>
          </div>
          <button type="button" onClick={closeSearch} aria-label="검색 닫기">
            <X weight="bold" />
          </button>
        </div>

        <form
          className="search-field"
          role="search"
          onSubmit={(event) => {
            event.preventDefault();
            submitSearch();
          }}
        >
          <MagnifyingGlass weight="bold" />
          <input
            id="global-course-search-query"
            ref={inputRef}
            type="search"
            spellCheck={false}
            autoCapitalize="none"
            enterKeyHint="search"
            maxLength={COURSE_SEARCH_QUERY_LIMIT}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key !== "Enter") return;
              if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
              event.preventDefault();
              submitSearch();
            }}
            placeholder="강의, 세미나, 전공, 대학, 교수자 또는 과목 코드"
            aria-label="공식 학습 콘텐츠 통합 검색"
            aria-describedby={catalogMessage ? "global-search-catalog-status" : showKeyboardHint ? "global-search-keyboard-hint" : undefined}
          />
          {query ? (
            <button type="button" onClick={() => {
              setQuery("");
              inputRef.current?.focus();
            }} aria-label="검색어 지우기">
              <X weight="bold" />
            </button>
          ) : null}
        </form>

        {showKeyboardHint ? (
          <span id="global-search-keyboard-hint" className="sr-only">
            위아래 방향키로 결과에 이동하고 Enter로 엽니다. 검색창에서 Enter를 누르면 전체 결과가 열립니다.
          </span>
        ) : null}

        <div className="search-results grouped-search-results">
          {!catalogMessage && (
            <div className="quick-find-summary">
              <span role="status" aria-live="polite">{normalizedQuery ? `빠른 결과 ${resultCount}개` : ""}</span>
              {showKeyboardHint ? <span className="quick-find-keys" aria-hidden="true"><kbd>↑↓</kbd> 결과 이동 <kbd>Enter</kbd> 선택</span> : null}
            </div>
          )}
          {catalogMessage ? (
            <p id="global-search-catalog-status" className="empty-state" role="status">{catalogMessage}</p>
          ) : !normalizedQuery ? (
            <div className="search-discovery-start">
              {recentSearches.length ? (
                <section className="recent-searches" aria-labelledby="recent-searches-heading">
                  <header>
                    <h3 id="recent-searches-heading">최근 검색</h3>
                    <button type="button" aria-label="최근 검색어 모두 지우기" onClick={clearRecentSearches}>모두 지우기</button>
                  </header>
                  <div className="recent-search-list">
                    {recentSearches.map((term) => (
                      <button type="button" onClick={() => {
                        setQuery(term);
                        window.requestAnimationFrame(() => inputRef.current?.focus());
                      }} key={term}>
                        <ClockCounterClockwise weight="regular" />
                        <span>{term}</span>
                        <CaretRight weight="bold" />
                      </button>
                    ))}
                  </div>
                </section>
              ) : <p className="quick-empty-history-note">검색 기록은 이 기기에만 보관됩니다.</p>}

              <section className="search-browse-paths" aria-labelledby="search-browse-paths-heading">
                <header>
                  <h3 id="search-browse-paths-heading">어떻게 찾고 싶으세요?</h3>
                </header>
                <div>
                  {browseEntries.map((entry) => {
                    const Icon = entry.icon;
                    return (
                      <Link href={entry.href} onClick={closeForLink} key={entry.href}>
                        <Icon weight="duotone" />
                        <span>
                          <strong>{entry.label}</strong>
                          <small>{entry.meta}</small>
                        </span>
                        <CaretRight weight="bold" />
                      </Link>
                    );
                  })}
                </div>
              </section>

              <section className="search-subject-shortcuts" aria-labelledby="subject-shortcuts-heading">
                <header>
                  <h3 id="subject-shortcuts-heading">전공으로 둘러보기</h3>
                  <Link href="/subjects" onClick={closeForLink}>
                    전체 전공 <ArrowRight weight="bold" />
                  </Link>
                </header>
                <div>
                  {subjectShortcuts.map((subject) => (
                    <Link
                      href={`/subjects/${subject.slug}`}
                      onClick={closeForLink}
                      key={subject.slug}
                    >
                      <StackSimple weight="duotone" />
                      <span>
                        <strong>{subject.name}</strong>
                        <small>{subject.courseCount ? `${subject.courseCount}개 강의` : "분류 중"}</small>
                      </span>
                      <CaretRight weight="bold" />
                    </Link>
                  ))}
                </div>
              </section>
            </div>
          ) : hasResults ? (
            <>
              {courseResults.length ? (
                <section aria-labelledby="search-courses-heading">
                  <h3 id="search-courses-heading">강의</h3>
                  {courseResults.map((course, index) => {
                    const facts = getCourseStudyFacts(course);
                    return (
                    <Link
                      className="search-result"
                      data-quick-search-result="true"
                      aria-describedby="search-courses-heading"
                      href={buildCourseDetailHref(
                        course.id,
                        withCourseReturnAnchor(courseContext, course.id, "results"),
                      )}
                      onClick={(event) => {
                        rememberSearch(query);
                        closeForLink(event);
                      }}
                      key={course.id}
                    >
                      <span className="result-art">
                        <CourseThumbnailImage
                          thumbnail={course.thumbnail}
                          alt=""
                          compactFallback
                          fill
                          loading={index === 0 ? "eager" : "lazy"}
                          fetchPriority={index === 0 ? "high" : "auto"}
                          sizes="96px"
                        />
                      </span>
                      <span className="quick-result-copy">
                        <span className="quick-result-summary">
                          <strong>{getCourseTitle(course)}</strong>
                          <small>{course.university} · {course.courseCode} · {getCatalogFormatLabel(course.catalogFormat)} · {getAcademicStageLabel(course.academicStage)} · {getNormalizedLevelLabel(course.normalizedLevel)}</small>
                        </span>
                        <span className="quick-result-facts">
                          <small className="course-study-coverage">{facts.coverageLabel}</small>
                          <small>{facts.prerequisiteLabel}</small>
                          <small>{facts.audioLabel} · {facts.captionsLabel}</small>
                        </span>
                      </span>
                      <CaretRight weight="bold" />
                    </Link>
                    );
                  })}
                </section>
              ) : null}

              {seminarResults.length ? (
                <section aria-labelledby="search-seminars-heading">
                  <h3 id="search-seminars-heading">세미나와 특별강연</h3>
                  {seminarResults.map((course) => {
                    const facts = getCourseStudyFacts(course);
                    return (
                    <Link
                      className="search-result"
                      data-quick-search-result="true"
                      aria-describedby="search-seminars-heading"
                      href={buildCourseDetailHref(
                        course.id,
                        withCourseReturnAnchor(courseContext, course.id, "results"),
                      )}
                      onClick={(event) => {
                        rememberSearch(query);
                        closeForLink(event);
                      }}
                      key={course.id}
                    >
                      <span className="result-art">
                        <CourseThumbnailImage
                          thumbnail={course.thumbnail}
                          alt=""
                          compactFallback
                          fill
                          loading="lazy"
                          sizes="96px"
                        />
                      </span>
                      <span className="quick-result-copy">
                        <span className="quick-result-summary">
                          <strong>{getCourseTitle(course)}</strong>
                          <small>{course.university} · {course.instructors.join(" · ") || course.source}</small>
                        </span>
                        <span className="quick-result-facts">
                          <small className="course-study-coverage">{facts.coverageLabel}{facts.durationLabel ? ` · ${facts.durationLabel}` : ""}</small>
                          <small>{facts.prerequisiteLabel}</small>
                          <small>{facts.audioLabel} · {facts.captionsLabel}</small>
                        </span>
                      </span>
                      <CaretRight weight="bold" />
                    </Link>
                    );
                  })}
                </section>
              ) : null}

              {instructorResults.length ? (
                <section className="search-entity-results" aria-labelledby="search-instructors-heading">
                  <h3 id="search-instructors-heading">교수자</h3>
                  {instructorResults.map((instructor) => (
                    <Link
                      href={`/search?q=${encodeURIComponent(instructor.name)}`}
                      data-quick-search-result="true"
                      onClick={(event) => {
                        rememberSearch(instructor.name);
                        closeForLink(event);
                      }}
                      key={instructor.name}
                    >
                      <GraduationCap weight="duotone" />
                      <span>
                        <small>교수자 · {instructor.courseCount}개 강의</small>
                        <strong>{instructor.name}</strong>
                      </span>
                      <CaretRight weight="bold" />
                    </Link>
                  ))}
                </section>
              ) : null}

              {subjectResults.length ? (
                <section className="search-entity-results" aria-labelledby="search-subject-results-heading">
                  <h3 id="search-subject-results-heading">전공</h3>
                  {subjectResults.map((subject) => (
                    <Link href={`/subjects/${subject.slug}`} data-quick-search-result="true" onClick={closeForLink} key={subject.slug}>
                      <StackSimple weight="duotone" />
                      <span><small>전공 · {subject.courseCount}개 강의</small><strong>{subject.name}</strong></span>
                      <CaretRight weight="bold" />
                    </Link>
                  ))}
                </section>
              ) : null}

              {universityResults.length ? (
                <section className="search-entity-results" aria-labelledby="search-university-results-heading">
                  <h3 id="search-university-results-heading">대학</h3>
                  {universityResults.map((university) => (
                    <Link href={`/universities/${getUniversitySlug(university.shortName)}`} data-quick-search-result="true" onClick={closeForLink} key={university.shortName}>
                      <Buildings weight="duotone" />
                      <span><small>대학 · 공식 프로그램</small><strong>{university.name}</strong></span>
                      <CaretRight weight="bold" />
                    </Link>
                  ))}
                </section>
              ) : null}

            </>
          ) : (
            <p className="empty-state">일치하는 결과가 없습니다. 강의명 일부나 과목 번호로 다시 검색해 보세요.</p>
          )}
        </div>

        <button className="search-view-all" type="button" onClick={submitSearch}>
          {catalogMessage ? "검색 화면에서 다시 확인" : query.trim() ? "전체 검색 결과 보기" : "전체 강의 보기"}
          <ArrowRight weight="bold" />
        </button>
      </section>
    </div>
  );
}
