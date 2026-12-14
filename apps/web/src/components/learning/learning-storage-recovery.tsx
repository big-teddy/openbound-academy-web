"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";

/** Connectivity is a hint, never proof that a particular write succeeded. */
export function LearningStorageRecovery({
  failed, failureLabel = "이어보기 또는 초안", onRetry,
}: { failed: boolean; failureLabel?: string; onRetry: () => void }) {
  const [online, setOnline] = useState(true);
  const retryRef = useRef(onRetry);
  useLayoutEffect(() => { retryRef.current = onRetry; }, [onRetry]);
  useEffect(() => {
    const frame = window.requestAnimationFrame(() => setOnline(navigator.onLine !== false));
    const reconnect = () => { setOnline(true); retryRef.current(); };
    const disconnect = () => setOnline(false);
    window.addEventListener("online", reconnect);
    window.addEventListener("offline", disconnect);
    return () => {
      window.cancelAnimationFrame(frame);
      window.removeEventListener("online", reconnect);
      window.removeEventListener("offline", disconnect);
    };
  }, []);
  if (online && !failed) return null;
  return (
    <section className="learning-progress-recovery" aria-label="연결 및 저장 복구">
      <p role="status">
        {failed
          ? `${failureLabel} 저장을 확인하지 못했습니다. 입력한 내용은 화면에 유지됩니다. 저장이 복구되기 전에는 창을 닫지 마세요.${!online ? " 네트워크도 연결되지 않았습니다." : ""}`
          : "네트워크 연결이 끊겼습니다. 영상과 계정 동기화가 제한될 수 있습니다. 기기에 저장한 기록은 유지되며, 연결되면 이어보기 저장을 다시 시도합니다."}
      </p>
      <button type="button" onClick={onRetry}>이어보기·초안 다시 보관</button>
    </section>
  );
}
