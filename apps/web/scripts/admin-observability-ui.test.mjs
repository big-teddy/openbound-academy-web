import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";
import * as localReview from "../src/data/admin-collection-review.ts";
import * as model from "../src/data/admin-observability.ts";
const fixture = JSON.parse(readFileSync(new URL("../src/data/admin-observability-preview.json", import.meta.url), "utf8"));
const source = readFileSync(new URL("../src/components/admin/admin-observability-dashboard.tsx", import.meta.url), "utf8");
const OPERATOR = "11111111-1111-4111-8111-111111111111";
const jsx = (type, props) => ({ type, props });
function expanded(tree) {
  if (Array.isArray(tree)) return tree.map(expanded);
  if (!tree || typeof tree !== "object") return tree;
  if (typeof tree.type === "function") return expanded(tree.type(tree.props));
  return { ...tree, props: { ...tree.props, children: expanded(tree.props?.children) } };
}
function items(tree, predicate) {
  if (Array.isArray(tree)) return tree.flatMap((child) => items(child, predicate));
  if (!tree || typeof tree !== "object") return [];
  return [...(predicate(tree) ? [tree] : []), ...items(tree.props?.children, predicate)];
}
function text(tree) {
  if (Array.isArray(tree)) return tree.map(text).join("");
  return tree && typeof tree === "object" ? text(tree.props?.children) : tree === undefined || tree === null || typeof tree === "boolean" ? "" : String(tree);
}
function harness(options = {}) {
  const slots = []; let cursor = 0, tree; const calls = [], downloads = [], timers = new Set();
  const location = { href: "https://local.invalid/admin/sources/channels" };
  const response = { ok: true, status: 200, json: async () => ({ status: "ready", snapshot: fixture }), ...options.response };
  const hooks = {
    useCallback(fn) { return fn; },
    useSyncExternalStore(subscribe,read,server) { return options.hydrated===false ? server() : read(); },
    useState(initial) { const at = cursor++; if (!(at in slots)) slots[at] = typeof initial === "function" ? initial() : initial; return [slots[at], (next) => { slots[at] = typeof next === "function" ? next(slots[at]) : next; }]; },
    useRef(initial) { const at = cursor++; if (!(at in slots)) slots[at] = { current: initial }; return slots[at]; }, useEffect() {},
  };
  const exports = {};
  const fakeUrl = { createObjectURL(blob) { downloads.push({ blob }); return "blob:preview-export"; }, revokeObjectURL() {} };
  function renderModule(source, exports) {
    vm.runInNewContext(ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX } }).outputText, {
    exports, AbortController, Blob, URLSearchParams, URL: fakeUrl,
    setTimeout(callback, ms) {
      if (ms === 1000) { callback(); return; } // URL cleanup
      const timer = { callback, ms }; timers.add(timer); return timer;
    },
    clearTimeout(timer) { timers.delete(timer); },
    fetch: async (url, input) => { calls.push({ url, input }); return options.read ? options.read() : response; },
    document: { location, createElement(tag) { assert.equal(tag, "a"); const link = { click() { downloads[0].href = link.href; downloads[0].name = link.download; } }; return link; } },
    require(name) {
      if (name === "react/jsx-runtime") return { jsx, jsxs: jsx };
      if (name === "react") return hooks;
      if (name === "next/navigation") return { useSearchParams: () => new URLSearchParams(options.query ?? "") };
      if (name === "next/link") return { __esModule: true, default: (props) => jsx("a", props) };
      if (name === "@phosphor-icons/react") return Object.fromEntries(["ArrowRight", "ArrowUpRight", "ArrowsClockwise", "WarningCircle", "CaretLeft"].map((key) => [key, () => null]));
      if (name === "./admin-frame") return { AdminFrame: ({ children }) => children };
      if (name === "@/data/admin-collection-review") return localReview;
      if (name === "./admin-collection-review") return reviewModule;
      if (name === "@/data/admin-observability") return model;
      throw new Error(`Unexpected dependency ${name}`);
    },
  });
  }
  const reviewModule = {};
  renderModule(readFileSync(new URL("../src/components/admin/admin-collection-review.tsx", import.meta.url), "utf8"), reviewModule);
  renderModule(source, exports);
  const props = { initial: { status: "ready", snapshot: fixture }, mode: "live", operatorId: OPERATOR, section: "overview", environment: "개발 DB", ...options.props };
  function render() { cursor = 0; tree = expanded(exports.AdminObservabilityDashboard(props)); return tree; }
  render();
  const button = (label) => items(tree, (item) => item.type === "button" && text(item) === label)[0];
  return { calls, downloads, timers, location, render, button, tree:()=>tree, text: () => text(tree),
    async click(label) { const item = button(label); assert.ok(item, `button ${label}`); item.props.onClick(); await new Promise((resolve) => setImmediate(resolve)); render(); },
  };
}
test("live refresh uses the guarded API and a provider failure keeps the old snapshot visibly stale", async () => {
  const h = harness({ response: { ok: false, status: 503 } });
  await h.click("집계 새로고침");
  assert.equal(h.calls[0].url, "/api/admin/observability"); assert.equal(h.calls[0].input.cache, "no-store");
  assert.match(h.text(), /이전 조회 결과를 유지/); assert.match(h.text(), /마지막 성공 시점/); assert.match(h.text(), /공개 과정11/);
});
test("a timed-out dashboard refresh allows retry and late responses cannot unlock or replace newer data", async () => {
  const late = Promise.withResolvers();
  const retry = Promise.withResolvers();
  const queue = [late, retry];
  const h = harness({ props: { section: "channels" }, read: () => queue.shift().promise });
  await h.click("집계 새로고침");
  assert.equal(h.button("검색 결과 CSV").props.disabled, true);
  const [deadline] = h.timers;
  assert.equal(deadline?.ms, 15_000);
  deadline.callback(); h.render();
  assert.equal(h.calls[0].input.signal.aborted, true);
  assert.match(h.text(), /시간이 초과/);
  assert.match(h.text(), /마지막 성공 시점/);
  assert.equal(h.button("검색 결과 CSV").props.disabled, true);
  await h.click("집계 새로고침");
  assert.equal(h.calls.length, 2);
  late.resolve({ ok: false, status: 403, json: async () => ({ code: "forbidden" }) });
  await new Promise((resolve) => setImmediate(resolve)); h.render();
  assert.equal(h.button("집계 확인 중…").props["aria-disabled"], true);
  assert.equal(h.button("집계 확인 중…").props.disabled, undefined, "keyboard focus stays on the refresh button");
  await h.click("집계 확인 중…");
  assert.equal(h.calls.length, 2, "extra activation during retry cannot issue another read");
  assert.match(h.text(), /MIT/);
  retry.resolve({ ok: true, status: 200, json: async () => ({ status: "ready", snapshot: fixture }) });
  await new Promise((resolve) => setImmediate(resolve)); h.render();
  assert.equal(h.button("검색 결과 CSV").props.disabled, false);
  assert.equal(h.timers.size, 0);
});
test("a denied or redirected refresh removes previous data without waiting for a response body", async () => {
  for (const response of [{ status: 401 }, { status: 403 }, { redirected: true }]) {
    let reads = 0;
    const h = harness({ props: { section: "channels" }, response: { ...response, json: () => { reads++; return new Promise(() => {}); } } });
    await h.click("집계 새로고침");
    assert.equal(reads, 0);
    assert.equal(h.button("검색 결과 CSV"), undefined);
    assert.doesNotMatch(h.text(), /MIT/);
    assert.match(h.text(), /운영 조회 권한/);
  }
});
test("overview prioritizes the attention list and identifies channel versus candidate units",()=>{
  const h=harness(); const content=h.text();
  assert.ok(content.indexOf("확인할 운영 상태")<content.indexOf("공개 과정"));
  assert.match(content,/개 채널/); assert.match(content,/개 후보/);
  assert.equal(items(h.tree(),item=>item.type==="a" && text(item).includes("대상 채널 보기")).length,2);
});
test("course impact comes before collection and links to the matching guarded workspace", () => {
  for (const [mode, root] of [["preview", "/admin/preview"], ["live", "/admin"]]) {
    const h = harness({ props: { mode } });
    assert.match(h.text(), /수강에 영향을 주는 문제.*과정별 영향 확인.*최근 실행 실패/);
    const link = items(h.tree(), item => item.type === "a" && text(item).includes("과정별 영향 확인"))[0];
    assert.equal(link.props.href, `${root}/content/courses?check=coverage`);
    assert.equal(link.props.prefetch, false);
    assert.equal(h.calls.length, 0);
  }
});
test("preview attention links to the exact failed groups without changing the real snapshot", () => {
  const snapshot = structuredClone(fixture);
  const [latest, previous] = snapshot.runs;
  Object.assign(latest, { status: "failed", scope: "incremental", finishedAt: snapshot.snapshotAt });
  Object.assign(previous, { status: "failed", scope: latest.scope, channelId: latest.channelId, sourceKey: latest.sourceKey });
  snapshot.runs = [latest, previous, { ...latest, id: latest.id + 1000, scope: "full_audit", status: "succeeded" }];
  const initial = { status: "ready", snapshot };
  const overview = harness({ props: { mode: "preview", initial } });
  assert.ok(items(overview.tree(), (item) => item.props?.href === "/admin/preview/sources/runs?view=attention" && text(item).includes("1개 항목")).length);

  const runs = harness({ props: { section: "runs", mode: "preview", initial }, query: `view=attention&state=succeeded&channel=${latest.channelId}` });
  assert.match(runs.text(), new RegExp(`#${latest.id} · 증분 수집`));
  assert.match(runs.text(), /조회 범위 내 연속 실패 2건/);
  assert.doesNotMatch(runs.text(), /전체 점검/);
  assert.equal(items(runs.tree(), (item) => item.type === "select").length, 1);
  assert.equal(items(runs.tree(), (item) => item.props?.value === "attention" && item.type === "input").length, 1);
  assert.ok(items(runs.tree(), (item) => item.props?.href === `/admin/preview/sources/runs?channel=${latest.channelId}`).length);
});
test("attention distinguishes no comparable completions from a checked result with no failures", () => {
  const runs = harness({ props: { section: "runs" }, query: "view=attention" });
  assert.match(runs.text(), /조회 범위에 최근 실행 실패가 없습니다/);
  const initial = { status: "ready", snapshot: { ...fixture, runs: [] } };
  const empty = harness({ props: { section: "runs", initial }, query: "view=attention" });
  assert.match(empty.text(), /판정할 완료 기록이 없습니다/);
  assert.doesNotMatch(empty.text(), /확인할 실패 0/);
  const overview = harness({ props: { initial } });
  assert.match(overview.text(), /판정할 완료 기록이 없습니다/);
  assert.doesNotMatch(overview.text(), /0개 항목/);
});
test("run counters and channel approvals are individually labelled without positional slash tuples",()=>{
  const runs=harness({props:{section:"runs"}});
  const groups=items(runs.tree(),item=>item.props.className==="admin-monitor-run-counts");
  assert.ok(groups.length>0);
  assert.deepEqual(items(groups[0],item=>item.type==="dt").map(text),["발견","변경","보류","이용 불가"]);
  const detail=harness({props:{section:"channel",channelId:fixture.channels[0].channelId}});
  assert.match(detail.text(),/채널 공식성승인됨/); assert.match(detail.text(),/출처 승인승인됨/);
});
test("registered channel, course and source tables keep each compact label paired with a real column", () => {
  const snapshot = structuredClone(fixture);
  snapshot.channels[0].authorityState = "pending";
  snapshot.channels[1].authorityState = "unknown";
  snapshot.channels[2].candidates = 0;
  snapshot.channels[2].expiredCandidates = 0;
  for (const [section, query] of [["channels",""],["analytics","metric=courses"],["analytics","metric=sources"]]) {
    const h = harness({ props: { section, initial: { status: "ready", snapshot } }, query });
    const headings = items(h.tree(), (x) => x.props.scope === "col").map(text);
    const first = items(h.tree(), (x) => x.type === "tbody")[0].props.children[0];
    const labels = items(first, (x) => x.props.className === "admin-inventory-label");
    assert.ok(labels.length > 0);
    assert.ok(labels.every((x) => x.props["aria-hidden"] === "true"));
    assert.deepEqual(labels.map(text), headings.slice(1));
    if (section === "channels") {
      assert.match(h.text(), /공식성검토 대기/);
      assert.match(h.text(), /공식성확인 필요/);
      assert.match(h.text(), /수집 후보0후보 없음/);
    }
  }
});
test("expired or revoked access clears aggregates instead of leaving protected data on screen", async () => {
  for (const status of [401, 403]) {
    const h = harness({ response: { ok: false, status } }); await h.click("집계 새로고침");
    assert.match(h.text(), /운영 조회 권한을 확인/); assert.doesNotMatch(h.text(), /공개 과정11/);
  }
});
test("malformed refresh does not replace valid data, and valid refresh replaces counts", async () => {
  const bad = harness({ response: { json: async () => ({ status: "ready", snapshot: {} }) } }); await bad.click("집계 새로고침");
  assert.match(bad.text(), /숫자를 갱신하지 않았습니다/); assert.match(bad.text(), /공개 과정11/);
  const updated = structuredClone(fixture); updated.counts.profiles = 7;
  const good = harness({ response: { json: async () => ({ status: "ready", snapshot: updated }) } }); await good.click("집계 새로고침");
  assert.match(good.text(), /등록 프로필7/);
});
test("unknown auth and redirects remove the inventory; stale or invalid data cannot be exported", async () => {
  const props = { section: "channels" };
  for (const response of [
    { status: 503, ok: false, json: async () => ({ code: "authentication_unavailable" }) },
    { redirected: true, json: async () => { throw Error("private error"); } },
    { ok: false, status: 0, type: "opaqueredirect", json: () => new Promise(() => {}) },
    { status: 401, ok: false, json: async () => { throw Error("private error"); } },
  ]) {
    const h = harness({ props, response });
    await h.click("집계 새로고침");
    assert.doesNotMatch(h.text(), /MIT|private error/);
    assert.equal(h.button("검색 결과 CSV"), undefined);
    assert.match(h.text(), /운영 조회 권한/);
  }
  const earlier = { ...fixture, snapshotAt: "2026-09-01T00:00:00Z" };
  for (const response of [
    { json: async () => ({ status: "ready", snapshot: earlier }) },
    { status: 503, ok: false, json: async () => ({ code: "storage_unavailable" }) },
    { json: async () => { throw Error("private error"); } },
  ]) {
    const h = harness({ props, response });
    await h.click("집계 새로고침");
    assert.match(h.text(), /마지막 성공 시점/);
    assert.doesNotMatch(h.text(), /private error/);
    assert.equal(h.button("검색 결과 CSV").props.disabled, true);
    await h.click("검색 결과 CSV");
    assert.equal(h.downloads.length, 0);
  }
});
test("setup failure never fabricates a zero-valued dashboard", () => {
  const h = harness({ props: { initial: { status: "unavailable", code: "setup_required" } } });
  assert.match(h.text(), /불러올 수 없습니다/); assert.doesNotMatch(h.text(), /공개 과정0/);
});
test("historical signals link only to the matching channel and preserve the viewed slice", () => {
  const props = { mode: "preview", section: "metrics" };
  const channel = fixture.channels[0].channelId;
  const query = `metric=collection&channel=${channel}&period=all&group=held`;
  const h = harness({ props, query });
  assert.match(h.text(), /완료 2건 중 성공 2건/);
  assert.equal(items(h.tree(), node => node.type === "th" && node.props.scope === "row").length, 2);
  const link = items(h.tree(), node => node.type === "a" && text(node) === "MIT OpenCourseWare")[0];
  const params = new URL(link.props.href, "https://local.invalid").searchParams;
  assert.equal(params.get("from"), "activity");
  assert.equal(params.get("group"), "held");
  const detail = harness({ props: { ...props, section: "channel", channelId: channel }, query: params.toString() });
  const back = items(detail.tree(), node => node.type === "a" && text(node).includes("분석으로"))[0];
  assert.deepEqual(Object.fromEntries(new URL(back.props.href, "https://local.invalid").searchParams),
    Object.fromEntries(new URLSearchParams(query)));
  assert.match(detail.text(), /수집 결과 파일 대조/);
  assert.match(harness({ props, query: "metric=collection&period=7d" }).text(), /판정할 완료 기록이 없습니다/);
  assert.match(harness({ props, query: "metric=collection&channel=missing" }).text(), /등록된 채널을 찾을 수 없습니다/);
  assert.equal(h.calls.length + detail.calls.length, 0);
});

test("live export is a fresh same-operator read; access denial and stale replies cannot produce a CSV", async () => {
  for (const response of [
    { status: 403, ok: false },
    { status: 401, ok: false },
    { status: 503, ok: false, json: async () => ({ code: "authentication_unavailable" }) },
    { json: async () => ({ status: "ready", snapshot: { ...fixture, snapshotAt: "2026-07-15T12:09:00Z" } }) },
  ]) {
    const h = harness({ props: { section: "channels" }, response });
    await h.click("검색 결과 CSV");
    assert.equal(h.downloads.length, 0);
    assert.equal(h.calls.length, 1);
    assert.equal(h.calls[0].input.headers["X-Openbound-Operator"], OPERATOR);
    assert.equal(h.calls[0].input.cache, "no-store");
    if (response.status) assert.doesNotMatch(h.text(), /MIT/);
  }
});

test("controls wait for client readiness and preserve a query typed before hydration", async()=>{
  const ssr=harness({props:{section:"channels"},hydrated:false});
  assert.equal(ssr.button("검색 결과 CSV").props.disabled,true);
  assert.equal(ssr.button("집계 새로고침").props.disabled,true);
  const h=harness({props:{section:"channels"},query:"q=MIT"});
  const input=items(h.tree(),el=>el.props.id==="channel-search")[0];
  const field={value:"Yale"};
  input.props.ref(field);h.render();
  assert.equal(h.button("검색 결과 CSV").props.disabled,true);
  await h.click("검색 결과 CSV");assert.equal(h.calls.length,0);
  field.value="MIT";input.props.onChange({currentTarget:field});h.render();
  assert.equal(h.button("검색 결과 CSV").props.disabled,false);
  // A field restored by the browser need not emit a React change event.
  field.value="Yale";
  await h.click("검색 결과 CSV");assert.equal(h.calls.length,0);
  assert.equal(h.button("검색 결과 CSV").props.disabled,true);
});

test("typing another channel must not export the previously applied query, including a pending read", async()=>{
  const pending=Promise.withResolvers();
  const h=harness({props:{section:"channels"},query:"q=MIT",read:()=>pending.promise});
  const edit=(value)=>{
    items(h.tree(),item=>item.props.id==="channel-search")[0].props.onChange({currentTarget:{value}});
    h.render();
  };
  edit("Yale");
  assert.equal(h.button("검색 결과 CSV").props.disabled,true);
  await h.click("검색 결과 CSV");assert.equal(h.calls.length,0);
  assert.match(h.text(), /검색을 적용/);
  edit("MIT");await h.click("검색 결과 CSV");assert.equal(h.calls.length,1);
  edit("Yale");edit("MIT");
  pending.resolve({ok:true,status:200,json:async()=>({status:"ready",snapshot:fixture})});
  await new Promise(resolve=>setImmediate(resolve));h.render();
  assert.equal(h.downloads.length,0);
  assert.match(h.text(),/검색어가 바뀌/);
});

test("shared sources and candidates without a channel are not implied to be distinct channel totals",()=>{
  const snapshot=structuredClone(fixture);
  const extra="UC"+"Q".repeat(22);
  snapshot.channels.push({...fixture.channels[0],channelId:extra,connectorKey:"youtube:"+extra,channelUrl:"https://www.youtube.com/channel/"+extra,historicalRuns:0,lastSuccessfulRunAt:null});
  snapshot.counts.registeredChannels++;
  snapshot.counts.candidates+=4;snapshot.counts.expiredCandidates+=3;
  assert.ok(model.parseAdminObservabilitySnapshot(snapshot));
  const initial={status:"ready",snapshot};
  const overview=harness({props:{section:"overview",initial}});
  assert.match(overview.text(),/등록 채널과 연결되지 않은 후보 3개/);
  const h=harness({props:{section:"channels",initial},query:"state=expired"});
  assert.match(h.text(),/공식 출처별/);
  assert.match(h.text(),/같은 출처/);
  assert.match(h.text(),/69개/);
  assert.match(h.text(),/등록 채널과 연결되지 않은 후보 3개/);
  assert.match(model.makeOperationalChannelCsv(snapshot.channels,snapshot.snapshotAt), /공식 출처 키/);
});

test("an obsolete run filter never implies that every channel was checked",()=>{
  const h=harness({props:{section:"runs"},query:"channel=missing&view=attention"});
  assert.match(h.text(),/등록된 채널을 찾을 수 없습니다/);
  assert.doesNotMatch(h.text(),/판정할 완료 기록이 없습니다|조회 범위에 최근 실행 실패가 없습니다/);
});

test("live exports wait for stable, filtered rows; changed data needs a new explicit click", async () => {
  const changed = structuredClone(fixture);
  changed.channels.find(row => row.name === "YaleCourses").name = "YaleCourses updated";
  changed.snapshotAt = "2026-11-15T12:09:00Z";
  const h = harness({ props: { section: "channels" }, query: "q=Yale",
    response: { json: async () => ({ status: "ready", snapshot: changed }) } });
  await h.click("검색 결과 CSV");
  assert.equal(h.downloads.length, 0);
  assert.match(h.text(), /결과가 바뀌/);
  assert.match(h.text(), /YaleCourses updated/);
  await h.click("검색 결과 CSV");
  assert.equal(h.downloads.length, 1);
  assert.equal(h.calls.length, 2);
  const csv = await h.downloads[0].blob.text();
  assert.match(csv, /YaleCourses updated/);
  assert.match(csv, /2026-11-15T12:09:00Z/);
  assert.doesNotMatch(csv, /MIT|Stanford|X-Openbound-Operator/);
});
test("an export interrupted by a navigation or deadline never downloads late data", async () => {
  for (const change of ["location", "timeout"]) {
    const pending = Promise.withResolvers();
    const h = harness({ props: { section: "channels" }, read: () => pending.promise });
    await h.click("검색 결과 CSV");
    assert.equal(h.downloads.length, 0);
    await h.click("내보내기 확인 중…");
    assert.equal(h.calls.length, 1);
    if (change === "location") h.location.href += "?q=Yale";
    else [...h.timers][0].callback();
    pending.resolve({ ok: true, status: 200, json: async () => ({ status: "ready", snapshot: fixture }) });
    await new Promise(resolve => setImmediate(resolve)); h.render();
    assert.equal(h.downloads.length, 0);
  }
});
test("preview is explicit, never fetches, and exports only the visible filter result", async () => {
  const h = harness({ query: "q=Yale", props: { mode: "preview", section: "channels" } });
  assert.equal(h.button("집계 새로고침"), undefined); assert.match(h.text(), /실시간 조회 아님/);
  await h.click("검색 결과 CSV");
  assert.equal(h.calls.length, 0); assert.equal(h.downloads[0].name, "openbound-registered-channels.csv");
  const csv = await h.downloads[0].blob.text(); assert.match(csv, /YaleCourses/); assert.doesNotMatch(csv, /MIT|Stanford/);
});
