import type { Metadata } from "next";
import { catalogSearchMetadata } from "@/lib/search-indexing";
import { notFound } from "next/navigation";
import { DiscoveryShell } from "@/components/discovery/discovery-shell";
import { CourseDetail } from "@/components/course/course-detail";
import {
  getPublishedCourse,
  getRelatedPublishedCourses,
} from "@/data/catalog-server";
import { getViewer } from "@/lib/supabase/server";
import { readCourseEntryContext } from "@/data/course-entry-context";
import { getCourseTitle } from "@/data/course-localization";
import { getCourseStudyTiming } from "@/data/course-study-timing";
import { getDeploymentFingerprint } from "@/lib/observability/deployment-fingerprint";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ courseId: string }>;
}): Promise<Metadata> {
  const { courseId } = await params;
  const { catalog, course } = await getPublishedCourse(courseId);
  if (catalog.source === "unavailable" || !catalog.courses.length) return { title: "강의 목록 안내", robots: { index: false, follow: false } };
  if (!course) return {};

  return {
    title: `${getCourseTitle(course)} · ${course.university}`,
    description: course.description,
    ...catalogSearchMetadata(`/courses/${encodeURIComponent(course.id)}`, catalog),
  };
}

export default async function CoursePage({
  params,
  searchParams,
}: {
  params: Promise<{ courseId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const [{ courseId }, queryParams] = await Promise.all([params, searchParams]);
  const { catalog, course } = await getPublishedCourse(courseId);
  if (catalog.source === "unavailable" || !catalog.courses.length) {
    return <DiscoveryShell viewer={await getViewer()} catalog={catalog}>{null}</DiscoveryShell>;
  }
  if (!course) notFound();

  const viewerState = await getViewer();
  return (
    <CourseDetail
      course={course}
      deploymentFingerprint={getDeploymentFingerprint()}
      catalog={catalog}
      relatedCourses={getRelatedPublishedCourses(catalog, course)}
      entryContext={readCourseEntryContext(queryParams)}
      initialOutlineQuery={typeof queryParams.outline === "string" ? queryParams.outline : ""}
      studyTiming={getCourseStudyTiming(course)}
      viewer={viewerState.user}
      authConfigured={viewerState.configured}
    />
  );
}
