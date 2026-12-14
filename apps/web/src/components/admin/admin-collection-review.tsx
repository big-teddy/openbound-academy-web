"use client";

import { useEffect, useRef, useState, type ChangeEvent } from "react";
import { REPORT_BYTE_LIMIT, reviewCollectionReports } from "@/data/admin-collection-review";

type Report = ReturnType<typeof reviewCollectionReports>;
const PAGE_SIZE = 25;
const labels = {
  new: "새 후보", linked: "목록 연결 추가", moved: "순서 변경",
  verify: "재확인 필요", waiting: "목록 미연결", reconfirmed: "연결 재확인됨", itemChanged: "목록 항목 교체",
};
const reasons = {
  absent: "이번 목록에서 찾지 못했습니다.",
  held: "목록 또는 연결 검증을 보류했습니다.",
  not_run: "이번에는 목록을 조회하지 않았습니다.",
};
const uploadLabels = { complete: "조회 완료", partial: "일부 조회 실패", held: "보류", not_run: "미실행" };
const kst = new Intl.DateTimeFormat("ko-KR", { dateStyle: "medium", timeStyle: "medium", timeZone: "Asia/Seoul" });
const time = (input: string) => kst.format(new Date(input));

function ReviewRows({ report }: { report: Report }) {
  const [filter, setFilter] = useState("");
  const [limit, setLimit] = useState(PAGE_SIZE);
  const firstAdded = useRef<HTMLLIElement>(null);
  useEffect(() => {
    if (limit > PAGE_SIZE) firstAdded.current?.focus();
  }, [limit]);
  const rows = report.changes.filter((row) => !filter || row.type === filter || (filter === "waiting" && row.unlinked));
  const counts = new Map<string, number>();
  for (const row of report.changes) {
    counts.set(row.type, (counts.get(row.type) ?? 0) + 1);
    if (row.unlinked) counts.set("waiting", (counts.get("waiting") ?? 0) + 1);
  }
  const incomplete = report.status !== "complete" || report.blocked > 0 || report.retained > 0;
  return <>
    <h3>{report.previous ? "이전 결과와 비교" : "기준 파일 현황"}</h3>
    <p className="admin-review-dates">{report.previous ? <span>이전 {time(report.previous)} KST</span> : null}
      <span>기준 {time(report.at)} KST</span></p>
    <p>누적 영상 후보 {report.candidates}개 · 이번에 확인한 연결 {report.confirmed}건 · 재확인 필요 {report.retained}건</p>
    <p>업로드 {uploadLabels[report.status]}{report.more ? " · 최근 일부만 조회" : ""} · 대상 목록 {report.checked}개 중 보류·미실행 {report.blocked}개</p>
    {!report.previous ? <p>변경을 보려면 이전 결과와 함께 두 파일을 선택하세요.</p> : null}
    {report.conflict ? <p className="admin-monitor-notice">같은 시각의 수집 결과가 달라 보류했습니다. 다음 시각에 수집한 결과로 다시 확인하세요.</p> :
      incomplete ? <p className="admin-monitor-notice">확인하지 못한 범위가 있습니다. 이전 순서는 유지되며 누락만으로 삭제 여부를 판단할 수 없습니다.</p> : null}
    {!report.changes.length ? <p>{incomplete ? "확인한 범위에서 표시할 검수 항목이 없습니다." :
      report.previous ? "확인한 범위에서 달라진 후보나 목록 연결이 없습니다." :
      report.candidates ? "모든 후보에서 목록 연결을 확인했습니다." : "이 파일에 기록된 영상 후보가 없습니다."}</p> : <>
      <label>검수 항목
        <select name="collectionFilter" value={filter} onChange={(event) => { setFilter(event.target.value); setLimit(PAGE_SIZE); }}>
          <option value="">전체 {report.changes.length}건</option>
          {Object.entries(labels).map(([type, label]) => counts.has(type)
            ? <option key={type} value={type}>{label} {counts.get(type)}건</option> : null)}
        </select>
      </label>
      <p>한 영상에 여러 상태가 표시될 수 있습니다. 순서는 강의 회차가 아닌 재생목록 안의 위치입니다.</p>
      <ul className="admin-review-rows">
        {rows.slice(0, limit).map((row, index) => <li key={row.type + row.video + (row.playlist ?? "")}
          tabIndex={-1} ref={limit > PAGE_SIZE && index === limit - PAGE_SIZE ? firstAdded : null}>
          <strong>{labels[row.type]}{row.unlinked ? " · 목록 미연결" : ""}</strong>
          <div>영상 <code>{row.video}</code>{row.playlist ? <> · 목록 <code>{row.playlist}</code></> : null}
            {row.reason ? <span>{reasons[row.reason]}</span> : null}
            {row.type === "reconfirmed" ? <span>이전에 확인하지 못한 연결을 이번 목록에서 확인했습니다.</span> : null}
            {row.type === "itemChanged" ? <span>영상 ID는 같고 재생목록의 항목 ID가 바뀌었습니다.</span> : null}
          </div>
          {row.before || row.after ? <span>{row.before ? `기존 ${row.before}번째` : null}{row.before && row.after ? " → " : null}
            {row.after ? `현재 ${row.after}번째` : null}</span> : null}
        </li>)}
      </ul>
      {rows.length > limit ? <button type="button" onClick={() => setLimit(limit + PAGE_SIZE)}>더 보기 ({limit}/{rows.length})</button> : null}
    </>}
  </>;
}

export function AdminCollectionReview({ channelId }: { channelId: string }) {
  const [report, setReport] = useState<Report | null>(null);
  const [message, setMessage] = useState("");
  const revision = useRef(0);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => () => { revision.current++; }, []);

  function clear() {
    revision.current++;
    setReport(null);
    setMessage("");
    input.current?.focus();
  }
  async function load(event: ChangeEvent<HTMLInputElement>) {
    const files = Array.from(event.currentTarget.files ?? []);
    event.currentTarget.value = "";
    if (!files.length) return;
    const request = ++revision.current;
    setReport(null);
    if (files.length > 2 || files.some((file) => !file.size || file.size > REPORT_BYTE_LIMIT)) {
      setMessage("비어 있지 않은 JSON 파일을 한두 개 선택하세요. 파일당 최대 2MB입니다.");
      return;
    }
    setMessage("파일 확인 중…");
    try {
      const values = await Promise.all(files.map(async (file): Promise<unknown> => JSON.parse(await file.text())));
      if (request !== revision.current) return;
      const result = reviewCollectionReports(values, channelId);
      setReport(result);
      const affected = new Set(result.changes.map((row) => row.video)).size;
      setMessage(affected ? `파일 ${files.length}개 확인 · 검수 대상 영상 ${affected}개 · 항목 ${result.changes.length}건` :
        `파일 ${files.length}개 확인`);
    } catch {
      if (request === revision.current) setMessage("대조할 수 없습니다. 같은 채널·목록을 대상으로 이전 결과를 이어서 수집한 서로 다른 시각의 JSON인지 확인하세요.");
    }
  }

  return <details className="admin-collection-review">
    <summary>수집 결과 파일 대조</summary>
    <p id="review-file-help">모의 수집 결과(JSON, 파일당 최대 2MB) 한 개로 현황을, 두 개로 변경을 확인합니다. 파일은 브라우저에서만 읽습니다. 목록 연결은 재생 검증이나 게시 승인을 뜻하지 않으며 운영 데이터는 바뀌지 않습니다.</p>
    <div className="admin-review-picker">
      <label className="admin-review-file"><span>{message ? "다른 파일 선택" : "결과 파일 선택"}</span>
        <input name="collectionFiles" className="sr-only" ref={input} type="file" multiple accept=".json,application/json" aria-describedby="review-file-help"
          onChange={(event) => void load(event)} />
      </label>
      {message ? <button type="button" onClick={clear}>결과 지우기</button> : null}
    </div>
    <p role="status">{message}</p>
    {report ? <ReviewRows key={report.at + (report.previous ?? "")} report={report} /> : null}
  </details>;
}
