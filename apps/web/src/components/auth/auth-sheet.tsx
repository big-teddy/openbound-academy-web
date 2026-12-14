"use client";

import { ArrowRight, Check, EnvelopeSimple, SignOut, Warning, X } from "@phosphor-icons/react";
import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { FormEvent, useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { TurnstileChallenge } from "@/components/auth/turnstile-challenge";
import { useAccessibleDialog } from "@/components/ui/use-accessible-dialog";
import { createMagicLinkRequestGate } from "@/lib/auth/magic-link-request-gate";
import { getEmailAuthOptions, getGoogleSignInAvailability, validateGoogleAuthorizationUrl } from "@/lib/auth/auth-options";
import {
  clearPendingMagicLinkAttempt,
  createPendingMagicLinkAttempt,
  getMagicLinkResendDelay,
  readPendingMagicLinkAttempt,
  writePendingMagicLinkAttempt,
  type PendingMagicLinkAttempt,
} from "@/lib/auth/pending-magic-link";
import { normalizeReturnPath } from "@/lib/auth/return-path";
import { readPostSignInDestination } from "@/lib/auth/post-sign-in-destination";
import { hasPendingLocalLearnerData } from "@/lib/learning/local-learner-data";
import { getPublicOperatorConfig, getTurnstileSiteKey } from "@/lib/site";
import { createClient } from "@/lib/supabase/client";
import { getSupabasePublicConfig } from "@/lib/supabase/config";

type Viewer = {
  id: string;
  email: string | null;
  displayName: string | null;
} | null;

type AuthStatus =
  | { kind: "idle" }
  | { kind: "submitting" }
  | { kind: "sent" }
  | { kind: "error"; action?: "email" | "verify" | "google" | "signout"; message: string };

type AuthAction = "email" | "verify" | "google" | "signout";
type SentEmail = { email: string; mode: "magic_link" | "otp"; otpLength: number };

export function AuthSheet({
  open,
  onClose,
  configured,
  viewer,
  purpose = "learning",
}: {
  open: boolean;
  onClose: () => void;
  configured: boolean;
  viewer: Viewer;
  purpose?: "learning" | "admin";
}) {
  const adminPurpose = purpose === "admin";
  const operator = getPublicOperatorConfig();
  const router = useRouter();
  const headingId = useId();
  const descriptionId = useId();
  const errorId = useId();
  const codeHintId = useId();
  const headingRef = useRef<HTMLHeadingElement>(null);
  const googleButtonRef = useRef<HTMLButtonElement>(null);
  const emailInputRef = useRef<HTMLInputElement>(null);
  const emailFocusRequestedRef = useRef(false);
  const codeInputRef = useRef<HTMLInputElement>(null);
  const sentHeadingRef = useRef<HTMLHeadingElement>(null);
  const signOutTriggerRef = useRef<HTMLButtonElement>(null);
  const signOutCancelRef = useRef<HTMLButtonElement>(null);
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const emailOptions = getEmailAuthOptions();
  const [googleAvailable, setGoogleAvailable] = useState<boolean | null>(null);
  const [sentEmail, setSentEmail] = useState<SentEmail | null>(null);
  const sentEmailRef = useRef<SentEmail | null>(null);
  const magicLinkRequestRef = useRef(createMagicLinkRequestGate());
  const liveViewerIdRef = useRef(viewer?.id ?? null);
  const renderedViewerIdRef = useRef(viewer?.id ?? null);
  const mountedRef = useRef(false);
  const sessionSubscriptionRef = useRef<{ unsubscribe(): void } | null>(null);
  const openRef = useRef(open);
  const onCloseRef = useRef(onClose);
  const activeActionRef = useRef<AuthAction | null>(null);
  const [activeAction, setActiveAction] = useState<AuthAction | null>(null);
  const completedSignInRef = useRef(false);
  const signInRoutingEpochRef = useRef(0);
  const turnstileSiteKey = getTurnstileSiteKey();
  const [captchaToken, setCaptchaToken] = useState<string | null>(null);
  const [captchaResetKey, setCaptchaResetKey] = useState(0);
  const handleCaptchaToken = useCallback((token: string | null) => {
    setCaptchaToken(token);
  }, []);
  const [pendingMagicLink, setPendingMagicLink] =
    useState<PendingMagicLinkAttempt | null>(() =>
      viewer ? null : readPendingMagicLinkAttempt()
    );
  const pendingAttemptRef = useRef(pendingMagicLink);
  const [emailStep, setEmailStep] = useState<"entry" | "sent">(() =>
    pendingMagicLink && emailOptions.mode === "magic_link" ? "sent" : "entry"
  );
  const [status, setStatus] = useState<AuthStatus>(() =>
    pendingMagicLink ? { kind: "sent" } : { kind: "idle" }
  );
  const [resendReady, setResendReady] = useState(() =>
    pendingMagicLink
      ? getMagicLinkResendDelay(pendingMagicLink) <= 0
      : false
  );
  const [resendSeconds, setResendSeconds] = useState(() =>
    pendingMagicLink ? Math.ceil(getMagicLinkResendDelay(pendingMagicLink) / 1000) : 0
  );
  const [signOutReview, setSignOutReview] = useState<{
    hasPendingDeviceData: boolean;
  } | null>(null);
  const closeAuthSheet = () => {
    openRef.current = false;
    // Email delivery is already in flight; preserve it across close/reopen.
    // OAuth is different: a late URL must never navigate a dismissed dialog.
    if (activeActionRef.current === "google" || activeActionRef.current === "signout") magicLinkRequestRef.current.invalidate();
    setCode("");
    setSignOutReview(null);
    setCaptchaToken(null);
    setCaptchaResetKey((value) => value + 1);
    if (!pendingMagicLink && !magicLinkRequestRef.current.pending) {
      setStatus({ kind: "idle" });
    }
    onClose();
  };
  const { backdropRef, dialogRef } = useAccessibleDialog({
    open,
    onClose: closeAuthSheet,
    initialFocusRef: headingRef,
  });

  useLayoutEffect(() => {
    openRef.current = open;
    onCloseRef.current = onClose;
    renderedViewerIdRef.current = viewer?.id ?? null;
  }, [open, onClose, viewer?.id]);

  const finishSignIn = useCallback((authenticatedUserId?: string) => {
    if (completedSignInRef.current) return;
    completedSignInRef.current = true;
    const routingEpoch = signInRoutingEpochRef.current;
    const userId = authenticatedUserId ?? liveViewerIdRef.current;
    clearPendingMagicLinkAttempt();
    pendingAttemptRef.current = null;
    sentEmailRef.current = null;
    // Do not perform new auth work inside a Supabase auth callback.
    window.setTimeout(() => {
      if (!mountedRef.current) return;
      setPendingMagicLink(null);
      setSentEmail(null);
      setCode("");
      setStatus({ kind: "idle" });
      setEmailStep("entry");
      onCloseRef.current();
      router.refresh();
      if (!userId) return;
      // Standalone/inline OTP also uses the server's role decision. The root
      // identity boundary owns this when it unmounts an obsolete auth sheet.
      void readPostSignInDestination(userId).then((destination) => {
        if (!mountedRef.current || (liveViewerIdRef.current !== userId
          && (liveViewerIdRef.current !== null || signInRoutingEpochRef.current !== routingEpoch))) return;
        if (destination === "admin") router.replace("/admin");
      });
    }, 0);
  }, [router]);

  useEffect(() => {
    mountedRef.current = true;
    const requestGate = magicLinkRequestRef.current;
    return () => {
      mountedRef.current = false;
      requestGate.invalidate();
      sessionSubscriptionRef.current?.unsubscribe();
      sessionSubscriptionRef.current = null;
    };
  }, [finishSignIn]);

  // AuthSessionBoundary already watches every route. An unopened guest sheet
  // doesn't need another initial session read. Once active, keep the same
  // observer across dismissal so an in-flight request can still settle.
  const needsSession = open || viewer !== null || pendingMagicLink !== null;
  useEffect(() => {
    if (!needsSession || sessionSubscriptionRef.current) return;
    const requestGate = magicLinkRequestRef.current;
    const supabase = createClient();
    sessionSubscriptionRef.current = supabase?.auth.onAuthStateChange((event, session) => {
      if (!session && event !== "INITIAL_SESSION" && event !== "SIGNED_OUT") return;
      const nextViewerId = session?.user.id ?? null;
      const previousViewerId = liveViewerIdRef.current;
      if (nextViewerId !== previousViewerId || event === "SIGNED_OUT") signInRoutingEpochRef.current += 1;
      if (nextViewerId !== liveViewerIdRef.current) requestGate.invalidate();
      liveViewerIdRef.current = nextViewerId;
      if (nextViewerId) {
        clearPendingMagicLinkAttempt();
        if (nextViewerId !== previousViewerId || activeActionRef.current === "verify") finishSignIn(nextViewerId);
      }
    }).data.subscription ?? null;
  }, [finishSignIn, needsSession]);

  useEffect(() => {
    if (!open || viewer || !configured) return;
    let active = true;
    void getGoogleSignInAvailability().then((available) => {
      if (active) setGoogleAvailable(available ?? false);
    });
    return () => { active = false; };
  }, [open, viewer, configured]);

  const viewerId = viewer?.id ?? null;
  useEffect(() => {
    magicLinkRequestRef.current.invalidate();
    if (!viewerId) return;
    clearPendingMagicLinkAttempt();
    pendingAttemptRef.current = null;
    sentEmailRef.current = null;
    const frame = window.requestAnimationFrame(() => {
      setPendingMagicLink(null);
      setResendReady(false);
      setStatus({ kind: "idle" });
      setSentEmail(null);
      setCode("");
      setEmailStep("entry");
    });
    return () => window.cancelAnimationFrame(frame);
  }, [viewerId]);

  useEffect(() => {
    if (!open || !pendingMagicLink) return;
    const delay = getMagicLinkResendDelay(pendingMagicLink);
    const isCurrentAttempt = () => pendingAttemptRef.current?.sentAt === pendingMagicLink.sentAt;
    const updateCountdown = () => {
      if (isCurrentAttempt()) setResendSeconds(Math.ceil(getMagicLinkResendDelay(pendingMagicLink) / 1000));
    };
    const frame = window.requestAnimationFrame(updateCountdown);
    const timeout = window.setTimeout(() => {
      if (!isCurrentAttempt()) return;
      setResendReady(true);
      setResendSeconds(0);
    }, delay);
    const interval = window.setInterval(updateCountdown, 1000);
    return () => {
      window.cancelAnimationFrame(frame);
      window.clearTimeout(timeout);
      window.clearInterval(interval);
    };
  }, [open, pendingMagicLink]);

  useEffect(() => {
    if (!open || viewer || signOutReview) return;
    const frame = window.requestAnimationFrame(() => {
      // Provider availability is asynchronous. Never take focus back from a
      // control the learner reached while that check was still loading.
      const currentFocus = typeof document === "undefined" ? null : document.activeElement;
      if (emailStep === "entry" && !emailFocusRequestedRef.current && currentFocus &&
        dialogRef.current?.contains(currentFocus) && currentFocus !== headingRef.current) return;
      const target = emailStep === "sent"
        ? sentEmail?.mode === "otp" ? codeInputRef.current : sentHeadingRef.current
        : emailFocusRequestedRef.current ? emailInputRef.current
          : googleAvailable ? googleButtonRef.current
          : googleAvailable === false ? emailInputRef.current : headingRef.current;
      target?.focus();
      emailFocusRequestedRef.current = false;
    });
    return () => window.cancelAnimationFrame(frame);
  }, [open, viewer, signOutReview, emailStep, sentEmail?.mode, googleAvailable, dialogRef]);

  useEffect(() => {
    if (!open || !signOutReview) return;
    const frame = window.requestAnimationFrame(() => {
      signOutCancelRef.current?.focus();
    });
    return () => window.cancelAnimationFrame(frame);
  }, [open, signOutReview]);

  const closeSignOutReview = () => {
    setSignOutReview(null);
    setStatus({ kind: "idle" });
    window.requestAnimationFrame(() => signOutTriggerRef.current?.focus());
  };

  if (!open) return null;

  const requestEmail = async (submittedEmail: string) => {
    const requestGate = magicLinkRequestRef.current;
    if (
      !openRef.current || viewer || liveViewerIdRef.current || renderedViewerIdRef.current ||
      requestGate.pending ||
      (pendingAttemptRef.current && getMagicLinkResendDelay(pendingAttemptRef.current) > 0) ||
      (turnstileSiteKey && !captchaToken)
    ) {
      return;
    }
    if (!configured || !submittedEmail) {
      setStatus({
        kind: "error",
        message: "로그인 연결이 아직 준비되지 않았습니다.",
      });
      return;
    }

    setStatus({ kind: "submitting" });
    activeActionRef.current = "email";
    setActiveAction("email");
    const returnPath = normalizeReturnPath(
      `${window.location.pathname}${window.location.search}`,
    );
    const callback = new URL("/auth/callback", window.location.origin);
    callback.searchParams.set("next", returnPath);

    const failRequest = () => {
      setCaptchaToken(null);
      setCaptchaResetKey((value) => value + 1);
      setStatus({
        kind: "error",
        action: "email",
        message: "이메일을 보내지 못했습니다. 잠시 후 다시 시도해주세요.",
      });
    };

    await requestGate.run(async () => {
      const supabase = createClient();
      if (!supabase) throw new Error("Authentication client unavailable");
      return supabase.auth.signInWithOtp({
        email: submittedEmail,
        options: {
          captchaToken: captchaToken ?? undefined,
          emailRedirectTo: callback.toString(),
          shouldCreateUser: true,
        },
      });
    }, {
      onSuccess: ({ error }) => {
        if (error) {
          failRequest();
          return;
        }
        const pendingAttempt = createPendingMagicLinkAttempt();
        pendingAttemptRef.current = pendingAttempt;
        writePendingMagicLinkAttempt(pendingAttempt);
        const nextSentEmail = { email: submittedEmail, ...emailOptions };
        sentEmailRef.current = nextSentEmail;
        setSentEmail(nextSentEmail);
        setEmail(submittedEmail);
        setPendingMagicLink(pendingAttempt);
        setCaptchaToken(null);
        setCaptchaResetKey((value) => value + 1);
        setResendReady(false);
        setResendSeconds(60);
        setEmailStep("sent");
        setCode("");
        setStatus({ kind: "sent" });
      },
      onError: failRequest,
      onSettled: () => {
        activeActionRef.current = null;
        if (mountedRef.current) setActiveAction(null);
      },
    });
  };

  const submitEmail = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (activeActionRef.current !== null) return;
    await requestEmail(email.trim());
  };

  const submitOtp = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (activeActionRef.current !== null) return;
    const attempt = sentEmailRef.current;
    const requestGate = magicLinkRequestRef.current;
    if (!openRef.current || viewer || liveViewerIdRef.current || renderedViewerIdRef.current || requestGate.pending || attempt?.mode !== "otp") return;
    const submittedCode = code.replace(/\s/g, "");
    if (!new RegExp(`^[0-9]{${attempt.otpLength}}$`).test(submittedCode)) {
      setStatus({ kind: "error", action: "verify", message: `${attempt.otpLength}자리 숫자 코드를 입력해주세요.` });
      codeInputRef.current?.focus();
      return;
    }
    completedSignInRef.current = false;
    activeActionRef.current = "verify";
    setActiveAction("verify");
    setStatus({ kind: "submitting" });
    const failVerification = () => setStatus({ kind: "error", action: "verify", message: "코드가 올바르지 않거나 만료되었습니다. 최근 받은 코드를 확인하고 다시 시도해주세요." });
    await requestGate.run(async () => {
      const supabase = createClient();
      if (!supabase) throw new Error("Authentication client unavailable");
      return supabase.auth.verifyOtp({ email: attempt.email, token: submittedCode, type: "email" });
    }, {
      onSuccess: ({ data, error }) => {
        if (error || !data.session?.user.id) { failVerification(); return; }
        finishSignIn(data.session.user.id);
      },
      onError: () => setStatus({ kind: "error", action: "verify", message: "로그인 연결을 확인하지 못했습니다. 입력한 코드를 유지했으니 다시 시도해주세요." }),
      onSettled: () => {
        activeActionRef.current = null;
        if (mountedRef.current) setActiveAction(null);
      },
    });
  };

  const signInWithGoogle = async () => {
    const requestGate = magicLinkRequestRef.current;
    if (!openRef.current || viewer || liveViewerIdRef.current || renderedViewerIdRef.current || !googleAvailable || requestGate.pending) return;
    activeActionRef.current = "google";
    setActiveAction("google");
    setStatus({ kind: "submitting" });
    const callback = new URL("/auth/callback", window.location.origin);
    callback.searchParams.set("next", normalizeReturnPath(`${window.location.pathname}${window.location.search}`));
    const failGoogle = () => setStatus({ kind: "error", action: "google", message: "Google 로그인을 시작하지 못했습니다. 다시 시도하거나 이메일로 계속해주세요." });
    await requestGate.run(async () => {
      const supabase = createClient();
      if (!supabase) throw new Error("Authentication client unavailable");
      return supabase.auth.signInWithOAuth({ provider: "google", options: { redirectTo: callback.toString(), skipBrowserRedirect: true, queryParams: { prompt: "select_account" } } });
    }, {
      onSuccess: ({ data, error }) => {
        const config = getSupabasePublicConfig();
        const destination = config ? validateGoogleAuthorizationUrl(data.url, config.url, callback.toString()) : null;
        if (error || !destination) { failGoogle(); return; }
        if (openRef.current && mountedRef.current && !liveViewerIdRef.current) window.location.assign(destination);
      },
      onError: failGoogle,
      onSettled: () => {
        activeActionRef.current = null;
        if (mountedRef.current) {
          setActiveAction(null);
          setStatus((current) => current.kind === "submitting" ? { kind: "idle" } : current);
        }
      },
    });
  };

  const prepareMagicLinkResend = () => {
    if (magicLinkRequestRef.current.pending) return;
    magicLinkRequestRef.current.invalidate();
    sentEmailRef.current = null;
    setSentEmail(null);
    setEmailStep("entry");
    setCode("");
    setStatus({ kind: "idle" });
    emailFocusRequestedRef.current = true;
    window.requestAnimationFrame(() => emailInputRef.current?.focus());
  };

  const signOut = async () => {
    const requestGate = magicLinkRequestRef.current;
    if (!openRef.current || !viewer || liveViewerIdRef.current !== viewer.id || renderedViewerIdRef.current !== viewer.id || requestGate.pending) return;
    const supabase = createClient();
    if (!supabase) {
      setStatus({
        kind: "error",
        message: "로그아웃 연결을 사용할 수 없습니다. 로그인 상태는 유지됩니다.",
      });
      return;
    }
    activeActionRef.current = "signout";
    setActiveAction("signout");
    setStatus({ kind: "submitting" });
    const failSignOut = () => setStatus({ kind: "error", action: "signout", message: "로그아웃 연결을 확인하지 못했습니다. 로그인 상태는 유지되며 다시 시도할 수 있습니다." });
    await requestGate.run(() => supabase.auth.signOut({ scope: "local" }), {
      onSuccess: ({ error }) => {
        if (error) { failSignOut(); return; }
        setStatus({ kind: "idle" });
        setSignOutReview(null);
        clearPendingMagicLinkAttempt();
        pendingAttemptRef.current = null;
        setPendingMagicLink(null);
        setResendReady(false);
        closeAuthSheet();
        router.refresh();
      },
      onError: failSignOut,
      onSettled: () => {
        activeActionRef.current = null;
        if (mountedRef.current) setActiveAction(null);
      },
    });
  };

  return (
    <div
      className="auth-backdrop"
      role="presentation"
      data-openbound-dialog="true"
      ref={backdropRef}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) closeAuthSheet();
      }}
    >
      <section
        className="auth-sheet"
        role="dialog"
        aria-modal="true"
        aria-labelledby={headingId}
        aria-describedby={!viewer ? descriptionId : undefined}
        ref={dialogRef}
        tabIndex={-1}
      >
        <div className="auth-sheet-head">
          <div>
            <h2 id={headingId} ref={headingRef} tabIndex={-1}>{viewer ? "내 계정" : adminPurpose ? "관리자 로그인" : "로그인"}</h2>
          </div>
          <button type="button" onClick={closeAuthSheet} aria-label="계정 창 닫기">
            <X weight="bold" />
          </button>
        </div>

        {viewer && signOutReview ? (
          <div
            className="auth-signout-review"
            role="group"
            aria-labelledby="auth-signout-review-title"
            data-dialog-escape-local={status.kind !== "submitting" ? "" : undefined}
            onKeyDown={(event) => {
              if (event.key !== "Escape" || event.nativeEvent.isComposing || event.keyCode === 229 || status.kind === "submitting") return;
              event.preventDefault();
              event.stopPropagation();
              closeSignOutReview();
            }}
          >
            <span aria-hidden="true">
              <Warning weight="fill" />
            </span>
            <div>
              <strong id="auth-signout-review-title">이 브라우저에서 로그아웃할까요?</strong>
              <p>
                {signOutReview.hasPendingDeviceData
                  ? "아직 계정으로 옮겨지지 않은 이 기기의 학습 기록이 있습니다. 기록은 지워지지 않지만, 같은 계정으로 다시 로그인하기 전까지 다른 계정에서는 열 수 없습니다."
                  : "이 브라우저의 세션만 종료합니다. 다른 기기에서 로그인한 상태와 계정에 동기화된 학습 기록은 유지됩니다."}
              </p>
              <div className="auth-signout-actions">
                <button
                  ref={signOutCancelRef}
                  type="button"
                  onClick={closeSignOutReview}
                  disabled={status.kind === "submitting"}
                >
                  계정 유지
                </button>
                <button
                  type="button"
                  onClick={() => void signOut()}
                  disabled={status.kind === "submitting"}
                >
                  <SignOut />
                  {status.kind === "submitting" ? "로그아웃 중…" : "로그아웃"}
                </button>
              </div>
              {status.kind === "error" ? (
                <p className="auth-error" role="alert">{status.message}</p>
              ) : null}
            </div>
          </div>
        ) : viewer ? (
          <div className="auth-account-state">
            <span aria-hidden="true">
              <Check weight="bold" />
            </span>
            <div>
              <strong>{viewer.displayName ?? "로그인됨"}</strong>
              <p>{viewer.email ?? "이메일 정보 없음"}</p>
            </div>
            <button
              ref={signOutTriggerRef}
              type="button"
              onClick={() => {
                setStatus({ kind: "idle" });
                setSignOutReview({
                  hasPendingDeviceData: hasPendingLocalLearnerData(viewer.id),
                });
              }}
            >
              <SignOut /> 이 브라우저에서 로그아웃
            </button>
          </div>
        ) : configured ? (
          <>
            <p className={`auth-intro${adminPurpose ? " auth-intro-admin" : ""}`} id={descriptionId}>
              {adminPurpose
                ? "승인된 관리자 계정으로 로그인하세요. 로그인만으로 관리자 권한이 부여되지는 않습니다."
                : "저장한 강의와 학습 기록을 다른 기기에서도 이어보세요."}
            </p>
            {!adminPurpose && !operator.isComplete && emailStep === "entry" ? <p className="auth-prelaunch-notice" role="note">{operator.contactEmail ? "공개 전 준비 단계로, 운영 주체 정보는 아직 공개되지 않았습니다. 지원 연락처는 문의 페이지에서 확인할 수 있습니다." : "공개 전 준비 단계로, 공식 지원 창구는 아직 열리지 않았습니다. 계정을 만들지 않고도 학습할 수 있습니다."} <Link href="/contact" onClick={closeAuthSheet}>준비 상태 확인</Link></p> : null}
            {emailStep === "sent" ? (
              <div className="auth-email-sent">
                <div className="auth-sent-heading">
                  <h3 ref={sentHeadingRef} tabIndex={-1}>
                    {sentEmail?.mode === "otp" ? "이메일 인증코드" : "이메일을 확인해주세요"}
                  </h3>
                  <button type="button" className="auth-text-action" disabled={activeAction !== null} onClick={prepareMagicLinkResend}>이메일 수정</button>
                </div>
                <p className="auth-delivery-note" id={codeHintId} role="status">
                  {sentEmail?.email ? <><strong>{sentEmail.email}</strong>로 보냈습니다.</> : "최근 요청한 이메일을 확인해주세요."}
                  {sentEmail?.mode === "otp" ? ` 이 창에 ${sentEmail.otpLength}자리 숫자 코드를 입력하세요.` : " 가장 최근 받은 링크를 이 브라우저에서 열어주세요."}
                </p>
                {sentEmail?.mode === "otp" ? (
                  <form onSubmit={submitOtp} className="auth-code-form">
                    <label htmlFor="auth-code">인증코드</label>
                    <input
                      id="auth-code"
                      className="auth-code-input"
                      ref={codeInputRef}
                      type="text"
                      inputMode="numeric"
                      autoComplete="one-time-code"
                      required
                      pattern={`[0-9]{${sentEmail.otpLength}}`}
                      aria-describedby={`${codeHintId}${status.kind === "error" && status.action === "verify" ? ` ${errorId}` : ""}`}
                      aria-invalid={status.kind === "error" && status.action === "verify" ? true : undefined}
                      value={code}
                      onChange={(event) => {
                        setCode(event.target.value.replace(/\s/g, ""));
                        if (status.kind === "error" && status.action === "verify") setStatus({ kind: "idle" });
                      }}
                      placeholder={`${sentEmail.otpLength}자리 코드`}
                      readOnly={activeAction !== null}
                    />
                    <button className="auth-submit" type="submit" aria-disabled={activeAction !== null || undefined}>
                      {activeAction === "verify" ? "확인하는 중…" : "로그인"}
                      <ArrowRight weight="bold" aria-hidden="true" />
                    </button>
                  </form>
                ) : <p className="auth-device-note">{adminPurpose
                  ? "로그인 후 관리자 권한을 다시 확인합니다."
                  : "이 기기의 학습 기록을 계정에 연결하려면 학습을 시작한 브라우저에서 링크를 열어주세요."}</p>}
                {turnstileSiteKey ? <TurnstileChallenge siteKey={turnstileSiteKey} action="email_sign_in" resetKey={captchaResetKey} onToken={handleCaptchaToken} /> : null}
                <div className="auth-resend-row">
                  <span>이메일이 오지 않았나요?</span>
                  <button type="button" className="auth-text-action" disabled={!resendReady || activeAction !== null || Boolean(turnstileSiteKey && !captchaToken)} onClick={() => {
                    if (sentEmailRef.current) void requestEmail(sentEmailRef.current.email);
                    else prepareMagicLinkResend();
                  }}>
                    {activeAction === "email" ? "보내는 중…" : resendSeconds > 0 ? `재전송 · ${resendSeconds}초` : "다시 보내기"}
                  </button>
                </div>
                <p className="auth-device-note">스팸함도 확인해주세요. 다시 요청했다면 가장 최근 이메일을 사용하세요.</p>
              </div>
            ) : (
              <>
              {googleAvailable ? <>
                <button type="button" className="auth-google" ref={googleButtonRef} onClick={() => void signInWithGoogle()} disabled={activeAction !== null}>
                  <Image src="/images/google-g.png" alt="" width={18} height={18} aria-hidden="true" />
                  <span>{activeAction === "google" ? "Google로 연결하는 중…" : "Google로 계속하기"}</span>
                </button>
                <div className="auth-method-divider"><span>또는 이메일로</span></div>
              </> : null}
              <form onSubmit={submitEmail}>
                <label htmlFor="auth-email">이메일 주소</label>
                <div className="auth-email-field">
                  <EnvelopeSimple />
                  <input
                    id="auth-email"
                    ref={emailInputRef}
                    type="email"
                    inputMode="email"
                    autoComplete="email"
                    spellCheck={false}
                    required
                    value={email}
                    onChange={(event) => {
                      setEmail(event.target.value);
                      if (status.kind === "error" && status.action === "email") setStatus({ kind: "idle" });
                    }}
                    placeholder="name@example.com"
                    aria-describedby={status.kind === "error" && status.action === "email" ? errorId : undefined}
                    readOnly={activeAction !== null}
                  />
                </div>
                {turnstileSiteKey ? (
                  <TurnstileChallenge
                    siteKey={turnstileSiteKey}
                    action="email_sign_in"
                    resetKey={captchaResetKey}
                    onToken={handleCaptchaToken}
                  />
                ) : null}
                <button
                  className="auth-submit"
                  type="submit"
                  aria-disabled={activeAction !== null || undefined}
                  disabled={activeAction === null && (
                    Boolean(pendingMagicLink && !resendReady) ||
                    Boolean(turnstileSiteKey && !captchaToken)
                  )}
                >
                  {activeAction === "email" ? "보내는 중…" : emailOptions.mode === "otp" ? "인증코드 받기" : "로그인 링크 받기"}
                  <ArrowRight weight="bold" aria-hidden="true" />
                </button>
                {pendingMagicLink && resendSeconds > 0 ? <p className="auth-device-note">이메일은 {resendSeconds}초 뒤 다시 요청할 수 있습니다.</p> : null}
              </form>
              </>
            )}
            {status.kind === "error" ? <p className="auth-error" id={errorId} role="alert">{status.message}</p> : null}
          </>
        ) : (
          <div className="auth-unconfigured" role="status" id={descriptionId}>
            <EnvelopeSimple weight="duotone" />
            <div>
              <strong>로그인 연결 준비 중</strong>
              <p>
                {adminPurpose
                  ? "관리자 인증 연결을 준비하고 있습니다. 공개강의는 학습 화면에서 계속 이용할 수 있습니다."
                  : "지금은 계정 연결을 준비하고 있습니다. 공개강의는 바로 학습할 수 있고, 학습 기록은 이 기기에 보관됩니다."}
              </p>
            </div>
          </div>
        )}

        {!viewer ? (
          adminPurpose ? <Link className="auth-continue" href="/" onClick={closeAuthSheet}>
            학습 화면으로 돌아가기
          </Link> : <button className="auth-continue" type="button" onClick={closeAuthSheet}>
            로그인 없이 계속 학습하기
          </button>
        ) : null}
        <footer className="auth-privacy-note">
          {!viewer && !adminPurpose && configured ? <p>처음 로그인하면 학습 계정이 만들어집니다.</p> : null}
          <nav aria-label="로그인 관련 정책">
            <Link href="/privacy" onClick={closeAuthSheet}>개인정보 처리방침</Link>
            <Link href="/terms" onClick={closeAuthSheet}>이용약관</Link>
          </nav>
        </footer>
      </section>
    </div>
  );
}
