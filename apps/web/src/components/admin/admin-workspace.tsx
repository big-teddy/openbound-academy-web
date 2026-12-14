import Link from "next/link";
import type { HomeCatalog } from "@/data/catalog";
import { getAcademicStageLabel, getCatalogFormatLabel } from "@/data/catalog-navigation";
import { getCourseTitlePresentation } from "@/data/course-localization";
import {
  filterAdminCatalog, getAdminCatalogSummary, getAdminCatalogReturnHref,
  getAdminCourseReviewHref, getAdminSelectedCourse, readAdminCatalogFilter,
  readAdminSelectedCourseId,
} from "@/data/admin-catalog";
import type { AdminViewer } from "@/lib/auth/admin-access";

function verificationDate(value: string) {
  const date = Date.parse(value);
  return Number.isFinite(date)
    ? new Intl.DateTimeFormat("ko-KR", { year: "numeric", month: "2-digit", day: "2-digit", timeZone: "Asia/Seoul" }).format(new Date(date))
    : "확인 필요";
}

/** Real data requires server authorization; development previews use fixtures only. */
export function AdminWorkspace({ catalog, user, params, preview = false }: {
  catalog: HomeCatalog;
  user: AdminViewer;
  params: Record<string, string | string[] | undefined>;
  preview?: boolean;
}) {
  const filter = readAdminCatalogFilter(params);
  const summary = getAdminCatalogSummary(catalog);
  const courses = filterAdminCatalog(catalog, filter);
  const universities = [...new Set(catalog.courses.map((course) => course.university))].sort();
  const unknownUniversity = filter.university !== "" && !universities.includes(filter.university);
  // Reconcile uncontrolled inputs with the URL after same-route Link navigation.
  const filterKey = JSON.stringify([filter.query, filter.university, filter.check]);
  const basePath = preview ? "/admin/preview" : "/admin";
  const selectedId = readAdminSelectedCourseId(params);
  const selectedCourse = getAdminSelectedCourse(catalog, params);
  const selectedTitle = selectedCourse ? getCourseTitlePresentation(selectedCourse) : null;
  const returnHref = getAdminCatalogReturnHref(filter, basePath);
  const live = catalog.source === "supabase";
  return <div className="admin-surface">
    <a href="#main-content" className="admin-skip-link">본문으로 건너뛰기</a>
    <header className="admin-header">
      <Link href={basePath} className="admin-brand">Openbound Academy <span>관리 공간</span></Link>
      <div><Link href="/">학습 화면</Link>{preview ? <Link href="/admin">관리자 로그인</Link> : <Link href="/account?section=overview">계정 설정</Link>}</div>
    </header>
    <main id="main-content" className="admin-main">
      <header className="admin-page-heading">
        <div><h1>카탈로그 관리</h1>
          <p>공개 강의의 이름, 원본 연결과 검증 상태를 한곳에서 확인합니다.</p></div>
        <p className="admin-identity">{preview ? "화면 미리보기" : user.displayName ?? "관리자"}<span>조회·점검 전용</span></p>
      </header>
      <nav className="admin-section-nav" aria-label="관리자 메뉴">
        <a href="#catalog">강의 카탈로그</a><a href="#checks">콘텐츠 점검</a><a href="#access">접근 권한</a>
      </nav>
      {preview ? <section className="admin-preview-notice" aria-labelledby="admin-preview-title">
        <h2 id="admin-preview-title">로컬 관리자 화면 미리보기</h2>
        <p>기존 강의의 샘플 데이터로 검색·필터·과정 검토를 확인합니다. 실제 강의 수정·게시·관리자 권한 변경은 실행하지 않습니다.</p>
      </section> : !live ? <section className="admin-data-warning" aria-labelledby="admin-data-warning-title">
        <h2 id="admin-data-warning-title">운영 데이터 연결을 먼저 확인해주세요</h2>
        <p>현재 목록은 로컬 대체 데이터입니다. 아래 수치는 운영 카탈로그의 실제 현황으로 판단하지 마세요. 연결을 복구한 뒤 다시 확인해야 합니다.</p>
      </section> : null}
      <dl className="admin-summary" aria-label={preview ? "미리보기 샘플 현황" : live ? "현재 카탈로그 현황" : "대체 데이터 현황"}>
        <div><dt>{live ? "공개 강의" : "미리보기 강의"}</dt><dd>{summary.total}<small>{summary.universities}개 대학</small></dd></div>
        <div><dt>한국어 제목 적용</dt><dd>{summary.translated}<small>전체 {summary.total}개 중</small></dd></div>
        <div><dt>연결 회차 확인 대상</dt><dd>{summary.incomplete}<small>원본보다 적게 연결된 과정</small></dd></div>
      </dl>
      <section id="catalog" tabIndex={-1} className="admin-catalog" aria-labelledby="admin-catalog-heading">
        <div className="admin-content-heading"><h2 id="admin-catalog-heading">강의 카탈로그</h2><p>{courses.length}개 표시</p></div>
        <form key={filterKey} action={`${basePath}#catalog`} method="get" className="admin-catalog-filter" role="search">
          <label className="admin-query"><span>강의 검색</span><input type="search" name="q" defaultValue={filter.query} maxLength={160} placeholder="한글명, 원제, 과목 코드" /></label>
          <label><span>대학</span><select name="university" defaultValue={filter.university}><option value="">모든 대학</option>{unknownUniversity ? <option value={filter.university}>{filter.university} · 현재 목록에 없음</option> : null}{universities.map((university) => <option value={university} key={university}>{university}</option>)}</select></label>
          <label><span>점검 항목</span><select name="check" defaultValue={filter.check}>
            <option value="all">모든 항목</option><option value="translation">한국어 제목 미검토</option><option value="coverage">연결 회차 확인</option>
          </select></label>
          <button type="submit" className="admin-primary">적용</button><Link href={`${basePath}#catalog`}>초기화</Link>
        </form>
        {selectedId ? selectedCourse && selectedTitle ? <section id="course-review" tabIndex={-1} className="admin-course-review" aria-labelledby="admin-course-review-title">
          <header className="admin-review-heading">
            <div><p>{selectedCourse.university} · {selectedCourse.courseCode}</p><h2 id="admin-course-review-title">{selectedTitle.title}</h2>
              {selectedTitle.translated ? <p><span lang="en">{selectedTitle.originalTitle}</span> · Openbound 한국어 번역</p> : <p>한국어 제목 미검토</p>}</div>
            <a href={returnHref} className="admin-review-close">목록으로 돌아가기</a>
          </header>
          <dl className="admin-review-facts">
            <div><dt>분류</dt><dd>{getAcademicStageLabel(selectedCourse.academicStage)} · {getCatalogFormatLabel(selectedCourse.catalogFormat)}</dd></div>
            <div><dt>현재 연결 / 원본 전체</dt><dd>{selectedCourse.syllabus.length}개 / {selectedCourse.lessons}개 회차</dd></div>
            <div><dt>출처 확인일</dt><dd>{verificationDate(selectedCourse.lastVerified)}</dd></div>
          </dl>
          <p className="admin-review-description">{selectedCourse.description}</p>
          <div className="admin-review-source"><p><span>공식 제공처</span><strong>{selectedCourse.source}</strong></p>
            <div><a href={selectedCourse.sourceUrl} target="_blank" rel="noreferrer">공식 출처 확인 <span className="sr-only">(새 탭에서 열림)</span></a>
              <Link href={`/courses/${encodeURIComponent(selectedCourse.id)}`}>학습자 화면 확인</Link></div>
          </div>
          <details className="admin-review-syllabus"><summary>현재 연결된 목차 {selectedCourse.syllabus.length}개 확인</summary>
            {selectedCourse.syllabus.length ? <ol>{selectedCourse.syllabus.map((lesson) => <li key={lesson.id}><span>{lesson.sourceLabel}</span><strong>{lesson.title}</strong></li>)}</ol> : <p>아직 연결된 회차가 없습니다.</p>}
            <p>위 목록은 현재 연결된 회차이며, 공식 출처의 전체 목차와는 다를 수 있습니다.</p>
          </details>
        </section> : <section id="course-review" tabIndex={-1} className="admin-course-review admin-review-missing" aria-labelledby="admin-course-review-title">
          <h2 id="admin-course-review-title">선택한 강의를 찾을 수 없습니다</h2><p>현재 카탈로그에 없는 과정입니다. 검색 조건은 유지되어 있습니다.</p><a href={returnHref}>현재 조건의 목록으로 돌아가기</a>
        </section> : null}
        <div className="admin-table-scroll" role="region" aria-label="강의 점검 목록" tabIndex={0}>
          <table className="admin-catalog-table">
            <caption className="sr-only">{preview ? "미리보기 샘플 카탈로그" : live ? "공개 카탈로그" : "로컬 대체 카탈로그"}의 한국어 제목, 원제, 학습 경로와 출처 확인일</caption>
            <thead><tr><th scope="col">강의</th><th scope="col">대학·구분</th><th scope="col">연결 회차</th><th scope="col">출처 확인</th><th scope="col">작업</th></tr></thead>
            <tbody>{courses.map((course) => {
              const title = getCourseTitlePresentation(course);
              return <tr key={course.id} className={course.id === selectedCourse?.id ? "admin-row-selected" : undefined}>
                <th scope="row"><strong>{title.title}</strong>{title.translated ? <span lang="en">{title.originalTitle}</span> : <span className="admin-check-label">한국어 제목 미검토</span>}<small>{course.courseCode}</small></th>
                <td>{course.university}<span>{getAcademicStageLabel(course.academicStage)} · {getCatalogFormatLabel(course.catalogFormat)}</span></td>
                <td>{course.syllabus.length} / {course.lessons}<span>연결 / 원본</span></td>
                <td>{verificationDate(course.lastVerified)}</td>
                <td><div className="admin-row-actions"><a href={getAdminCourseReviewHref(filter, course.id, basePath)} aria-label={`${title.title} 관리 상세 검토`}>검토</a>
                  <Link href={`/courses/${encodeURIComponent(course.id)}`} aria-label={`${title.title} 학습자 화면 확인`}>학습자 화면</Link></div></td>
              </tr>;
            })}</tbody>
          </table>
          {!courses.length ? <div className="admin-empty"><h3>조건에 맞는 강의가 없습니다</h3><p>검색어 또는 점검 조건을 변경해주세요.</p><Link href={`${basePath}#catalog`}>전체 목록 보기</Link></div> : null}
        </div>
      </section>
      <section id="checks" className="admin-checks" aria-labelledby="admin-checks-heading">
        <h2 id="admin-checks-heading">다음으로 확인할 항목</h2>
        <div className="admin-check-list">
          <Link href={`${basePath}?check=translation#catalog`}><span><strong>한국어 제목 검토</strong><small>원본 이름이 바뀌면 기존 번역을 자동 재사용하지 않습니다.</small></span><em>{summary.total - summary.translated}개</em></Link>
          <Link href={`${basePath}?check=coverage#catalog`}><span><strong>학습 경로 연결</strong><small>공식 목차 전체와 현재 연결된 회차 수를 비교합니다.</small></span><em>{summary.incomplete}개</em></Link>
        </div>
      </section>
      <section id="access" className="admin-access-note" aria-labelledby="admin-access-heading">
        <h2 id="admin-access-heading">관리자 접근과 콘텐츠 게시 권한은 다릅니다</h2>
        <p>{preview ? "현재 화면은 개발 환경에서만 제공하는 샘플 미리보기입니다. 실제 관리 공간은 승인된 관리자만 이용할 수 있습니다. " : "이 화면은 승인된 관리자만 조회할 수 있습니다. "}현재는 목록 확인과 점검만 지원하며, 강의 수정·게시·계정 권한 변경은 실행하지 않습니다. 콘텐츠 공개는 기존 검수·승인 절차를 따릅니다.</p>
      </section>
    </main>
  </div>;
}
