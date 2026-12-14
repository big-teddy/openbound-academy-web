import type { Metadata } from "next";
import { Suspense } from "react";
import { MyLearningExperience } from "@/components/learning/my-learning-experience";
import { DiscoveryShell } from "@/components/discovery/discovery-shell";
import { getPublishedCatalog } from "@/data/catalog-server";
import { getViewer } from "@/lib/supabase/server";

export const metadata: Metadata = {
  title: "내 학습",
  description: "저장한 공개강의와 학습 진행, 완료 기록을 한곳에서 이어봅니다.",
  robots: { index: false, follow: false },
};

export default async function MyLearningPage() {
  const [viewer, catalog] = await Promise.all([
    getViewer(),
    getPublishedCatalog(),
  ]);

  // An absent projection is not a learner with zero saved courses.
  if (!catalog.courses.length) {
    return <DiscoveryShell viewer={viewer} catalog={catalog} active="learning">{null}</DiscoveryShell>;
  }

  return (
    <Suspense
      fallback={<DiscoveryShell viewer={viewer} catalog={catalog} active="learning"><main id="main-content" className="my-learning-main learning-loading-main" aria-busy="true"><header><h1>내 학습</h1><p>시작하거나 저장한 강의를 여기에서 이어보세요.</p></header><p className="learning-loading-status" role="status">학습 기록을 불러오고 있습니다…</p></main></DiscoveryShell>}
    >
      <MyLearningExperience viewer={viewer} catalog={catalog} />
    </Suspense>
  );
}
