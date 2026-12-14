import { Check, Info, WarningCircle } from "@phosphor-icons/react";

export type LearningNotice = {
  tone: "success" | "info" | "error";
  message: string;
  scopeKey?: string;
  source?: "entry-position" | "playback-position" | "note-draft" | "note-edit-draft";
  action?: "check-session";
};

export function getLearningNoticeTimeout(notice: LearningNotice | null): number | null {
  return notice && notice.tone !== "error" ? 2800 : null;
}

export function isLearningNoticeVisible(
  notice: LearningNotice | null,
  currentScopeKey: string,
): boolean {
  return Boolean(notice && (notice.scopeKey === undefined || notice.scopeKey === currentScopeKey));
}

export function LearningNoticeToast({
  notice,
  onDismiss,
  onCheckSession,
}: {
  notice: LearningNotice;
  onDismiss: () => void;
  onCheckSession?: () => void;
}) {
  return (
    <div
      className="toast learning-toast"
      data-tone={notice.tone}
      role={notice.tone === "error" ? "alert" : "status"}
      aria-atomic="true"
    >
      {notice.tone === "success" ? <Check weight="bold" aria-hidden="true" /> : null}
      {notice.tone === "info" ? <Info weight="bold" aria-hidden="true" /> : null}
      {notice.tone === "error" ? <WarningCircle weight="bold" aria-hidden="true" /> : null}
      <span>{notice.message}</span>
      {notice.action === "check-session" && onCheckSession ? <button type="button" onClick={onCheckSession}>계정 연결 확인</button> : null}
      {notice.tone === "error" ? (
        <button type="button" onClick={onDismiss} aria-label="알림 닫기">닫기</button>
      ) : null}
    </div>
  );
}
