import type { Course } from "@/data/catalog";
import { getAdminLessonIssue, type AdminSourceChange } from "@/data/admin-course-impact";
import { getAcademicStageLabel, getCatalogFormatLabel, getNormalizedLevelLabel } from "@/data/catalog-navigation";
import { ADMIN_DRAFT_STATE_LABELS, getMetadataDiff, type EditableCourseMetadata, type MetadataDraftState } from "@/data/admin-operations";

export function OperationsStatus({ state, needsNewReview, unverified }: {
  state: MetadataDraftState; needsNewReview?: boolean; unverified?: boolean;
}) {
  if (unverified) return <span className="admin-ops-status">원본 확인 대기</span>;
  if (needsNewReview) return <span className="admin-ops-status admin-ops-status-changes_requested">재검수 필요</span>;
  return <span className={`admin-ops-status admin-ops-status-${state}`}>{ADMIN_DRAFT_STATE_LABELS[state]}</span>;
}
export function operationTime(value: string) {
  const date = Date.parse(value);
  return Number.isFinite(date) ? new Intl.DateTimeFormat("ko-KR", { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", timeZone: "Asia/Seoul" }).format(new Date(date)) : "시각 확인 필요";
}
export function metadataValueLabel(field: keyof EditableCourseMetadata, value: string) {
  if (field === "academicStage") return getAcademicStageLabel(value as EditableCourseMetadata["academicStage"]);
  if (field === "catalogFormat") return getCatalogFormatLabel(value as EditableCourseMetadata["catalogFormat"]);
  if (field === "normalizedLevel") return getNormalizedLevelLabel(value as EditableCourseMetadata["normalizedLevel"]);
  if (field === "lectureSeriesContext") return value === "academic-course" ? "정규 학업 과정" : value === "public-program" ? "공개 프로그램·행사" : "아직 확인되지 않음";
  return value;
}
export function OperationsSourceOutline({ course, change }: { course: Course; change?: AdminSourceChange }) {
  const comparison = change?.courseId === course.id ? change : null;
  const required = course.syllabus.filter((lesson) => !lesson.optional).length;
  return <div className="admin-ops-source">
    {comparison ? <p role="status" className="admin-ops-source-change">
      <strong>이 탭에서 직전에 본 원본과 다릅니다.</strong> {comparison.summary}
    </p> : null}
    <details key={course.id} className="admin-ops-source-syllabus">
      <summary>연결 목차 {course.syllabus.length}개 · 필수 {required}개{course.edition ? ` · ${course.edition}` : ""}</summary>
      <p className="admin-ops-muted">마지막으로 불러온 목록입니다. 영상 연결 여부와 실제 재생 가능 여부는 다를 수 있습니다.</p>
      <ol>{course.syllabus.map((lesson) => {
        const reason = comparison?.entries.get(lesson.id);
        const issue = getAdminLessonIssue(lesson, course);
        return <li key={lesson.id}>
          <span>{lesson.sourceLabel}</span>
          <div>
            <strong>{lesson.title}</strong>
            <small>{lesson.optional ? "선택" : "필수"} · {lesson.duration ?? "길이 미확인"}{issue ? ` · ${issue}` : ""}
              {lesson.playback.kind === "youtube" ? <> · YouTube <bdi>{lesson.playback.videoId}</bdi></> : null}
            </small>
            {reason ? <small className="admin-ops-source-flag">{reason}</small> : null}
          </div>
        </li>;
      })}</ol>
    </details>
  </div>;
}

export function OperationsDiff({ before, after, headingId, beforeLabel = "현재 게시본", afterLabel = "수정본" }: {
  before: EditableCourseMetadata; after: EditableCourseMetadata; headingId?: string; beforeLabel?: string; afterLabel?: string;
}) {
  const changes = getMetadataDiff(before, after);
  return <div className="admin-ops-diff">
    <h3 id={headingId} tabIndex={headingId ? -1 : undefined}>변경 전후 비교</h3>
    {changes.length ? <div className="admin-ops-table-scroll" tabIndex={0} role="region" aria-label="변경 전후 비교표"><table>
      <caption className="sr-only">{beforeLabel}과 {afterLabel}의 차이</caption>
      <thead><tr><th scope="col">항목</th><th scope="col">{beforeLabel}</th><th scope="col">{afterLabel}</th></tr></thead>
      <tbody>{changes.map((change) => <tr key={change.field}><th scope="row">{change.label}</th><td>{metadataValueLabel(change.field, change.before)}</td><td>{metadataValueLabel(change.field, change.after)}</td></tr>)}</tbody>
    </table></div> : <p className="admin-ops-muted">아직 게시본과 다른 변경 사항이 없습니다.</p>}
  </div>;
}
