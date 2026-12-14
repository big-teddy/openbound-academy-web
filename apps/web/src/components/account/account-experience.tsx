"use client";

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import {
  ArrowRight,
  Check,
  Database,
  DeviceMobile,
  Eye,
  GraduationCap,
  HandHeart,
  Info,
  LockKey,
  Monitor,
  PersonArmsSpread,
  ShieldCheck,
  SignIn,
  SignOut,
  SlidersHorizontal,
  UserCircle,
  Warning,
  X,
} from "@phosphor-icons/react";
import { FormEvent, useCallback, useEffect, useRef, useState } from "react";
import { AuthSheet } from "@/components/auth/auth-sheet";
import { AccountDataControls } from "@/components/account/account-data-controls";
import { GlobalCourseSearch } from "@/components/discovery/global-course-search";
import {
  useAccessibleDialog,
} from "@/components/ui/use-accessible-dialog";
import { useGlobalSearchShortcut } from "@/components/navigation/use-global-search-shortcut";
import {
  applyAccountPreferences,
} from "@/components/account/preference-runtime";
import { applyThemePreference } from "@/components/theme/theme-runtime";
import { DiscoveryTopShell } from "@/components/navigation/discovery-top-shell";
import type { HomeCatalog } from "@/data/catalog";
import type { AccountPreferences } from "@/lib/supabase/server";
import { createClient } from "@/lib/supabase/client";
import type { Database as SupabaseDatabase } from "@/lib/supabase/database.types";
import { hasPendingLocalLearnerData } from "@/lib/learning/local-learner-data";

type ProfileUpdate =
  SupabaseDatabase["public"]["Tables"]["profiles"]["Update"];

type AccountSection =
  | "overview"
  | "preferences"
  | "sessions"
  | "data"
  | "support";

type ViewerState =
  | { configured: false; user: null; preferences: null }
  | {
      configured: true;
      user: {
        id: string;
        email: string | null;
        displayName: string | null;
        isAdmin?: boolean;
      } | null;
      preferences: AccountPreferences | null;
    };

const sections: Array<{
  id: AccountSection;
  label: string;
  description: string;
  icon: typeof UserCircle;
}> = [
  {
    id: "overview",
    label: "개요",
    description: "계정 접근과 빠른 이동",
    icon: UserCircle,
  },
  {
    id: "preferences",
    label: "환경설정",
    description: "표시 이름과 접근성",
    icon: SlidersHorizontal,
  },
  {
    id: "sessions",
    label: "세션",
    description: "로그인 범위와 종료",
    icon: Monitor,
  },
  {
    id: "data",
    label: "개인정보 및 데이터",
    description: "보관 범위와 외부 연결",
    icon: Database,
  },
  {
    id: "support",
    label: "Openbound 후원",
    description: "비영리 운영 원칙",
    icon: HandHeart,
  },
];

function normalizeSection(value: string | null): AccountSection {
  return sections.some((section) => section.id === value)
    ? (value as AccountSection)
    : "overview";
}

function maskEmail(email: string | null) {
  if (!email) return "이메일 정보 없음";
  const [name, domain] = email.split("@");
  if (!domain) return email;
  return `${name.slice(0, 1)}${"•".repeat(Math.min(Math.max(name.length - 1, 3), 7))}@${domain}`;
}

function OverviewSection({
  email,
  displayName,
  onNavigate,
  onSignOut,
}: {
  email: string | null;
  displayName: string | null;
  onNavigate: (section: AccountSection) => void;
  onSignOut: () => void;
}) {
  return (
    <div className="account-section-stack">
      <section className="account-settings-group">
        <div className="account-group-heading">
          <span><LockKey weight="duotone" /></span>
          <div>
            <h2>계정 접근</h2>
          </div>
        </div>
        <dl className="account-definition-list">
          <div><dt>표시 이름</dt><dd>{displayName ?? "설정하지 않음"}</dd></div>
          <div><dt>이메일</dt><dd>{email ?? "이메일 정보 없음"}</dd></div>
          <div><dt>현재 브라우저</dt><dd><i /> 활성</dd></div>
        </dl>
      </section>

      <section className="account-settings-group">
        <div className="account-group-heading">
          <span><ArrowRight weight="bold" /></span>
          <div><h2>빠른 이동</h2></div>
        </div>
        <div className="account-action-list">
          <button type="button" onClick={() => onNavigate("preferences")}>
            <span><strong>환경설정</strong><small>표시 이름과 접근성 재정의</small></span>
            <ArrowRight />
          </button>
          <button type="button" onClick={() => onNavigate("data")}>
            <span><strong>개인정보 및 데이터</strong><small>보관하는 정보와 외부 재생 경계</small></span>
            <ArrowRight />
          </button>
          <button type="button" onClick={() => onNavigate("sessions")}>
            <span><strong>세션 관리</strong><small>현재·다른·모든 세션 종료 범위</small></span>
            <ArrowRight />
          </button>
        </div>
      </section>

      <button className="account-signout-primary" type="button" onClick={onSignOut}>
        <SignOut /> 이 브라우저에서 로그아웃
      </button>
    </div>
  );
}

function PreferencesSection({
  viewerId,
  initialPreferences,
  fallbackDisplayName,
  onNotice,
}: {
  viewerId: string;
  initialPreferences: AccountPreferences;
  fallbackDisplayName: string | null;
  onNotice: (message: string) => void;
}) {
  const router = useRouter();
  const [preferences, setPreferences] = useState(initialPreferences);
  const [displayName, setDisplayName] = useState(
    initialPreferences.displayName ?? fallbackDisplayName ?? "",
  );
  const [saving, setSaving] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const readOnly = preferences.accountStatus !== "active";
  const displayNameChanged = displayName.trim() !== (preferences.displayName ?? fallbackDisplayName ?? "").trim();

  const persist = async (
    field: keyof Pick<
      AccountPreferences,
      | "displayName"
      | "theme"
      | "reducedMotion"
      | "reducedTransparency"
      | "increasedContrast"
    >,
    value: string | boolean | null,
  ) => {
    if (readOnly || saving) return;
    setSaveError(null);
    const previous = preferences;
    const next = { ...preferences, [field]: value } as AccountPreferences;
    setPreferences(next);
    applyAccountPreferences(next);
    if (field === "theme" && typeof value === "string") {
      applyThemePreference(value as AccountPreferences["theme"]);
    }
    setSaving(field);

    const supabase = createClient();
    const profileUpdate: ProfileUpdate = {};
    if (field === "displayName") {
      profileUpdate.display_name = typeof value === "string" ? value : null;
    }
    if (field === "theme") {
      profileUpdate.theme_preference = value as AccountPreferences["theme"];
    }
    if (field === "reducedMotion") {
      profileUpdate.reduced_motion_override = value === true ? true : null;
    }
    if (field === "reducedTransparency") {
      profileUpdate.reduced_transparency_override = value === true ? true : null;
    }
    if (field === "increasedContrast") {
      profileUpdate.increased_contrast_override = value === true ? true : null;
    }
    const { error } = supabase
      ? await supabase
          .from("profiles")
          .update(profileUpdate)
          .eq("user_id", viewerId)
      : { error: new Error("unavailable") };

    setSaving(null);
    if (error) {
      setPreferences(previous);
      applyAccountPreferences(previous);
      if (field === "theme") applyThemePreference(previous.theme);
      setSaveError("환경설정을 저장하지 못했습니다. 기존 설정을 유지합니다. 입력을 확인하고 다시 시도할 수 있습니다.");
      return;
    }
    onNotice("환경설정을 계정에 저장했습니다.");
    router.refresh();
  };

  const submitDisplayName = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!displayNameChanged) return;
    const normalized = displayName.trim();
    void persist("displayName", normalized || null);
  };

  const booleanValue = (value: string) => (value === "enabled" ? true : null);

  return (
    <div className="account-section-stack">
      {readOnly ? (
        <div className="account-inline-warning" role="status">
          <Warning weight="fill" /> 계정 처리 중에는 설정을 새로 변경할 수 없습니다.
        </div>
      ) : null}
      {saveError ? <p className="account-inline-warning" role="alert"><Warning weight="fill" aria-hidden="true" /> {saveError}</p> : null}

      <section className="account-settings-group">
        <div className="account-group-heading">
          <span><UserCircle weight="duotone" /></span>
          <div><h2>표시 이름</h2></div>
        </div>
        <p className="account-group-description">
          내비게이션에서만 사용하며 공개 프로필이나 학습 순위는 만들지 않습니다.
        </p>
        <form className="account-name-form" onSubmit={submitDisplayName}>
          <label htmlFor="account-display-name">표시 이름</label>
          <div>
            <input
              id="account-display-name"
              value={displayName}
              maxLength={80}
              disabled={readOnly || Boolean(saving)}
              onChange={(event) => setDisplayName(event.target.value)}
              placeholder="선택 사항"
            />
            <button type="submit" disabled={readOnly || Boolean(saving) || !displayNameChanged}>
              {saving === "displayName" ? "저장 중…" : "저장"}
            </button>
          </div>
        </form>
      </section>

      <section className="account-settings-group">
        <div className="account-group-heading">
          <span><Eye weight="duotone" /></span>
          <div><h2>화면 테마</h2></div>
        </div>
        <p className="account-group-description">
          눈에 편한 밝기를 선택하세요. 테마를 바꿔도 콘텐츠와 화면 배치는 유지됩니다.
        </p>
        <div className="account-preference-list">
          <label>
            <span>
              <strong>테마</strong>
              <small>라이트 또는 다크 모드로 화면 밝기를 바꿉니다.</small>
            </span>
            <select
              name="theme"
              aria-label="화면 테마"
              value={preferences.theme}
              disabled={readOnly || Boolean(saving)}
              onChange={(event) =>
                void persist(
                  "theme",
                  event.target.value as AccountPreferences["theme"],
                )
              }
            >
              <option value="light">라이트</option>
              <option value="dark">다크</option>
            </select>
          </label>
        </div>
      </section>

      <section className="account-settings-group">
        <div className="account-group-heading">
          <span><PersonArmsSpread weight="duotone" /></span>
          <div><h2>접근성</h2></div>
        </div>
        <p className="account-group-description">
          시스템 설정을 기본으로 따르며, 필요한 항목만 이 계정에서 더 엄격하게 적용합니다.
        </p>
        <div className="account-preference-list">
          <label>
            <span><strong>동작</strong><small>전환과 자동 애니메이션을 최소화합니다.</small></span>
            <select
              name="reducedMotion"
              aria-label="동작 설정"
              value={preferences.reducedMotion ? "enabled" : "system"}
              disabled={readOnly || Boolean(saving)}
              onChange={(event) => void persist("reducedMotion", booleanValue(event.target.value))}
            >
              <option value="system">시스템 설정 따르기</option>
              <option value="enabled">동작 줄이기</option>
            </select>
          </label>
          <label>
            <span><strong>투명도</strong><small>반투명 배경을 불투명하게 바꿔 내용을 더 또렷하게 표시합니다.</small></span>
            <select
              name="reducedTransparency"
              aria-label="투명도 설정"
              value={preferences.reducedTransparency ? "enabled" : "system"}
              disabled={readOnly || Boolean(saving)}
              onChange={(event) => void persist("reducedTransparency", booleanValue(event.target.value))}
            >
              <option value="system">시스템 설정 따르기</option>
              <option value="enabled">투명도 줄이기</option>
            </select>
          </label>
          <label>
            <span><strong>대비</strong><small>텍스트와 컨트롤 경계를 더 분명하게 표시합니다.</small></span>
            <select
              name="increasedContrast"
              aria-label="대비 설정"
              value={preferences.increasedContrast ? "enabled" : "system"}
              disabled={readOnly || Boolean(saving)}
              onChange={(event) => void persist("increasedContrast", booleanValue(event.target.value))}
            >
              <option value="system">시스템 설정 따르기</option>
              <option value="enabled">대비 높이기</option>
            </select>
          </label>
        </div>
      </section>

    </div>
  );
}

function SessionsSection({ onSignOut }: { onSignOut: (scope: "local" | "others" | "global") => void }) {
  return (
    <div className="account-section-stack">
      <section className="account-settings-group">
        <div className="account-group-heading">
          <span><Monitor weight="duotone" /></span>
          <div><h2>현재 브라우저</h2></div>
        </div>
        <div className="account-session-row">
          <span><Monitor /><strong>이 브라우저</strong><small><i /> 지금 활성</small></span>
          <button type="button" onClick={() => onSignOut("local")}>로그아웃</button>
        </div>
      </section>

      <section className="account-settings-group">
        <div className="account-group-heading">
          <span><DeviceMobile weight="duotone" /></span>
          <div><h2>다른 세션</h2></div>
        </div>
        <p className="account-group-description">
          다른 기기의 이름과 위치 목록은 현재 제공하지 않습니다. 아래에서 로그아웃할 범위를 선택할 수 있습니다.
        </p>
        <div className="account-session-actions">
          <button type="button" onClick={() => onSignOut("others")}>
            다른 브라우저와 기기에서 로그아웃
          </button>
          <button type="button" onClick={() => onSignOut("global")}>
            모든 세션에서 로그아웃
          </button>
        </div>
      </section>

      <div className="account-honesty-note">
        <ShieldCheck weight="fill" />
        <p>다른 기기의 로그아웃이 완전히 반영되기까지 시간이 걸릴 수 있습니다. 계정 삭제 등 민감한 작업에서는 로그인 상태를 다시 확인합니다.</p>
      </div>
    </div>
  );
}

function DataSection({ viewerId }: { viewerId: string }) {
  return (
    <div className="account-section-stack">
      <section className="account-settings-group">
        <div className="account-group-heading">
          <span><Database weight="duotone" /></span>
          <div><h2>보관하는 개인 데이터</h2></div>
        </div>
        <ul className="account-data-list">
          <li><Check /> 계정 이메일과 적용된 접근성 설정</li>
          <li><Check /> 저장한 강의와 학습 진행·완료 상태</li>
          <li><Check /> 사용자가 직접 작성한 노트와 북마크</li>
        </ul>
      </section>

      <section className="account-settings-group">
        <div className="account-group-heading">
          <span><Eye weight="duotone" /></span>
          <div><h2>공식 제공자 연결</h2></div>
        </div>
        <p className="account-group-description">
          원본 썸네일이나 강의실을 불러올 때는 재생 전에도 YouTube 또는 대학의 영상 서버에 연결될 수 있습니다.
          {" "}<Link href="/privacy#external-media">외부 연결 시점과 전달 정보 보기</Link>
        </p>
      </section>

      <section className="account-settings-group account-data-controls">
        <div className="account-group-heading">
          <span><LockKey weight="duotone" /></span>
          <div><h2>내보내기와 계정 삭제</h2></div>
        </div>
        <AccountDataControls key={viewerId} viewerId={viewerId} />
      </section>
    </div>
  );
}

function SupportSection() {
  return (
    <div className="account-section-stack">
      <section className="account-settings-group">
        <div className="account-group-heading">
          <span><HandHeart weight="duotone" /></span>
          <div><h2>Openbound를 자발적으로 후원하기</h2></div>
        </div>
        <p className="account-group-description">
          Openbound는 무료 비영리 학습 서비스입니다. 향후 자발적 후원은 호스팅, 카탈로그 검증과 필수
          운영비에만 사용하며 강의 접근·추천 순위·배지·지원 우선순위와 연결하지 않습니다.
        </p>
        <div className="account-honesty-note is-contained">
          <Info weight="fill" />
          <p>후원 제공자와 영수증·반복 후원 관리 경계가 정해지기 전에는 결제 버튼을 노출하지 않습니다.</p>
        </div>
      </section>
    </div>
  );
}

export function AccountExperience({
  viewer,
  catalog,
}: {
  viewer: ViewerState;
  catalog: HomeCatalog;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const activeSection = normalizeSection(searchParams.get("section"));
  const [authOpen, setAuthOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [signOutScope, setSignOutScope] = useState<"local" | "others" | "global" | null>(null);
  const [signingOut, setSigningOut] = useState(false);
  const [signOutHasPendingData, setSignOutHasPendingData] = useState(false);
  const [signOutError, setSignOutError] = useState<string | null>(null);
  const signOutCancelRef = useRef<HTMLButtonElement>(null);
  const sectionHeadingRef = useRef<HTMLHeadingElement>(null);
  const requestedSectionFocus = useRef<{ section: AccountSection; from: Element | null } | null>(null);
  const closeSignOutDialog = useCallback(() => {
    if (!signingOut) {
      setSignOutScope(null);
      setSignOutError(null);
    }
  }, [signingOut]);
  const { backdropRef: signOutBackdropRef, dialogRef: signOutDialogRef } =
    useAccessibleDialog({
      open: Boolean(signOutScope),
      onClose: closeSignOutDialog,
      initialFocusRef: signOutCancelRef,
    });

  useGlobalSearchShortcut(setSearchOpen);

  const navigate = (section: AccountSection) => {
    const next = new URLSearchParams(searchParams.toString());
    next.set("section", section);
    next.delete("auth");
    requestedSectionFocus.current = { section, from: document.activeElement };
    router.push(`${pathname}?${next.toString()}`, { scroll: false });
  };

  useEffect(() => {
    const request = requestedSectionFocus.current;
    requestedSectionFocus.current = null;
    if (request?.section !== activeSection) return;
    const current = document.activeElement;
    if (current === document.body || current === request.from || !current) {
      sectionHeadingRef.current?.focus();
    }
  }, [activeSection]);

  useEffect(() => {
    const authStatus = searchParams.get("auth");
    if (!authStatus) return;
    const frame = window.requestAnimationFrame(() => {
      if (authStatus === "success") setNotice("로그인되었습니다. 계정 정보를 불러왔습니다.");
      if (authStatus === "failed") {
        setNotice("링크를 요청한 브라우저에서 가장 최근 이메일 링크를 열거나 새 링크를 요청해주세요.");
      }
      if (authStatus === "unavailable") setNotice("로그인 연결을 사용할 수 없습니다.");
      const next = new URLSearchParams(searchParams.toString());
      next.delete("auth");
      router.replace(`${pathname}?${next.toString()}`, { scroll: false });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [pathname, router, searchParams]);

  useEffect(() => {
    if (!notice) return;
    const timeout = window.setTimeout(() => setNotice(null), 3600);
    return () => window.clearTimeout(timeout);
  }, [notice]);

  const requestSignOut = (scope: "local" | "others" | "global") => {
    setSignOutError(null);
    setSignOutHasPendingData(
      scope !== "others" &&
        hasPendingLocalLearnerData(viewer.user?.id ?? null),
    );
    setSignOutScope(scope);
  };

  const confirmSignOut = async () => {
    if (!signOutScope) return;
    const supabase = createClient();
    if (!supabase) {
      setSignOutError("로그아웃 연결을 사용할 수 없습니다. 로그인 상태는 유지됩니다.");
      return;
    }
    setSigningOut(true);
    const { error } = await supabase.auth.signOut({ scope: signOutScope });
    setSigningOut(false);
    if (error) {
      setSignOutError("세션을 종료하지 못했습니다. 로그인 상태는 유지됩니다. 잠시 후 다시 시도해주세요.");
      return;
    }
    setSignOutScope(null);
    setSignOutHasPendingData(false);
    setSignOutError(null);
    if (signOutScope === "others") {
      setNotice("현재 브라우저를 제외한 다른 세션에서 로그아웃했습니다.");
      return;
    }
    applyAccountPreferences(null);
    router.replace("/");
    router.refresh();
  };

  const activeDefinition = sections.find((section) => section.id === activeSection)!;
  const ActiveIcon = activeDefinition.icon;
  const accountPreferences = viewer.preferences ?? {
    displayName: null,
    theme: "light" as const,
    reducedMotion: null,
    reducedTransparency: null,
    increasedContrast: null,
    accountStatus: "active",
  };

  return (
    <div className="account-experience">
      <DiscoveryTopShell
        active="account"
        viewer={viewer.user}
        onProfile={viewer.configured ? () => setAuthOpen(true) : undefined}
        searchActive={searchOpen}
      />

      <main id="main-content" className="account-main">
        <header className="account-header">
          <div>
            <h1>계정</h1>
            <p>
              {viewer.user
                ? `${maskEmail(viewer.user.email)}로 로그인됨`
                : viewer.configured ? "계정 설정과 개인 데이터 관리는 로그인한 사용자에게만 표시됩니다." : "현재 계정 로그인을 사용할 수 없습니다. 계정 없이도 학습할 수 있습니다."}
            </p>
          </div>
          {viewer.user ? (
            <Link href={viewer.user.isAdmin ? "/admin" : "/my-learning?tab=in-progress"}>
              {viewer.user.isAdmin ? "관리 공간 열기" : "내 학습 열기"} <ArrowRight />
            </Link>
          ) : null}
        </header>

        {!viewer.user ? (
          <section className="account-auth-boundary account-auth-layout">
            <span><GraduationCap weight="duotone" /></span>
            <div className="account-auth-primary">
              <h2>{viewer.configured ? "내 계정과 데이터 관리" : "이 기기에서 학습하기"}</h2>
              {viewer.configured ? <>
                <p>로그인하면 학습 기록을 다른 기기와 동기화하고 계정 설정을 관리할 수 있습니다.</p>
                <button type="button" className="account-access-action" onClick={() => setAuthOpen(true)}>
                  <SignIn weight="bold" /> 로그인
                </button>
              </> : <>
                <p>이 브라우저에서 계정 없이 시작한 강의와 저장한 강의는 내 학습에서 확인할 수 있습니다.</p>
                <Link className="account-access-action" href="/my-learning?tab=in-progress">
                  이 기기의 내 학습 열기 <ArrowRight aria-hidden="true" />
                </Link>
              </>}
            </div>
            <ul className="account-auth-benefits" aria-label={viewer.configured ? "계정으로 관리할 수 있는 항목" : "기기 학습 기록 안내"}>
              <li>
                <DeviceMobile weight="duotone" />
                <span><strong>{viewer.configured ? "기기에서 바로 시작" : "이 브라우저에 보관"}</strong><small>{viewer.configured ? "로그인 전에도 강의, 진도와 노트를 사용할 수 있습니다." : "진도와 노트는 다른 기기로 동기화되지 않습니다."}</small></span>
              </li>
              {viewer.configured ? <li>
                <Database weight="duotone" />
                <span><strong>학습 기록 동기화</strong><small>로그인할 때 검증된 기기 기록만 계정으로 안전하게 옮깁니다.</small></span>
              </li> : null}
              <li>
                <ShieldCheck weight="duotone" />
                <span><strong>{viewer.configured ? "직접 통제하는 데이터" : "브라우저 데이터 삭제 시 주의"}</strong><small>{viewer.configured ? "세션, 보관 범위와 계정 삭제를 한곳에서 확인합니다." : "이곳에만 저장한 기록은 브라우저 데이터를 지우면 복구하기 어렵습니다."}</small></span>
              </li>
            </ul>
          </section>
        ) : (
          <div className="account-layout">
            <nav className="account-section-nav" aria-label="계정 섹션">
              {sections.map((section) => {
                const Icon = section.icon;
                const selected = section.id === activeSection;
                return (
                  <Link
                    href={`/account?section=${section.id}`}
                    className={selected ? "is-active" : ""}
                    aria-current={selected ? "page" : undefined}
                    aria-label={section.label}
                    scroll={false}
                    key={section.id}
                  >
                    <Icon weight={selected ? "fill" : "regular"} />
                    <span><strong>{section.label}</strong><small>{section.description}</small></span>
                  </Link>
                );
              })}
            </nav>

            <section className="account-content" aria-labelledby="account-section-heading">
              <div className="account-content-heading">
                <span><ActiveIcon weight="duotone" /></span>
                <div>
                  <h2 ref={sectionHeadingRef} id="account-section-heading" tabIndex={-1}>{activeDefinition.label}</h2>
                </div>
              </div>

              {activeSection === "overview" ? (
                <OverviewSection
                  email={viewer.user.email}
                  displayName={viewer.user.displayName}
                  onNavigate={navigate}
                  onSignOut={() => requestSignOut("local")}
                />
              ) : null}
              {activeSection === "preferences" ? (
                <PreferencesSection
                  viewerId={viewer.user.id}
                  initialPreferences={accountPreferences}
                  fallbackDisplayName={viewer.user.displayName}
                  onNotice={setNotice}
                />
              ) : null}
              {activeSection === "sessions" ? (
                <SessionsSection onSignOut={requestSignOut} />
              ) : null}
              {activeSection === "data" ? <DataSection viewerId={viewer.user.id} /> : null}
              {activeSection === "support" ? <SupportSection /> : null}
            </section>
          </div>
        )}
      </main>

      {notice ? <div className="toast" role="status">{notice}</div> : null}

      {signOutScope ? (
        <div
          className="account-dialog-backdrop"
          role="presentation"
          data-openbound-dialog="true"
          ref={signOutBackdropRef}
        >
          <section
            role="dialog"
            aria-modal="true"
            aria-labelledby="signout-heading"
            aria-describedby="signout-description"
            className="account-dialog"
            ref={signOutDialogRef}
            tabIndex={-1}
          >
            <button type="button" className="account-dialog-close" onClick={closeSignOutDialog} aria-label="로그아웃 확인 닫기"><X /></button>
            <span><SignOut weight="duotone" /></span>
            <h2 id="signout-heading">
              {signOutScope === "local"
                ? "이 브라우저에서 로그아웃할까요?"
                : signOutScope === "others"
                  ? "다른 세션에서 로그아웃할까요?"
                  : "모든 세션에서 로그아웃할까요?"}
            </h2>
            <p id="signout-description">
              {signOutScope === "others"
                ? "현재 브라우저는 계속 로그인 상태로 유지됩니다."
                : signOutHasPendingData
                  ? "아직 동기화되지 않은 기록은 이 계정 소유로 기기에 유지되며 다른 계정에 합쳐지지 않습니다. 다시 로그인하면 동기화를 재시도합니다."
                  : "개인 학습 기록은 계정에 보존되며 공개강의는 로그인 없이도 계속 볼 수 있습니다."}
            </p>
            <div>
              <button ref={signOutCancelRef} type="button" onClick={closeSignOutDialog} disabled={signingOut}>계정 유지</button>
              <button type="button" onClick={() => void confirmSignOut()} disabled={signingOut}>
                {signingOut ? "로그아웃 중…" : "로그아웃"}
              </button>
            </div>
            {signOutError ? (
              <p className="auth-error account-dialog-error" role="alert">{signOutError}</p>
            ) : null}
          </section>
        </div>
      ) : null}

      <GlobalCourseSearch
        open={searchOpen}
        onClose={() => setSearchOpen(false)}
        catalog={catalog}
      />

      <AuthSheet
        open={authOpen}
        onClose={() => setAuthOpen(false)}
        configured={viewer.configured}
        viewer={viewer.user}
      />
    </div>
  );
}
