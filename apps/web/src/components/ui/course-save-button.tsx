"use client";

import { BookmarkSimple, Check, DotsThree, WarningCircle } from "@phosphor-icons/react";
import { useId, useRef, useState, type ReactNode } from "react";

/**
 * Controlled save-state feedback adapted from Magic UI's Animated Subscribe
 * Button. Unlike the reference, the button node/focus is never replaced and
 * the caller's saved state remains authoritative. See THIRD_PARTY_NOTICES.md.
 */
export function CourseSaveButton({ label, saved, className, disabled = false, pending = false, onToggle, children }: {
  label: string;
  saved: boolean;
  className: string;
  disabled?: boolean;
  pending?: boolean;
  onToggle: () => void | Promise<unknown>;
  children?: ReactNode;
}) {
  const [localPending, setLocalPending] = useState(false);
  const [failed, setFailed] = useState(false);
  const [interacted, setInteracted] = useState(false);
  const inFlight = useRef(false);
  const errorId = useId();
  const busy = pending || localPending;
  const state = busy ? "pending" : failed ? "error" : saved ? "saved" : "idle";

  const toggle = async () => {
    if (disabled || pending || inFlight.current) return;
    inFlight.current = true;
    setInteracted(true);
    setFailed(false);
    setLocalPending(true);
    try {
      await onToggle();
    } catch {
      setFailed(true);
    } finally {
      inFlight.current = false;
      setLocalPending(false);
    }
  };

  return (
    <button
      type="button"
      className={`${className} course-save-button${saved ? " is-saved" : ""}`}
      data-save-state={state}
      data-interacted={interacted ? "true" : "false"}
      onClick={() => void toggle()}
      // A request uses aria-disabled + the in-flight guard so keyboard focus
      // stays here. Native disabled is reserved for an initially unready action.
      disabled={disabled}
      aria-disabled={disabled || busy || undefined}
      aria-busy={busy || undefined}
      aria-pressed={saved}
      aria-label={children == null ? `${label} ${saved ? "저장 취소" : "저장"}` : undefined}
      aria-describedby={failed ? errorId : undefined}
      title={busy ? "저장 상태를 반영하고 있습니다" : failed ? "저장하지 못했습니다. 다시 시도해주세요." : saved ? "저장 취소" : "내 학습에 저장"}
    >
      <span className="course-save-marks" aria-hidden="true">
        <BookmarkSimple className="course-save-mark is-idle" />
        <Check className="course-save-mark is-saved" weight="bold" />
        <DotsThree className="course-save-mark is-pending" weight="bold" />
        <WarningCircle className="course-save-mark is-error" weight="bold" />
      </span>
      {failed ? <span className="sr-only" id={errorId}>저장하지 못했습니다. 다시 시도해주세요.</span> : null}
      {children}
    </button>
  );
}
