import type { Metadata } from "next";
import { Compass } from "@phosphor-icons/react/dist/ssr";
import { DiscoveryShell } from "@/components/discovery/discovery-shell";
import { NotFoundActions } from "@/components/navigation/not-found-actions";
import { getPublishedCatalog } from "@/data/catalog-server";
import { getViewer } from "@/lib/supabase/server";

export const metadata: Metadata = {
  title: "학습 경로를 찾을 수 없습니다",
  robots: { index: false, follow: false },
};

export default async function NotFound() {
  const [viewer, catalog] = await Promise.all([
    getViewer(),
    getPublishedCatalog(),
  ]);

  return (
    <DiscoveryShell viewer={viewer} catalog={catalog} active="search" requiresCatalog={false}>
      <main id="main-content" className="discovery-main route-error-main">
        <section className="catalog-empty-state route-recovery-state" aria-labelledby="not-found-title">
          <Compass aria-hidden="true" />
          <h1 id="not-found-title">요청한 학습 경로를 찾을 수 없습니다</h1>
          <p>
            페이지가 이동되었거나 연결된 공개 콘텐츠의 검수 상태가 바뀌었을 수 있습니다.
            현재 공개된 강의, 대학과 전공을 다시 찾아보세요.
          </p>
          <NotFoundActions />
        </section>
      </main>
    </DiscoveryShell>
  );
}
