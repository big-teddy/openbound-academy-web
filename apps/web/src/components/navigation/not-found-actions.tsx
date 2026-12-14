import Link from "next/link";
import { ArrowLeft, MagnifyingGlass } from "@phosphor-icons/react/dist/ssr";

export function NotFoundActions() {
  return (
    <div className="catalog-empty-actions">
      <Link href="/search"><MagnifyingGlass weight="bold" /> 강의 검색</Link>
      <Link className="is-secondary" href="/">
        <ArrowLeft weight="bold" aria-hidden="true" /> 홈으로
      </Link>
      <Link className="is-secondary" href="/my-learning">내 학습</Link>
    </div>
  );
}
