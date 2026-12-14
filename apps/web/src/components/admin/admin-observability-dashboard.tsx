"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { ArrowRight, ArrowUpRight, ArrowsClockwise, CaretLeft } from "@phosphor-icons/react";
import { compareOperationTimes, collectionActivity, refreshCandidateScope, RUN_PERIODS, channelMonitoringLabel, filterOperationalChannels, makeOperationalChannelCsv, operationPage, parseAdminObservabilitySnapshot, summarizeOperationalRunAttention, type AdminObservabilityResult, type AdminObservabilitySnapshot, type OperationalChannel, type OperationalRun } from "@/data/admin-observability";
import { AdminCollectionReview } from "./admin-collection-review";
import { AdminFrame, type AdminSection } from "./admin-frame";

const NUMBER = new Intl.NumberFormat("ko-KR");
const DATE = new Intl.DateTimeFormat("ko-KR", { timeZone: "Asia/Seoul", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false });
const formatTime = (value: string | null) => value ? DATE.format(new Date(value)) : "성공 기록 없음";
const RUN_LABELS: Record<string, string> = { succeeded: "성공", failed: "실패", running: "실행 중", cancelled: "취소" };
const APPROVAL_LABELS: Record<string, string> = { approved: "승인됨", held: "보류", retired: "운영 종료", pending: "검토 대기", rejected: "거절됨" };
const approvalLabel = (state: string) => Object.hasOwn(APPROVAL_LABELS, state) ? APPROVAL_LABELS[state] : "확인 필요";
type Props = { initial: AdminObservabilityResult; section: AdminSection; environment: string; channelId?: string } &
  ({ mode: "live"; operatorId: string } | { mode: "preview"; operatorId?: never });

function downloadChannels(csv: string) {
  const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
  try {
    const link = document.createElement("a");
    link.href = url;
    link.download = "openbound-registered-channels.csv";
    link.click();
  } finally {
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}

// Server-rendered action buttons cannot handle an early click. Native GET
// filters stay usable while JavaScript loads.
const subscribeToClient = () => () => {};
type ExportView = { rows: OperationalChannel[]; query: string; state: string; isCurrent: () => boolean };

export function AdminObservabilityDashboard({ initial, mode, operatorId, section, environment, channelId }: Props) {
  const interactive = useSyncExternalStore(subscribeToClient, () => true, () => false);
  const [result, setResult] = useState(initial);
  const [pending, setPending] = useState<"refresh" | "export" | null>(null);
  const busy = pending !== null;
  const [notice, setNotice] = useState("");
  const refreshButton = useRef<HTMLButtonElement>(null);
  const signInLink = useRef<HTMLAnchorElement>(null);
  const exportOrigin = useRef<Element | null>(null);
  const [error, setError] = useState<string | null>(null);
  const request = useRef<{ controller: AbortController; deadline: ReturnType<typeof setTimeout> } | null>(null);
  const params = useSearchParams();
  const root = mode === "preview" ? "/admin/preview" : "/admin";
  const snapshot = result.status === "ready" ? result.snapshot : null;
  const channel = snapshot?.channels.find((row) => row.channelId === channelId);
  const title = section === "overview" ? "운영 대시보드" : section === "channels" ? "수집 채널" : section === "channel" ? channel?.name ?? "채널 상세" : section === "runs" ? "수집 실행 이력" : "서비스 현황";
  useEffect(() => () => {
    const active = request.current;
    if (active) {
      request.current = null;
      clearTimeout(active.deadline);
      active.controller.abort();
    }
  }, []);
  useEffect(() => {
    if (busy || !exportOrigin.current) return;
    const button = exportOrigin.current;
    exportOrigin.current = null;
    // Only rescue lost focus. Do not move someone who tabbed elsewhere during the read.
    if (document.activeElement === document.body && (!button.isConnected || button.matches(":disabled"))) {
      (signInLink.current ?? refreshButton.current)?.focus();
    }
  }, [busy]);

  async function refresh(view?: ExportView) {
    if (request.current || (view && (!view.rows.length || !snapshot || error))) return;
    if (mode === "preview") {
      if (view && snapshot) downloadChannels(makeOperationalChannelCsv(view.rows, snapshot.snapshotAt));
      return;
    }
    const locationAtClick = view ? document.location.href : null;
    exportOrigin.current = view ? document.activeElement : null;
    setPending(view ? "export" : "refresh");
    setError(null);
    setNotice("");
    const controller = new AbortController();
    const deadline = setTimeout(() => {
      if (request.current?.controller !== controller) return;
      request.current = null;
      controller.abort();
      setError(view ? "확인 시간이 초과되어 CSV를 만들지 않았습니다. 집계를 새로고침해주세요." :
        "집계 조회 시간이 초과되었습니다. 연결 상태를 확인한 뒤 다시 시도해주세요.");
      setPending(null);
    }, 15_000);
    request.current = { controller, deadline };
    try {
      const response = await fetch("/api/admin/observability", {
        cache: "no-store", credentials: "same-origin", redirect: "manual", signal: controller.signal,
        headers: { "X-Openbound-Operator": operatorId },
      });
      if (controller.signal.aborted) return;
      // A denial must revoke the visible snapshot even if the response body never arrives.
      const denied = response.status === 401 || response.status === 403 || response.redirected || response.type === "opaqueredirect";
      const body = denied ? null : await response.json().catch(() => null);
      if (controller.signal.aborted) return;
      if (denied || ["authentication_required", "authentication_unavailable", "forbidden"].includes(body?.code)) {
        setResult({ status: "unavailable", code: "forbidden" });
        setError(response.status === 401 ? "로그인이 만료되었습니다. 관리자 계정으로 다시 로그인해주세요." : "현재 계정의 운영 조회 권한을 확인할 수 없습니다.");
        return;
      }
      if (!response.ok) {
        setError(snapshot ? "새 집계를 가져오지 못했습니다. 이전 조회 결과를 유지합니다." : "집계를 가져오지 못했습니다. 다시 시도해주세요.");
        return;
      }
      const parsed = body?.status === "ready" ? parseAdminObservabilitySnapshot(body.snapshot) : null;
      if (!parsed || (snapshot && compareOperationTimes(parsed.snapshotAt, snapshot.snapshotAt) < 0)) {
        setError("집계 응답이나 시각을 확인하지 못했습니다. 숫자를 갱신하지 않았습니다.");
        return;
      }
      setResult({ status: "ready", snapshot: parsed });
      if (view) {
        if (document.location.href !== locationAtClick) return;
        if (!view.isCurrent()) {
          setNotice("검색어가 바뀌어 CSV를 만들지 않았습니다. 결과를 확인한 뒤 다시 내려받으세요.");
          return;
        }
        const next = filterOperationalChannels(parsed.channels, view.query, view.state);
        const csv = makeOperationalChannelCsv(next, parsed.snapshotAt);
        // Compare the same observation clock. An unrelated count changing in
        // another filter is not a reason to block this reviewed result.
        if (csv !== makeOperationalChannelCsv(view.rows, parsed.snapshotAt) ||
            next.some((row, i) => row.authorityState !== view.rows[i]?.authorityState ||
              row.sourceKey !== view.rows[i]?.sourceKey || row.sourceState !== view.rows[i]?.sourceState)) {
          setNotice("검색 결과가 바뀌어 CSV를 만들지 않았습니다. 새 목록을 확인한 뒤 다시 내려받으세요.");
          return;
        }
        try {
          downloadChannels(csv);
          setNotice(`채널 ${NUMBER.format(next.length)}개를 담은 CSV를 요청했습니다.`);
        } catch {
          setNotice("CSV를 만들지 못했습니다. 브라우저의 다운로드 설정을 확인한 뒤 다시 시도하세요.");
        }
      }
    } catch {
      if (!controller.signal.aborted) setError("집계를 조회하지 못했습니다. 연결 상태를 확인한 뒤 다시 시도해주세요.");
    } finally {
      clearTimeout(deadline);
      if (request.current?.controller === controller) {
        request.current = null;
        setPending(null);
      }
    }
  }
  return <AdminFrame mode={mode} section={section}><main id="admin-monitor-main" className="admin-monitor-main" tabIndex={-1}>
    <header className="admin-monitor-heading"><div><h1>{title}</h1><p>{section === "overview" ? "공개 콘텐츠와 수집 상태를 한곳에서 확인합니다." : section === "channels" ? "운영 DB에 등록된 YouTube 채널입니다. 조사 후보는 포함하지 않습니다." : section === "runs" ? "과거 실행 결과입니다. 이 화면에서 새 수집을 시작하지 않습니다." : section === "channel" ? "공식 근거와 수집 상태, 연결된 콘텐츠를 함께 확인합니다." : "현재 저장된 운영 수치입니다. 방문·시청 분석과 구분합니다."}</p></div><div className="admin-monitor-refresh"><span className="admin-monitor-environment">{environment} · {mode === "preview" ? "고정 스냅샷 · 실시간 조회 아님" : "읽기 전용"}</span>{mode === "live" ? <button ref={refreshButton} disabled={!interactive || undefined} type="button" onClick={() => void refresh()} aria-disabled={busy} aria-busy={pending === "refresh"}><ArrowsClockwise size={16} aria-hidden="true" />{pending === "refresh" ? "집계 확인 중…" : "집계 새로고침"}</button> : null}<small>{snapshot ? `집계 ${formatTime(snapshot.snapshotAt)} KST` : "집계 시각 확인 불가"}</small></div></header>
    {mode === "preview" ? <p className="admin-monitor-notice">개발 DB를 조회해 저장한 스냅샷입니다. 현재 DB와 다를 수 있으며 새로고침해도 실시간 데이터로 바뀌지 않습니다. 실제 조회는 관리자 로그인 후 이용합니다.</p> : null}
    {error ? <div className="admin-monitor-alert" role="alert"><p>{error}</p>{snapshot ? <small>아래 숫자는 마지막 성공 시점의 값입니다. 다시 조회하기 전에는 CSV를 내보낼 수 없습니다.</small> : <Link ref={signInLink} href="/admin">관리자 로그인 확인</Link>}</div> : null}
    {!snapshot ? <div className="admin-monitor-empty" role="status"><h2>{result.status === "unavailable" && result.code === "forbidden" ? "운영 조회 권한을 확인해주세요" : "운영 현황을 불러올 수 없습니다"}</h2><p>{result.status === "unavailable" && result.code === "capacity_limit" ? "등록 규모가 조회 한도를 초과했습니다. 데이터가 누락되지 않도록 집계를 표시하지 않습니다." : "연결·권한을 확인한 뒤 다시 조회해주세요. 확인하지 못한 수치를 0으로 표시하지 않습니다."}</p></div> : <div aria-busy={busy}>
      {section === "overview" ? <Overview snapshot={snapshot} root={root} /> : section === "channels" ? <ChannelList key={params.toString()} onExport={refresh} exporting={pending === "export"} notice={notice} canExport={interactive && !busy && !error} snapshot={snapshot} root={root} query={params.get("q") ?? ""} filter={params.get("state") ?? "all"} page={params.get("page")} /> : section === "channel" ? channel ? <ChannelDetail channel={channel} snapshot={snapshot} root={root} returnQuery={params.toString()} /> : <div className="admin-monitor-empty"><h2>등록된 채널을 찾을 수 없습니다</h2><Link href={`${root}/sources/channels`}>수집 채널 목록으로</Link></div> : section === "runs" ? <RunList snapshot={snapshot} root={root} channelId={params.get("channel") ?? ""} state={params.get("state") ?? "all"} page={params.get("page")} attentionOnly={params.get("view") === "attention"} /> : <Metrics snapshot={snapshot} root={root} metric={params.get("metric") ?? "content"} />}
    </div>}
  </main></AdminFrame>;
}

function Metric({ label, value, note, href }: { label: string; value: number; note: string; href: string }) {
  return <Link className="admin-monitor-metric" href={href}><span>{label}<ArrowUpRight size={16} aria-hidden="true" /></span><strong>{NUMBER.format(value)}</strong><small>{note}</small></Link>;
}
function Overview({ snapshot: s, root }: { snapshot: AdminObservabilitySnapshot; root: string }) {
  const c = s.counts;
  const { checkedGroups, failures } = summarizeOperationalRunAttention(s);
  const { outside } = refreshCandidateScope(s);
  return <>
    <section className="admin-monitor-section-title" aria-labelledby="admin-study-impact">
      <div>
        <h2 id="admin-study-impact">수강에 영향을 주는 문제</h2>
        <p>{root === "/admin/preview"
          ? "과정별 점검은 이 집계와 별개인 로컬 강의 예시를 사용합니다."
          : "수집 집계만으로는 재생 제한을 알 수 없습니다. 게시 목록에서 첫 회차와 누락된 영상을 확인하세요."}</p>
      </div>
      <Link href={`${root}/content/courses?check=coverage`} prefetch={false}>
        과정별 영향 확인 <ArrowRight size={16} aria-hidden="true" />
      </Link>
    </section>
    <section className="admin-monitor-attention" aria-labelledby="admin-attention-title">
      <div className="admin-monitor-section-title"><div><h2 id="admin-attention-title">확인할 운영 상태</h2><p>{!c.registeredChannels ? "등록된 채널이 없습니다." : !c.monitoringChannels ? "감시 중인 채널이 없습니다. 과거 수집 성공 기록은 정기 수집을 의미하지 않습니다." : "최근 실행 결과와 원본 정보 갱신 여부를 확인하세요."}</p></div>
        <Link href={`${root}/analytics?metric=collection`}>수집·업데이트 분석 <ArrowRight size={16} aria-hidden="true" /></Link>
      </div>
      <ul className="admin-monitor-actions">
        <li><Link href={`${root}/sources/runs?view=attention`}><div><strong>최근 실행 실패</strong><p>{checkedGroups ? "채널·실행 유형별 최근 완료 결과가 실패인 항목입니다." : "최근 조회 범위에 판정할 완료 기록이 없습니다."}</p><span className="admin-monitor-action-link">실패 내역 보기 <ArrowRight size={15} aria-hidden="true" /></span></div>{checkedGroups ? <span className="admin-monitor-action-count">{NUMBER.format(failures.length)}<small>개 항목</small></span> : <span className="admin-monitor-action-count" aria-hidden="true">—</span>}</Link></li>
        <li><Link href={`${root}/sources/channels?state=paused`}><div><strong>감시가 중지된 채널</strong><p>공식성 승인과 자동 수집 활성화는 별개입니다.</p><span className="admin-monitor-action-link">대상 채널 보기 <ArrowRight size={15} aria-hidden="true" /></span></div><span className="admin-monitor-action-count">{NUMBER.format(c.registeredChannels - c.monitoringChannels)}<small>개 채널</small></span></Link></li>
        <li><Link href={`${root}/sources/channels?state=expired`}><div><strong>원본 정보 갱신이 필요한 후보</strong><p>갱신·재검수 전에는 게시 가능한 콘텐츠로 보지 않습니다.{outside > 0 ? ` 등록 채널과 연결되지 않은 후보 ${NUMBER.format(outside)}개 포함.` : ""}</p><span className="admin-monitor-action-link">대상 채널 보기 <ArrowRight size={15} aria-hidden="true" /></span></div><span className="admin-monitor-action-count">{NUMBER.format(c.expiredCandidates)}<small>개 후보</small></span></Link></li>
      </ul>
    </section>
    <section className="admin-monitor-metrics" aria-label="운영 핵심 집계"><Metric label="공개 과정" value={c.publishedCourses} note="승인 출처 · 현재 게시 버전" href={`${root}/analytics?metric=courses`} /><Metric label="연결된 회차" value={c.connectedLessons} note="현재 공개 버전의 회차" href={`${root}/analytics?metric=lessons`} /><Metric label="등록 채널" value={c.registeredChannels} note={`감시 활성 ${c.monitoringChannels}개`} href={`${root}/sources/channels`} /><Metric label="수집 시도" value={c.syncRuns} note="재시도 포함 · 누적 실행 기록" href={`${root}/analytics?metric=collection`} /></section>
    <section className="admin-monitor-section"><div className="admin-monitor-section-title"><div><h2>수집 채널</h2><p>등록 상태와 최근 성공 기록을 확인하세요.</p></div><Link href={`${root}/sources/channels`}>전체 채널 <ArrowRight size={16} aria-hidden="true" /></Link></div><ChannelTable channels={s.channels.slice(0, 5)} root={root} returnQuery="" /></section>
    <section className="admin-monitor-learning-summary"><div className="admin-monitor-section-title"><h2>회원·학습 기록</h2><Link href={`${root}/analytics?metric=learning`}>집계 보기 <ArrowRight size={15} aria-hidden="true" /></Link></div><dl className="admin-monitor-facts"><div><dt>등록 프로필</dt><dd>{c.profiles}</dd></div><div><dt>수강 등록</dt><dd>{c.enrollments}</dd></div><div><dt>진도 기록</dt><dd>{c.progressRows}</dd></div></dl><p className="admin-monitor-muted">프로필 수는 방문자 수가 아닙니다. 방문자·실제 시청 시간·학습 DAU는 아직 측정하지 않습니다.</p></section>
    <section className="admin-monitor-boundary"><strong>조사 목록 ≠ 운영 등록</strong><p>과거 조사한 채널은 이 집계에 합산하지 않습니다. 공식 웹사이트·팟캐스트 출처는 YouTube 채널과 별도로 집계합니다.</p><Link href={`${root}/analytics?metric=sources`}>출처 구성 확인 <ArrowRight size={15} aria-hidden="true" /></Link></section>
  </>;
}
function CompactLabel({ label }: { label: string }) {
  return <span className="admin-inventory-label" aria-hidden="true">{label}</span>;
}
function ChannelTable({ channels, root, returnQuery }: { channels: OperationalChannel[]; root: string; returnQuery: string }) {
  return <div className="admin-monitor-table-scroll admin-monitor-table-channel admin-inventory" role="region" aria-label="수집 채널 표" tabIndex={0}>
    <table><caption className="sr-only">운영 등록 YouTube 채널</caption>
      <thead><tr><th scope="col">채널 / 대학</th><th scope="col">공식성</th><th scope="col">감시 상태</th>
        <th scope="col" className="admin-monitor-number">연결 과정</th><th scope="col" className="admin-monitor-number">수집 후보</th>
        <th scope="col">최근 수집 성공 · KST</th></tr></thead>
      <tbody>{channels.map((r) => <tr key={r.channelId}>
        <th scope="row"><Link href={`${root}/sources/channels/${r.channelId}${returnQuery ? `?${returnQuery}` : ""}`} className="admin-monitor-row-link">{r.name}<ArrowRight size={14} aria-hidden="true" /></Link><small>{r.institution}</small></th>
        <td><CompactLabel label="공식성" /><span className="admin-monitor-status">{approvalLabel(r.authorityState)}</span></td>
        <td><CompactLabel label="감시 상태" />{channelMonitoringLabel(r)}</td>
        <td className="admin-monitor-number"><CompactLabel label="연결 과정" />{r.linkedCourses}</td>
        <td className="admin-monitor-number"><CompactLabel label="수집 후보" />{r.candidates}<small>{r.expiredCandidates ? `갱신 필요 ${r.expiredCandidates}` : r.candidates ? "갱신 기한 내" : "후보 없음"}</small></td>
        <td className="admin-inventory-wide"><CompactLabel label="최근 수집 성공 · KST" />{formatTime(r.lastSuccessfulRunAt)}</td>
      </tr>)}</tbody>
    </table>
  </div>;
}
function ChannelList({ snapshot, root, query, filter, page, canExport, exporting, onExport, notice }: {
  canExport: boolean; exporting: boolean; onExport: (view: ExportView) => Promise<void>; notice: string;
  snapshot: AdminObservabilitySnapshot; root: string; query: string; filter: string; page: string | null;
}) {
  const state = ["all", "paused", "monitoring", "expired"].includes(filter) ? filter : "all";
  const [unapplied, setUnapplied] = useState(false);
  const edit = useRef(0);
  const field = useRef<HTMLInputElement | null>(null);
  const captureSearch = useCallback((node: HTMLInputElement | null) => {
    field.current = node;
    if (node) setUnapplied(node.value.trim() !== query.trim());
  }, [query]);
  const rows = filterOperationalChannels(snapshot.channels, query, state);
  const scope = refreshCandidateScope(snapshot);
  const current = operationPage(page, rows.length);
  const p = new URLSearchParams({ ...(query ? { q: query } : {}), ...(state !== "all" ? { state } : {}), page: String(current) });
  function exportCsv() {
    const version = edit.current;
    const input = field.current;
    const matches = () => input === field.current && (!input || input.value.trim() === query.trim());
    if (!matches()) {
      setUnapplied(true);
      return;
    }
    if (canExport && !unapplied && rows.length) {
      void onExport({ rows, query, state, isCurrent: () => edit.current === version && matches() });
    }
  }
  return <><nav className="admin-monitor-saved-views" aria-label="채널 상태별 보기">{[["all", "등록 전체"], ["paused", "감시 중지"], ["monitoring", "감시 활성"], ["expired", "후보 갱신 필요"]].map(([value, label]) => <Link key={value} href={`${root}/sources/channels?${new URLSearchParams({ ...(query ? { q: query } : {}), ...(value !== "all" ? { state: value } : {}) })}`} aria-current={state === value ? "page" : undefined}>{label}</Link>)}</nav>
    <form method="get" className="admin-monitor-filter">
      <label htmlFor="channel-search">채널 검색
        <input ref={captureSearch} id="channel-search" type="search" enterKeyHint="search" spellCheck={false} autoCapitalize="none"
          name="q" defaultValue={query} maxLength={160} placeholder="채널명, 대학, 채널 ID"
          onChange={(event) => { edit.current++; setUnapplied(event.currentTarget.value.trim() !== query.trim()); }} />
      </label>
      {state !== "all" ? <input type="hidden" name="state" value={state} /> : null}
      <button type="submit">검색</button>
      <button type="button" onClick={exportCsv} disabled={!exporting && (unapplied || !rows.length || !canExport)}
        aria-disabled={exporting || undefined} aria-busy={exporting}>
        {exporting ? "내보내기 확인 중…" : "검색 결과 CSV"}
      </button>
      {query || state !== "all" ? <Link href={`${root}/sources/channels`}>조건 초기화</Link> : null}
      <p role="status">{unapplied ? "검색을 적용한 뒤 CSV를 받을 수 있습니다." :
        <>검색 결과 <strong>{rows.length}</strong>개 / 등록 {snapshot.counts.registeredChannels}개</>}</p>
    </form>
    {state === "expired" || scope.shared ? <p className="admin-monitor-muted">
      연결 과정과 후보는 공식 출처별 집계입니다.
      {scope.shared ? " 같은 출처의 채널은 수치가 겹치므로 CSV의 공식 출처 키로 구분하세요." : null}
      {state === "expired" && !query ? ` 등록 채널과 연결된 갱신 대상은 ${NUMBER.format(scope.linked)}개입니다.` : null}
      {state === "expired" && scope.outside > 0 ? ` 등록 채널과 연결되지 않은 후보 ${NUMBER.format(scope.outside)}개는 이 목록에 표시되지 않습니다.` : null}
    </p> : null}
    {notice ? <p className="admin-monitor-notice" role="status">{notice}</p> : null}
    {rows.length ? <ChannelTable channels={rows.slice((current - 1) * 25, current * 25)} root={root} returnQuery={p.toString()} /> : <div className="admin-monitor-empty"><h2>{snapshot.channels.length ? "조건에 맞는 채널이 없습니다" : "등록된 수집 채널이 없습니다"}</h2><p>{snapshot.channels.length ? "검색어나 선택한 상태를 바꿔보세요." : "조사 후보를 운영 등록으로 자동 전환하지 않습니다."}</p><Link href={`${root}/sources/channels`}>전체 등록 채널 보기</Link></div>}<Pagination total={rows.length} page={current} pathname={`${root}/sources/channels`} params={p} /><p className="admin-monitor-muted">연결 과정은 채널에 연결된 공식 출처 기준입니다. 개별 영상 업로더의 확인이나 수집 권한 승인을 대신하지 않습니다.</p></>;
}
function ChannelDetail({ channel: r, snapshot, root, returnQuery }: { channel: OperationalChannel; snapshot: AdminObservabilitySnapshot; root: string; returnQuery: string }) {
  const courses = snapshot.courses.filter((item) => item.sourceKey === r.sourceKey);
  const context = new URLSearchParams(returnQuery);
  const fromRuns = context.get("from") === "runs";
  const fromActivity = context.get("from") === "activity";
  context.delete("from");
  const returnHref = fromActivity ? `${root}/analytics?${context}` : `${root}/sources/${fromRuns ? "runs" : "channels"}${context.size ? `?${context}` : ""}`;
  return <><Link className="admin-monitor-back" href={returnHref}><CaretLeft size={16} aria-hidden="true" />{fromActivity ? "수집·업데이트 분석으로" : fromRuns ? "실행 이력으로" : "채널 목록으로"}</Link><div className="admin-monitor-detail-heading"><div><span className="admin-monitor-status">{channelMonitoringLabel(r)}</span><p>{r.institution} · YouTube</p></div><div><a href={r.channelUrl} target="_blank" rel="noopener noreferrer">원본 채널 <ArrowUpRight size={16} aria-hidden="true" /><span className="sr-only"> (새 탭에서 열림)</span></a><a href={r.evidenceUrl} target="_blank" rel="noopener noreferrer">공식 근거 <ArrowUpRight size={16} aria-hidden="true" /><span className="sr-only"> (새 탭에서 열림)</span></a></div></div>
    <div className="admin-monitor-columns"><section className="admin-monitor-panel"><h2>등록과 수집 정책</h2><dl className="admin-monitor-detail-facts"><div><dt>채널 ID</dt><dd><code>{r.channelId}</code></dd></div><div><dt>출처 키</dt><dd>{r.sourceKey}</dd></div><div><dt>채널 공식성</dt><dd>{approvalLabel(r.authorityState)}</dd></div><div><dt>출처 승인</dt><dd>{approvalLabel(r.sourceState)}</dd></div><div><dt>허용 콘텐츠 범위</dt><dd>{r.contentScope}</dd></div><div><dt>신규 수집 설정</dt><dd>{!r.ingestionEnabled ? "중지" : r.sourceState === "approved" && r.authorityState === "approved" ? "활성" : "승인 확인 필요"}</dd></div><div><dt>자동 게시</dt><dd>{r.autoPublish ? "활성" : "사용하지 않음"}</dd></div></dl></section><section className="admin-monitor-panel"><h2>후보와 실행 현황</h2><dl className="admin-monitor-detail-facts"><div><dt>저장된 후보</dt><dd>{r.candidates}개 · 재생목록 {r.playlists}개 · 영상 {r.videos}개</dd></div><div><dt>원본 정보 갱신 필요</dt><dd>{r.expiredCandidates}개</dd></div><div><dt>실행 기록</dt><dd>{r.historicalRuns}건</dd></div><div><dt>최근 성공 · KST</dt><dd>{formatTime(r.lastSuccessfulRunAt)}</dd></div><div><dt>다음 실행</dt><dd>{r.monitoringEnabled ? "이 집계에 스케줄 정보 없음" : "감시 중지 · 예약 실행 확인 안 됨"}</dd></div></dl><Link href={`${root}/sources/runs?channel=${r.channelId}`}>이 채널의 실행 이력 <ArrowRight size={16} aria-hidden="true" /></Link>
      <Link className="admin-channel-activity" href={`${root}/analytics?metric=collection&channel=${r.channelId}`}>변경·보류 내역 분석 <ArrowRight size={16} aria-hidden="true" /></Link></section></div>
    <p className="admin-monitor-notice">후보 수는 같은 공식 출처의 재생목록·영상 집계이며 게시 대기 강의 수가 아닙니다. 갱신이 필요한 원본은 재수집·검수 전 게시 근거로 사용할 수 없습니다.</p>
    <AdminCollectionReview key={r.channelId} channelId={r.channelId} />
    <section className="admin-monitor-section"><div className="admin-monitor-section-title"><h2>같은 공식 출처에 연결된 과정 <span>{courses.length}</span></h2></div><CourseTable courses={courses} /><p className="admin-monitor-muted">0개인 경우에도 같은 대학의 다른 공식 출처에는 공개 과정이 있을 수 있습니다.</p></section>
  </>;
}
function RunTable({ runs, snapshot, root, streaks, returnQuery }: { runs: OperationalRun[]; snapshot: AdminObservabilitySnapshot; root: string; streaks?: Map<number, number>; returnQuery: string }) {
  const registered = new Map(snapshot.channels.map((c) => [c.channelId, c]));
  return <div className="admin-monitor-table-scroll admin-run-table" role="region" aria-label="수집 실행 표" tabIndex={0}>
    <table><caption className="sr-only">수집 실행 기록</caption>
      <thead><tr><th scope="col">실행 / 채널</th><th scope="col">결과</th><th scope="col">시작 · KST</th><th scope="col">종료 · KST</th><th scope="col">처리 내역 · 건</th></tr></thead>
      <tbody>{runs.map((r) => {
        const streak = streaks?.get(r.id) ?? 0;
        const channel = r.channelId ? registered.get(r.channelId) : null;
        return <tr key={r.id}>
        <th scope="row">#{r.id} · {r.scope === "full_audit" ? "전체 점검" : r.scope === "incremental" ? "증분 수집" : "알 수 없는 유형"}<small>{channel && channel.sourceKey === r.sourceKey ? <Link href={`${root}/sources/channels/${channel.channelId}?${returnQuery}`}>{channel.name}</Link> : `${r.sourceKey} · 채널 확인 필요`}</small></th>
        <td><span className="admin-monitor-status">{Object.hasOwn(RUN_LABELS, r.status) ? RUN_LABELS[r.status] : "알 수 없는 상태"}</span>{streak > 1 ? <small>조회 범위 내 연속 실패 {NUMBER.format(streak)}건</small> : null}</td>
        <td><span className="admin-run-time-label" aria-hidden="true">시작 · KST</span>{formatTime(r.startedAt)}</td>
        <td><span className="admin-run-time-label" aria-hidden="true">종료 · KST</span>{r.finishedAt ? formatTime(r.finishedAt) : r.status === "running" ? "실행 중" : "시각 미확인"}</td>
        <td><dl className="admin-monitor-run-counts">{([["발견", r.discovered], ["변경", r.changed], ["보류", r.held], ["이용 불가", r.unavailable]] as const).map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{NUMBER.format(value)}</dd></div>)}</dl></td>
      </tr>;
      })}</tbody>
    </table>
  </div>;
}
function RunList({ snapshot, root, channelId, state: requestedState, page, attentionOnly }: { snapshot: AdminObservabilitySnapshot; root: string; channelId: string; state: string; page: string | null; attentionOnly: boolean }) {
  const path = `${root}/sources/runs`;
  if (channelId && !snapshot.channels.some((row) => row.channelId === channelId)) {
    return <div className="admin-monitor-empty">
      <h2>등록된 채널을 찾을 수 없습니다</h2>
      <p>이 링크의 채널은 현재 목록에 없어 실행 결과를 판정하지 않았습니다.</p>
      <Link href={path}>전체 실행 이력 보기</Link>
    </div>;
  }
  const state = Object.hasOwn(RUN_LABELS, requestedState) ? requestedState : "all";
  const attention = attentionOnly ? summarizeOperationalRunAttention(snapshot, channelId) : null;
  const rows = attention ? attention.failures.map(({ run }) => run) : snapshot.runs.filter((r) => (!channelId || r.channelId === channelId) && (state === "all" || r.status === state));
  const streaks = attention ? new Map(attention.failures.map(({ run, consecutiveFailures }) => [run.id, consecutiveFailures])) : undefined;
  const current = operationPage(page, rows.length);
  const viewParams = (showAttention: boolean) => new URLSearchParams({
    ...(channelId ? { channel: channelId } : {}),
    ...(showAttention ? { view: "attention" } : {}),
  });
  const allRunsHref = channelId ? `${path}?${viewParams(false)}` : path;
  const params = viewParams(attentionOnly);
  if (!attentionOnly && state !== "all") params.set("state", state);
  const returnQuery = new URLSearchParams(params);
  returnQuery.set("from", "runs");
  if (current > 1) returnQuery.set("page", String(current));
  return <>
    <nav className="admin-monitor-saved-views" aria-label="수집 실행 보기">
      <Link href={allRunsHref} aria-current={!attentionOnly ? "page" : undefined}>전체 실행</Link>
      <Link href={`${path}?${viewParams(true)}`} aria-current={attentionOnly ? "page" : undefined}>최근 실행 실패</Link>
    </nav>
    <form key={`${attentionOnly}:${channelId}:${state}`} method="get" className="admin-monitor-filter">
      <label htmlFor="run-channel">채널<select id="run-channel" name="channel" defaultValue={channelId}><option value="">모든 채널</option>{snapshot.channels.map((r) => <option key={r.channelId} value={r.channelId}>{r.name}</option>)}</select></label>
      {attentionOnly ? <input type="hidden" name="view" value="attention" /> : <label htmlFor="run-status">실행 상태<select id="run-status" name="state" defaultValue={state}><option value="all">전체 결과</option>{Object.entries(RUN_LABELS).map(([key, value]) => <option key={key} value={key}>{value}</option>)}</select></label>}
      <button type="submit">적용</button>
      {channelId || (!attentionOnly && state !== "all") ? <Link href={attentionOnly ? `${path}?view=attention` : path}>조건 초기화</Link> : null}
    </form>
    <p className="admin-monitor-muted">{attention
      ? `최근 실행 ${snapshot.runs.length}건(최대 100건)에서 채널·유형별로 가장 최근에 시작해 완료된 실행을 비교합니다.${attention.checkedGroups ? ` 확인할 실패 ${NUMBER.format(rows.length)}개 항목.` : ""}`
      : `전체 ${snapshot.counts.syncRuns}건 중 최근 ${snapshot.runs.length}건 범위에서 ${rows.length}건이 일치합니다. 최대 최근 100건까지 조회합니다.`}</p>
    {rows.length
      ? <RunTable runs={rows.slice((current - 1) * 25, current * 25)} snapshot={snapshot} root={root} streaks={streaks} returnQuery={returnQuery.toString()} />
      : <div className="admin-monitor-empty">
        <h2>{attention ? (attention.checkedGroups ? "조회 범위에 최근 실행 실패가 없습니다" : "판정할 완료 기록이 없습니다") : "조건에 맞는 실행 기록이 없습니다"}</h2>
        <p>{attention ? "실행 중·취소 기록은 성공이나 실패로 계산하지 않습니다." : "이전의 성공 기록만으로 자동 수집이 실행 중이라고 판단하지 않습니다."}</p>
        {attention ? <Link href={allRunsHref}>전체 실행 보기 <ArrowRight size={15} aria-hidden="true" /></Link> : null}
      </div>}
    <Pagination total={rows.length} page={current} pathname={path} params={params} />
  </>;
}
function CourseTable({ courses }: { courses: AdminObservabilitySnapshot["courses"] }) {
  if (!courses.length) return <div className="admin-monitor-empty"><h3>이 출처에 연결된 공개 과정이 없습니다</h3><p>출처 등록만으로 강의를 자동 게시하지 않습니다.</p></div>;
  return <div className="admin-monitor-table-scroll admin-inventory" role="region" aria-label="공개 과정 집계 근거" tabIndex={0}>
    <table><caption className="sr-only">공개 과정과 현재 연결 회차</caption>
      <thead><tr><th scope="col">공식 과정명</th><th scope="col">대학</th><th scope="col">공식 출처</th>
        <th scope="col" className="admin-monitor-number">연결 회차</th><th scope="col" className="admin-monitor-number">저장된 원본 총 회차</th></tr></thead>
      <tbody>{courses.map((r) => <tr key={r.slug}>
        <th scope="row"><Link href={`/courses/${r.slug}`}>{r.title}</Link></th>
        <td><CompactLabel label="대학" />{r.institution}</td>
        <td><CompactLabel label="공식 출처" />{r.sourceKey}</td>
        <td className="admin-monitor-number"><CompactLabel label="연결 회차" />{r.connectedLessons}</td>
        <td className="admin-monitor-number"><CompactLabel label="저장된 원본 총 회차" />{r.originalLectureCount}</td>
      </tr>)}</tbody>
    </table>
  </div>;
}
const ACTIVITY_LABELS = {
  completed: "완료한 실행", failed: "실패", changed: "변경 있음", held: "보류 있음",
  unavailable: "이용 불가 있음", excluded: "판정 제외",
} as const;

function CollectionActivity({ snapshot, root }: { snapshot: AdminObservabilitySnapshot; root: string }) {
  const query = useSearchParams();
  const choice = query.get("period") ?? "";
  const period = Object.hasOwn(RUN_PERIODS, choice) ? choice as keyof typeof RUN_PERIODS : "all";
  const requested = query.get("group") ?? "";
  const group = Object.hasOwn(ACTIVITY_LABELS, requested) ? requested as keyof typeof ACTIVITY_LABELS : "completed";
  const channel = query.get("channel") ?? "";
  const { groups, since, partial, succeeded } = collectionActivity(snapshot, period, channel);
  const total = groups.completed.length;
  const rows = groups[group];
  const current = operationPage(query.get("page"), rows.length);
  const path = `${root}/analytics`;
  const params = new URLSearchParams({ metric: "collection", period, ...(channel ? { channel } : {}) });
  const pageParams = new URLSearchParams(params);
  pageParams.set("group", group);
  const back = new URLSearchParams(pageParams);
  back.set("from", "activity");
  if (current > 1) back.set("page", String(current));

  if (channel && !snapshot.channels.some((r) => r.channelId === channel)) {
    return <div className="admin-monitor-empty"><h2>등록된 채널을 찾을 수 없습니다</h2>
      <Link href={`${path}?metric=collection`}>전체 채널로 돌아가기</Link></div>;
  }
  return <section className="admin-activity" aria-labelledby="activity-heading">
    <form key={params.toString()} method="get" className="admin-monitor-filter">
      <label>채널<select name="channel" defaultValue={channel}><option value="">모든 채널</option>
        {snapshot.channels.map((item) => <option key={item.channelId} value={item.channelId}>{item.name}</option>)}
      </select></label>
      <label>시작일 기준 · KST<select name="period" defaultValue={period}>
        {Object.entries(RUN_PERIODS).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
      </select></label>
      <input type="hidden" name="metric" value="collection" />
      <input type="hidden" name="group" value={group} />
      <button type="submit">적용</button>
      <Link href={`${path}?metric=collection`}>조건 초기화</Link>
    </form>
    <div className="admin-monitor-section-title">
      <div>
        <h2 id="activity-heading">{total ? `완료 ${total}건 중 성공 ${succeeded}건` : "판정할 완료 기록이 없습니다"}</h2>
        <p>{Number.isFinite(since) ? formatTime(new Date(since).toISOString()) + " ~ " : "최근 " + snapshot.runs.length + "건 기준 · "}{formatTime(snapshot.snapshotAt)} KST · 재시도도 각각 집계합니다.</p>
      </div>
      <Link href={`${root}/sources/runs${channel ? "?channel=" + channel : ""}`}>실행 이력 <ArrowRight size={16} aria-hidden="true" /></Link>
    </div>
    {partial ? <p className="admin-monitor-notice">일부 기록만 표시합니다. 전체 {NUMBER.format(snapshot.counts.syncRuns)}건 중 최근 {snapshot.runs.length}건만 조회되어 더 이른 기록이 빠질 수 있습니다.</p> : null}
    <nav className="admin-activity-groups" aria-label="집계에 사용한 실행">
      {Object.entries(ACTIVITY_LABELS).map(([key, label]) => <Link key={key} prefetch={false} scroll={false}
        aria-current={group === key ? "page" : undefined} href={`${path}?${params}&group=${key}`}>
        {label} <strong>{groups[key as keyof typeof groups].length}건</strong>
      </Link>)}
    </nav>
    <p className="admin-monitor-muted" role="status">{group === "excluded"
      ? "실행 중·취소, 채널과 출처가 맞지 않거나 종료 시각·유형을 확인할 수 없는 기록은 판정에서 제외됩니다."
      : "영상 수가 아닌 실행 건수입니다. 한 실행에 변경·보류·이용 불가가 함께 있을 수 있습니다. 성공은 게시나 정기 수집을 의미하지 않습니다."}</p>
    {rows.length ? <RunTable runs={rows.slice((current - 1) * 25, current * 25)} snapshot={snapshot} root={root} returnQuery={back.toString()} />
      : <div className="admin-monitor-empty"><h3>선택한 조건에 해당하는 실행이 없습니다</h3>
        <p>기간을 늘리거나 다른 채널을 확인하세요.</p></div>}
    <Pagination total={rows.length} page={current} pathname={path} params={pageParams} />
  </section>;
}

function SourceTable({ sources }: { sources: AdminObservabilitySnapshot["sources"] }) {
  return <div className="admin-monitor-table-scroll admin-inventory admin-inventory-source" role="region" aria-label="공식 출처 목록" tabIndex={0}>
    <table><caption className="sr-only">공식 출처 집계 근거</caption>
      <thead><tr><th scope="col">공식 출처</th><th scope="col">대학</th><th scope="col">종류</th><th scope="col">연결 과정</th></tr></thead>
      <tbody>{sources.map((r) => <tr key={r.sourceKey}>
        <th scope="row">{r.name}</th>
        <td><CompactLabel label="대학" />{r.institution}</td>
        <td><CompactLabel label="종류" />{r.providerKind === "podcast" ? "팟캐스트" : r.providerKind === "official_site" ? "공식 웹사이트" : r.providerKind}</td>
        <td><CompactLabel label="연결 과정" />{r.linkedCourses}</td>
      </tr>)}</tbody>
    </table>
  </div>;
}
function Metrics({ snapshot: s, root, metric }: { snapshot: AdminObservabilitySnapshot; root: string; metric: string }) {
  return <><nav className="admin-monitor-saved-views" aria-label="현황 집계 범위"><Link aria-current={!['sources','learning','collection'].includes(metric) ? 'page' : undefined} href={`${root}/analytics?metric=courses`}>콘텐츠</Link><Link aria-current={metric === 'sources' ? 'page' : undefined} href={`${root}/analytics?metric=sources`}>출처</Link><Link aria-current={metric === "collection" ? "page" : undefined} href={`${root}/analytics?metric=collection`}>수집·업데이트</Link><Link aria-current={metric === 'learning' ? 'page' : undefined} href={`${root}/analytics?metric=learning`}>회원·학습</Link></nav>{metric === "collection" ? <CollectionActivity snapshot={s} root={root} /> : metric === "learning" ? <><section className="admin-monitor-panel"><h2>저장된 회원·학습 기록</h2><dl className="admin-monitor-facts admin-monitor-facts-wrap">{([['등록 프로필',s.counts.profiles],['활성 상태 프로필',s.counts.activeProfiles],['수강 등록',s.counts.enrollments],['회차 진도 레코드',s.counts.progressRows],['저장한 과정',s.counts.savedCourses],['삭제되지 않은 노트',s.counts.notes],['책갈피',s.counts.bookmarks]] as const).map(([label,value]) => <div key={label}><dt>{label}</dt><dd>{NUMBER.format(value)}</dd></div>)}</dl><p className="admin-monitor-muted">활성 상태는 계정 상태입니다. 활동 사용자 수가 아닙니다. 진도 레코드와 재생 위치를 시청 시간·완주·유지율로 해석하지 않습니다. 개인 이메일·노트 본문은 제공하지 않습니다.</p></section><section className="admin-monitor-boundary"><h2>아직 측정하지 않는 지표</h2><p>방문자, 학습 DAU/WAU/MAU, 실제 시청 시간, 학습 유지율, 검색 성공률. 목적·수집 항목·보존 정책을 승인한 뒤 측정합니다. 미측정을 0으로 표시하지 않습니다.</p></section></> : metric === "sources" ? <><dl className="admin-monitor-facts"><div><dt>공식 출처</dt><dd>{s.counts.officialSources}</dd></div><div><dt>등록 YouTube 채널</dt><dd>{s.counts.registeredChannels}</dd></div><div><dt>공개 대학</dt><dd>{s.counts.universities}</dd></div></dl><SourceTable sources={s.sources} /><p className="admin-monitor-muted">공식 출처와 YouTube 채널은 다른 단위입니다. 동일 대학의 여러 출처를 구분해 집계합니다.</p></> : <><dl className="admin-monitor-facts"><div><dt>공개 과정</dt><dd>{s.counts.publishedCourses}</dd></div><div><dt>현재 연결 회차</dt><dd>{s.counts.connectedLessons}</dd></div><div><dt>저장된 원본 총 회차</dt><dd>{s.counts.originalLectureCount}</dd></div></dl><p className="admin-monitor-notice">공개 과정은 대학·출처·과정·현재 게시 버전이 모두 공개 조건을 충족한 대상입니다. 연결 회차는 그 버전에 연결된 공개 회차입니다. 원본 총 회차는 저장된 메타데이터이며 현재 제공 가능한 회차 수가 아닙니다.</p><CourseTable courses={s.courses} /></>}</>;
}
function Pagination({ total, page, pathname, params }: { total: number; page: number; pathname: string; params: URLSearchParams }) {
  const pages = Math.max(1, Math.ceil(total / 25));
  if (pages === 1) return null;
  const href = (value: number) => { const p = new URLSearchParams(params); p.set("page", String(value)); return `${pathname}?${p}`; };
  return <nav className="admin-monitor-pagination" aria-label="목록 페이지">{page > 1 ? <Link href={href(page - 1)}>이전</Link> : <span>이전</span>}<span>{page} / {pages}페이지</span>{page < pages ? <Link href={href(page + 1)}>다음</Link> : <span>다음</span>}</nav>;
}
