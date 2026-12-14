"use client";

import { useEffect, useRef, type FormEvent } from "react";
import type { Course } from "@/data/catalog";
import { getAcademicStageLabel, getCatalogFormatLabel, getNormalizedLevelLabel } from "@/data/catalog-navigation";
import {
  ADMIN_METADATA_FIELD_LABELS, ADMIN_ACADEMIC_STAGES, ADMIN_CATALOG_FORMATS, ADMIN_COURSE_LEVELS, ADMIN_SERIES_CONTEXTS, ADMIN_SUBJECTS,
  type EditableCourseMetadata, type MetadataDraft,
} from "@/data/admin-operations";
import { getAdminSourceLink, type AdminSourceChange } from "@/data/admin-course-impact";
import { metadataValueLabel, OperationsDiff, OperationsSourceOutline, OperationsStatus } from "./operations-common";

export type OperationsEditorBuffer = {
  metadata: EditableCourseMetadata; reason: string; canonicalTitleAtReview: string;
  draftId?: string; expectedVersion: number; expectedPublishedRevision: number;
  sourceRebased?: boolean;
};
/** The latest version is editable. This copy has no save or restore path. */
export function EarlierEdit({ title, input, latest, onDiscard }: {
  title: string; input: OperationsEditorBuffer; latest: OperationsEditorBuffer | null; onDiscard: () => void;
}) {
  const fields = (Object.keys(ADMIN_METADATA_FIELD_LABELS) as (keyof EditableCourseMetadata)[])
    .filter((key) => key === "koreanTitle" || input.metadata[key] !== latest?.metadata[key]);
  const label = latest?.draftId ? `수정본 v${latest.expectedVersion}` : "현재 게시본";
  return <details>
    <summary>{title} · 내 이전 입력 비교{input.expectedVersion ? ` (v${input.expectedVersion} 기준)` : ""}</summary>
    <div className="admin-ops-diff">
      <table>
        <caption className="sr-only">{title} · 저장된 내용과 이전 입력 비교</caption>
        <thead><tr><th scope="col">항목</th>{latest ? <th scope="col">{label}</th> : null}<th scope="col">내 이전 입력</th></tr></thead>
        <tbody>
          {fields.map((key) => <tr key={key}><th scope="row">{ADMIN_METADATA_FIELD_LABELS[key]}</th>
            {latest ? <td>{metadataValueLabel(key, latest.metadata[key])}</td> : null}
            <td>{metadataValueLabel(key, input.metadata[key]) || "미입력"}</td>
          </tr>)}
          <tr><th scope="row">수정 사유</th>{latest ? <td>{latest.reason || "—"}</td> : null}<td>{input.reason || "미입력"}</td></tr>
        </tbody>
      </table>
    </div>
    <button type="button" onClick={onDiscard}>이전 입력 지우기</button>
  </details>;
}

export function OperationsEditor({ course, change, current, draft, needsNewReview, unverified, buffer, ready, busy, dirty, sourceChanged, onChange, onReason, onSave, onSubmit, onReview, onRebase, onReset, resetRequested, onResetRequest }: {
  course: Course; change?: AdminSourceChange; current: EditableCourseMetadata; draft: MetadataDraft | null; buffer: OperationsEditorBuffer;
  ready: boolean; busy: boolean; dirty: boolean;
  sourceChanged: boolean; needsNewReview?: boolean; unverified?: boolean;
  onChange: (field: keyof EditableCourseMetadata, value: string) => void; onReason: (value: string) => void;
  onSave: () => void; onSubmit: () => void; onReview: () => void; onRebase: () => void; onReset: () => void;
  resetRequested: boolean; onResetRequest: (open: boolean) => void;
}) {
  const source = getAdminSourceLink(course.sourceUrl);
  const rebasing = sourceChanged && buffer.sourceRebased === true && buffer.canonicalTitleAtReview === course.title;
  const locked = draft !== null && ["in_review", "approved"].includes(draft.state) && !rebasing;
  const disabled = !ready || busy || locked || (sourceChanged && !rebasing);
  const editorHeadingRef = useRef<HTMLHeadingElement>(null);
  const resetTriggerRef = useRef<HTMLButtonElement>(null);
  const keepEditingRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (resetRequested && dirty && !busy) keepEditingRef.current?.focus();
  }, [resetRequested, dirty, busy]);
  const submitForm = (event: FormEvent<HTMLFormElement>) => { event.preventDefault(); if (!disabled && dirty) onSave(); };
  return <section className="admin-ops-editor" aria-labelledby="admin-ops-editor-title">
    <header className="admin-ops-section-heading"><div><p className="admin-ops-muted">{course.university} · {course.courseCode}</p><h2 id="admin-ops-editor-title" ref={editorHeadingRef} tabIndex={-1}>{current.koreanTitle}</h2></div>{draft ? <OperationsStatus state={draft.state} needsNewReview={needsNewReview} unverified={unverified} /> : <span className="admin-ops-muted">새 수정본</span>}</header>
    <dl className="admin-ops-read-only">
      <div><dt>공식 원제 · 수정하지 않음</dt><dd lang="en">{course.title}</dd></div>
      <div><dt>공식 제공처</dt><dd>{source ? <a href={source} target="_blank" rel="noreferrer">{course.source}<span className="sr-only"> (새 탭에서 열림)</span></a> : course.source}</dd></div>
      <div><dt>원본 회차</dt><dd>{course.releaseStatus === "ongoing" ? "공개 진행 중" : course.lessons > 0 ? `${course.lessons}개` : "미확인"}</dd></div>
    </dl>
    <OperationsSourceOutline course={course} change={change} />
    {sourceChanged ? <div className="admin-ops-message admin-ops-message-error" role="alert"><strong>공식 원제가 변경되어 다시 확인해야 합니다.</strong><p>{rebasing ? "최신 원본의 표시명·분류를 기준으로 새로 작성 중입니다. 이전 승인은 저장 시 해제되며 다시 검수해야 합니다." : "기존 수정본의 승인·게시는 중지됩니다. 최신 원본 기준으로 다시 작성하면 이전 편집 내용은 이력에 남고 새 검수를 시작합니다."}</p>{!rebasing ? <button type="button" disabled={!ready || busy} onClick={onRebase}>최신 원본 기준으로 다시 작성</button> : null}</div> : null}
    {draft?.state === "changes_requested" ? <div className="admin-ops-message" role="status"><strong>검수자가 수정을 요청했습니다.</strong><p>{draft.reviewNote}</p></div> : null}
    {locked ? <div className="admin-ops-message" role="status"><p>검토 중이거나 승인된 수정본은 잠겨 있습니다. 검수·게시 화면에서 다음 작업을 진행하세요.</p><button type="button" onClick={onReview}>검수·게시에서 보기</button></div> : null}
    <form onSubmit={submitForm}>
      <fieldset disabled={disabled} className="admin-ops-fields"><legend className="sr-only">표시명과 분류 수정</legend>
        <label className="admin-ops-field admin-ops-field-wide" htmlFor="admin-ops-korean-title"><span>한국어 표시명 <small>필수</small></span><input id="admin-ops-korean-title" value={buffer.metadata.koreanTitle} maxLength={160} required onChange={(event) => onChange("koreanTitle", event.target.value)} /></label>
        <label className="admin-ops-field" htmlFor="admin-ops-subject"><span>전공</span><select id="admin-ops-subject" value={buffer.metadata.subject} onChange={(event) => onChange("subject", event.target.value)}>{ADMIN_SUBJECTS.map((value) => <option key={value} value={value}>{value}</option>)}</select></label>
        <label className="admin-ops-field" htmlFor="admin-ops-stage"><span>학업 단계</span><select id="admin-ops-stage" value={buffer.metadata.academicStage} onChange={(event) => onChange("academicStage", event.target.value)}>{ADMIN_ACADEMIC_STAGES.map((value) => <option key={value} value={value}>{getAcademicStageLabel(value)}</option>)}</select></label>
        <label className="admin-ops-field" htmlFor="admin-ops-level"><span>수준</span><select id="admin-ops-level" value={buffer.metadata.normalizedLevel} onChange={(event) => onChange("normalizedLevel", event.target.value)}>{ADMIN_COURSE_LEVELS.map((value) => <option key={value} value={value}>{getNormalizedLevelLabel(value)}</option>)}</select></label>
        <label className="admin-ops-field" htmlFor="admin-ops-format"><span>콘텐츠 형식</span><select id="admin-ops-format" value={buffer.metadata.catalogFormat} onChange={(event) => onChange("catalogFormat", event.target.value)}>{ADMIN_CATALOG_FORMATS.map((value) => <option key={value} value={value}>{getCatalogFormatLabel(value)}</option>)}</select></label>
        <label className="admin-ops-field admin-ops-field-wide" htmlFor="admin-ops-series-context"><span>강의 시리즈 용도</span><select id="admin-ops-series-context" value={buffer.metadata.lectureSeriesContext} onChange={(event) => onChange("lectureSeriesContext", event.target.value)}>{ADMIN_SERIES_CONTEXTS.map((value) => <option key={value} value={value}>{metadataValueLabel("lectureSeriesContext", value)}</option>)}</select><small>‘강의 시리즈’라는 형식만으로 정규 과목과 공개 행사를 구분하지 않습니다.</small></label>
        <label className="admin-ops-field admin-ops-field-wide" htmlFor="admin-ops-change-reason"><span>수정 사유 <small>필수</small></span><textarea id="admin-ops-change-reason" value={buffer.reason} maxLength={2000} required rows={3} aria-describedby="admin-ops-reason-hint" placeholder="수정한 이유와 확인한 근거를 적어주세요." onChange={(event) => onReason(event.target.value)} /><small id="admin-ops-reason-hint">수정 사유는 검수와 변경 이력에 함께 보관됩니다.</small></label>
      </fieldset>
      <OperationsDiff before={current} after={buffer.metadata} headingId="admin-ops-saved-diff" />
      <div className="admin-ops-actions">
        <button className="admin-ops-primary" type="submit" disabled={disabled || !dirty}>{busy ? "처리 중…" : "초안 저장"}</button>
        <button id="admin-ops-reset-trigger" type="button" ref={resetTriggerRef} disabled={!ready || busy || !dirty} aria-expanded={resetRequested && dirty} aria-controls={resetRequested && dirty ? "admin-ops-reset-confirm" : undefined} onClick={() => onResetRequest(true)}>입력 되돌리기</button>
        {draft?.state === "draft" ? <button type="button" disabled={!ready || busy || dirty || sourceChanged} onClick={onSubmit}>검토 요청</button> : null}
        <p className="admin-ops-muted">{dirty ? "저장하지 않은 입력이 있습니다. 탭을 바꿔도 입력은 유지됩니다." : draft?.state === "draft" ? "초안을 저장했습니다. 검토 요청 전까지 공개 화면은 바뀌지 않습니다." : "공식 원제와 원본 강의·목차는 그대로 보존합니다."}</p>
      </div>
      {resetRequested && dirty ? <div id="admin-ops-reset-confirm" className="admin-ops-reset-confirm" role="group" aria-labelledby="admin-ops-reset-title"><h3 id="admin-ops-reset-title">현재 과정의 입력을 되돌릴까요?</h3><p id="admin-ops-reset-description">저장하지 않은 입력만 마지막 저장 상태로 돌아갑니다. 저장한 초안과 검수·게시 이력은 유지합니다.</p><div><button type="button" ref={keepEditingRef} disabled={busy} aria-describedby="admin-ops-reset-description" onClick={() => { onResetRequest(false); resetTriggerRef.current?.focus(); }}>계속 편집</button><button type="button" disabled={!ready || busy} onClick={() => { editorHeadingRef.current?.focus(); onReset(); }}>마지막 저장 상태로 되돌리기</button></div></div> : null}
    </form>
  </section>;
}
