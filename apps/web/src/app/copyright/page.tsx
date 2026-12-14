import type { Metadata } from "next";
import { publicSearchMetadata } from "@/lib/search-indexing";
import Link from "next/link";
import { TrustLayout } from "@/components/trust/trust-layout";
import { getPublicOperatorConfig } from "@/lib/site";

export const metadata: Metadata = {
  ...publicSearchMetadata("/copyright"),
  title: "저작권·정정 요청",
  description: "콘텐츠 권리, 출처 정정과 삭제 요청을 접수하는 방법을 안내합니다.",
};

export default function CopyrightPage() {
  const operator = getPublicOperatorConfig();

  return (
    <TrustLayout
      current="copyright"
      eyebrow="권리와 출처 보호"
      title="저작권·출처 정정·삭제 요청"
      summary="Openbound는 원본을 재호스팅하지 않고 공식 제공자 플레이어를 사용합니다. 그래도 잘못된 출처, 권리 침해 또는 삭제 필요성이 있다면 검수와 공개 상태를 즉시 분리해 처리합니다."
    >
      <section>
        <h2>요청에 포함할 내용</h2>
        <ul>
          <li>문제가 있는 Openbound 페이지 주소</li>
          <li>관련 원본 영상·재생목록 또는 대학 페이지 주소</li>
          <li>정정, 비공개 또는 삭제를 요청하는 구체적인 이유</li>
          <li>권리 요청인 경우 권리자 또는 대리인임을 확인할 수 있는 정보</li>
          <li>답변을 받을 수 있는 연락처</li>
        </ul>
        <p>신분증, 비밀번호, 결제 정보 등 불필요한 민감정보는 보내지 마세요.</p>
      </section>

      <section>
        <h2>처리 원칙</h2>
        <ol>
          <li>요청을 접수하고 대상 페이지와 공식 출처를 확인합니다.</li>
          <li>긴급하거나 근거가 충분한 경우 검토 중에도 공개 노출을 보류합니다.</li>
          <li>정정, 출처 링크 교체, 임베드 중단 또는 카탈로그 비공개를 결정합니다.</li>
          <li>학습자가 작성한 노트와 진도는 콘텐츠 공개 상태와 분리해 보호합니다.</li>
          <li>결과와 필요한 후속 조치를 요청자에게 안내합니다.</li>
        </ol>
      </section>

      <section>
        <h2>요청 보내기</h2>
        {operator.contactEmail ? (
          <a href={`${operator.contactHref}?subject=${encodeURIComponent("Openbound 저작권·정정 요청")}`}>
            {operator.contactEmail}
          </a>
        ) : (
          <Link href="/contact">운영 연락처 준비 상태 확인</Link>
        )}
      </section>
    </TrustLayout>
  );
}
