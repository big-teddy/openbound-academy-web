"use client";

import Link from "next/link";
import type { MouseEvent, ReactNode } from "react";
import { ChartBar, SquaresFour, YoutubeLogo, ArrowsClockwise, Books, ArrowUpRight } from "@phosphor-icons/react/dist/ssr";

export type AdminSection = "overview" | "channels" | "channel" | "runs" | "metrics" | "content";
export function AdminFrame({ mode, section, children, hasUnsavedChanges = false, navigationBusy = false }: { mode: "live" | "preview"; section: AdminSection; children: ReactNode; hasUnsavedChanges?: boolean; navigationBusy?: boolean }) {
  const root = mode === "preview" ? "/admin/preview" : "/admin";
  function guardNavigation(event: MouseEvent<HTMLAnchorElement>) {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    if (navigationBusy || (hasUnsavedChanges && !window.confirm("저장하지 않은 수정 내용이 있습니다. 이 화면을 벗어나면 입력이 사라집니다. 이동할까요?"))) event.preventDefault();
  }
  const nav = [
    { id: "overview", href: root, label: "운영 대시보드", icon: SquaresFour },
    { id: "channels", href: `${root}/sources/channels`, label: "수집 채널", icon: YoutubeLogo },
    { id: "runs", href: `${root}/sources/runs`, label: "수집 실행 이력", icon: ArrowsClockwise },
    { id: "content", href: `${root}/content/courses`, label: "콘텐츠 운영", icon: Books },
    { id: "metrics", href: `${root}/analytics`, label: "서비스 현황", icon: ChartBar },
  ];
  return <div className="admin-surface admin-monitor-shell">
    <a className="admin-skip-link" href={section === "content" ? "#admin-ops-main" : "#admin-monitor-main"}>본문으로 건너뛰기</a>
    <header className="admin-monitor-header"><Link onClick={guardNavigation} aria-disabled={navigationBusy || undefined} href={root} className="admin-brand">Openbound Academy<span>관리 공간</span></Link><div><span className="admin-readonly-label">{mode === "preview" ? "개발 미리보기" : "관리자 전용"}</span>{mode === "preview" ? <Link onClick={guardNavigation} aria-disabled={navigationBusy || undefined} href="/admin">관리자 로그인</Link> : <Link onClick={guardNavigation} aria-disabled={navigationBusy || undefined} href="/account?section=overview">계정 설정</Link>}<Link onClick={guardNavigation} aria-disabled={navigationBusy || undefined} href="/">학습 화면 <ArrowUpRight size={16} aria-hidden="true" /></Link></div></header>
    <div className="admin-monitor-layout"><aside className="admin-monitor-sidebar"><p>워크스페이스</p><nav aria-label="관리 공간 메뉴">{nav.map(({ id, href, label, icon: Icon }) => <Link onClick={guardNavigation} aria-disabled={navigationBusy || undefined} key={id} href={href} aria-current={(section === "channel" ? "channels" : section) === id ? "page" : undefined}><Icon size={19} aria-hidden="true" />{label}</Link>)}</nav><div className="admin-monitor-sidebar-note"><strong>{section === "content" ? "검수 후 게시" : "읽기 전용 운영 현황"}</strong><p>{section === "content" ? "초안 저장·게시 승인과 실제 카탈로그 게시를 구분합니다." : "조회와 새로고침은 수집·게시를 실행하지 않습니다."}</p></div></aside>{children}</div>
  </div>;
}
