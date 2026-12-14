"use client";

import { ArrowRight, MagnifyingGlass, X } from "@phosphor-icons/react";
import { useRouter, useSearchParams } from "next/navigation";
import { useRef, useState, useTransition, type FormEvent, type RefObject } from "react";
import { COURSE_SEARCH_QUERY_LIMIT, rememberRecentCourseSearch } from "@/lib/recent-course-searches";
import { buildSearchQueryHref, type CatalogSearchPath } from "@/data/catalog-navigation";

export function CourseSearchField({ initialQuery = "", results = false, path = "/search", scopeLabel, fieldRef, queryPlaceholder }: {
  initialQuery?: string;
  results?: boolean;
  path?: CatalogSearchPath;
  scopeLabel?: string;
  queryPlaceholder?: string;
  fieldRef?: RefObject<HTMLInputElement | null>;
}) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const localInput = useRef<HTMLInputElement>(null);
  const inputRef = fieldRef ?? localInput;
  const confirmingComposition = useRef(false);
  const [draft, setDraft] = useState({ committed: initialQuery, value: initialQuery });
  const query = draft.committed === initialQuery ? draft.value : initialQuery;
  if (draft.committed !== initialQuery) {
    // Reset for a new URL (including Back) without remounting the focused input.
    setDraft({ committed: initialQuery, value: initialQuery });
  }
  const setQuery = (value: string) => setDraft({ committed: initialQuery, value });
  const [pending, startTransition] = useTransition();

  const navigateToQuery = (term: string) => {
    if (term) rememberRecentCourseSearch(term);
    startTransition(() => router.push(buildSearchQueryHref(searchParams.toString(), term, path)));
  };

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (confirmingComposition.current) return;
    navigateToQuery(query.trim());
  };

  return (
    <form className={`search-destination-field${results ? " is-results" : ""}${scopeLabel ? " is-scoped" : ""}`} role="search" onSubmit={submit} aria-busy={pending}>
      <MagnifyingGlass weight="bold" aria-hidden="true" />
      <input
        ref={inputRef}
        type="search"
        name="q"
        autoComplete="off"
        spellCheck={false}
        autoCapitalize="none"
        onKeyDown={(event) => {
          if (event.key === "Enter") confirmingComposition.current = event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229;
        }}
        onKeyUp={(event) => { if (event.key === "Enter") confirmingComposition.current = false; }}
        onBlur={() => { confirmingComposition.current = false; }}
        enterKeyHint="search"
        maxLength={COURSE_SEARCH_QUERY_LIMIT}
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        placeholder={queryPlaceholder ?? (scopeLabel ? "강의명 또는 과목 번호" : "강의명·과목 번호·전공·대학")}
        aria-label={scopeLabel ? `${scopeLabel}에서 검색` : "Openbound 통합 검색"}
        autoFocus={!results}
      />
      {query ? <button type="button" className="search-field-clear" disabled={pending} aria-label={results && initialQuery ? "검색어 지우고 결과 새로 보기" : "입력한 검색어 지우기"} onClick={() => {
        setQuery("");
        inputRef.current?.focus();
        // Clearing an applied query also refreshes its results, preserving the
        // current university/stage facets. A draft-only clear stays local.
        if (results && initialQuery) navigateToQuery("");
      }}><X aria-hidden="true" /></button> : null}
      <button type="submit" disabled={pending || (!query.trim() && !initialQuery)} aria-label="검색 실행">
        <ArrowRight weight="bold" />
      </button>
      <span className="sr-only" role="status">{pending ? "검색 중입니다" : ""}</span>
    </form>
  );
}
