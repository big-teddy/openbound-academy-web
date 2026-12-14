"use client";

import Link from "next/link";
import Image from "next/image";
import { ArrowRight, CaretLeft, CaretRight, Check, Plus, ShieldCheck } from "@phosphor-icons/react";
import { useId, useState } from "react";
import { CourseThumbnailImage } from "@/components/media/course-thumbnail-image";
import type { Spotlight } from "@/data/catalog";
import { getCourseTitle } from "@/data/course-localization";
import { placementReturnAnchorId, prepareCourseEntryNavigation } from "@/data/course-entry-context";
import { getCourseStudyFacts } from "@/data/course-study-facts";
import { getHomeSpotlightHref, getHomeSpotlightIndex } from "@/data/home-spotlight";

/**
 * Editorial recommendations keep the established full-bleed artwork. A
 * course without that artwork uses its intact source frame on the same stage.
 */
export function HomeSpotlight({ courses, initialCourseId, savedIds, saveReady, pendingIds, onToggleSaved }: {
  courses: Spotlight[];
  initialCourseId?: string;
  savedIds: Set<string>;
  saveReady: boolean;
  pendingIds: Set<string>;
  onToggleSaved: (id: string) => void;
}) {
  const spotlightId = useId();
  const [selectedId, setSelectedId] = useState(initialCourseId);
  const currentIndex = getHomeSpotlightIndex(courses, selectedId);
  const initialIndex = getHomeSpotlightIndex(courses, initialCourseId);
  if (!courses.length) return null;

  const move = (direction: -1 | 1) => {
    setSelectedId(courses[(currentIndex + direction + courses.length) % courses.length].id);
  };

  return (
    <section className="spotlight" aria-roledescription="carousel" aria-label="추천 공개강의"
      id={placementReturnAnchorId("featured-home")} tabIndex={-1} data-course-return-container>
      <div className="spotlight-stage" aria-live="polite" aria-atomic="false">
        {courses.map((course, index) => {
          const title = getCourseTitle(course);
          const headline = course.headline === course.title ? title : course.headline;
          const active = index === currentIndex;
          const saved = savedIds.has(course.id);
          const href = getHomeSpotlightHref(course.id);
          const study = getCourseStudyFacts(course);
          const studyFactsId = `${spotlightId}-study-${index}`;
          const hasEditorialArt = course.image.startsWith("/images/");
          const eager = index === initialIndex;
          return (
            <div className={`spotlight-slide${active ? " is-active" : ""}${hasEditorialArt ? "" : " is-source-frame"}`} key={course.id}
              role="group" data-openbound-featured-course={active ? course.id : undefined}
              data-openbound-revision={active ? course.catalogBinding?.courseRevisionId : undefined}
              aria-roledescription="slide" aria-label={`${index + 1} / ${courses.length}: ${title}`}
              aria-hidden={!active} inert={!active}>
              {hasEditorialArt ? <>
                <Image src={course.image} alt="" fill className="spotlight-image"
                  loading={eager ? "eager" : "lazy"} fetchPriority={eager ? "high" : "auto"}
                  sizes="100vw" style={{ objectPosition: course.imagePosition }} />
                <div className="spotlight-vignette" aria-hidden="true" />
              </> : <div className="spotlight-source-frame" aria-hidden="true">
                <CourseThumbnailImage thumbnail={course.thumbnail} fill
                  loading={eager ? "eager" : "lazy"} fetchPriority={eager ? "high" : "auto"}
                  sizes="(max-width: 760px) 64vw, 42vw" style={{ objectFit: "contain" }} />
              </div>}
              <div className="spotlight-copy">
                {course.eyebrow ? <p className="eyebrow">{course.eyebrow}</p> : null}
                <div className="spotlight-story">
                  <h1>{headline}</h1>
                  <p className="spotlight-metadata">
                    <span>{course.university}</span><span aria-hidden="true">·</span>
                    <span>{course.courseCode}</span><span aria-hidden="true">·</span>
                    <span>{course.level}</span>
                    <span className="verified-label"><ShieldCheck weight="fill" aria-hidden="true" /> 공식 채널</span>
                  </p>
                  <p className="spotlight-description">{course.shortDescription}</p>
                  <p className="spotlight-study-facts" id={studyFactsId}>
                    <span>{study.coverageLabel}{study.durationLabel ? ` · ${study.durationLabel}` : null}</span>
                    <span>{study.prerequisiteLabel}</span>
                    <span>{study.audioLabel} · {study.captionsLabel}</span>
                  </p>
                </div>
                <div className="spotlight-actions">
                  <Link href={href} className="primary-action" aria-describedby={studyFactsId}
                    data-course-return-focus={active || undefined} onClick={(event) => prepareCourseEntryNavigation(href, event)}>
                    강의 살펴보기 <ArrowRight weight="bold" aria-hidden="true" />
                  </Link>
                  <button type="button" className={`round-action${saved ? " is-saved" : ""}`} onClick={() => onToggleSaved(course.id)}
                    disabled={!saveReady || pendingIds.has(course.id)} aria-busy={pendingIds.has(course.id)}
                    aria-label={`${title} ${saved ? "저장 취소" : "저장"}`} aria-pressed={saved}>
                    {saved ? <Check weight="bold" aria-hidden="true" /> : <Plus weight="bold" aria-hidden="true" />}
                  </button>
                </div>
              </div>
            </div>
          );
        })}
      </div>
      {courses.length > 1 ? <div className="spotlight-controls">
        <button type="button" onClick={() => move(-1)} aria-label="이전 추천 강의"><CaretLeft weight="bold" aria-hidden="true" /></button>
        <div className="spotlight-dots" role="group" aria-label="추천 강의 선택">
          {courses.map((course, index) => <button type="button" key={course.id}
            className={index === currentIndex ? "is-active" : ""}
            onClick={() => { if (index !== currentIndex) setSelectedId(course.id); }}
            aria-label={`${index + 1}번째: ${getCourseTitle(course)}`} aria-disabled={index === currentIndex}
            aria-current={index === currentIndex ? "true" : undefined} />)}
        </div>
        <button type="button" onClick={() => move(1)} aria-label="다음 추천 강의"><CaretRight weight="bold" aria-hidden="true" /></button>
      </div> : null}
    </section>
  );
}
