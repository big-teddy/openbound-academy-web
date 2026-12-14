"use client";

import { MagnifyingGlass, X } from "@phosphor-icons/react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import type { Lesson } from "@/data/catalog";
import { matchingOutlineIndices, MAX_OUTLINE_QUERY, MIN_SEARCHABLE_OUTLINE } from "@/data/course-outline";
import { courseDetailReturnHref, restoreCourseDetailReturn } from "@/lib/course-control-return";

type Props = {
  lessons: readonly Pick<Lesson, "sourceLabel" | "sourceGroupLabel" | "title">[];
  initialQuery: string;
  countLabel?: string;
  children: ReactNode[];
};

export function CourseOutlineFinder(props: Props) {
  // Keep short outlines directly scannable, even if an old link included a filter.
  if (props.lessons.length < MIN_SEARCHABLE_OUTLINE) return <OutlineRows>{props.children}</OutlineRows>;
  return <SearchableOutline {...props} />;
}

function OutlineRows({ children, query, empty = false }: { children: ReactNode; query?: string; empty?: boolean }) {
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const href = courseDetailReturnHref("outline");
    if (!href || !list.current) return;
    // On Back the cached tree may briefly contain the previous filter's rows.
    if (query !== undefined && query !== (new URLSearchParams(location.search).get("outline") ?? "").slice(0, MAX_OUTLINE_QUERY)) return;
    const row = Array.from(list.current.querySelectorAll<HTMLAnchorElement>("a[data-outline-lesson]")).find(link => link.href === href);
    return restoreCourseDetailReturn("outline", row ?? null);
  }, [query]);

  return <div ref={list} id={query === undefined ? undefined : "filtered-course-outline"}
    className={empty ? "outline-empty" : "syllabus-list"}>{children}</div>;
}

function SearchableOutline({ lessons, initialQuery, countLabel, children }: Props) {
  const [query, setQuery] = useState(initialQuery.slice(0, MAX_OUTLINE_QUERY));
  const field = useRef<HTMLInputElement>(null);
  const matches = matchingOutlineIndices(lessons, query);
  const filtering = Boolean(query.trim());

  useEffect(() => {
    // The router can restore a cached detail with its original server props on Back.
    const restore = () => setQuery((new URLSearchParams(window.location.search).get("outline") ?? "").slice(0, MAX_OUTLINE_QUERY));
    restore();
    window.addEventListener("popstate", restore);
    return () => window.removeEventListener("popstate", restore);
  }, []);

  function edit(value: string) {
    setQuery(value);
    const url = new URL(window.location.href);
    if (value.trim()) url.searchParams.set("outline", value);
    else url.searchParams.delete("outline");
    if (window.location.href === url.href) return;
    try {
      // Replace only this detail entry. Typing must not stack Back entries, wipe the
      // search/card return context, or fetch a new catalog for every keystroke.
      window.history.replaceState(window.history.state, "", url);
    } catch {
      // A restricted browser can still filter this page in memory.
    }
  }

  function clear() {
    edit("");
    field.current?.focus();
  }

  return <>
    <div className="outline-tools" role="search" aria-label="이 목차 안에서 찾기">
      <div className="outline-search-control">
        <label className="outline-field">
          <MagnifyingGlass aria-hidden="true" />
          <span className="sr-only">회차 찾기</span>
          <input type="search" name="outline" ref={field} value={query} maxLength={MAX_OUTLINE_QUERY}
            autoComplete="off" autoCapitalize="none" enterKeyHint="search" spellCheck={false} placeholder="회차 제목 또는 번호…"
            aria-controls="filtered-course-outline" onChange={event => edit(event.target.value)} />
        </label>
        {query && <button className="outline-clear" type="button" onClick={clear} aria-label="목차 검색어 지우기">
          <X aria-hidden="true" />
        </button>}
      </div>
      <span className="outline-count" role="status" aria-atomic="true">
        {filtering ? `검색 결과 ${matches.length}개 · ` : null}{countLabel ?? `전체 ${lessons.length}회차`}
      </span>
    </div>
    <OutlineRows query={query} empty={!matches.length}>
      {matches.length ? matches.map(index => children[index]) : <>
        <p>이 목차에서 일치하는 회차를 찾지 못했습니다.</p>
        <button type="button" onClick={clear}>전체 목차 보기</button>
      </>}
    </OutlineRows>
  </>;
}
