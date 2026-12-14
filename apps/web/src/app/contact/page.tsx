import type { Metadata } from "next";
import { publicSearchMetadata } from "@/lib/search-indexing";
import { TrustLayout } from "@/components/trust/trust-layout";
import { getPublicOperatorConfig } from "@/lib/site";

export const metadata: Metadata = {
  title: "문의",
  ...publicSearchMetadata("/contact"),
  description: "Openbound Academy 운영, 계정, 접근성 및 콘텐츠 정정 문의 경로입니다.",
};

export default function ContactPage() {
  const operator = getPublicOperatorConfig();

  return (
    <TrustLayout
      current="contact"
      eyebrow="문의"
      title="문의"
      summary={operator.isComplete ? "계정, 개인정보, 접근성, 콘텐츠 정정과 권리 요청에 관한 연락 방법을 안내합니다." : "공개 전 준비 단계입니다. 현재 지원 범위와 운영 연락처 준비 상태를 안내합니다."}
    >
      <section>
        <h2>연락 방법</h2>
        {operator.contactEmail ? (
          <>
            <p>
              아래 이메일로 페이지 주소와 수행하려던 작업을 함께 보내주세요. 계정
              문의에는 비밀번호나 로그인 링크를 포함하지 마세요.
            </p>
            <a className="trust-primary-link" href={operator.contactHref}>
              {operator.contactEmail}
            </a>
          </>
        ) : (
          <div className="trust-launch-hold" role="status">
            <strong>공식 지원 창구를 준비하고 있습니다</strong>
            <p>
              운영 주체와 공식 이메일이 연결되기 전에는 이 페이지에서 문의를 접수하지 않습니다.
              비밀번호, 로그인 링크나 개인정보를 보내지 마세요. 공개강의는 로그인 없이 이용할 수 있습니다.
            </p>
          </div>
        )}
      </section>

      <section>
        <h2>빠른 분류</h2>
        <dl className="trust-definition-list">
          <div><dt>계정·개인정보</dt><dd>로그인, 내보내기, 삭제, 데이터 처리 문의</dd></div>
          <div><dt>콘텐츠·출처</dt><dd>과정명, 대학, 교수자, 회차와 공식 출처 정정</dd></div>
          <div><dt>저작권</dt><dd>권리자 요청, 임베드 중단과 공개 보류</dd></div>
          <div><dt>접근성</dt><dd>키보드, 화면 확대, 자막과 보조기술 문제</dd></div>
          <div><dt>보안</dt><dd>취약점의 재현 방법과 영향 범위</dd></div>
        </dl>
      </section>
    </TrustLayout>
  );
}
