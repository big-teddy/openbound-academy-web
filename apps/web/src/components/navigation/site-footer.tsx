import Link from "next/link";
import { getPublicOperatorConfig } from "@/lib/site";

const policyLinks = [
  { href: "/about", label: "서비스 소개" },
  { href: "/privacy", label: "개인정보" },
  { href: "/terms", label: "이용약관" },
  { href: "/copyright", label: "저작권·정정" },
  { href: "/accessibility", label: "접근성" },
  { href: "/contact", label: "문의" },
];

export function SiteFooter() {
  const operator = getPublicOperatorConfig();

  return (
    <footer className="site-footer" aria-label="Openbound 운영 및 정책">
      <div className="site-footer-inner">
        <div className="site-footer-identity">
          <strong>Openbound Academy</strong>
          <p>
            대학과 대학원이 공식 공개한 강의를 발견하고 학습하기 쉽게 정리하는
            비영리 오픈 러닝 플랫폼입니다.
          </p>
          <p>
            대학·강사·YouTube와 제휴하거나 이들을 대표하지 않으며, 강의의 권리는
            각 제공자와 권리자에게 있습니다.
          </p>
          <nav className="footer-learning-nav" aria-label="학습 바로가기">
            <Link href="/search">강의 찾기</Link>
            <Link href="/my-learning">내 학습</Link>
          </nav>
        </div>

        <div className="site-footer-policies">
          <h2 className="site-footer-group-title" id="site-footer-policy-title">서비스 정책</h2>
          <nav aria-labelledby="site-footer-policy-title">
            {policyLinks.map((item) => (
              <Link href={item.href} key={item.href}>
                {item.label}
              </Link>
            ))}
            <a href="https://www.youtube.com/t/terms">YouTube 약관</a>
          </nav>
        </div>

        <div className="site-footer-operation">
          <h2 className="site-footer-group-title">운영과 문의</h2>
          <p>광고·유료 강의·유료 등급 없이 운영합니다.</p>
          {operator.operatorName ? <p>운영: {operator.operatorName}</p> : null}
          {operator.contactEmail ? (
            <a href={operator.contactHref}>{operator.contactEmail}</a>
          ) : (
            <Link href="/contact">운영 연락처 준비 상태 확인</Link>
          )}
        </div>
      </div>
    </footer>
  );
}
