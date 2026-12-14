"use client";

import { DownloadSimple, EnvelopeSimple, Trash, Warning } from "@phosphor-icons/react";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { TurnstileChallenge } from "@/components/auth/turnstile-challenge";
import { getEmailAuthOptions } from "@/lib/auth/auth-options";
import { createMagicLinkRequestGate } from "@/lib/auth/magic-link-request-gate";
import { getMagicLinkResendDelay } from "@/lib/auth/pending-magic-link";
import { getTurnstileSiteKey } from "@/lib/site";
import { createClient } from "@/lib/supabase/client";
import { clearDeletedAccountVolatileDrafts } from "@/lib/learning/volatile-note-drafts";
import {
  discardOwnedLearnerDeviceData,
  inspectAccountLearnerDeviceData,
  isCurrentOwnedLearnerDeviceSnapshot,
  type AccountLearnerDeviceInspection,
  type OwnedLearnerDeviceSnapshot,
} from "@/lib/learning/local-learner-data";

type ActionState =
  | { kind: "idle" }
  | { kind: "working"; action: "export" | "delete" }
  | { kind: "error"; code?: string; message: string };

type ReauthenticationState = "idle" | "sending" | "sent" | "verifying";
type SecurityEmailAttempt = { email: string; sentAt: number };

function downloadBackup(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.hidden = true;
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

function actionMessage(code: string | undefined) {
  if (code === "account_changed") {
    return "로그인 계정이 바뀌어 요청을 중단했습니다. 페이지를 새로고침하고 작업하려는 계정을 다시 확인해주세요.";
  }
  if (code === "recent_authentication_required") {
    return "민감한 계정 작업 전 보안 확인이 필요합니다. 이메일로 본인임을 다시 확인한 뒤 15분 안에 시도해주세요.";
  }
  if (code === "account_worker_unavailable") {
    return "계정 삭제 서버가 아직 연결되지 않았습니다. 데이터는 변경되지 않았습니다.";
  }
  if (code === "account_service_unavailable") {
    return "계정 보안 확인 서비스를 불러오지 못했습니다. 데이터는 변경되지 않았습니다.";
  }
  if (code === "invalid_idempotency_key") {
    return "안전한 요청 식별자를 만들지 못했습니다. 페이지를 새로고침한 뒤 다시 시도해주세요.";
  }
  if (code === "export_tracking_failed" || code === "deletion_tracking_failed") {
    return "요청 처리 기록을 안전하게 만들지 못했습니다. 데이터는 변경하지 않았습니다.";
  }
  if (code === "authentication_required") return "로그인 상태를 다시 확인해주세요.";
  return "요청을 안전하게 완료하지 못했습니다. 데이터는 변경하지 않았습니다.";
}

export function AccountDataControls({ viewerId }: { viewerId: string }) {
  const router = useRouter();
  const emailAuth = getEmailAuthOptions();
  const reauthenticationRequestRef = useRef(createMagicLinkRequestGate());
  const mountedRef = useRef(false);
  const liveViewerIdRef = useRef<string | null>(viewerId);
  const securityCodeInputRef = useRef<HTMLInputElement>(null);
  const deleteTriggerRef = useRef<HTMLButtonElement>(null);
  const deleteReviewRef = useRef<HTMLDivElement>(null);
  const activeReviewRef = useRef<symbol | null>(null);
  const accountErrorRef = useRef<HTMLDivElement>(null);
  const reviewExitFocusRef = useRef<"trigger" | "error" | null>(null);
  const exportIdempotencyKeyRef = useRef<string | null>(null);
  const activeExportRef = useRef<AbortController | null>(null);
  const deletionIdempotencyKeyRef = useRef<string | null>(null);
  const deviceBackupRef = useRef<OwnedLearnerDeviceSnapshot | null>(null);
  const turnstileSiteKey = getTurnstileSiteKey();
  const [captchaToken, setCaptchaToken] = useState<string | null>(null);
  const [captchaResetKey, setCaptchaResetKey] = useState(0);
  const handleCaptchaToken = useCallback((token: string | null) => {
    setCaptchaToken(token);
  }, []);
  const [state, setState] = useState<ActionState>({ kind: "idle" });
  const [review, setReview] = useState<symbol | null>(null);
  const deleteOpen = review !== null;
  const [confirmation, setConfirmation] = useState("");
  const [deviceInspection, setDeviceInspection] =
    useState<AccountLearnerDeviceInspection>({ kind: "empty" });
  const [clearDeviceRecords, setClearDeviceRecords] = useState(false);
  const [deviceBackupDownloaded, setDeviceBackupDownloaded] = useState(false);
  const [deviceBackupConfirmed, setDeviceBackupConfirmed] = useState(false);
  const [reauthentication, setReauthentication] =
    useState<ReauthenticationState>("idle");
  const [securityEmailAttempt, setSecurityEmailAttempt] =
    useState<SecurityEmailAttempt | null>(null);
  const [securityCode, setSecurityCode] = useState("");
  const [reauthenticationError, setReauthenticationError] = useState<string | null>(null);
  const [securityVerificationComplete, setSecurityVerificationComplete] = useState(false);
  const [securityResendReady, setSecurityResendReady] = useState(false);
  const reauthenticationBusy = reauthentication === "sending" || reauthentication === "verifying";
  const securityCodeValid = new RegExp(`^[0-9]{${emailAuth.otpLength}}$`).test(securityCode);
  const securityCodeInvalid = securityCode.length > 0 && !securityCodeValid;

  const resetDeleteReview = useCallback(() => {
    activeReviewRef.current = null;
    deviceBackupRef.current = null;
    setReview(null);
    setConfirmation("");
    setDeviceInspection({ kind: "empty" });
    setClearDeviceRecords(false);
    setDeviceBackupDownloaded(false);
    setDeviceBackupConfirmed(false);
  }, []);

  const invalidateDeleteReview = useCallback(() => {
    if (activeReviewRef.current === null) return false;
    reviewExitFocusRef.current = deleteReviewRef.current?.contains(document.activeElement) ? "error" : null;
    resetDeleteReview();
    return true;
  }, [resetDeleteReview]);

  useEffect(() => {
    mountedRef.current = true;
    const requestGate = reauthenticationRequestRef.current;
    const cancelExport = () => {
      const pending = activeExportRef.current;
      activeExportRef.current = null;
      exportIdempotencyKeyRef.current = null;
      pending?.abort();
      return Boolean(pending);
    };
    const supabase = createClient();
    const subscription = supabase?.auth.onAuthStateChange((event, session) => {
      if (!session && event !== "INITIAL_SESSION" && event !== "SIGNED_OUT") return;
      liveViewerIdRef.current = session?.user.id ?? null;
      if (session?.user.id === viewerId) return;
      const cancelledExport = cancelExport();
      const reviewing = invalidateDeleteReview();
      if (cancelledExport || reviewing) {
        // A deletion already sent to the server cannot be presumed cancelled.
        setState((previous) => previous.kind === "working" && previous.action === "delete"
          ? previous
          : { kind: "error", code: "account_changed", message: cancelledExport
            ? actionMessage("account_changed")
            : "로그인 계정이 바뀌어 삭제 검토를 닫았습니다. 새로고침한 뒤 계정을 확인해주세요." });
      }
      requestGate.invalidate();
      setCaptchaToken(null);
      setCaptchaResetKey((value) => value + 1);
      setReauthenticationError(null);
      setSecurityEmailAttempt(null);
      setSecurityCode("");
      setSecurityVerificationComplete(false);
      setReauthentication("idle");
    }).data.subscription;
    return () => {
      mountedRef.current = false;
      activeReviewRef.current = null;
      cancelExport();
      requestGate.invalidate();
      subscription?.unsubscribe();
    };
  }, [invalidateDeleteReview, viewerId]);

  useEffect(() => {
    if (!securityEmailAttempt) return;
    const timeout = window.setTimeout(() => setSecurityResendReady(true),
      getMagicLinkResendDelay({ version: 1, sentAt: securityEmailAttempt.sentAt }));
    return () => window.clearTimeout(timeout);
  }, [securityEmailAttempt]);

  useEffect(() => {
    if (!deleteOpen) {
      // Wait for React to mount the destination before returning keyboard focus.
      const target = reviewExitFocusRef.current;
      reviewExitFocusRef.current = null;
      if (target === "trigger") deleteTriggerRef.current?.focus();
      if (target === "error") accountErrorRef.current?.focus();
      return;
    }
    const frame = window.requestAnimationFrame(() => {
      deleteReviewRef.current?.focus();
    });
    return () => window.cancelAnimationFrame(frame);
  }, [deleteOpen]);

  const closeDeleteReview = () => {
    reviewExitFocusRef.current = "trigger";
    resetDeleteReview();
    setState({ kind: "idle" });
    reauthenticationRequestRef.current.invalidate();
    setReauthentication("idle");
    setSecurityEmailAttempt(null);
    setSecurityCode("");
    setReauthenticationError(null);
    setSecurityVerificationComplete(false);
    setCaptchaToken(null);
    setCaptchaResetKey((value) => value + 1);
    deletionIdempotencyKeyRef.current = null;
  };

  const openDeleteReview = () => {
    if (liveViewerIdRef.current !== viewerId) return requireActionRetry("account_changed");
    const token = Symbol();
    activeReviewRef.current = token;
    setDeviceInspection(inspectAccountLearnerDeviceData(viewerId));
    setReview(token);
    if (state.kind === "error" && state.code === "account_changed") setState({ kind: "idle" });
  };

  // Invalidate old handlers synchronously, including a switch A → B → A before paint.
  const isCurrentReview = () => mountedRef.current && liveViewerIdRef.current === viewerId &&
    review !== null && activeReviewRef.current === review;

  const exportDeviceData = () => {
    if (!isCurrentReview()) return;
    const inspection = inspectAccountLearnerDeviceData(viewerId);
    setDeviceInspection(inspection);
    setDeviceBackupConfirmed(false);
    deviceBackupRef.current = null;
    setDeviceBackupDownloaded(false);
    if (inspection.kind !== "owned") {
      setState({ kind: "error", message: "현재 계정 소유로 확인한 기기 기록만 백업할 수 있습니다. 확인되지 않은 기록은 그대로 보존합니다." });
      return;
    }
    try {
      const exportedAt = new Date().toISOString();
      const backup = {
        manifest: {
          product: "Openbound Academy",
          schemaVersion: 1,
          kind: "device-recovery-backup",
          exportedAt,
          ownerId: viewerId,
          valueEncoding: "raw-storage-string",
          purpose: "계정 내보내기와 별개인 미동기화 기록·노트 초안의 수동 복구용 백업",
          automaticImportSupported: false,
        },
        deviceRecords: inspection.snapshot.records,
      };
      downloadBackup(
        new Blob([JSON.stringify(backup, null, 2)], { type: "application/json;charset=utf-8" }),
        `openbound-device-backup-${exportedAt.slice(0, 10)}.json`,
      );
      deviceBackupRef.current = inspection.snapshot;
      setDeviceBackupDownloaded(true);
      setState({ kind: "idle" });
    } catch {
      setState({ kind: "error", message: "기기 백업 파일을 만들지 못했습니다. 기기 기록은 삭제하지 않았습니다." });
    }
  };

  const requireActionRetry = (code: string | undefined) => {
    if (code === "account_changed") {
      // The response can reveal a switch before the other tab's auth event arrives.
      liveViewerIdRef.current = null;
      invalidateDeleteReview();
      reauthenticationRequestRef.current.invalidate();
    }
    setSecurityVerificationComplete(false);
    setState({ kind: "error", code, message: actionMessage(code) });
    if (code !== "recent_authentication_required") {
      setReauthentication("idle");
      setSecurityEmailAttempt(null);
      setSecurityCode("");
      setReauthenticationError(null);
      setCaptchaToken(null);
      setCaptchaResetKey((value) => value + 1);
    }
  };

  const sendSecurityLink = async () => {
    const requestGate = reauthenticationRequestRef.current;
    if (requestGate.pending || state.kind === "working" ||
      (securityEmailAttempt && getMagicLinkResendDelay({ version: 1, sentAt: securityEmailAttempt.sentAt }) > 0) ||
      (turnstileSiteKey && !captchaToken)) return;
    setReauthentication("sending");
    setReauthenticationError(null);
    const restoreAfterFailure = () => {
      setReauthentication(securityEmailAttempt ? "sent" : "idle");
      setReauthenticationError("보안 확인 이메일을 보내지 못했습니다. 잠시 후 다시 시도해주세요.");
    };
    await requestGate.run(async () => {
      const supabase = createClient();
      if (!supabase) return { kind: "identity-error" as const, code: "account_service_unavailable" };
      const { data: { user }, error: userError } = await supabase.auth.getUser();
      if (userError || !user?.email) return { kind: "identity-error" as const, code: "authentication_required" };
      if (user.id !== viewerId || liveViewerIdRef.current !== viewerId) return { kind: "identity-error" as const, code: "account_changed" };
      const submittedEmail = user.email;
      const callback = new URL("/auth/callback", window.location.origin);
      callback.searchParams.set("next", "/account?section=data");
      const { error } = await supabase.auth.signInWithOtp({
        email: submittedEmail,
        options: {
          captchaToken: captchaToken ?? undefined,
          emailRedirectTo: callback.toString(),
          shouldCreateUser: false,
        },
      });
      return error ? { kind: "send-error" as const } : { kind: "sent" as const, email: submittedEmail };
    }, {
      onSuccess: (result) => {
        if (result.kind === "identity-error") {
          requireActionRetry(result.code);
        } else if (result.kind === "send-error") {
          restoreAfterFailure();
        } else {
          setSecurityEmailAttempt({ email: result.email, sentAt: Date.now() });
          setSecurityResendReady(false);
          setSecurityCode("");
          setReauthentication("sent");
          if (emailAuth.mode === "otp") window.requestAnimationFrame(() => securityCodeInputRef.current?.focus());
        }
      },
      onError: restoreAfterFailure,
      onSettled: () => {
        if (!mountedRef.current) return;
        setCaptchaToken(null);
        setCaptchaResetKey((value) => value + 1);
      },
    });
  };

  const verifySecurityCode = async () => {
    const requestGate = reauthenticationRequestRef.current;
    const attempt = securityEmailAttempt;
    if (emailAuth.mode !== "otp" || !attempt || requestGate.pending || state.kind === "working" ||
      !securityCodeValid) return;
    const submittedCode = securityCode;
    setReauthentication("verifying");
    setReauthenticationError(null);
    const restoreAfterFailure = () => {
      setReauthentication("sent");
      setReauthenticationError("코드를 확인하지 못했습니다. 최신 이메일의 코드를 확인하거나 새 코드를 요청해주세요.");
    };
    await requestGate.run(async () => {
      const supabase = createClient();
      if (!supabase) return { kind: "identity-error" as const, code: "account_service_unavailable" };
      const { data: { user }, error: userError } = await supabase.auth.getUser();
      if (userError || !user) return { kind: "identity-error" as const, code: "authentication_required" };
      if (user.id !== viewerId || liveViewerIdRef.current !== viewerId || user.email !== attempt.email) {
        return { kind: "identity-error" as const, code: "account_changed" };
      }
      const { data, error } = await supabase.auth.verifyOtp({
        email: attempt.email, token: submittedCode, type: "email",
      });
      if (error) return { kind: "verify-error" as const };
      if (data.user?.id !== viewerId || data.session?.user.id !== viewerId) {
        return { kind: "identity-error" as const, code: "account_changed" };
      }
      return { kind: "verified" as const };
    }, {
      onSuccess: (result) => {
        if (result.kind === "identity-error") requireActionRetry(result.code);
        else if (result.kind === "verify-error") restoreAfterFailure();
        else {
          setSecurityEmailAttempt(null);
          setSecurityCode("");
          setReauthentication("idle");
          setState({ kind: "idle" });
          setSecurityVerificationComplete(true);
          // The identity boundary deliberately ignores same-user sign-ins.
          router.refresh();
        }
      },
      onError: restoreAfterFailure,
      onSettled: () => {},
    });
  };

  const exportData = async () => {
    if (!mountedRef.current || activeExportRef.current) return;
    if (liveViewerIdRef.current !== viewerId) return requireActionRetry("account_changed");
    const controller = new AbortController();
    activeExportRef.current = controller;
    const isCurrent = () => mountedRef.current && !controller.signal.aborted &&
      activeExportRef.current === controller && liveViewerIdRef.current === viewerId;
    setState({ kind: "working", action: "export" });
    try {
      exportIdempotencyKeyRef.current ??= crypto.randomUUID();
      const response = await fetch("/api/account/export", {
        method: "POST",
        signal: controller.signal,
        headers: {
          Accept: "application/json",
          "X-Openbound-Export-Owner": viewerId,
          "Idempotency-Key": exportIdempotencyKeyRef.current,
        },
      });
      if (!isCurrent()) return;
      if (!response.ok) {
        const payload = await response.json().catch(() => ({}));
        if (isCurrent()) requireActionRetry(payload.code);
        return;
      }
      if (response.headers.get("X-Openbound-Export-Owner") !== viewerId) return requireActionRetry("account_changed");
      const blob = await response.blob();
      if (!isCurrent()) return;
      // An auth notification from another tab can arrive after the response.
      const identity = await createClient()?.auth.getUser();
      if (!isCurrent()) return;
      if (!identity || identity.error) return requireActionRetry("account_service_unavailable");
      if (identity.data.user?.id !== viewerId) return requireActionRetry("account_changed");
      const disposition = response.headers.get("content-disposition") ?? "";
      const filename = disposition.match(/filename="([^"]+)"/)?.[1] ??
        "openbound-account.json";
      downloadBackup(blob, filename);
      exportIdempotencyKeyRef.current = null;
      setState({ kind: "idle" });
      setReauthentication("idle");
    } catch {
      if (isCurrent()) setState({ kind: "error", message: "내보내기 파일을 만들지 못했습니다. 잠시 후 다시 시도해주세요." });
    } finally {
      if (activeExportRef.current === controller) activeExportRef.current = null;
    }
  };

  const deleteAccount = async () => {
    if (!isCurrentReview() || confirmation !== "계정 삭제" || state.kind === "working") return;
    const deletingAccountId = viewerId;
    const inspection = inspectAccountLearnerDeviceData(deletingAccountId);
    setDeviceInspection(inspection);
    const backup = deviceBackupRef.current;
    if (clearDeviceRecords && inspection.kind === "owned" &&
      inspection.snapshot.records.length &&
      (!deviceBackupConfirmed || !isCurrentOwnedLearnerDeviceSnapshot(deletingAccountId, backup))) {
      setDeviceBackupConfirmed(false);
      setDeviceBackupDownloaded(false);
      deviceBackupRef.current = null;
      setState({ kind: "error", message: "기기 기록을 지우기 전에 최신 기기 백업 파일을 받고 내용을 확인해주세요. 백업 이후 바뀐 기록이나 초안은 삭제하지 않습니다." });
      return;
    }
    setState({ kind: "working", action: "delete" });
    let serverDeletionCompleted = false;
    try {
      deletionIdempotencyKeyRef.current ??= crypto.randomUUID();
      const response = await fetch("/api/account/delete", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": deletionIdempotencyKeyRef.current,
        },
        body: JSON.stringify({ confirmation, expectedUserId: deletingAccountId }),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok || !payload.ok) {
        requireActionRetry(payload.code);
        return;
      }
      serverDeletionCompleted = true;
      // Memory-only input is not a durable backup snapshot. Once deletion is
      // confirmed, the user's explicit cleanup choice erases only that owner.
      clearDeletedAccountVolatileDrafts(deletingAccountId, payload.deletedAccountId, clearDeviceRecords);
      const cleanupSnapshot = inspection.kind === "owned"
        ? inspection.snapshot
        : null;
      const cleared = clearDeviceRecords &&
        payload.deletedAccountId === deletingAccountId &&
        discardOwnedLearnerDeviceData(deletingAccountId, cleanupSnapshot);
      const preserved = !cleared && inspection.kind !== "empty";
      router.replace(`/?account=deleted${preserved ? "&deviceData=preserved" : ""}`);
      router.refresh();
    } catch {
      setState({ kind: "error", message: serverDeletionCompleted
        ? "서버 계정 삭제는 완료되었습니다. 화면을 갱신하지 못했으며 확인되지 않은 기기 기록은 보존했습니다. 페이지를 새로고침해주세요."
        : "계정 삭제 결과를 확인하지 못했습니다. 기기 기록은 삭제하지 않았습니다. 페이지를 새로고침해 계정 상태를 확인해주세요." });
    }
  };

  return (
    <div className="account-lifecycle-controls">
      <div className="account-lifecycle-action">
        <div>
          <strong>내 데이터 내보내기</strong>
          <p>계정에 동기화된 설정, 저장한 강의, 진행 상태, 노트와 북마크를 JSON 파일로 받습니다. 아직 기기에만 있는 기록과 작성 중인 노트 초안은 포함되지 않습니다.</p>
        </div>
        <button
          type="button"
          onClick={() => { if (state.kind !== "working") void exportData(); }}
          aria-disabled={state.kind === "working" || undefined}
          aria-busy={(state.kind === "working" && state.action === "export") || undefined}
        >
          <DownloadSimple weight="bold" />
          {state.kind === "working" && state.action === "export" ? "준비 중…" : "파일 받기"}
        </button>
      </div>

      <div className="account-lifecycle-action is-destructive">
        <div>
          <strong>계정과 학습 데이터 삭제</strong>
          <p>저장, 진행, 노트, 설정과 로그인 계정을 영구 삭제합니다. 공개강의는 계속 이용할 수 있습니다.</p>
        </div>
        {!deleteOpen ? (
          <button
            ref={deleteTriggerRef}
            type="button"
            aria-expanded={deleteOpen}
            aria-controls="account-delete-review"
            onClick={openDeleteReview}
            disabled={state.kind === "working"}
          >
            <Trash weight="bold" /> 삭제 검토
          </button>
        ) : null}
      </div>

      {deleteOpen ? (
        <div
          id="account-delete-review"
          ref={deleteReviewRef}
          className="account-delete-confirmation"
          role="group"
          tabIndex={-1}
          aria-labelledby="account-delete-review-title"
        >
          <span aria-hidden="true"><Warning weight="fill" /></span>
          <div>
            <strong id="account-delete-review-title">이 작업은 되돌릴 수 없습니다</strong>
            <p id="account-delete-review-description">
              계정 내보내기에는 미동기화 기기 기록과 노트 초안이 포함되지 않습니다. 기기 기록은 기본적으로 보존하지만, 삭제한 계정으로 다시 로그인하거나 그 계정 소유 기록을 앱에서 열 수는 없습니다. 필요한 기록은 먼저 별도 기기 백업으로 받아 수동 복구할 수 있게 보관하세요. 아래에 <b>계정 삭제</b>를 입력하세요.
            </p>
            {deviceInspection.kind === "owned" ? (
              <section className="account-device-backup-review" aria-label="기기 백업과 기기 기록 삭제">
                <p>현재 계정 소유로 확인한 기기 기록을 별도 JSON 파일로 보관할 수 있습니다. 파일은 수동 복구용이며 자동 가져오기는 지원하지 않습니다.</p>
                <button type="button" onClick={exportDeviceData} disabled={state.kind === "working"}>
                  <DownloadSimple /> 기기 기록·초안 백업 받기
                </button>
                <label>
                  <input type="checkbox" autoComplete="off" name="clearDeviceRecords" checked={clearDeviceRecords}
                    onChange={(event) => setClearDeviceRecords(event.target.checked)}
                    disabled={state.kind === "working"} />
                  현재 계정의 기기 기록도 삭제
                </label>
                {clearDeviceRecords && deviceInspection.snapshot.records.length > 0 ? (
                  <label>
                    <input type="checkbox" autoComplete="off" name="deviceBackupConfirmed" checked={deviceBackupConfirmed}
                      onChange={(event) => setDeviceBackupConfirmed(event.target.checked)}
                      disabled={!deviceBackupDownloaded || state.kind === "working"} />
                    기기 백업 파일을 열어 필요한 기록과 초안을 확인했습니다
                  </label>
                ) : null}
              </section>
            ) : deviceInspection.kind !== "empty" ? (
              <p role="status">다른 계정 소유이거나 소유를 확인하지 못한 기기 기록은 이 계정의 내보내기·삭제에 포함하지 않고 그대로 보존합니다.</p>
            ) : null}
            <label htmlFor="account-delete-confirmation">확인 문구</label>
            <input
              id="account-delete-confirmation"
              name="delete-confirmation"
              aria-describedby="account-delete-review-description"
              value={confirmation}
              onChange={(event) => setConfirmation(event.target.value)}
              autoComplete="off"
              placeholder="계정 삭제"
            />
            <div>
              <button
                type="button"
                onClick={closeDeleteReview}
                disabled={state.kind === "working"}
              >
                취소
              </button>
              <button
                type="button"
                onClick={() => void deleteAccount()}
                disabled={confirmation !== "계정 삭제" || state.kind === "working" ||
                  (clearDeviceRecords && deviceInspection.kind === "owned" &&
                    deviceInspection.snapshot.records.length > 0 && !deviceBackupConfirmed)}
              >
                {state.kind === "working" && state.action === "delete"
                  ? "삭제 중…"
                  : "계정 영구 삭제"}
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {securityVerificationComplete ? (
        <p role="status">보안 확인을 완료했습니다. 15분 안에 원하는 작업을 다시 실행하세요.</p>
      ) : null}

      {state.kind === "error" ? (
        <div id="account-action-error" className="account-lifecycle-error" role="alert" ref={accountErrorRef} tabIndex={-1}>
          <p>{state.message}</p>
          {state.code === "recent_authentication_required" ? (
              <div className="account-reauthentication-controls">
                {securityEmailAttempt ? (
                  emailAuth.mode === "otp" ? (
                    <form onSubmit={(event) => { event.preventDefault(); void verifySecurityCode(); }}>
                      <label htmlFor="account-security-code">이메일의 {emailAuth.otpLength}자리 보안 확인 코드</label>
                      <input ref={securityCodeInputRef} id="account-security-code" name="security-code" type="text"
                        inputMode="numeric" autoComplete="one-time-code"
                        pattern={`[0-9]{${emailAuth.otpLength}}`} required value={securityCode}
                        onChange={(event) => setSecurityCode(event.target.value.replace(/\s/g, ""))}
                        disabled={reauthenticationBusy} aria-invalid={securityCodeInvalid ? true : undefined}
                        aria-describedby="account-security-code-help" />
                      <p id="account-security-code-help">{securityCodeInvalid
                        ? `최신 이메일의 ${emailAuth.otpLength}자리 숫자 코드를 정확히 입력해주세요.`
                        : "현재 계정의 이메일로 보냈습니다. 최신 코드로 확인한 뒤 작업을 다시 실행하세요."}</p>
                      <button type="submit" disabled={reauthenticationBusy || !securityCodeValid}>
                        {reauthentication === "verifying" ? "코드 확인 중…" : "보안 코드 확인"}
                      </button>
                    </form>
                  ) : <span>이메일을 보냈습니다. 같은 브라우저에서 링크를 연 뒤 이 작업을 다시 실행하세요.</span>
                ) : null}
                {reauthenticationError ? <p role="alert">{reauthenticationError}</p> : null}
                {turnstileSiteKey ? (
                  <TurnstileChallenge
                    siteKey={turnstileSiteKey}
                    action="account_reauthentication"
                    resetKey={captchaResetKey}
                    onToken={handleCaptchaToken}
                  />
                ) : null}
                <button
                  type="button"
                  onClick={() => void sendSecurityLink()}
                  disabled={
                    reauthenticationBusy ||
                    Boolean(securityEmailAttempt && !securityResendReady) ||
                    Boolean(turnstileSiteKey && !captchaToken)
                  }
                >
                  <EnvelopeSimple />
                  {reauthentication === "sending"
                    ? "이메일 보내는 중…"
                    : securityEmailAttempt
                      ? securityResendReady ? "보안 확인 이메일 다시 받기" : "잠시 후 이메일을 다시 받을 수 있습니다"
                      : "보안 확인 이메일 받기"}
                </button>
              </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
