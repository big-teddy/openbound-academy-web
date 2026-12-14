"use client";

import Link from "next/link";
import {
  BookmarkSimple,
  ClockCounterClockwise,
  GraduationCap,
  House,
  MagnifyingGlass,
  Moon,
  PresentationChart,
  Student,
  Sun,
  UserCircle,
} from "@phosphor-icons/react";
import { useEffect, useRef, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { useThemePreference } from "@/components/theme/theme-runtime";

type Viewer = {
  id?: string;
  email: string | null;
  displayName: string | null;
  isAdmin?: boolean;
} | null;

export type DiscoveryTopShellSection =
  | "home"
  | "search"
  | "undergraduate"
  | "graduate"
  | "seminars"
  | "new"
  | "learning"
  | "account"
  | "trust";

export function DiscoveryTopShell({
  active,
  viewer = null,
  onProfile,
  surface = "solid",
  searchActive = false,
  savedCount = 0,
}: {
  active: DiscoveryTopShellSection;
  viewer?: Viewer;
  onProfile?: () => void;
  surface?: "media" | "solid";
  searchActive?: boolean;
  savedCount?: number;
}) {
  const [isScrolled, setIsScrolled] = useState(false);
  const [themeStatus, setThemeStatus] = useState("");
  const [navOverflow, setNavOverflow] = useState({
    hasOverflow: false,
    canScrollStart: false,
    canScrollEnd: false,
  });
  const navRef = useRef<HTMLElement>(null);
  const activeNavItemRef = useRef<HTMLAnchorElement>(null);
  const { theme, setTheme } = useThemePreference();

  useEffect(() => {
    let frame = 0;
    const update = () => {
      window.cancelAnimationFrame(frame);
      frame = window.requestAnimationFrame(() => {
        setIsScrolled(window.scrollY > 16);
      });
    };

    update();
    window.addEventListener("scroll", update, { passive: true });
    return () => {
      window.cancelAnimationFrame(frame);
      window.removeEventListener("scroll", update);
    };
  }, []);

  useEffect(() => {
    const nav = navRef.current;
    if (!nav) return;

    const updateOverflow = () => {
      const maxScrollLeft = Math.max(0, nav.scrollWidth - nav.clientWidth);
      const next = {
        hasOverflow: maxScrollLeft > 1,
        canScrollStart: nav.scrollLeft > 2,
        canScrollEnd: nav.scrollLeft < maxScrollLeft - 2,
      };
      setNavOverflow((previous) =>
        previous.hasOverflow === next.hasOverflow &&
        previous.canScrollStart === next.canScrollStart &&
        previous.canScrollEnd === next.canScrollEnd
          ? previous
          : next,
      );
    };

    const alignActiveItem = () => {
      const activeItem = activeNavItemRef.current;
      const maxScrollLeft = Math.max(0, nav.scrollWidth - nav.clientWidth);
      if (activeItem && maxScrollLeft > 1) {
        const centeredLeft =
          activeItem.offsetLeft - (nav.clientWidth - activeItem.offsetWidth) / 2;
        nav.scrollTo({
          left: Math.min(maxScrollLeft, Math.max(0, centeredLeft)),
          behavior: "auto",
        });
      } else if (maxScrollLeft <= 1 && nav.scrollLeft) {
        nav.scrollTo({ left: 0, behavior: "auto" });
      }
      updateOverflow();
    };

    const frame = window.requestAnimationFrame(alignActiveItem);
    nav.addEventListener("scroll", updateOverflow, { passive: true });
    let measuredWidth = nav.clientWidth;
    const resizeObserver = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(() => {
      if (measuredWidth === nav.clientWidth) {
        updateOverflow();
        return;
      }
      measuredWidth = nav.clientWidth;
      // Recenter only when the actual navigation viewport changes, not when
      // the learner scrolls it by touch, keyboard, or trackpad.
      alignActiveItem();
    });
    resizeObserver?.observe(nav);

    return () => {
      window.cancelAnimationFrame(frame);
      nav.removeEventListener("scroll", updateOverflow);
      resizeObserver?.disconnect();
    };
  }, [active, searchActive]);

  const switchTheme = async () => {
    const previousTheme = theme;
    const nextTheme = theme === "light" ? "dark" : "light";
    setTheme(nextTheme);
    setThemeStatus(
      nextTheme === "light"
        ? "라이트 테마를 적용했습니다."
        : "다크 테마를 적용했습니다.",
    );

    if (!viewer?.id) return;
    const supabase = createClient();
    const { error } = supabase
      ? await supabase
          .from("profiles")
          .update({ theme_preference: nextTheme })
          .eq("user_id", viewer.id)
      : { error: new Error("unavailable") };

    if (error) {
      setTheme(previousTheme);
      setThemeStatus("테마 설정을 저장하지 못해 이전 테마로 돌아갔습니다.");
    }
  };

  const primaryItems = [
    { href: "/", label: "홈", fullLabel: "홈", compactLabel: "홈", id: "home", icon: House },
    {
      href: "/undergraduate",
      label: "학부 강의",
      fullLabel: "학부 강의",
      compactLabel: "학부",
      id: "undergraduate",
      icon: Student,
    },
    {
      href: "/graduate",
      label: "대학원 강의",
      fullLabel: "대학원 강의",
      compactLabel: "대학원",
      id: "graduate",
      icon: GraduationCap,
    },
    {
      href: "/seminars",
      label: "세미나·특강",
      fullLabel: "세미나·특강",
      compactLabel: "특강",
      id: "seminars",
      icon: PresentationChart,
    },
    {
      href: "/new",
      label: "새 콘텐츠",
      fullLabel: "새로 추가된 콘텐츠",
      compactLabel: "신규",
      id: "new",
      icon: ClockCounterClockwise,
    },
  ] as const;

  return (
    <header
      className={`discovery-top-shell ${isScrolled ? "is-scrolled" : ""}`}
      data-surface={surface}
      data-search-active={searchActive ? "true" : "false"}
      aria-label="Openbound Academy 전역 탐색"
    >
      <a
        className="top-shell-skip-link"
        href="#main-content"
        onClick={(event) => {
          const main = document.getElementById("main-content");
          if (!main) return;
          event.preventDefault();
          if (!main.hasAttribute("tabindex")) main.tabIndex = -1;
          main.focus({ preventScroll: true });
          main.scrollIntoView({ block: "start", behavior: "auto" });
        }}
      >
        본문으로 건너뛰기
      </a>
      <Link prefetch={false} className="top-shell-brand" href="/" aria-label="Openbound Academy 홈">
        <span aria-hidden="true">
          <GraduationCap weight="fill" />
        </span>
        <strong>Openbound Academy</strong>
      </Link>

      <Link
        prefetch={false}
        className={`top-shell-search ${
          active === "search" || searchActive ? "is-active" : ""
        }`}
        href="/search"
        aria-label="검색"
        aria-current={active === "search" ? "page" : undefined}
        title="검색 (⌘K 또는 Ctrl+K)"
        aria-keyshortcuts="Meta+K Control+K /"
      >
        <MagnifyingGlass weight={active === "search" || searchActive ? "fill" : "regular"} />
        <span>검색</span>
        <small className="top-shell-compact-label" aria-hidden="true">검색</small>
        <kbd aria-hidden="true">⌘K</kbd>
      </Link>

      <span className="top-shell-divider" aria-hidden="true" />

      <div
        className="top-shell-nav-viewport"
        data-overflow={navOverflow.hasOverflow ? "true" : "false"}
        data-can-scroll-start={navOverflow.canScrollStart ? "true" : "false"}
        data-can-scroll-end={navOverflow.canScrollEnd ? "true" : "false"}
      >
        <nav className="top-shell-nav" aria-label="주요 탐색" ref={navRef}>
          {primaryItems.map((item) => {
            const Icon = item.icon;
            const isActive = active === item.id;
            return (
              <Link
                prefetch={false}
                href={item.href}
                className={isActive ? "is-active" : ""}
                aria-label={item.fullLabel}
                aria-current={active === item.id ? "page" : undefined}
                title={item.fullLabel}
                key={item.id}
                ref={isActive ? activeNavItemRef : undefined}
              >
                <Icon weight={isActive ? "fill" : "regular"} />
                <span>{item.label}</span>
                <small className="top-shell-compact-label" aria-hidden="true">
                  {item.compactLabel}
                </small>
              </Link>
            );
          })}
        </nav>
      </div>

      <span className="top-shell-divider" aria-hidden="true" />

      <Link
        prefetch={false}
        className={`top-shell-learning ${active === "learning" ? "is-active" : ""}`}
        href="/my-learning?tab=in-progress"
        aria-label="내 학습"
        aria-current={active === "learning" ? "page" : undefined}
        title="내 학습"
      >
        <BookmarkSimple weight={active === "learning" ? "fill" : "regular"} />
        <span>내 학습</span>
        <small className="top-shell-compact-label" aria-hidden="true">
          학습
        </small>
        {savedCount > 0 ? (
          <em aria-label={`저장된 강의 ${savedCount}개`}>{savedCount}</em>
        ) : null}
      </Link>

      <button
        className="top-shell-theme"
        type="button"
        onClick={() => void switchTheme()}
        aria-label={
          theme === "light"
            ? "다크 테마로 전환"
            : "라이트 테마로 전환"
        }
        title={theme === "light" ? "다크 테마" : "라이트 테마"}
      >
        {theme === "light" ? <Moon weight="fill" /> : <Sun weight="fill" />}
      </button>

      {viewer ? (
        <Link
          prefetch={false}
          className={`top-shell-profile ${
            active === "account" ? "is-active" : ""
          }`}
          href={viewer.isAdmin ? "/admin" : "/account?section=overview"}
          aria-label={viewer.isAdmin ? "관리 공간" : "내 계정"}
          aria-current={active === "account" ? "page" : undefined}
          title={viewer.isAdmin ? "관리 공간" : "내 계정"}
        >
          <UserCircle weight="fill" />
          <span>{viewer.displayName ?? "계정"}</span>
          <small className="top-shell-compact-label" aria-hidden="true">
            계정
          </small>
        </Link>
      ) : onProfile ? (
        <button
          className={`top-shell-profile ${
            active === "account" ? "is-active" : ""
          }`}
          type="button"
          aria-label="로그인"
          aria-current={active === "account" ? "page" : undefined}
          title="로그인"
          onClick={onProfile}
        >
          <UserCircle weight="fill" />
          <span>로그인</span>
          <small className="top-shell-compact-label" aria-hidden="true">
            로그인
          </small>
        </button>
      ) : (
        <Link
          prefetch={false}
          className={`top-shell-profile ${active === "account" ? "is-active" : ""}`}
          href="/account"
          aria-current={active === "account" ? "page" : undefined}
          aria-label="계정"
          title="계정"
        >
          <UserCircle weight="fill" />
          <span>계정</span>
          <small className="top-shell-compact-label" aria-hidden="true">
            계정
          </small>
        </Link>
      )}

      <span className="sr-only" role="status" aria-live="polite">
        {themeStatus}
      </span>
    </header>
  );
}
