import { createClient as createSupabaseClient } from "@supabase/supabase-js";
import { createHash } from "node:crypto";
import { unstable_cache } from "next/cache";
import { connection } from "next/server";
import { cache } from "react";
import {
  courses as presentationCourses,
  getLocalHomeCatalog,
  subjects as subjectOrder,
  universities as presentationUniversities,
  withCourseUniversityNames,
  type AcademicStage,
  type CatalogChangeEvent,
  type CatalogChangeEventType,
  type CatalogFormat,
  type CompletenessStatus,
  type Course,
  type CourseThumbnail,
  type CourseRecommendation,
  type HomeCatalog,
  type LearningResource,
  type Lesson,
  type Spotlight,
  type Subject,
} from "@/data/catalog";
import { getLocalQaCatalog } from "@/data/catalog-qa-entry";
import { canStartWithoutPrerequisites, getHomeSpotlightDeck } from "@/data/home-spotlight";
import { hasPlatformRecordingLink, isReviewedCourseIntroduction } from "@/data/course-coverage";
import { getSupabasePublicConfig } from "@/lib/supabase/config";
import type { Database } from "@/lib/supabase/database.types";
import { writeServerEvent } from "@/lib/observability/server-events";
import {
  indexPublishedSyllabi,
  selectPublishedEditions,
  selectUniquePrimarySubjects,
} from "@/data/catalog-publication-selection";
import {
  CatalogUnavailableError,
  readCatalogWithDeadline,
  readCatalogWithRecovery,
  type CatalogFailureDiagnostic,
  type CatalogUnavailableReason,
} from "@/data/catalog-recovery";
import { applyCatalogThumbnailPolicy } from "@/data/catalog-thumbnail-policy";
import { refreshCatalogYoutubeThumbnails } from "@/data/youtube-thumbnail-refresh";
import { readPublishedYoutubeThumbnail } from "@/data/youtube-thumbnail-server";
import { applyPublishedCoursePresentation, type CatalogPresentationRow } from "@/data/catalog-presentation";

let lastCatalogNotice: CatalogUnavailableReason | "local_pilot" | null = null;

function reportCatalogFallback(
  reason: CatalogUnavailableReason,
  diagnostic?: CatalogFailureDiagnostic,
  usingLocalPilot = false,
) {
  const notice = usingLocalPilot && reason === "missing_config" ? "local_pilot" : reason;
  if (lastCatalogNotice === notice) return;
  lastCatalogNotice = notice;
  if (notice === "local_pilot") {
    writeServerEvent("info", "local_catalog_pilot_active", { reason });
    return;
  }
  // Emit fixed projection names/status codes, never provider text, URLs or keys.
  writeServerEvent("error", "catalog_fallback_activated", { reason, ...diagnostic });
}

type CatalogObjectRow = {
  id: number;
  university_id: number;
  official_source_id: number;
  slug: string;
  canonical_title: string;
  summary: string;
  catalog_format: string;
  normalized_level: string;
  official_stage: string;
  completeness_status: string;
  canonical_authority_url: string;
  artwork_path: string | null;
  thumbnail_kind: string;
  thumbnail_url: string;
  thumbnail_source_id: string | null;
  thumbnail_provider: string | null;
  thumbnail_attribution: string | null;
  thumbnail_width: number | null;
  thumbnail_height: number | null;
  thumbnail_fetched_at: string | null;
  thumbnail_refresh_due_at: string | null;
  last_verified_at: string;
};

type CatalogChangeEventRow = {
  id: number;
  learning_object_id: number;
  course_edition_id: number | null;
  lecture_id: number | null;
  event_type: string;
  title: string;
  summary: string;
  learner_impact: string;
  occurred_at: string;
  source_published_at: string | null;
  verified_at: string;
};

const presentationBySlug = new Map(
  presentationCourses.map((course) => [course.id, course]),
);

// Actual identities from supabase/seed.sql and the reviewed MIT/Stanford/event
// migrations, not labels transformed into slugs. Keep a new edition held until
// its publisher, course page and presentation are all reviewed together.
const reviewedPublicationBySlug = new Map<string, readonly [
  editionSlug: string, universitySlug: string, providerKind: string, externalSourceId: string,
]>([
  ["mit-8-01sc", ["fall-2016", "mit", "official_site", "mit-ocw"]],
  ["mit-6-006", ["fall-2011", "mit", "official_site", "mit-ocw"]],
  ["mit-18-06", ["spring-2010", "mit", "official_site", "mit-ocw"]],
  ["yale-psyc-110", ["spring-2007", "yale", "official_site", "open-yale-courses"]],
  ["yale-econ-252", ["spring-2011", "yale", "official_site", "open-yale-courses"]],
  ["yale-phys-200", ["fall-2006", "yale", "official_site", "open-yale-courses"]],
  ["stanford-cs229", ["legacy-edition", "stanford", "official_site", "stanford-see"]],
  ["mit-14-310x", ["spring-2023", "mit", "official_site", "mit-ocw"]],
  ["mit-6-s897", ["spring-2019", "mit", "official_site", "mit-ocw"]],
  ["mit-8-701", ["fall-2020", "mit", "official_site", "mit-ocw"]],
  ["oxford-general-philosophy", ["michaelmas-2018", "oxford", "podcast", "oxford-podcasts"]],
  ["stanford-gsb-leadership-divisive-times-2026", ["2026-leading-in-divisive-times", "stanford", "official_site", "stanford-gsb-leadership-for-society"]],
  ["cambridge-sfx-symposium-2025", ["2025", "cambridge", "official_site", "cambridge-judge-sfx-2025"]],
  ["harvard-gsd-public-programs-spring-2026", ["spring-2026", "harvard", "official_site", "harvard-gsd-spring-2026"]],
  ["berkeley-cultural-analytics-workshop-week-2026", ["spring-2026", "uc-berkeley", "official_site", "uc-berkeley-cultural-analytics-workshop-week-2026"]],
]);

function isSubject(value: string | undefined): value is Exclude<Subject, "전체"> {
  return subjectOrder.some((subject) => subject !== "전체" && subject === value);
}

function matchesReviewedLessonSource(
  sourceUrl: string,
  sourceLabel: string,
  authorityUrl: string,
  presentation: Course,
  lesson: Lesson,
) {
  // The original seed has only a course URL. A reused slug is not enough
  // evidence if the original lecture marker changed. Titles may be localized;
  // labels may differ in whitespace or case, but 4.1 is never 4.10.
  if (sourceUrl === authorityUrl && sourceUrl === presentation.sourceUrl) {
    const marker = (label: string) => label.trim().replace(/\s+/gu, " ").toLowerCase();
    return typeof sourceLabel === "string" && sourceLabel.trim().length > 0 &&
      marker(sourceLabel) === marker(lesson.sourceLabel);
  }

  const playback = lesson.playback;
  if (sourceUrl === playback.sourceUrl) return true;
  if (playback.kind === "video") return sourceUrl === playback.mediaUrl;
  return playback.kind === "youtube" && sourceUrl === playback.watchUrl;
}

async function loadPublishedCatalog(
  mode: "learner" | "confirmed" | "readiness" | "operations" = "learner",
): Promise<HomeCatalog> {
  const config = getSupabasePublicConfig();
  const supabase = config
    ? createSupabaseClient<Database>(config.url, config.publishableKey, {
        global: { fetch: (input, init) => fetch(input, { ...init, cache: "no-store" }) },
        auth: {
          autoRefreshToken: false,
          detectSessionInUrl: false,
          persistSession: false,
        },
      })
    : null;
  if (!supabase) throw new CatalogUnavailableError("missing_config");

  const [
    objectResult,
    universityResult,
    sourceResult,
    subjectResult,
    objectSubjectResult,
    editionResult,
    lectureResult,
    revisionLectureResult,
    resourceResult,
    spotlightResult,
    changeEventResult,
    presentationResult,
  ] = await readCatalogWithDeadline((signal) => Promise.all([
    supabase
      .from("learning_objects")
      .select(
        "id, university_id, official_source_id, slug, canonical_title, summary, catalog_format, normalized_level, official_stage, completeness_status, canonical_authority_url, artwork_path, thumbnail_kind, thumbnail_url, thumbnail_source_id, thumbnail_provider, thumbnail_attribution, thumbnail_width, thumbnail_height, thumbnail_fetched_at, thumbnail_refresh_due_at, last_verified_at",
      )
      .eq("status", "published")
      .order("canonical_title")
      .abortSignal(signal),
    supabase
      .from("universities")
      .select("id, slug, short_name, official_name")
      .eq("status", "published")
      .abortSignal(signal),
    supabase
      .from("official_sources")
      .select("id, university_id, provider_kind, external_source_id, display_name")
      .eq("source_state", "approved")
      .abortSignal(signal),
    supabase.from("subjects").select("id, name").eq("status", "published").abortSignal(signal),
    supabase
      .from("learning_object_subjects")
      .select("learning_object_id, subject_id, is_primary")
      .eq("is_primary", true)
      .abortSignal(signal),
    supabase
      .from("course_editions")
      .select(
        "id, course_id, slug, published_revision_id, edition_label, official_course_url, lecture_count, recommended, year",
      )
      .eq("status", "published")
      .abortSignal(signal),
    supabase
      .from("lectures")
      .select(
        "id, course_edition_id, slug, source_label, title, duration_seconds, source_url, availability_status",
      )
      .eq("status", "published")
      .abortSignal(signal),
    supabase
      .from("revision_lectures")
      .select("course_revision_id, lecture_id, position, required")
      .abortSignal(signal),
    supabase
      .from("catalog_resources")
      .select(
        "id, learning_object_id, course_edition_id, lecture_id, resource_type, title, official_url, sort_order",
      )
      .eq("status", "published")
      .order("sort_order")
      .abortSignal(signal),
    supabase
      .from("spotlight_items")
      .select(
        "learning_object_id, eyebrow, headline, short_description, sort_order",
      )
      .eq("status", "active")
      .order("sort_order")
      .abortSignal(signal),
    supabase
      .from("catalog_change_events")
      .select(
        "id, learning_object_id, course_edition_id, lecture_id, event_type, title, summary, learner_impact, occurred_at, source_published_at, verified_at",
      )
      .eq("status", "published")
      .order("occurred_at", { ascending: false })
      .limit(60)
      .abortSignal(signal),
    // Query the new projection only after its migration has been explicitly activated.
    process.env.OPENBOUND_ADMIN_METADATA_ENABLED === "true"
      ? supabase.from("catalog_presentations").select("learning_object_id, canonical_title_at_review, korean_title, primary_subject_id, academic_stage, normalized_level, catalog_format, lecture_series_context, revision, published_at").abortSignal(signal)
      : Promise.resolve({ data: [], error: null, status: 200 }),
  ]));

  const failedProjection = [
    { projection: "learning_objects", result: objectResult },
    { projection: "universities", result: universityResult },
    { projection: "official_sources", result: sourceResult },
    { projection: "subjects", result: subjectResult },
    { projection: "learning_object_subjects", result: objectSubjectResult },
    { projection: "course_editions", result: editionResult },
    { projection: "lectures", result: lectureResult },
    { projection: "revision_lectures", result: revisionLectureResult },
    { projection: "catalog_resources", result: resourceResult },
    { projection: "spotlight_items", result: spotlightResult },
    { projection: "catalog_change_events", result: changeEventResult },
    { projection: "catalog_presentations", result: presentationResult },
  ].find(({ result }) => result.error || !Array.isArray(result.data));

  if (failedProjection) {
    // A rejected load must not persist a fixture as a successful publication.
    // Recovery happens in the request wrapper, outside unstable_cache.
    const providerCode = failedProjection.result.error?.code ?? "";
    throw new CatalogUnavailableError("query_failed", {
      projection: failedProjection.projection,
      statusCode: failedProjection.result.status,
      providerCode: /^[A-Z0-9_]{1,32}$/.test(providerCode) ? providerCode : null,
    });
  }

  const universitiesById = new Map(
    (universityResult.data ?? []).map((university) => [
      university.id,
      university,
    ]),
  );
  const sourcesById = new Map(
    (sourceResult.data ?? []).map((source) => [source.id, source]),
  );
  const subjectsById = new Map(
    (subjectResult.data ?? []).map((subject) => [subject.id, subject.name]),
  );
  const primarySubjectBindingByObject = selectUniquePrimarySubjects(
    objectSubjectResult.data ?? [],
  );
  const primarySubjectByObject = new Map(
    [...primarySubjectBindingByObject].map(([objectId, binding]) => [
      objectId,
      subjectsById.get(binding.subject_id),
    ]),
  );
  const editionByCourseId = selectPublishedEditions(editionResult.data ?? []);
  const resolveSyllabus = indexPublishedSyllabi(
    lectureResult.data ?? [],
    revisionLectureResult.data ?? [],
  );
  const resourceRows = resourceResult.data ?? [];

  const mapResource = (
    resource: (typeof resourceRows)[number],
    scope: LearningResource["scope"],
  ): LearningResource => ({
    id: `catalog-resource-${resource.id}`,
    title: resource.title,
    officialUrl: resource.official_url,
    resourceType: resource.resource_type,
    scope,
    // The normalized catalog currently records a resource category, not the
    // response Content-Type. Do not turn that category into an invented file
    // format; reviewed presentation fixtures may still provide exact types.
    fileType: null,
    availability: "available",
  });

  const databaseIdBySlug = new Map<string, number>();
  const presentationsByObject = new Map<number, CatalogPresentationRow>(
    (presentationResult.data ?? []).map((row) => [row.learning_object_id, row as CatalogPresentationRow]),
  );
  let brokenSyllabi = 0;
  let malformedMetadata = 0;
  const publishedCourses = (objectResult.data ?? []).flatMap((row) => {
    const remote = row as CatalogObjectRow;
    const presentation = presentationBySlug.get(remote.slug);
    const reviewedPublication = reviewedPublicationBySlug.get(remote.slug);
    if (!presentation || !reviewedPublication) return [];

    const [editionSlug, universitySlug, providerKind, externalSourceId] =
      reviewedPublication;
    const university = universitiesById.get(remote.university_id);
    const source = sourcesById.get(remote.official_source_id);
    const subject = primarySubjectByObject.get(remote.id);
    const edition = editionByCourseId.get(remote.id);
    const revisionId = edition?.published_revision_id;

    // A known course slug does not approve a different edition's recordings,
    // resources or artwork. Hold it like any other unreviewed presentation.
    if (
      !university ||
      university.slug !== universitySlug ||
      university.short_name !== presentation.university ||
      !source ||
      source.university_id !== university.id ||
      source.provider_kind !== providerKind ||
      source.external_source_id !== externalSourceId ||
      remote.canonical_authority_url !== presentation.sourceUrl ||
      !isSubject(subject) ||
      !edition ||
      edition.slug !== editionSlug ||
      edition.edition_label !== presentation.edition ||
      edition.official_course_url !== presentation.sourceUrl ||
      !revisionId
    ) {
      return [];
    }

    // PostgREST types describe a complete row. A partial response must not
    // pass undefined to the shared search index or the verification date.
    if (
      typeof remote.summary !== "string" ||
      typeof remote.canonical_title !== "string" ||
      typeof source.display_name !== "string" ||
      typeof remote.last_verified_at !== "string"
    ) {
      malformedMetadata += 1;
      return [];
    }

    const bindings = resolveSyllabus(edition.id, revisionId);
    if (!bindings) {
      brokenSyllabi += 1;
      return [];
    }
    const reviewedById = new Map<string, Lesson | null>();
    for (const row of presentation.syllabus) {
      reviewedById.set(row.id, reviewedById.has(row.id) ? null : row);
    }
    let conflictingSource = false;
    const remoteSyllabus = bindings.map(
      ({ lecture, required }): Lesson => {
        const reviewed = reviewedById.get(lecture.slug);
        const presentationLesson = reviewed && matchesReviewedLessonSource(
          lecture.source_url, lecture.source_label, remote.canonical_authority_url, presentation, reviewed,
        ) ? reviewed : undefined;
        if (reviewed !== undefined && !presentationLesson) conflictingSource = true;

        const lesson: Lesson = {
          id: lecture.slug,
          sourceLabel: presentationLesson?.sourceLabel ?? lecture.source_label,
          title: presentationLesson?.title ?? lecture.title,
          duration:
            lecture.duration_seconds === null
              ? null
              : formatDuration(lecture.duration_seconds),
          kind:
            presentationLesson?.kind ??
            (lecture.source_label.startsWith("Week") ? "주차" : "강의"),
          availability:
            lecture.availability_status === "temporarily_unavailable"
              ? "temporarily-unavailable"
              : "official-source",
          optional: !required,
          resources: resourceRows
            .filter(
              (resource) =>
                resource.learning_object_id === remote.id &&
                resource.course_edition_id === edition.id &&
                resource.lecture_id === lecture.id,
            )
            .map((resource) => mapResource(resource, "lecture")),
          playback: presentationLesson?.playback ?? {
            kind: "external",
            sourceUrl: lecture.source_url,
            providerLabel: source.display_name,
            reason: "media-binding-pending",
            verifiedAt: remote.last_verified_at.slice(0, 10),
          },
          catalogBinding: {
            lectureId: lecture.id,
            sourceItemId: lecture.slug,
          },
        };
        return lesson;
      },
    );

    // A shortened database outline must not certify itself by shrinking the
    // official denominator too. Never promote an uncertain or growing edition.
    const closedCourse = presentation.releaseStatus === undefined &&
      (presentation.catalogFormat === "course" || presentation.catalogFormat === "lecture_series") &&
      presentation.sourceCountUnit !== "item" && presentation.completenessStatus === "complete" &&
      Number.isSafeInteger(presentation.lessons) && presentation.lessons > 0;
    const countMismatch = closedCourse && edition.lecture_count !== presentation.lessons;
    // Count alone cannot certify the official sequence. Keep the publisher's
    // order visible; do not renumber, hide links or demote the source edition.
    const required = remoteSyllabus.filter((lesson) => !lesson.optional);
    const reviewedRequired = presentation.syllabus.filter((lesson) => !lesson.optional);
    const unreviewedRequiredOrder = closedCourse && required.length === presentation.lessons &&
      (reviewedRequired.length !== required.length ||
        required.some((lesson, index) => lesson.id !== reviewedRequired[index].id));
    if (countMismatch || unreviewedRequiredOrder || conflictingSource) brokenSyllabi += 1;
    const listedCount = Number.isSafeInteger(edition.lecture_count) && edition.lecture_count > 0
      ? edition.lecture_count : 0;
    databaseIdBySlug.set(remote.slug, remote.id);
    const course: Course = {
      ...presentation,
      title: remote.canonical_title,
      university: university.short_name,
      source: source.display_name,
      sourceUrl: remote.canonical_authority_url,
      subject,
      catalogFormat: readCatalogFormat(
        remote.catalog_format,
        presentation.catalogFormat,
      ),
      academicStage: readAcademicStage(
        remote.official_stage,
        presentation.academicStage,
      ),
      normalizedLevel: readNormalizedLevel(
        remote.normalized_level,
        presentation.normalizedLevel,
      ),
      completenessStatus: countMismatch ? "unknown" : readCompletenessStatus(
        remote.completeness_status,
        presentation.completenessStatus,
      ),
      level: presentation.level,
      image: remote.artwork_path ?? presentation.image,
      thumbnail: mapCourseThumbnail(remote, presentation),
      description: remote.summary,
      lastVerified: remote.last_verified_at.slice(0, 10),
      edition: edition.edition_label,
      lessons: countMismatch ? Math.max(listedCount, presentation.lessons) : edition.lecture_count,
      syllabus: remoteSyllabus,
      resources: (() => {
        const remoteResources = resourceRows
          .filter(
            (resource) =>
              resource.learning_object_id === remote.id &&
              resource.course_edition_id === edition.id &&
              resource.lecture_id === null,
          )
          .map((resource) => mapResource(resource, "course"));
        const reviewedResources = presentation.resources ?? [];
        return [...remoteResources, ...reviewedResources].filter(
          (resource, index, resources) =>
            resources.findIndex(
              (candidate) => candidate.officialUrl === resource.officialUrl,
            ) === index,
        );
      })(),
      catalogBinding: {
        learningObjectId: remote.id,
        courseEditionId: edition.id,
        courseRevisionId: revisionId,
        ...(unreviewedRequiredOrder ? { unreviewedRequiredOrder: true } : {}),
        // Mirror private.lock_catalog_review_source on the raw rows *before*
        // local titles, slide/video overrides and presentation translations.
        ...(mode === "confirmed" || mode === "operations" ? {
          reviewBindingDigest: createHash("sha256").update(JSON.stringify([
            [
              "v1", String(remote.id), remote.slug, remote.canonical_title, remote.canonical_authority_url, remote.summary,
              remote.catalog_format, remote.official_stage, remote.normalized_level, remote.completeness_status,
              String(university.id), university.slug, university.short_name,
              String(source.id), source.provider_kind, source.external_source_id, source.display_name,
              String(primarySubjectBindingByObject.get(remote.id)?.subject_id), subject,
              String(edition.id), edition.slug, edition.edition_label, edition.official_course_url,
              String(edition.lecture_count), String(revisionId),
            ],
            bindings.map(({ lecture, required }, index) => [
              String(index + 1), required ? "1" : "0", String(lecture.id), lecture.slug, lecture.source_label,
              lecture.title, lecture.source_url, lecture.availability_status,
              lecture.duration_seconds == null ? null : String(lecture.duration_seconds),
            ]),
          ])).digest("hex"),
        } : {}),
      },
    };

    return [applyPublishedCoursePresentation(course, presentationsByObject.get(remote.id), subjectsById)];
  });

  // A healthy second course keeps discovery useful, but must never certify
  // an inconsistent reviewed revision. Never log the rows or learner data.
  if ((brokenSyllabi || malformedMetadata) && (mode === "readiness" || mode === "operations")) {
    const reason = malformedMetadata ? "invalid_metadata" : "invalid_syllabus";
    writeServerEvent("warn", "publication_confirmation_failed", {
      reason,
      affectedCourses: brokenSyllabi + malformedMetadata,
    });
    // A partial publication (e.g. six valid links of eight) is reviewable;
    // a partial read is not. Never treat it as authority to modify other rows.
    if (mode === "operations") throw new CatalogUnavailableError(reason);
    return emptyPublishedCatalog();
  }

  // Do not persist an unexpected empty projection as a healthy publication.
  // Only local development can substitute a review fixture outside the cache.
  if (!publishedCourses.length) {
    if (malformedMetadata) throw new CatalogUnavailableError("invalid_metadata");
    // A successful read can positively rule out the old edition of a known
    // course. Store that authoritative absence, not an exception: a cache
    // revalidation must retire the former player, and the outage fixture
    // must not resurrect it via the same course/lesson URL.
    if ((objectResult.data ?? []).some(({ slug }) => presentationBySlug.has(slug))) {
      return emptyPublishedCatalog();
    }
    throw new CatalogUnavailableError("empty_catalog");
  }

  const courseByDatabaseId = new Map(
    publishedCourses.flatMap((course) => {
      const databaseId = databaseIdBySlug.get(course.id);
      return databaseId ? [[databaseId, course] as const] : [];
    }),
  );

  const publishedChangeEvents = (changeEventResult.data ?? []).flatMap(
    (item) => {
      const row = item as CatalogChangeEventRow;
      const course = courseByDatabaseId.get(row.learning_object_id);
      const eventType = readCatalogChangeEventType(row.event_type);
      if (!course || !eventType) return [];
      const targetLessonId = row.lecture_id !== null &&
        row.course_edition_id === course.catalogBinding?.courseEditionId
        ? course.syllabus.find((lesson) => lesson.catalogBinding?.lectureId === row.lecture_id)?.id ?? null
        : null;

      const event: CatalogChangeEvent = {
        id: `catalog-change-${row.id}`,
        courseId: course.id,
        courseEditionId: row.course_edition_id,
        lectureId: row.lecture_id,
        targetLessonId,
        eventType,
        title: row.title,
        summary: row.summary,
        learnerImpact: row.learner_impact,
        occurredAt: row.occurred_at,
        sourcePublishedAt: row.source_published_at,
        verifiedAt: row.verified_at,
      };
      return [event];
    },
  );

  const publishedSpotlights = (spotlightResult.data ?? []).flatMap((item) => {
    const course = courseByDatabaseId.get(item.learning_object_id);
    if (!course) return [];

    const spotlight: Spotlight = {
      ...course,
      editorialSelection: true,
      eyebrow: item.eyebrow,
      headline: item.headline,
      shortDescription: item.short_description,
    };
    return [spotlight];
  });

  // A publication can temporarily have no active spotlight rows even while
  // its courses are healthy. Keep Home useful without inventing new editorial
  // claims by reusing the reviewed presentation copy for published courses.
  const presentationSpotlightBySlug = new Map(
    getLocalHomeCatalog().spotlights.map((spotlight) => [
      spotlight.id,
      spotlight,
    ]),
  );
  const resilientSpotlights = publishedSpotlights.length
    ? publishedSpotlights
    : publishedCourses.slice(0, 5).map((course) => {
        const presentation = presentationSpotlightBySlug.get(course.id);
        return {
          ...course,
          eyebrow: presentation?.eyebrow ?? "공식 공개강의",
          headline: presentation?.headline ?? course.title,
          shortDescription:
            presentation?.shortDescription ?? course.description,
        } satisfies Spotlight;
      });

  const publishedUniversityNames = new Set(
    publishedCourses.map((course) => course.university),
  );
  const publishedSubjects = new Set(
    publishedCourses.map((course) => course.subject),
  );

  return withCourseUniversityNames({
    courses: publishedCourses,
    changeEvents: publishedChangeEvents,
    spotlights: resilientSpotlights,
    subjects: subjectOrder.filter(
      (subject) => subject === "전체" || publishedSubjects.has(subject),
    ),
    universities: presentationUniversities
      .filter((university) =>
        publishedUniversityNames.has(university.shortName),
      )
      .map((university) => {
        const remoteUniversity = (universityResult.data ?? []).find(
          (candidate) => candidate.short_name === university.shortName,
        );
        const remoteSource = (sourceResult.data ?? []).find(
          (candidate) => candidate.university_id === remoteUniversity?.id,
        );

        return {
          ...university,
          name: remoteUniversity?.official_name ?? university.name,
          source: remoteSource?.display_name ?? university.source,
        };
      }),
    source: "supabase",
  });
}

function readCatalogChangeEventType(
  value: string,
): CatalogChangeEventType | null {
  const values = new Set<CatalogChangeEventType>([
    "new_learning_object",
    "new_to_openbound",
    "new_edition",
    "new_session",
    "major_update",
  ]);
  return values.has(value as CatalogChangeEventType)
    ? (value as CatalogChangeEventType)
    : null;
}

const catalogLifetimeSeconds = 300;

// Cache the publication as one unit, never its individual table reads. A
// background refresh and the blocking check can share this request's read.
// Keep the timestamp server-only and start the clock before the first query.
const readLearnerSnapshot = cache(async () => ({
  checkedAt: Date.now(),
  catalog: await loadPublishedCatalog(),
}));

const getCachedPublishedCatalog = unstable_cache(
  readLearnerSnapshot,
  ["openbound-published-catalog-v14", process.env.OPENBOUND_ADMIN_METADATA_ENABLED === "true" ? "presentations-enabled" : "canonical-only"],
  { revalidate: catalogLifetimeSeconds, tags: ["published-catalog"] },
);

async function getCurrentPublishedCatalog(): Promise<HomeCatalog> {
  const snapshot = await getCachedPublishedCatalog();
  const age = Date.now() - snapshot.checkedAt;
  // Next can keep serving the last successful value when a revalidation
  // rejects (including a now-empty list). That cannot extend publication.
  if (Number.isSafeInteger(snapshot.checkedAt) && age >= 0 && age < catalogLifetimeSeconds * 1000 &&
      snapshot.catalog?.source === "supabase") {
    return snapshot.catalog;
  }
  return (await readLearnerSnapshot()).catalog;
}

const getCatalogWithRecovery = cache(() => {
  const configured = getSupabasePublicConfig() !== null;
  // Even the baseline fixture contains usable media. It is not a publication
  // grant and must not escape via a direct route or a serialized search prop.
  const allowLocalReview = process.env.NODE_ENV === "development" &&
    !process.env.VERCEL && !process.env.VERCEL_ENV;
  const includeLocalPilot = allowLocalReview && !configured && process.env.OPENBOUND_LOCAL_CATALOG_PILOT === "1";
  const requestedRollingSnapshot = process.env.OPENBOUND_LOCAL_ROLLING_SNAPSHOT;
  const rollingSnapshot = includeLocalPilot && (requestedRollingSnapshot === "previous" || requestedRollingSnapshot === "current")
    ? requestedRollingSnapshot : undefined;
  // An environment flag alone is not a pilot: the inert public build entry returns null.
  const localPilot = includeLocalPilot ? getLocalQaCatalog(rollingSnapshot) : null;
  return readCatalogWithRecovery(
    configured,
    getCurrentPublishedCatalog,
    (error): HomeCatalog => {
      if (allowLocalReview) return localPilot ?? getLocalHomeCatalog();
      if (error.reason === "empty_catalog") return emptyPublishedCatalog();
      return { ...emptyPublishedCatalog(), source: "unavailable" };
    },
    (error) => reportCatalogFallback(error.reason, error.diagnostic, localPilot !== null),
  );
});

function emptyPublishedCatalog(): HomeCatalog {
  return { source: "supabase", courses: [], spotlights: [], subjects: [], universities: [], changeEvents: [] };
}

// Publication decisions must not use a learner's warm cache or outage fixture.
// A successful empty projection is distinct from an unreadable projection.
export async function getConfirmedPublishedCatalog(
  mode: "confirmed" | "readiness" | "operations" = "confirmed",
): Promise<HomeCatalog | null> {
  try {
    return await loadPublishedCatalog(mode);
  } catch (error) {
    if (error instanceof CatalogUnavailableError) return error.reason === "empty_catalog" ? emptyPublishedCatalog() : null;
    writeServerEvent("error", "publication_confirmation_failed", { reason: "unexpected_response" });
    return null;
  }
}

// Reuse the fresh publication read and the same ordering as an anonymous GET /.
// Do not refresh the learner cache or expose any non-public catalog metadata.
export async function getConfirmedHomeFeature() {
  const catalog = await getConfirmedPublishedCatalog("readiness");
  if (!catalog?.courses.length || !catalog.spotlights.length) return null;
  const lead = getHomeSpotlightDeck(catalog)[0];
  const revision = lead?.catalogBinding?.courseRevisionId;
  if (!revision || !Number.isSafeInteger(revision) || revision < 1) return null;
  // Independent of learner progress and the cached detail markup. A later
  // playable row cannot substitute for an unavailable first required row.
  const first = lead.syllabus.find((lesson) => lesson.optional !== true);
  const entryLessonId = first && !first.optional && hasPlatformRecordingLink(first) &&
    !isReviewedCourseIntroduction(first) ? first.id : null;
  // The uptime check and the launch promise answer different questions.
  // Verify the same edition, required sequence and no-prerequisite citation
  // on the fresh projection. Never infer a starter from its introductory label.
  const firstLaunchStarter = catalog.courses.some((course) => {
    if (!canStartWithoutPrerequisites(course)) return false;
    const reviewed = presentationBySlug.get(course.id);
    if (!reviewed || reviewed.lessons !== course.lessons) return false;
    const expected = reviewed.syllabus.filter((item) => !item.optional);
    const required = course.syllabus.filter((item) => !item.optional);
    return expected.length === course.lessons && required.length === expected.length &&
      expected.every((item, i) => item.id === required[i].id);
  });
  return { featuredCourse: { id: lead.id, revision, entryLessonId }, firstLaunchStarter };
}

export const getPublishedCatalog = cache(async (): Promise<HomeCatalog> => {
  // Pages and generateMetadata can start before Next discovers cookies. Stop
  // prerender here, outside both the persistent cache and the outage handler.
  // No provider request, quota spend or recovery snapshot belongs to a build.
  await connection();
  const catalog = await getCatalogWithRecovery();
  // Reobserve only already-published source images, without publishing
  // candidates, changing course facts, or exposing credentials to the browser.
  const refreshed = await refreshCatalogYoutubeThumbnails(catalog, readPublishedYoutubeThumbnail);
  // Evaluate after cache/recovery/refresh, including stale cache entries.
  return withCourseUniversityNames(applyCatalogThumbnailPolicy(refreshed, Date.now()));
});

function readCatalogFormat(
  value: string,
  fallback: CatalogFormat,
): CatalogFormat {
  const values = new Set<CatalogFormat>([
    "course",
    "lecture_series",
    "seminar_series",
    "special_lecture",
    "workshop",
    "conference",
  ]);
  // The baseline schema originally defaulted every existing row to `course`.
  // Reviewed presentation metadata wins over that legacy default until the
  // normalized seed has been applied to the connected environment.
  if (value === "course" && fallback !== "course") return fallback;
  return values.has(value as CatalogFormat) ? (value as CatalogFormat) : fallback;
}

function readAcademicStage(
  value: string,
  fallback: AcademicStage,
): AcademicStage {
  const values = new Set<AcademicStage>([
    "undergraduate",
    "graduate",
    "professional",
    "public",
    "unknown",
  ]);
  return values.has(value as AcademicStage) ? (value as AcademicStage) : fallback;
}

function readNormalizedLevel(
  value: string,
  fallback: Course["normalizedLevel"],
): Course["normalizedLevel"] {
  const values = new Set<Course["normalizedLevel"]>([
    "introductory",
    "intermediate",
    "advanced",
    "mixed",
    "unknown",
  ]);
  return values.has(value as Course["normalizedLevel"])
    ? (value as Course["normalizedLevel"])
    : fallback;
}

function readCompletenessStatus(
  value: string,
  fallback: CompletenessStatus,
): CompletenessStatus {
  const values = new Set<CompletenessStatus>([
    "complete",
    "representative",
    "partial",
    "unknown",
  ]);
  return values.has(value as CompletenessStatus)
    ? (value as CompletenessStatus)
    : fallback;
}

function mapCourseThumbnail(
  remote: CatalogObjectRow,
  presentation: Course,
): CourseThumbnail {
  // Map provenance without baking a time decision into the persistent cache.
  // The request policy also gates old v6 entries and presentation/recovery data.
  const reviewedFallback = presentation.thumbnail;

  if (
    remote.thumbnail_kind === "youtube_original" &&
    remote.thumbnail_provider === "youtube" &&
    remote.thumbnail_source_id &&
    remote.thumbnail_attribution &&
    remote.thumbnail_fetched_at &&
    remote.thumbnail_refresh_due_at
  ) {
    return {
      kind: "youtube-original",
      url: remote.thumbnail_url,
      sourceId: remote.thumbnail_source_id,
      providerLabel: "YouTube",
      attribution: remote.thumbnail_attribution,
      width: remote.thumbnail_width ?? undefined,
      height: remote.thumbnail_height ?? undefined,
      fetchedAt: remote.thumbnail_fetched_at,
      refreshDueAt: remote.thumbnail_refresh_due_at,
    };
  }

  if (remote.thumbnail_kind === "youtube_original") {
    // An incomplete remote record must not revive a different fixture source.
    // An absent deadline makes the request policy choose local editorial art.
    return { ...reviewedFallback, kind: "youtube-original", refreshDueAt: undefined };
  }

  if (remote.thumbnail_kind === "official_source") {
    return {
      kind: "official-source",
      url: remote.thumbnail_url,
      providerLabel: remote.thumbnail_provider ?? "Official source",
      attribution: remote.thumbnail_attribution ?? presentation.thumbnail.attribution,
      width: remote.thumbnail_width ?? undefined,
      height: remote.thumbnail_height ?? undefined,
      fetchedAt: remote.thumbnail_fetched_at ?? undefined,
      refreshDueAt: remote.thumbnail_refresh_due_at ?? undefined,
    };
  }

  return reviewedFallback;
}

function formatDuration(durationSeconds: number) {
  const hours = Math.floor(durationSeconds / 3600);
  const minutes = Math.floor((durationSeconds % 3600) / 60);
  const seconds = durationSeconds % 60;

  if (hours) {
    return [hours, minutes, seconds]
      .map((part) => String(part).padStart(2, "0"))
      .join(":");
  }

  return [minutes, seconds]
    .map((part) => String(part).padStart(2, "0"))
    .join(":");
}

export async function getPublishedCourse(courseId: string) {
  const catalog = await getPublishedCatalog();
  return {
    catalog,
    course: catalog.courses.find((course) => course.id === courseId),
  };
}

export function getRelatedPublishedCourses(
  catalog: HomeCatalog,
  course: Course,
  limit = 4,
) {
  return catalog.courses
    .flatMap<CourseRecommendation>((candidate) => {
      if (candidate.id === course.id) return [];
      if (candidate.subject === course.subject) {
        return [{
          course: candidate,
          relation: "alternative" as const,
          label: "같은 주제의 다른 강의" as const,
          reason: candidate.level === course.level
            ? `${course.subject}을 비슷한 수준에서 다른 대학의 구성으로 비교할 수 있습니다.`
            : `${course.subject}을 ${candidate.level} 수준의 다른 구성으로 살펴볼 수 있습니다.`,
          evidence: `Openbound 분류 · 같은 전공${candidate.level === course.level ? " · 같은 수준" : ""}`,
        }];
      }
      if (candidate.university === course.university) {
        return [{
          course: candidate,
          relation: "same-university" as const,
          label: "같은 대학의 다른 강의" as const,
          reason: `${course.university}의 같은 공식 공개교육 출처에서 제공하는 다른 분야의 강의입니다.`,
          evidence: "공식 출처 · 같은 대학",
        }];
      }
      return [];
    })
    .toSorted((a, b) => {
      if (a.relation === b.relation) return a.course.title.localeCompare(b.course.title, "en");
      return a.relation === "alternative" ? -1 : 1;
    })
    .slice(0, limit);
}
