import type { Course } from "./catalog.ts";
import { getAcademicStageLabel, getNormalizedLevelLabel } from "./catalog-navigation.ts";
import { validateMetadata } from "./admin-operations.ts";

export type CatalogPresentationRow = {
  learning_object_id: number;
  canonical_title_at_review: string;
  korean_title: string;
  primary_subject_id: number;
  academic_stage: string;
  normalized_level: string;
  catalog_format: string;
  lecture_series_context: string;
  revision: number;
  published_at: string;
};

/** Apply only a complete, current reviewed publication. Source facts and IDs stay immutable. */
export function applyPublishedCoursePresentation(
  course: Course,
  row: CatalogPresentationRow | undefined,
  subjectsById: ReadonlyMap<number, string>,
): Course {
  if (!row || course.catalogBinding?.learningObjectId !== row.learning_object_id
    || row.canonical_title_at_review !== course.title
    || !Number.isSafeInteger(row.revision) || row.revision < 1
    || !Number.isFinite(Date.parse(row.published_at))) return course;

  const metadata = validateMetadata({
    koreanTitle: row.korean_title,
    subject: subjectsById.get(row.primary_subject_id),
    academicStage: row.academic_stage,
    normalizedLevel: row.normalized_level,
    catalogFormat: row.catalog_format,
    lectureSeriesContext: row.lecture_series_context,
  });
  if (!metadata.ok) return course;
  const value = metadata.value;
  return {
    ...course,
    subject: value.subject,
    academicStage: value.academicStage,
    normalizedLevel: value.normalizedLevel,
    catalogFormat: value.catalogFormat,
    lectureSeriesContext: value.lectureSeriesContext,
    level: `${getAcademicStageLabel(value.academicStage)} · ${getNormalizedLevelLabel(value.normalizedLevel)}`,
    publishedPresentation: {
      canonicalTitleAtReview: row.canonical_title_at_review,
      koreanTitle: value.koreanTitle,
      revision: row.revision,
    },
  };
}
