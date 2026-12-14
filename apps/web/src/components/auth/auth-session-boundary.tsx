"use client";

import { Fragment, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { createAuthSessionMonitor } from "@/lib/auth/auth-session-monitor";
import { createClient } from "@/lib/supabase/client";
import { readPostSignInDestination } from "@/lib/auth/post-sign-in-destination";
import { AuthSheet } from "@/components/auth/auth-sheet";
import { CHECK_LEARNING_SESSION_EVENT, isLearningAuthError } from "@/lib/auth/learning-auth-error";
import { notifyLearningSessionResumed, subscribeToForegroundReturn } from "@/lib/auth/learning-resume";

export function AuthSessionBoundary({
  viewerId,
  children,
}: {
  viewerId: string | null;
  children: React.ReactNode;
}) {
  const router = useRouter();
  const initialViewerId = useRef(viewerId);
  const [observedViewerId, setObservedViewerId] = useState(viewerId);
  const [roleCheckFailed, setRoleCheckFailed] = useState(false);
  const [sessionEnded, setSessionEnded] = useState(false);
  const [reauthOpen, setReauthOpen] = useState(false);
  const [connectionNotice, setConnectionNotice] = useState<string | null>(null);
  const roleRetryRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    const supabase = createClient();
    if (!supabase) return;
    let active = true;
    let epoch = 0;
    let identityEpoch = 0;
    let roleRequest: AbortController | null = null;
    let refreshTimer: ReturnType<typeof setTimeout> | undefined;
    let latestViewerId = initialViewerId.current;
    const checkDestination = (nextViewerId: string | null) => {
      const requestEpoch = ++epoch;
      roleRequest?.abort();
      clearTimeout(refreshTimer);
      setRoleCheckFailed(false);
      // Supabase callbacks return before new server/role requests start.
      refreshTimer = setTimeout(() => {
        if (!active || requestEpoch !== epoch) return;
        if (!nextViewerId) { router.refresh(); return; }
        roleRequest = new AbortController();
        void readPostSignInDestination(nextViewerId, roleRequest.signal).then((destination) => {
          if (!active || requestEpoch !== epoch) return;
          if (destination === "admin") {
            router.replace("/admin");
            router.refresh();
          }
          else {
            setRoleCheckFailed(destination === "unavailable");
            router.refresh();
          }
        });
      }, 0);
    };
    roleRetryRef.current = () => checkDestination(latestViewerId);
    const monitor = createAuthSessionMonitor(initialViewerId.current, (nextViewerId) => {
      identityEpoch += 1;
      // SIGNED_OUT also covers terminal refresh failures. Use neutral copy:
      // the event alone cannot distinguish expiry from intentional logout.
      setSessionEnded(Boolean(latestViewerId && !nextViewerId));
      setReauthOpen(false);
      setConnectionNotice(null);
      latestViewerId = nextViewerId;
      setObservedViewerId(nextViewerId);
      checkDestination(nextViewerId);
    });
    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, session) => {
      if (!session && event !== "INITIAL_SESSION" && event !== "SIGNED_OUT") return;
      monitor.observe(session?.user.id ?? null);
    });
    let checkingConnection = false;
    let checkingForeground = false;
    let foregroundNoticeTimer: ReturnType<typeof setTimeout> | undefined;
    const stopForeground = subscribeToForegroundReturn(() => {
      if (checkingForeground || checkingConnection) return;
      const ownerId = latestViewerId;
      const ownerEpoch = identityEpoch;
      checkingForeground = true;
      foregroundNoticeTimer = setTimeout(() => {
        if (active && latestViewerId === ownerId && identityEpoch === ownerEpoch) setConnectionNotice("계정 연결을 다시 확인하고 있습니다. 현재 학습 화면과 입력은 유지됩니다.");
      }, 8_000);
      // getSession joins the SDK's visibility recovery and only refreshes an
      // expiring token. Never force refreshSession on every focus or from an
      // auth callback, and never refresh/remount the same learner's page.
      void supabase.auth.getSession().then(({ data, error }) => {
        if (!active || latestViewerId !== ownerId || identityEpoch !== ownerEpoch) return;
        if (error) {
          if (isLearningAuthError(error) && !data.session) monitor.observe(null);
          else setConnectionNotice("계정 연결을 확인하지 못했습니다. 네트워크가 복구되면 다시 연결합니다. 현재 학습 화면과 입력은 유지됩니다.");
          return;
        }
        const resumedViewerId = data.session?.user.id ?? null;
        monitor.observe(resumedViewerId);
        if (resumedViewerId !== ownerId) return;
        setConnectionNotice(null);
        notifyLearningSessionResumed(resumedViewerId);
      }).catch(() => {
        if (active && latestViewerId === ownerId && identityEpoch === ownerEpoch) setConnectionNotice("계정 연결을 확인하지 못했습니다. 네트워크가 복구되면 다시 연결합니다. 현재 학습 화면과 입력은 유지됩니다.");
      }).finally(() => {
        clearTimeout(foregroundNoticeTimer);
        checkingForeground = false;
      });
    });
    const checkConnection = () => {
      if (checkingConnection) return;
      if (!latestViewerId) { setSessionEnded(true); setReauthOpen(true); return; }
      const ownerId = latestViewerId;
      const ownerEpoch = identityEpoch;
      checkingConnection = true;
      setConnectionNotice("계정 연결을 확인하고 있습니다…");
      // This is a user action, outside the Supabase auth callback/lock.
      void supabase.auth.refreshSession().then(async ({ error }) => {
        if (!active || latestViewerId !== ownerId || identityEpoch !== ownerEpoch) return;
        if (error && isLearningAuthError(error)) {
          // A proactive refresh may fail while its access token still works.
          // The SDK preserves that session; do not force an early sign-out.
          const { data } = await supabase.auth.getSession();
          if (!active || latestViewerId !== ownerId || identityEpoch !== ownerEpoch) return;
          if (!data.session) { monitor.observe(null); return; }
          if (data.session.user.id !== ownerId) { monitor.observe(data.session.user.id); return; }
          setConnectionNotice("로그인 갱신이 아직 완료되지 않았습니다. 현재 학습 화면과 입력은 유지됩니다. 잠시 후 계정 연결을 다시 확인해주세요.");
          return;
        }
        setConnectionNotice(error
          ? "계정 연결을 확인하지 못했습니다. 네트워크를 확인한 뒤 다시 시도해주세요. 학습 입력은 유지됩니다."
          : "계정 연결을 확인했습니다. 저장되지 않은 항목은 목록을 확인한 뒤 다시 저장해주세요.");
        if (!error) notifyLearningSessionResumed(ownerId);
      }).catch(() => {
        if (active && latestViewerId === ownerId && identityEpoch === ownerEpoch) setConnectionNotice("계정 연결을 확인하지 못했습니다. 네트워크를 확인한 뒤 다시 시도해주세요. 학습 입력은 유지됩니다.");
      }).finally(() => { checkingConnection = false; });
    };
    window.addEventListener(CHECK_LEARNING_SESSION_EVENT, checkConnection);
    return () => {
      monitor.dispose();
      active = false;
      epoch += 1;
      roleRequest?.abort();
      roleRetryRef.current = null;
      subscription.unsubscribe();
      clearTimeout(refreshTimer);
      clearTimeout(foregroundNoticeTimer);
      stopForeground();
      window.removeEventListener(CHECK_LEARNING_SESSION_EVENT, checkConnection);
    };
  }, [router]);

  const identityIsChanging = observedViewerId !== viewerId;
  return <>
    {identityIsChanging ? (
    // Unmount old account state immediately, including notes and pending UI
    // mutations. Fresh server props remain authoritative for the next account.
      <main className="auth-session-refresh">
        <p role="status" aria-live="polite">계정 상태를 확인하고 있습니다…</p>
        {roleCheckFailed ? <p role="alert">계정 상태와 관리자 권한을 확인하지 못했습니다. 다시 확인해주세요.</p> : null}
        <button type="button" className="cta-secondary" onClick={() => {
          if (roleRetryRef.current) roleRetryRef.current();
          else router.refresh();
        }}>
          다시 확인
        </button>
      </main>
    ) : <Fragment key={viewerId ?? "guest"}>
    {roleCheckFailed && !connectionNotice ? <aside className="auth-role-notice" role="status">
      <p>관리자 권한을 확인하지 못했습니다. 현재 화면을 유지합니다.</p>
      <button type="button" className="cta-secondary" onClick={() => roleRetryRef.current?.()}>권한 다시 확인</button>
    </aside> : null}
    {children}
    </Fragment>}
    {connectionNotice && !sessionEnded ? <aside className="auth-role-notice" role="status"><p>{connectionNotice}</p>
      <button type="button" className="cta-secondary" onClick={() => setConnectionNotice(null)}>닫기</button></aside> : null}
    {sessionEnded && observedViewerId === null ? (
      <aside className="auth-role-notice auth-session-recovery" role="status" aria-live="polite">
        <p><strong>계정 연결이 종료되었습니다</strong><br />
          원래 계정으로 다시 로그인하면 저장된 이어보기·노트·진행률을 복원할 수 있습니다. 작성 중 초안은 이 브라우저에 보관된 범위에서 유지됩니다.</p>
        <div className="auth-session-recovery-actions">
          <button type="button" className="cta-primary" onClick={() => setReauthOpen(true)}>다시 로그인</button>
          <button type="button" className="cta-secondary" onClick={() => { setSessionEnded(false); setReauthOpen(false); }}>나중에</button>
        </div>
      </aside>
    ) : null}
    {reauthOpen && observedViewerId === null ? <AuthSheet open={true} onClose={() => setReauthOpen(false)} configured={true} viewer={null} /> : null}
  </>;
}
