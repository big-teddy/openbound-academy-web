"use client";

import { useRouter } from "next/navigation";
import { useEffect, useLayoutEffect, useRef, useState, useTransition } from "react";
import type { HomeCatalog } from "@/data/catalog";

const emptyHomeMessages = {
  idle: "잠시 후 강의 목록을 다시 확인해 주세요.",
  pending: "강의 목록을 확인하고 있습니다…",
  offline: "인터넷에 연결한 뒤 다시 확인해 주세요.",
  retry: "목록이 아직 비어 있습니다. 잠시 후 다시 시도해 주세요.",
};

const unavailableMessages = {
  ...emptyHomeMessages,
  idle: "잠시 후 같은 화면에서 다시 시도해 주세요.",
  retry: "아직 강의 목록을 불러오지 못했습니다. 잠시 후 다시 시도해 주세요.",
};

const messages = {
  discovery: {
    pending: "공개 강의 목록을 확인하는 중입니다. 기본 강의는 계속 볼 수 있습니다.",
    restored: "공개 강의 목록을 불러왔습니다.",
    offline: "인터넷 연결을 확인해 주세요. 기본 강의는 계속 볼 수 있습니다.",
    retry: "공개 강의 목록을 다시 확인하지 못했습니다. 기본 강의는 계속 볼 수 있습니다.",
    idle: "공개 강의 목록을 불러오지 못했습니다. 검토된 기본 강의는 볼 수 있습니다.",
  },
  learning: {
    pending: "게시 강의 목록을 확인하는 중입니다.",
    restored: "게시 강의 목록을 확인했습니다.",
    offline: "인터넷 연결을 확인한 뒤 강의 목록을 다시 확인해주세요.",
    retry: "게시 강의 목록을 다시 확인하지 못했습니다. 일부 학습 기록이 표시되지 않을 수 있습니다.",
    idle: "게시 강의 목록을 불러오지 못했습니다. 일부 학습 기록이 표시되지 않을 수 있습니다.",
  },
};

export function CatalogConnectionNotice({
  source,
  localPreview = false,
  emptyHome = false,
  context = "discovery",
}: {
  source: HomeCatalog["source"];
  localPreview?: boolean;
  emptyHome?: boolean;
  context?: keyof typeof messages;
}) {
  const router = useRouter();
  const [attempt, setAttempt] = useState<"idle" | "retry" | "offline">("idle");
  const [pending, startTransition] = useTransition();
  const pendingRef = useRef(false);
  const restoreFocusRef = useRef(false);
  const noticeRef = useRef<HTMLDivElement>(null);
  const retryRef = useRef<HTMLButtonElement>(null);
  const reviewOnly = source === "local-fixture" && localPreview;
  const unavailable = source === "unavailable";
  const canRetry = !reviewOnly && (emptyHome || unavailable || source === "local-fixture");

  useEffect(() => {
    if (pending) return;
    pendingRef.current = false;
    if (!restoreFocusRef.current) return;
    restoreFocusRef.current = false;
    // Never steal focus from a learner who moved into search or the catalog.
    if (!canRetry && document.activeElement === document.body) noticeRef.current?.focus();
  }, [pending, canRetry]);

  // Some routes replace the whole recovery shell, not just this notice.
  // Hand keyboard focus to the recovered content only if this button still
  // owned focus when React removed it, never after navigation or user input.
  useLayoutEffect(() => {
    if (!pending || !restoreFocusRef.current) return;
    const button = retryRef.current;
    const origin = window.location.href;
    return () => {
      if (!button || document.activeElement !== button) return;
      queueMicrotask(() => {
        if (button.isConnected || window.location.href !== origin || document.activeElement !== document.body) return;
        const main = document.getElementById("main-content");
        if (!main || main.querySelector(".catalog-fallback-notice, .catalog-empty-state")) return;
        const target = main.querySelector("h1") ?? main;
        if (!target.hasAttribute("tabindex")) target.tabIndex = -1;
        target.focus({ preventScroll: true });
      });
    };
  }, [pending]);

  const retry = () => {
    if (pendingRef.current) return;
    if (!navigator.onLine) {
      setAttempt("offline");
      return;
    }
    pendingRef.current = true;
    restoreFocusRef.current = document.activeElement === retryRef.current;
    setAttempt("retry");
    // RSC refresh retains the URL, active client filters, drafts and scroll.
    // Starting/completing a refresh is not evidence that publication recovered.
    startTransition(() => router.refresh());
  };

  if (!reviewOnly && !canRetry && attempt === "idle") return null;

  const retryButton = canRetry ? (
    <button type="button" ref={retryRef} aria-disabled={pending || undefined} onClick={retry}>
      강의 목록 다시 확인
    </button>
  ) : null;

  if ((emptyHome || unavailable) && !reviewOnly) {
    const status = unavailable ? unavailableMessages : emptyHomeMessages;
    return (
      <section className="catalog-empty-state">
        <h1>{unavailable ? "강의 목록을 불러올 수 없습니다" : "표시할 강의가 없습니다"}</h1>
        {context === "learning" ? <p>목록이 확인되면 기존 학습 기록을 다시 볼 수 있습니다.</p> : null}
        <p role="status">{status[pending ? "pending" : attempt]}</p>
        {retryButton}
      </section>
    );
  }

  const learning = context === "learning";
  const phase = pending ? "pending" : !canRetry ? "restored" : attempt;

  return (
    <div className={`catalog-fallback-notice${learning ? " is-learning" : ""}`} ref={noticeRef} tabIndex={-1}>
      <p role="status">{reviewOnly ? "로컬 검증용 목록입니다. 실제 게시 목록이 아닙니다." : messages[context][phase]}</p>
      {retryButton}
    </div>
  );
}
