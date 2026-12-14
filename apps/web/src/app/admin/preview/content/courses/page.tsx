import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { AdminOperationsDashboard } from "@/components/admin/admin-operations-dashboard";
import { getLocalQaCatalog } from "@/data/catalog-qa-entry";
import { rehearseOutlineExpansion } from "@/data/admin-outline-rehearsal";
import { getLocalHomeCatalog } from "@/data/catalog";
import { isAdminPreviewEnabled } from "@/lib/admin/preview-policy";
import "../../../admin.css";

export const metadata: Metadata = {
  title: "관리 화면 미리보기",
  description: "분리된 로컬 샘플로 편집·검수·게시 운영 흐름을 확인합니다.",
  robots: { index: false, follow: false },
};
export const dynamic = "force-dynamic";
export const revalidate = 0;

export default async function AdminPreviewPage() {
  // Fail before reading any data or query parameters outside local development.
  if (!isAdminPreviewEnabled()) notFound();

  const proposalCatalog = getLocalQaCatalog(undefined, "admin-comparison");
  const fixture = proposalCatalog?.comparisonBase ?? getLocalHomeCatalog();
  // Reuse only the existing academic-course examples; previewing the admin
  // surface must not expand the approved catalog to draft academic events.
  const courses = fixture.courses.filter((course) =>
    course.catalogFormat === "course" || course.lectureSeriesContext === "academic-course",
  );
  const courseIds = new Set(courses.map((course) => course.id));
  const universities = new Set(courses.map((course) => course.university));
  const catalog = {
    ...fixture,
    courses,
    spotlights: fixture.spotlights.filter((spotlight) => courseIds.has(spotlight.id)),
    changeEvents: fixture.changeEvents.filter((event) => courseIds.has(event.courseId)),
    universities: fixture.universities.filter((university) => universities.has(university.shortName)),
  };

  // Only derive a comparison of already-listed editions. New pilot courses
  // and their raw lesson metadata never enter the operator's workspace.
  const proposals = new Map(proposalCatalog?.courses.map(course => [course.id, course]));
  const rehearsals = courses.flatMap(course => {
    const proposal = proposals.get(course.id);
    const diff = proposal && rehearseOutlineExpansion(
      course, proposal, proposalCatalog?.comparisonBase ? "offline-comparison" : undefined,
    );
    return diff ? [diff] : [];
  });
  return <AdminOperationsDashboard
    rehearsals={rehearsals}
    catalog={catalog}
    user={{ id: "local-preview", email: null, displayName: "로컬 미리보기" }}
    mode="preview"
  />;
}
