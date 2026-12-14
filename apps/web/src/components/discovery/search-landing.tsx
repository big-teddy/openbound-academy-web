"use client";

import Link from "next/link";
import {
  ArrowRight,
  ClockCounterClockwise,
} from "@phosphor-icons/react";
import { useRef, useSyncExternalStore } from "react";
import { CourseSearchField } from "@/components/discovery/course-search-field";
import { DiscoveryShell, type DiscoveryViewer } from "@/components/discovery/discovery-shell";
import type { HomeCatalog } from "@/data/catalog";
import { ALL_COURSES_HREF, getUniversitySlug, subjectDirectory } from "@/data/catalog-navigation";
import {
  clearRecentCourseSearches,
  readRecentCourseSearches,
  rememberRecentCourseSearch,
  subscribeRecentCourseSearches,
} from "@/lib/recent-course-searches";

const EMPTY_RECENT_SEARCHES: string[] = [];

export function SearchLanding({
  catalog,
  viewer,
}: {
  catalog: HomeCatalog;
  viewer: DiscoveryViewer;
}) {
  const recentSearches = useSyncExternalStore(
    subscribeRecentCourseSearches,
    readRecentCourseSearches,
    () => EMPTY_RECENT_SEARCHES,
  );

  const subjects = subjectDirectory.filter((subject) =>
    catalog.courses.some((course) => course.subject === subject.name),
  );

  const searchField = useRef<HTMLInputElement>(null);
  const clearRecentSearches = () => {
    clearRecentCourseSearches();
    searchField.current?.focus();
  };

  return (
    <DiscoveryShell viewer={viewer} catalog={catalog} active="search">
      <main id="main-content" className="search-destination-main">
        <h1 className="sr-only">검색</h1>
        <CourseSearchField fieldRef={searchField} />

        {recentSearches.length ? (
          <section className="search-recent-queries" aria-labelledby="search-recents-title">
            <header>
              <h2 id="search-recents-title">최근 검색</h2>
              <button type="button" aria-label="최근 검색어 모두 지우기" onClick={clearRecentSearches}>모두 지우기</button>
            </header>
            <div>
              {recentSearches.map((term) => (
                <Link href={`/search?q=${encodeURIComponent(term)}`} onClick={() => rememberRecentCourseSearch(term)} key={term}>
                  <ClockCounterClockwise aria-hidden="true" />
                  <span>{term}</span>
                </Link>
              ))}
            </div>
          </section>
        ) : <p className="search-empty-history-note">검색 기록은 이 기기에만 보관됩니다.</p>}

        <section className="search-taxonomy" aria-labelledby="search-subjects-title">
          <header>
            <h2 id="search-subjects-title">전공으로 찾기</h2>
            <Link href="/subjects">전공 전체 보기 <ArrowRight aria-hidden="true" /></Link>
          </header>
          <div className="search-taxonomy-grid">
            {subjects.map((subject) => (
              <Link href={`/subjects/${subject.slug}`} key={subject.slug}>
                <span><strong>{subject.name}</strong><small>{subject.subfields.slice(0, 3).join(" · ")}</small></span>
                <ArrowRight aria-hidden="true" />
              </Link>
            ))}
          </div>
        </section>
        <section className="search-taxonomy search-universities" aria-labelledby="search-universities-title">
          <header>
            <h2 id="search-universities-title">대학으로 찾기</h2>
            <Link href="/universities">대학 전체 보기 <ArrowRight aria-hidden="true" /></Link>
          </header>
          <div className="search-taxonomy-grid">
            {catalog.universities.slice(0, 6).map((university) => (
              <Link href={`/universities/${getUniversitySlug(university.shortName)}`} key={university.shortName}>
                <span><strong>{university.shortName}</strong><small>{university.source}</small></span>
                <ArrowRight aria-hidden="true" />
              </Link>
            ))}
          </div>
        </section>
        <nav className="search-directory-links" aria-label="더 둘러보기">
          <Link href="/new">새 콘텐츠</Link>
          <Link href={ALL_COURSES_HREF}>전체 강의 <ArrowRight aria-hidden="true" /></Link>
        </nav>
      </main>
    </DiscoveryShell>
  );
}
