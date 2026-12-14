import type { Metadata } from "next";
import { publicSearchMetadata } from "@/lib/search-indexing";
import Link from "next/link";
import { TrustLayout } from "@/components/trust/trust-layout";

export const metadata: Metadata = {
  ...publicSearchMetadata("/terms"),
  title: "이용약관",
  description: "Openbound Academy의 무료 학습 서비스 이용 조건을 안내합니다.",
};

export default function TermsPage() {
  return (
    <TrustLayout
      current="terms"
      eyebrow="이용약관"
      title="무료 공개강의를 존중하며 이용하는 약속"
      summary="Openbound를 이용하면 아래 조건과, 임베드된 콘텐츠를 이용하는 범위에서 YouTube 이용약관에 동의하는 것으로 봅니다."
    >
      <section>
        <h2>서비스의 성격</h2>
        <p>
          Openbound는 외부에서 공식 공개된 교육 콘텐츠를 발견하고 학습하기 쉽게
          정리하는 비영리 서비스입니다. 강의 자체를 판매하거나 대학의 학점·학위·공식
          수료증을 발급하지 않습니다.
        </p>
      </section>

      <section>
        <h2>콘텐츠와 지식재산권</h2>
        <p>
          강의 영상, 썸네일, 대학명, 교수자명과 관련 자료의 권리는 각 제공자와
          권리자에게 있습니다. Openbound의 분류·설명·인터페이스를 제외한 원본
          콘텐츠를 다운로드, 재배포하거나 제공자의 제한을 우회할 권리를 부여하지
          않습니다.
        </p>
      </section>

      <section>
        <h2>YouTube 이용 조건</h2>
        <p>
          YouTube 플레이어와 API를 사용하는 기능에는 YouTube 이용약관과 Google의
          개인정보처리방침이 함께 적용됩니다.
        </p>
        <div className="trust-inline-links">
          <a href="https://www.youtube.com/t/terms">YouTube 이용약관</a>
          <a href="https://policies.google.com/privacy">Google 개인정보처리방침</a>
        </div>
      </section>

      <section>
        <h2>허용되지 않는 이용</h2>
        <ul>
          <li>서비스, 인증, 접근 제어나 제공자 제한을 우회하는 행위</li>
          <li>다른 사용자의 계정 또는 학습 데이터에 접근하려는 행위</li>
          <li>서비스를 방해하는 자동화 요청, 스팸 또는 악성 코드 전송</li>
          <li>대학·강사·Openbound의 제휴나 보증을 허위로 주장하는 행위</li>
          <li>관련 법률이나 제3자의 권리를 침해하는 행위</li>
        </ul>
      </section>

      <section>
        <h2>가용성과 변경</h2>
        <p>
          원본 영상의 삭제, 지역 제한, 임베드 제한 또는 출처 변경으로 일부 강의를
          재생하지 못할 수 있습니다. Openbound는 이를 숨기지 않고 공식 출처로
          돌아가는 복구 경로를 제공합니다. 중대한 정책 변경은 이 페이지의 정책
          버전과 함께 고지합니다.
        </p>
      </section>

      <aside className="trust-callout">
        <strong>정정이나 삭제 요청이 필요한가요?</strong>
        <Link href="/copyright">저작권·정정 요청 절차 보기</Link>
      </aside>
    </TrustLayout>
  );
}
