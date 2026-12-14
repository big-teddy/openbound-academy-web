import type { Metadata } from "next";
import { publicSearchMetadata } from "@/lib/search-indexing";
import Link from "next/link";
import { TrustLayout } from "@/components/trust/trust-layout";

export const metadata: Metadata = {
  title: "서비스 소개",
  ...publicSearchMetadata("/about"),
  description: "Openbound Academy의 공익적 운영 원칙과 콘텐츠 검증 방식을 소개합니다.",
};

export default function AboutPage() {
  return (
    <TrustLayout
      current="about"
      eyebrow="Openbound를 운영하는 방식"
      title="공식 공개강의를 배움의 흐름으로 연결합니다"
      summary="Openbound는 대학과 대학원이 이미 공개한 강의를 새로 소유하거나 판매하지 않습니다. 공식 출처를 검증하고, 과정·수준·전공에 맞게 정리해 학습자가 더 쉽게 발견하고 이어서 공부하도록 돕습니다."
    >
      <section>
        <h2>우리가 제공하는 독립적인 가치</h2>
        <ul>
          <li>대학·대학원·공개교육 프로그램의 공식 출처를 확인합니다.</li>
          <li>영상 묶음을 과정, 회차, 학사 단계와 전공 맥락으로 정리합니다.</li>
          <li>공식 제공자 플레이어를 Openbound 학습실 안에서 재생합니다.</li>
          <li>강의 저장, 진도와 노트를 로그인 없이 시작할 수 있게 합니다.</li>
          <li>출처 변경과 삭제를 주기적으로 확인하고 검수 후 반영합니다.</li>
        </ul>
      </section>

      <section>
        <h2>제휴와 학위에 관한 명확한 경계</h2>
        <p>
          Openbound는 표시된 대학, 교수자, YouTube 또는 기타 제공자와 제휴하거나
          이들을 대표하지 않습니다. 대학명과 과정명은 출처를 식별하기 위해서만
          사용합니다. Openbound의 학습 기록은 학점, 학위, 수료증 또는 대학의 공식
          등록을 의미하지 않습니다.
        </p>
      </section>

      <section>
        <h2>운영 원칙</h2>
        <p>
          핵심 학습 경험은 무료이며 광고, 구독, 유료 강의와 후원자 전용 기능을
          두지 않습니다. 향후 자발적 유지비 후원을 연결하더라도 강의 접근이나 추천
          순위와 분리합니다.
        </p>
      </section>

      <aside className="trust-callout">
        <strong>잘못된 정보나 권리 문제가 있나요?</strong>
        <p>과정·출처 정정과 권리 요청을 동일한 운영 절차로 접수합니다.</p>
        <Link href="/copyright">저작권·정정 절차 보기</Link>
      </aside>
    </TrustLayout>
  );
}
