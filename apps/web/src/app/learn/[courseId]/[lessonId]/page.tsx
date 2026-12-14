import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { DiscoveryShell } from "@/components/discovery/discovery-shell";
import { LearningPlayback } from "@/components/learning/learning-playback";
import { getLessonById } from "@/data/catalog";
import { getPublishedCourse } from "@/data/catalog-server";
import { buildCourseDetailHref, readCourseEntryContext } from "@/data/course-entry-context";
import { getViewer } from "@/lib/supabase/server";
import { getCourseTitle } from "@/data/course-localization";

function isLocalRecoveryReturn(href: string) {
  // The recovery screen renders this query value as a direct navigation link.
  const origin = "https://openbound.invalid";
  try {
    const url = new URL(href, origin);
    return !href.includes("\\") && url.origin === origin && !url.pathname.startsWith("//");
  } catch {
    return false;
  }
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ courseId: string; lessonId: string }>;
}): Promise<Metadata> {
  const { courseId, lessonId } = await params;
  const { catalog, course } = await getPublishedCourse(courseId);
  if (catalog.source === "unavailable" || !catalog.courses.length) return { title: "강의 목록 안내", robots: { index: false, follow: false } };
  if (!course) return {};
  const lesson = getLessonById(course, lessonId);
  if (!lesson) {
    return {
      title: `회차 목록 안내 · ${getCourseTitle(course)}`,
      robots: { index: false, follow: false },
    };
  }

  return {
    title: `${lesson.title} · ${getCourseTitle(course)}`,
    description: `${course.university} ${course.courseCode}의 ${lesson.sourceLabel} 학습 화면입니다.`,
    robots: { index: false, follow: false },
  };
}

export default async function LearnPage({
  params,
  searchParams,
}: {
  params: Promise<{ courseId: string; lessonId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const [{ courseId, lessonId }, queryParams] = await Promise.all([
    params,
    searchParams,
  ]);
  const { catalog, course } = await getPublishedCourse(courseId);
  if (catalog.source === "unavailable" || !catalog.courses.length) {
    return <DiscoveryShell viewer={await getViewer()} catalog={catalog}>{null}</DiscoveryShell>;
  }
  if (!course) notFound();

  const entryContext = readCourseEntryContext(queryParams);
  if (!getLessonById(course, lessonId)) {
    const returnContext = entryContext && isLocalRecoveryReturn(entryContext.href) ? entryContext : null;
    const detailHref = returnContext
      ? buildCourseDetailHref(course.id, returnContext)
      : `/courses/${encodeURIComponent(course.id)}`;

    return (
      <main id="main-content" className="discovery-main route-error-main">
        <section className="catalog-empty-state route-recovery-state" aria-labelledby="removed-lesson-title">
          <h1 id="removed-lesson-title">이 회차는 현재 목차에 없습니다</h1>
          <p>‘{getCourseTitle(course)}’의 회차 목록에서 원하는 회차를 선택할 수 있습니다.</p>
          <div className="catalog-empty-actions">
            <Link href={`${detailHref}#syllabus`} prefetch={false}>과정의 회차 목록 보기</Link>
            {returnContext ? (
              <Link className="is-secondary" href={returnContext.href} prefetch={false}>이전 목록으로 돌아가기</Link>
            ) : null}
          </div>
        </section>
      </main>
    );
  }

  const viewerState = await getViewer();

  return (
    <LearningPlayback
      key={JSON.stringify([course.id, course.syllabus.flatMap(({ id, playback }) =>
        playback.kind === "youtube" ? [[id, playback.videoId]] : []).sort((left, right) => left[0].localeCompare(right[0]))])}
      course={course}
      initialLessonId={lessonId}
      viewerState={viewerState}
      entryContext={entryContext}
    />
  );
}
