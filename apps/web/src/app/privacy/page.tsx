import type { Metadata } from "next";
import { publicSearchMetadata } from "@/lib/search-indexing";
import Link from "next/link";
import { TrustLayout } from "@/components/trust/trust-layout";
import { getPublicOperatorConfig } from "@/lib/site";

export const metadata: Metadata = {
  ...publicSearchMetadata("/privacy"),
  title: "개인정보 처리방침",
  description: "Openbound Academy가 처리하는 정보와 사용자의 데이터 통제 방법을 설명합니다.",
};

export default function PrivacyPage() {
  const operator = getPublicOperatorConfig();

  return (
    <TrustLayout
      current="privacy"
      eyebrow="개인정보 처리방침"
      title="필요한 학습 데이터만, 사용자가 통제할 수 있게"
      summary="탐색과 학습은 계정 없이 시작할 수 있습니다. 계정을 선택한 경우에도 동기화와 계정 관리에 필요한 최소 정보만 처리합니다."
    >
      <section>
        <h2>계정 없이 이용할 때</h2>
        <p>
          저장한 강의, 진도와 노트는 우선 사용자의 브라우저 저장소에 보관됩니다.
          Openbound 서버 계정과 연결되지 않으므로 브라우저 데이터 삭제, 기기 분실
          또는 다른 브라우저 사용 시 복구되지 않을 수 있습니다.
        </p>
      </section>

      <section>
        <h2>계정을 사용할 때 처리하는 정보</h2>
        <ul>
          <li>인증과 계정 관리를 위한 이메일 주소</li>
          <li>Google로 로그인을 선택하면 Google 계정 식별자, 이메일 주소와 이름 등 기본 프로필 정보</li>
          <li>선택적으로 설정한 표시 이름과 접근성·화면 환경설정</li>
          <li>저장한 강의, 과정 진행 상태와 완료 여부</li>
          <li>사용자가 직접 작성한 노트와 북마크</li>
          <li>보안·오류 대응을 위한 제한된 서버 운영 로그</li>
        </ul>
        <p>
          비밀번호, YouTube 계정 자격 증명, 결제 정보, 정밀 위치, 광고 프로필은
          수집하지 않습니다. 제품 행동 분석 도구와 광고 SDK도 현재 활성화하지
          않습니다.
        </p>
      </section>

      <section>
        <h2>Google로 로그인할 때</h2>
        <p>
          Google로 로그인을 선택하면 Google과 Supabase를 통해 본인 확인과 계정 연결을
          처리합니다. 기본 로그인·이메일·프로필 범위만 사용하며 Gmail, Drive 또는
          YouTube 계정 접근 권한은 요청하지 않습니다. 추가 Google 서비스 이용을 위한
          제공자 접근 토큰을 별도로 저장하지 않습니다.
        </p>
      </section>

      <section id="external-media" aria-labelledby="external-media-heading">
        <h2 id="external-media-heading">강의를 둘러보고 시청할 때</h2>
        <ul>
          <li><strong>강의 목록·상세:</strong> YouTube 원본 썸네일을 표시할 때 브라우저가 YouTube의 이미지 서버에 연결될 수 있습니다.</li>
          <li><strong>강의실을 열 때:</strong> 재생 버튼을 누르기 전에도 YouTube 플레이어를 불러오거나, 대학의 영상 서버에 영상 길이 등 기본 정보를 요청할 수 있습니다. 영상을 자동으로 재생하는 것은 아닙니다.</li>
          <li><strong>재생할 때:</strong> 플랫폼 안의 플레이어로 시청하면 영상 제공자는 자체 정책에 따라 재생 활동을 처리할 수 있습니다.</li>
        </ul>
        <p>
          외부 파일을 요청하면 해당 제공자에게 IP 주소 등 연결에 필요한 정보가 전달될 수 있습니다.
          YouTube 영상에는 개인정보 보호 강화 모드의 플레이어를 사용합니다. Openbound는 시청을 위해 YouTube 계정 접근 권한을 요청하지 않습니다.
        </p>
        <div className="trust-inline-links">
          <a href="https://www.youtube.com/t/terms">YouTube 이용약관</a>
          <a href="https://policies.google.com/privacy">Google 개인정보처리방침</a>
        </div>
      </section>

      <section>
        <h2>보관과 삭제</h2>
        <p>
          계정 데이터는 사용자가 계정을 유지하는 동안 보관합니다. 계정 화면에서
          데이터를 내보내거나 계정과 학습 데이터를 직접 삭제할 수 있습니다. 법적
          의무나 보안 사고 대응에 필요한 최소 기록이 있는 경우에는 목적과 보관
          범위를 별도로 고지합니다. 현재 후원·결제 정보는 처리하지 않습니다.
        </p>
      </section>

      <section>
        <h2>연령과 보호</h2>
        <p>
          Openbound는 일반 학습자를 위한 서비스이며 아동을 대상으로 개인정보를
          의도적으로 수집하지 않습니다. 거주 지역에서 보호자 동의가 필요한 연령의
          사용자는 보호자와 함께 계정 사용 여부를 결정해야 합니다. 계정 없이도
          공개강의를 이용할 수 있습니다.
        </p>
      </section>

      <section>
        <h2>문의와 권리 행사</h2>
        <p>
          열람, 정정, 내보내기, 삭제 또는 개인정보 관련 문의는 계정 화면과 아래
          운영 연락 경로를 이용할 수 있습니다.
        </p>
        {operator.contactEmail ? (
          <a href={operator.contactHref}>{operator.contactEmail}</a>
        ) : (
          <Link href="/contact">운영 연락처 준비 상태 확인</Link>
        )}
      </section>
    </TrustLayout>
  );
}
