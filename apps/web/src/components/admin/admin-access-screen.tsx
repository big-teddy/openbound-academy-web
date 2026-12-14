"use client";

import Link from "next/link";
import { useState } from "react";
import { LockKey, ArrowRight } from "@phosphor-icons/react";
import { AuthSheet } from "@/components/auth/auth-sheet";

export function AdminAccessScreen({ status, configured, showPreview = false }: {
  status: "signed-out" | "forbidden" | "unavailable";
  configured: boolean;
  showPreview?: boolean;
}) {
  const [authOpen, setAuthOpen] = useState(false);
  const title = status === "signed-out" ? "관리자 계정으로 로그인하세요"
    : status === "forbidden" ? "관리자 권한이 없는 계정입니다"
      : "관리자 연결을 확인할 수 없습니다";
  const description = status === "signed-out"
    ? "운영 권한이 승인된 계정만 관리 공간을 이용할 수 있습니다. 일반 학습은 로그인 없이 계속할 수 있습니다."
    : status === "forbidden"
      ? "로그인만으로 운영 권한이 생기지는 않습니다. 관리자 승인이 필요한 경우 운영 담당자에게 문의해주세요."
      : configured
        ? "인증 연결 또는 계정 상태를 확인하지 못해 관리 공간을 열지 않았습니다. 잠시 후 다시 확인해주세요."
        : "이 환경에는 인증 연결이 준비되지 않았습니다. 관리자 권한을 확인할 수 있을 때까지 접근을 허용하지 않습니다.";
  return <div className="admin-surface">
    <a className="admin-skip-link" href="#main-content">본문으로 건너뛰기</a>
    <header className="admin-header">
      <Link href="/" className="admin-brand">Openbound Academy <span>관리 공간</span></Link>
      <Link href="/">학습 화면으로 <ArrowRight aria-hidden="true" /></Link>
    </header>
    <main id="main-content" tabIndex={-1} className="admin-access-main">
      <section className="admin-access-card" aria-labelledby="admin-access-title">
        <LockKey aria-hidden="true" className="admin-access-icon" />
        <h1 id="admin-access-title">{title}</h1>
        <p>{description}</p>
        <div className="admin-access-actions">
          {status === "signed-out" && configured ? <button type="button" className="admin-primary" onClick={() => setAuthOpen(true)}>관리자 로그인</button> : null}
          {status === "unavailable" && configured ? <a className="admin-primary" href="/admin">연결 다시 확인</a> : null}
          {showPreview ? <Link href="/admin/preview">관리 화면 미리보기</Link> : null}
          <Link href={status === "forbidden" ? "/account?section=overview" : "/"}>
            {status === "forbidden" ? "내 계정 확인" : "공개강의 둘러보기"}
          </Link>
        </div>
      </section>
    </main>
    <AuthSheet open={authOpen} onClose={() => setAuthOpen(false)} configured={configured} viewer={null} purpose="admin" />
  </div>;
}
