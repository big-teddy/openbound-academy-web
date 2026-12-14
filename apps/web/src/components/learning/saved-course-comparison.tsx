"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { ArrowRight, Play } from "@phosphor-icons/react";
import { getCourseTitle } from "@/data/course-localization";
import { getCourseEditionLabel } from "@/data/catalog-navigation";
import { prepareCourseEntryNavigation, type CourseEntryContext } from "@/data/course-entry-context";
import { getComparisonAction, getComparisonFacts, UNSTATED_COMPARISON_PREREQUISITES, type SavedComparisonChoice } from "@/data/saved-course-comparison";

const labels = [
  ["coverage", "전편 여부"], ["prerequisites", "선수 지식"], ["audio", "강의 언어"],
  ["captions", "자막"], ["workload", "수강 분량"],
] as const;
type Pair = [string, string];

export function SavedCourseComparison({ options, entry, filtered }: {
  options: SavedComparisonChoice[]; entry: CourseEntryContext; filtered: boolean;
}) {
  const onlyPair = options.length === 2;
  const [ids, setIds] = useState<Pair>(() => onlyPair ? [options[0].course.id, options[1].course.id] : ["", ""]);
  const [choosing, setChoosing] = useState(!onlyPair);
  const heading = useRef<HTMLHeadingElement>(null);
  const firstChoice = useRef<HTMLSelectElement>(null);
  const moveFocus = useRef(false);
  const picks = ids.map(id => options.find(item => item.course.id === id));
  const distinct = Boolean(picks[0] && picks[1] && ids[0] !== ids[1]);
  const comparing = !choosing && distinct;
  const columns = comparing ? picks.flatMap(pick => pick ? [{
    course: pick.course, title: getCourseTitle(pick.course), facts: getComparisonFacts(pick.course),
    action: getComparisonAction(pick, entry),
  }] : []) : [];

  useEffect(() => {
    if (!moveFocus.current) return;
    moveFocus.current = false;
    (comparing ? heading.current : firstChoice.current)?.focus();
  }, [comparing]);

  function compare(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!distinct) return;
    moveFocus.current = true;
    setChoosing(false);
  }

  return (
    <section id="saved-course-comparison" className="saved-compare" aria-labelledby="saved-compare-heading">
      <div className="saved-compare-heading">
        <h3 id="saved-compare-heading" tabIndex={-1} ref={heading}>{comparing ? "과정 비교" : "비교할 두 과정 선택"}</h3>
        {comparing && options.length > 2 ? <button type="button" className="saved-compare-edit" onClick={() => {
          moveFocus.current = true;
          setChoosing(true);
        }}>과정 다시 선택</button> : null}
      </div>
      {options.length < 2 ? <p>{options.length === 1 ? <>과정을 하나 더 저장하면 두 과정을 비교할 수 있습니다.{" "}
        <Link className="saved-compare-browse" href="/search">강의 찾기</Link></>
        : "현재 저장 목록에서 비교할 수 있는 과정을 확인하지 못했습니다."}</p> : !comparing ? <>
        {filtered ? <p>목록 필터와 관계없이 저장한 모든 과정에서 선택할 수 있습니다.</p> : null}
        <form className="saved-compare-picker" onSubmit={compare}>
          {(["첫 번째 과정", "두 번째 과정"] as const).map((label, index) => (
            <label key={label}>
              <span>{label}</span>
              <select ref={index === 0 ? firstChoice : undefined} required name={index ? "secondCourse" : "firstCourse"}
                value={picks[index]?.course.id ?? ""} onChange={event => {
                  const value = event.target.value;
                  setIds(([a, b]) => index === 0 ? [value, b] : [a, value]);
                }}>
                <option value="">과정 선택</option>
                {options.map(({ course }) => <option key={course.id} value={course.id} disabled={course.id === ids[1 - index]}>
                  {getCourseTitle(course)} · {course.university} · {course.courseCode} · {getCourseEditionLabel(course.edition)}
                </option>)}
              </select>
            </label>
          ))}
          <button className="saved-compare-submit" type="submit" disabled={!distinct}>비교하기</button>
        </form>
      </> : <table className="saved-compare-table" aria-labelledby="saved-compare-heading">
        <colgroup><col className="saved-compare-label-col" /><col /><col /></colgroup>
        <thead><tr>
          <th scope="col"><span className="sr-only">비교 항목</span></th>
          {columns.map(({ course, title }) => <th key={course.id} scope="col">
            <strong>{title}</strong><small>{course.university} · {course.courseCode}</small>
            <small>{getCourseEditionLabel(course.edition)}</small>
          </th>)}
        </tr></thead>
        <tbody>
          {labels.map(([key,label]) => <tr key={key}>
            <th scope="row">{label}</th>
            {columns.map(({ course, facts }) => <td key={course.id}>{key === "prerequisites" && facts.prerequisites === UNSTATED_COMPARISON_PREREQUISITES ? (
                <span className="saved-compare-unknown"><strong>미확인</strong><small>공식 자료에 미기재</small></span>
              ) : facts[key]}
              {key === "workload" ? <small>{facts.runtime}</small> : null}
            </td>)}
          </tr>)}
        </tbody>
        <tfoot><tr><th scope="row"><span className="sr-only">선택한 과정 열기</span></th>
          {columns.map(({ course, title, action }) => <td key={course.id}>
            <Link className="saved-compare-start" href={action.href} aria-label={`${title} ${action.label}`}
              data-course-return-action="primary"
              onClick={event => prepareCourseEntryNavigation(action.href, event)}>
              {action.starts ? <Play weight="fill" aria-hidden="true" /> : <ArrowRight aria-hidden="true" />}{action.label}
            </Link>
          </td>)}
        </tr></tfoot>
      </table>}
    </section>
  );
}
