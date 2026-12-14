import { useState } from "react";
import type { OutlineRehearsal } from "@/data/admin-outline-rehearsal";
import type { Course } from "@/data/catalog";
import { getAdminCourseImpact } from "@/data/admin-course-impact";
import styles from "./course-impact.module.css";

function OutlineComparison({ diff }: { diff: OutlineRehearsal }) {
  const caption = diff.movedToOptional
    ? `공식 수업 ${diff.originalUnits}개에 영상 ${diff.addedLinks}편 연결`
    : diff.extra === diff.addedLinks ? `영상 ${diff.addedLinks}편 추가`
      : `목차 ${diff.extra}개 추가 · 영상 ${diff.addedLinks}편 연결`;
  return <section className={styles.comparison} aria-label="목차 변경 전후 비교">
    <h3>{caption}</h3>
    <p>{diff.offline ? "QA 목차와 공식 목록을 대조했습니다." : "가상 학습 기록으로 비교한 예시입니다."} 실제 기록이나 게시 목록은 바뀌지 않습니다.</p>
    <table>
      <caption>학습 예시: 첫 회차 완료, 다음 회차 43초 시청</caption>
      <thead><tr><th scope="col">항목</th><th scope="col">기존 목차</th><th scope="col">변경안</th></tr></thead>
      <tbody>
        <tr><th scope="row">연결 범위</th><td>{diff.current.coverage}</td><td>{diff.proposal.coverage}</td></tr>
        <tr><th scope="row">첫 필수 회차</th><td>{diff.current.first}</td><td>{diff.proposal.first}</td></tr>
        <tr><th scope="row">필수 완료</th><td>{diff.current.completion}</td><td>{diff.proposal.completion}</td></tr>
        <tr><th scope="row">이어보기</th><td>{diff.current.resume}</td><td>{diff.proposal.resume}</td></tr>
      </tbody>
    </table>
    {diff.changed ? <p>기존 영상이 변경됐습니다. 교체 내역과 이어보기 위치를 다시 확인하세요.</p> :
      diff.movedToOptional ? <p>기존 소개 {diff.movedToOptional}개의 기록은 남습니다. 선택 회차로 바뀌어 필수 완료 수에서는 빠집니다.</p> :
        <p>완료한 회차는 유지됩니다. 필수 회차가 늘어 완료율이 낮아집니다.</p>}
    {diff.additionalOptions ? <p>추가 영상 중 안내 {diff.additionalOptions}편은 선택 회차입니다.</p> : null}
    {diff.readings ? <p>읽기 자료 {diff.readings}건은 영상 수에 포함하지 않습니다.</p> : null}
    {diff.restricted.length ? <p>변경안 확인 필요 · {diff.restricted.join(" / ")}</p> : null}
  </section>;
}

function CourseImpact({ row, diff }: { row: ReturnType<typeof getAdminCourseImpact>; diff?: OutlineRehearsal }) {
  const { course, facts, first, firstIssue, affected, source, title } = row;
  return <details className={styles.row}>
    <summary>
      <strong>{title}</strong> · {course.university} {course.courseCode}
      <span className={styles.status}>
        {firstIssue && !facts.introductionOnly ? `첫 필수 회차: ${firstIssue} · ` : null}
        {facts.coverageLabel}
        {diff ? " · 목차 변경안 비교" : null}
        {facts.ageRestrictedCount ? ` · 연령 제한 ${facts.ageRestrictedCount}건` : null}
      </span>
    </summary>
    <div className={styles.body}>
      <p>{course.title} · {course.edition} · 출처 확인 {course.lastVerified || "미확인"}</p>
      {diff ? <OutlineComparison diff={diff} /> : null}
      <dl>
        <div><dt>공식 원본</dt><dd>{diff?.movedToOptional ? `${diff.originalUnits}개 수업` : row.official}</dd></div>
        <div><dt>현재 목차</dt><dd>필수 {row.requiredCount}개 · 전체 {course.syllabus.length}개</dd></div>
        <div><dt>내장 영상 연결</dt><dd>{row.linkedCount}개{row.hasRecording ? "" : " · 필수 본강의 연결 없음"}</dd></div>
        <div><dt>첫 필수 회차</dt><dd>{first ? `${first.sourceLabel} · ${firstIssue ?? "재생 미확인"}` : "목차 미확인"}</dd></div>
        <div><dt>홈 대표 추천</dt><dd>{row.fullCandidate ? "목록 기준 충족 · 재생 확인 필요" : "목록 기준 미충족"}</dd></div>
        <div><dt>선수 지식 없이 시작</dt><dd>{row.starterCandidate ? "목록 기준 충족 · 재생 확인 필요" : "추천 보류"} · {facts.prerequisiteLabel}</dd></div>
      </dl>
      {affected.length ? <ul aria-label="확인할 필수 회차">{affected.map(({ lesson, reason }, index) =>
        <li key={`${lesson.id}:${index}`}><strong>{lesson.sourceLabel} · {reason}</strong> · {lesson.title}</li>
      )}</ul> : null}
      <p><strong>{row.next}</strong></p>
      <div className={styles.links}>
        {source ? <a href={source} target="_blank" rel="noreferrer">공식 출처 확인<span className="sr-only"> · {title} (새 탭)</span></a> : "공식 출처 주소 미확인"}
        {facts.prerequisiteSource ? <a href={facts.prerequisiteSource.href} target="_blank" rel="noreferrer">{facts.prerequisiteSource.label}<span className="sr-only"> · {title} (새 탭)</span></a> : null}
        <a href={`/courses/${encodeURIComponent(course.id)}`} target="_blank" rel="noreferrer">학습자 화면 확인<span className="sr-only"> · {title} (새 탭)</span></a>
      </div>
    </div>
  </details>;
}

export function OperationsCourseImpact({ courses, preview, expanded, rehearsals }: {
  courses: Course[];
  preview: boolean;
  expanded: boolean;
  rehearsals?: OutlineRehearsal[];
}) {
  const [open, setOpen] = useState(expanded);
  return <details className={styles.review} open={open} onToggle={(event) => setOpen(event.currentTarget.open)}>
    <summary><strong>수강 영향 점검</strong> · {preview ? "로컬 예시" : "게시 목록"} {courses.length}개 과정</summary>
    {open ? <>
      <p>첫 필수 회차와 연결 제한을 먼저 표시합니다. 영상 연결은 실제 재생이나 게시 승인을 뜻하지 않습니다.</p>
      {preview ? <p>{rehearsals?.some(item => item.offline)
        ? "기존 QA 목차 기준입니다. 변경안이 있는 과정은 학습자 화면에서 새 목차를 확인할 수 있습니다."
        : "학습자 화면은 현재 서비스의 같은 과정으로 열립니다. 예시와 판이나 목차가 다를 수 있습니다."}</p> : null}
      {courses.map(getAdminCourseImpact).sort((a, b) => a.priority - b.priority)
        .map((row) => <CourseImpact key={row.course.id} row={row} diff={preview ? rehearsals?.find(item => item.courseId === row.course.id) : undefined} />)}
    </> : null}
  </details>;
}
