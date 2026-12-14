"use client";

import type { Course } from "@/data/catalog";
import type { AdminMetadataAction, MetadataDraft } from "@/data/admin-operations";
import { getAdminSourceLink, type AdminSourceChange } from "@/data/admin-course-impact";
import { OperationsDiff, OperationsSourceOutline, OperationsStatus, operationTime } from "./operations-common";

export type OperationsReviewBuffer = { note: string; source: boolean; title: boolean; classification: boolean; publishConfirmed: boolean };
export const EMPTY_OPERATIONS_REVIEW: OperationsReviewBuffer = { note: "", source: false, title: false, classification: false, publishConfirmed: false };
export function OperationsReview({ draft, course, change, needsNewReview, unverified, actorId, lead, ready, busy, mode, buffer, onBuffer, onAction, onEdit }: {
  draft: MetadataDraft; course: Course; actorId: string; lead: boolean; ready: boolean; busy: boolean;
  needsNewReview: boolean; unverified?: boolean; change?: AdminSourceChange; mode: "preview" | "live"; buffer: OperationsReviewBuffer;
  onBuffer: (change: Partial<OperationsReviewBuffer>) => void;
  onAction: (action: Exclude<AdminMetadataAction, "save" | "submit">) => void; onEdit: () => void;
}) {
  const source = getAdminSourceLink(course.sourceUrl);
  const sourceChanged = draft.canonicalTitleAtReview !== course.title;
  const disabled = !ready || busy || !lead || sourceChanged;
  const selfReview = draft.editorId === actorId;
  const complete = buffer.source && buffer.title && buffer.classification && buffer.note.trim().length > 0;
  return <section className="admin-ops-review" aria-labelledby="admin-ops-review-title">
    <header className="admin-ops-section-heading"><div><p className="admin-ops-muted">{course.university} · {course.courseCode} · 수정본 v{draft.version}</p><h2 id="admin-ops-review-title" tabIndex={-1}>{draft.after.koreanTitle}</h2></div><OperationsStatus state={draft.state} needsNewReview={needsNewReview} unverified={unverified} /></header>
    <dl className="admin-ops-read-only"><div><dt>공식 원제</dt><dd lang="en">{course.title}</dd>{source ? <dd><a href={source} target="_blank" rel="noreferrer">공식 출처 확인<span className="sr-only"> (새 탭에서 열림)</span></a></dd> : null}</div><div><dt>수정 사유</dt><dd>{draft.reason}</dd></div><div><dt>최근 작업</dt><dd>{operationTime(draft.updatedAt)}</dd></div></dl>
    {sourceChanged ? <div className="admin-ops-message admin-ops-message-error" role="alert"><strong>공식 원제가 변경되어 검수·게시를 중지했습니다.</strong><p>이전 검수 기준: {draft.canonicalTitleAtReview}</p><button type="button" disabled={busy} onClick={onEdit}>최신 원본 기준으로 다시 작성</button></div> : null}
    <OperationsSourceOutline course={course} change={change} />
    <OperationsDiff before={draft.before} after={draft.after} />
    {selfReview && (draft.state === "in_review" || draft.state === "approved") ? <p className="admin-ops-self-review" role="note">같은 운영자가 작성·검수합니다. 독립 검수가 아니며, 동일인 검수 여부를 변경 이력에 남깁니다.</p> : null}
    {!lead ? <p className="admin-ops-message">검수와 게시는 게시 책임자 권한이 필요합니다. 이 화면에서는 변경 내용을 확인할 수 있습니다.</p> : null}
    {draft.state === "in_review" ? <>
      <fieldset className="admin-ops-checks" disabled={disabled}><legend>게시 전 확인</legend>
        <label><input type="checkbox" autoComplete="off" name="reviewSource" checked={buffer.source} onChange={(event) => onBuffer({ source: event.target.checked })} />공식 출처와 원본 강의의 일치를 확인했습니다.</label>
        <label><input type="checkbox" autoComplete="off" name="reviewTitle" checked={buffer.title} onChange={(event) => onBuffer({ title: event.target.checked })} />원제를 보존하고 한국어 표시명을 검토했습니다.</label>
        <label><input type="checkbox" autoComplete="off" name="reviewClassification" checked={buffer.classification} onChange={(event) => onBuffer({ classification: event.target.checked })} />학업 단계·수준·콘텐츠 형식의 근거를 확인했습니다.</label>
        <label className="admin-ops-field" htmlFor="admin-ops-review-note"><span>검수 메모 · 승인 또는 수정 요청 사유</span><textarea id="admin-ops-review-note" rows={3} maxLength={2000} value={buffer.note} onChange={(event) => onBuffer({ note: event.target.value })} /></label>
      </fieldset>
      <div className="admin-ops-actions"><button type="button" className="admin-ops-primary" disabled={disabled || !complete} onClick={() => onAction("approve")}>게시 승인</button><button type="button" disabled={disabled || !buffer.note.trim()} onClick={() => onAction("request_changes")}>수정 요청</button></div>
    </> : draft.state === "approved" ? <>
      <div className="admin-ops-review-note"><h3 id="admin-ops-review-result" tabIndex={-1}>승인된 검수 메모</h3><p>{draft.reviewNote}</p></div>
      {needsNewReview && !sourceChanged ? <div className="admin-ops-message" role="status" id="admin-ops-approval-hold">
        <strong>원본을 다시 검수해야 합니다.</strong>
        <p>{draft.approvalSourceVersion
          ? "승인 당시 원본과 현재 강의가 일치하는지 확인할 수 없어 게시를 보류했습니다."
          : "승인 당시 원본 기록이 없습니다. 이 승인으로는 게시할 수 없습니다."}</p>
        <p>{lead
          ? "아래에 사유를 적고 승인을 철회하세요. 최신 목차를 확인한 뒤 수정 사유를 보완해 다시 검토를 요청하세요."
          : "게시 책임자에게 승인 철회와 재검수를 요청하세요."}</p>
      </div> : null}
      <div className="admin-ops-review-note"><label className="admin-ops-field" htmlFor="admin-ops-withdraw-note"><span>{needsNewReview ? "승인 철회 사유" : "승인 후 오류를 발견했나요? · 수정 요청 사유"}</span><textarea id="admin-ops-withdraw-note" aria-describedby={needsNewReview && !sourceChanged ? "admin-ops-approval-hold" : undefined} rows={3} maxLength={2000} disabled={disabled} value={buffer.note} onChange={(event) => onBuffer({ note: event.target.value, publishConfirmed: false })} /></label><button type="button" disabled={disabled || !buffer.note.trim()} onClick={() => onAction("request_changes")}>승인 철회 및 수정 요청</button></div>
      {!needsNewReview ? <>
      <div className="admin-ops-confirm"><h3>{mode === "preview" ? "미리보기 게시 확인" : "공개 카탈로그 게시 확인"}</h3><p>{buffer.note.trim() ? "철회 사유를 작성 중입니다. 게시하려면 위 철회 사유를 비우고 다시 확인하세요." : mode === "preview" ? "위 변경을 이 브라우저의 미리보기 게시본에 반영합니다. 실제 공개 사이트는 바뀌지 않습니다." : "공식 출처와 목차를 확인하세요. 게시 직전에 승인 당시 원본과 다시 대조한 뒤 표시명과 분류를 반영합니다."}</p>
        <label><input type="checkbox" autoComplete="off" name="confirmPublication" disabled={disabled || Boolean(buffer.note.trim())} checked={buffer.publishConfirmed} onChange={(event) => onBuffer({ publishConfirmed: event.target.checked })} />연결 목차와 표시명·분류 변경을 확인했습니다.</label>
        <button type="button" className="admin-ops-primary" disabled={disabled || Boolean(buffer.note.trim()) || !buffer.publishConfirmed} onClick={() => onAction("publish")}>{busy ? "처리 중…" : mode === "preview" ? "미리보기 게시" : "공개 카탈로그에 게시"}</button>
      </div>
      </> : null}
    </> : draft.state === "changes_requested" ? <div className="admin-ops-message"><h3 id="admin-ops-review-result" tabIndex={-1}>수정 요청 사유</h3><p>{draft.reviewNote}</p><button type="button" onClick={onEdit}>강의 편집에서 수정하기</button></div> : <p className="admin-ops-muted">{draft.state === "published" ? "이 수정본의 게시가 완료되었습니다." : "강의 편집에서 초안을 저장하고 검토 요청해주세요."}</p>}
  </section>;
}
