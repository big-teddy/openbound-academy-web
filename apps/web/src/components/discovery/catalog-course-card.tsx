"use client";

import Link from "next/link";
import { CourseSaveButton } from "@/components/ui/course-save-button";
import type { Course } from "@/data/catalog";
import { getCourseTitle } from "@/data/course-localization";
import { CourseThumbnailImage } from "@/components/media/course-thumbnail-image";
import {
  getCatalogFormatLabel,
  getNormalizedLevelLabel,
} from "@/data/catalog-navigation";
import { getCourseStudyFacts } from "@/data/course-study-facts";
import {
  courseReturnAnchorId,
  prepareCourseEntryNavigation,
} from "@/data/course-entry-context";

export function CatalogCourseCard({
  course,
  href,
  saved,
  onToggleSaved,
  placementId,
  eager = false,
  saveReady = true,
}: {
  course: Course;
  href: string;
  saved: boolean;
  onToggleSaved: (course: Course) => void;
  placementId: string;
  eager?: boolean;
  saveReady?: boolean;
}) {
  const contextId = `${courseReturnAnchorId(course.id, placementId)}-context`;
  const facts = getCourseStudyFacts(course);
  const runtime = facts.videoRuntimeLabel ?? facts.durationLabel;
  const title = getCourseTitle(course);
  return (
    <article
      className="catalog-result-card editorial-course-tile"
      id={courseReturnAnchorId(course.id, placementId)}
      tabIndex={-1}
      data-course-return-container
    >
      <Link
        className="editorial-course-art"
        data-course-return-focus
        href={href}
        prefetch={false}
        onClick={(event) => prepareCourseEntryNavigation(href, event)}
        aria-label={`${title} ${getCatalogFormatLabel(course.catalogFormat)} 상세 보기`}
        aria-describedby={`${contextId}-identity ${contextId}-level ${contextId}`}
      >
        <span className="editorial-course-frame">
          <CourseThumbnailImage
            thumbnail={course.thumbnail}
            alt=""
            fill
            loading={eager ? "eager" : "lazy"}
            fetchPriority={eager ? "high" : "auto"}
            sizes="(max-width: 760px) 90vw, (max-width: 1179px) 44vw, 420px"
          />
        </span>
        <span className="editorial-course-copy">
          <strong>{title}</strong>
          <span className="editorial-course-identity" id={`${contextId}-identity`}>{course.university} · {course.courseCode}</span>
          <span className="editorial-course-facts" id={`${contextId}-level`}>{getCatalogFormatLabel(course.catalogFormat)} · {getNormalizedLevelLabel(course.normalizedLevel)}</span>
        </span>
      </Link>
      <div className="editorial-course-context catalog-card-study" id={contextId}>
        <span className="course-study-coverage">{facts.coverageLabel}{runtime ? ` · ${runtime}` : ""}</span>
        <span>{facts.prerequisiteLabel}</span>
        <span>{facts.audioLabel} · {facts.captionsLabel}</span>
      </div>
      <div className="editorial-course-footer">
        <span className="editorial-course-context">
          <span>{course.instructors.join(" · ")}</span>
          <span className="editorial-source-credit">{course.thumbnail.kind === "youtube-original" ? `YouTube · ${course.thumbnail.attribution}` : course.source}</span>
        </span>
        <CourseSaveButton className="editorial-course-save" label={title} saved={saved}
          disabled={!saveReady} onToggle={() => onToggleSaved(course)} />
      </div>
    </article>
  );
}
