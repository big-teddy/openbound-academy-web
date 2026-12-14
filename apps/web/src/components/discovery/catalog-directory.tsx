"use client";

import Link from "next/link";
import { ArrowRight, MagnifyingGlass } from "@phosphor-icons/react";
import {
  DiscoveryShell,
  type DiscoveryViewer,
} from "@/components/discovery/discovery-shell";
import type { HomeCatalog } from "@/data/catalog";
import {
  type CatalogQueryState,
  buildCatalogScopeHref,
  getAcademicStageLabel,
  getUniversitySlug,
  isAcademicEvent,
  matchesDirectoryStage,
  subjectDirectory,
} from "@/data/catalog-navigation";

export function CatalogDirectory({
  mode,
  catalog,
  viewer,
  stage = "",
}: {
  mode: "subjects" | "universities";
  catalog: HomeCatalog;
  viewer: DiscoveryViewer;
  stage?: CatalogQueryState["stage"];
}) {
  const isSubjects = mode === "subjects";
  const courses = stage ? catalog.courses.filter((course) => matchesDirectoryStage(course, stage)) : catalog.courses;
  const countUnit = stage ? "개 강의" : "개 과정·강연";
  const subjectsInScope = new Set(courses.map((course) => course.subject));
  const subjectEntries = subjectDirectory.filter((entry) =>
    catalog.subjects.includes(entry.name) && subjectsInScope.has(entry.name),
  );
  const hasOtherStageEntries = stage !== "" && catalog.courses.some(
    (course) => !matchesDirectoryStage(course, stage) && (isSubjects
      ? catalog.subjects.includes(course.subject) && subjectDirectory.some((entry) => entry.name === course.subject)
      : catalog.universities.some((university) => university.shortName === course.university)),
  );
  const universities = catalog.universities.filter((university) =>
    courses.some((course) => course.university === university.shortName),
  );
  const stageQuery = stage ? `?stage=${stage}` : "";
  const recommendationHref = stage ? `/${stage}` : "/search";
  const stageLabel = stage ? getAcademicStageLabel(stage) : "";
  const eventsHref = stage && catalog.courses.some((course) => course.academicStage === stage && isAcademicEvent(course))
    ? buildCatalogScopeHref("/seminars", { view: "all", stage }) : null;
  const entries = isSubjects ? subjectEntries : universities;

  return (
    <DiscoveryShell viewer={viewer} catalog={catalog} active={stage || "search"}>
      <main id="main-content" className="catalog-editorial-main directory-editorial-main">
        <header className="editorial-directory-header">
          <nav className="directory-location" aria-label="현재 위치"><Link href={recommendationHref}>{stageLabel || "검색"}</Link><span aria-hidden="true">/</span><span aria-current="page">{isSubjects ? "전공" : "대학"}</span></nav>
          <h1>{isSubjects ? "전공별 강의" : "대학별 강의"}</h1>
          <span>
            {isSubjects
              ? "대학별 학과 구분과 관계없이 같은 주제의 강의를 모았습니다."
              : stageLabel
                ? `${stageLabel} 강의를 직접 공개한 대학과 공식 교육 프로그램만 정리했습니다.`
                : "대학과 대학원이 직접 운영하는 공개교육 프로그램만 정리했습니다."}
          </span>
        </header>

        <div className="editorial-directory-summary">
          <span>{stageLabel ? `${stageLabel} · ` : ""}{entries.length}개 {isSubjects ? "분야" : "대학"}</span>
          <nav className="editorial-directory-scope" aria-label="다른 강의 범위">
            <Link href={`${isSubjects ? "/universities" : "/subjects"}${stageQuery}`}>
              {isSubjects ? "대학별로 찾기" : "전공별로 찾기"} <ArrowRight aria-hidden="true" />
            </Link>
            {entries.length && hasOtherStageEntries ? (
              <Link href={isSubjects ? "/subjects" : "/universities"}>전체 단계의 {isSubjects ? "전공" : "대학"} 보기 <ArrowRight aria-hidden="true" /></Link>
            ) : null}
            {entries.length && eventsHref ? (
              <Link href={eventsHref}>{stageLabel} 세미나·특강 보기 <ArrowRight aria-hidden="true" /></Link>
            ) : null}
          </nav>
        </div>

        {entries.length ? (
          <section className="editorial-directory-list" aria-label={isSubjects ? "강의 분야 목록" : "대학 목록"}>
          {isSubjects ? subjectEntries.map((entry) => {
            const subjectCourses = courses.filter((course) => course.subject === entry.name);
            const universityCount = new Set(subjectCourses.map((course) => course.university)).size;
            return (
              <Link className="editorial-directory-row" href={`/subjects/${entry.slug}${stageQuery}`} key={entry.slug}>
                <div className="editorial-directory-copy">
                  <h2>{entry.name}</h2>
                  <p>{entry.description}</p>
                  <span>{subjectCourses.length}{countUnit} · {universityCount}개 대학</span>
                </div>
                <ArrowRight aria-hidden="true" />
              </Link>
            );
          }) : universities.map((university) => {
            const universityCourses = courses.filter((course) => course.university === university.shortName);
            const subjectCount = new Set(universityCourses.map((course) => course.subject)).size;
            return (
              <Link className="editorial-directory-row is-university" href={`/universities/${getUniversitySlug(university.shortName)}${stageQuery}`} key={university.shortName}>
                <div className="editorial-directory-copy">
                  <h2>{university.name}</h2>
                  <p>{stage ? [...new Set(universityCourses.map((course) => course.source))].join(" · ") : university.source}</p>
                  <span>{universityCourses.length}{countUnit} · {subjectCount}개 분야</span>
                </div>
                <ArrowRight aria-hidden="true" />
              </Link>
            );
          })}
          </section>
        ) : (
          <section className="catalog-empty-state directory-empty-state" aria-labelledby="directory-empty-title">
            <MagnifyingGlass aria-hidden="true" />
            <h2 id="directory-empty-title">
              {stageLabel ? `${stageLabel}에서 확인된 ${isSubjects ? "강의 분야가" : "대학이"} 아직 없습니다` : "검증된 공개 콘텐츠를 정리하고 있습니다"}
            </h2>
            <p>
              {eventsHref
                ? "이 단계에 공개된 세미나와 특강은 별도 목록에서 볼 수 있습니다."
                : hasOtherStageEntries ? "전체 단계에서 다른 강의를 찾을 수 있습니다."
                : "현재 표시할 강의가 없습니다. 강의 검색에서 다른 내용을 찾아보세요."}
            </p>
            <div className="catalog-empty-actions">
              {eventsHref ? <Link href={eventsHref}>{stageLabel} 세미나·특강 보기</Link> : null}
              {hasOtherStageEntries ? (
                <Link className={eventsHref ? "is-secondary" : undefined} href={isSubjects ? "/subjects" : "/universities"}>전체 단계 보기</Link>
              ) : null}
              <Link className="is-secondary" href="/search">강의 검색</Link>
            </div>
          </section>
        )}
      </main>
    </DiscoveryShell>
  );
}
