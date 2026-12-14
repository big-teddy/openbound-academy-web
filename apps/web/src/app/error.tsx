"use client";

import Link from "next/link";
import { ArrowClockwise } from "@phosphor-icons/react";

export default function RouteError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <main id="main-content" className="discovery-main route-error-main">
      <section className="catalog-empty-state" aria-labelledby="route-error-title">
        <ArrowClockwise aria-hidden="true" />
        <h1 id="route-error-title">화면을 불러오지 못했습니다</h1>
        <p>
          이 화면을 다시 불러와 보세요. 문제가 계속되면 강의 검색이나 내 학습으로 이동할 수 있습니다.
        </p>
        <div className="catalog-empty-actions">
          <button type="button" onClick={reset}>
            다시 시도
          </button>
          <Link className="is-secondary" href="/">홈으로</Link>
          <Link className="is-secondary" href="/search">강의 검색</Link>
          <Link className="is-secondary" href="/my-learning">내 학습</Link>
        </div>
        {error.digest ? (
          <p className="sr-only">오류 참조: {error.digest}</p>
        ) : null}
      </section>
    </main>
  );
}
