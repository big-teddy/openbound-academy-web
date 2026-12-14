import type { Metadata } from "next";
import { publicSearchMetadata } from "@/lib/search-indexing";
import Link from "next/link";
import { TrustLayout } from "@/components/trust/trust-layout";

export const metadata: Metadata = {
  title: "접근성",
  ...publicSearchMetadata("/accessibility"),
  description: "Openbound Academy의 웹 접근성 원칙과 지원 요청 방법을 안내합니다.",
};

export default function AccessibilityPage() {
  return (
    <TrustLayout
      current="accessibility"
      eyebrow="접근성"
      title="배움의 경로가 인터페이스 때문에 막히지 않도록"
      summary="Openbound는 데스크톱 웹을 우선으로 설계하며 키보드, 화면 확대, 명확한 대비와 동작 줄이기 설정을 제품의 기본 품질로 다룹니다."
    >
      <section>
        <h2>현재 지원하는 방식</h2>
        <ul>
          <li>키보드로 주요 탐색, 검색, 강의 선택과 학습 도구 이용</li>
          <li>본문 바로가기와 명확한 포커스 표시</li>
          <li>200% 확대에서도 핵심 작업이 끊기지 않는 재배치</li>
          <li>시스템 동작 줄이기·대비·투명도 설정 존중</li>
          <li>상태를 색상만으로 구분하지 않는 텍스트와 아이콘</li>
          <li>공식 제공자가 지원하는 자막과 접근성 기능 유지</li>
        </ul>
      </section>

      <section>
        <h2>외부 플레이어의 한계</h2>
        <p>
          영상 자막, 오디오 설명, 지역 제한과 플레이어 접근성은 원본 제공자 설정의
          영향을 받습니다. Openbound는 제공하지 않는 자막이나 기능을 있는 것처럼
          표시하지 않으며, 문제가 있을 때 공식 출처로 이동할 수 있게 합니다.
        </p>
      </section>

      <aside className="trust-callout">
        <strong>접근성 문제가 학습을 막고 있나요?</strong>
        <p>사용한 브라우저, 페이지 주소와 수행하려던 작업을 알려주세요.</p>
        <Link href="/contact">접근성 지원 요청</Link>
      </aside>
    </TrustLayout>
  );
}
