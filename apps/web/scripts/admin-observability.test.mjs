import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";
import { collectionActivity, parseAdminObservabilitySnapshot, filterOperationalChannels, makeOperationalChannelCsv, channelMonitoringLabel, operationPage, summarizeOperationalRunAttention } from "../src/data/admin-observability.ts";

const source = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
const fixture = JSON.parse(source("../src/data/admin-observability-preview.json"));
const ACTOR = "11111111-1111-4111-8111-111111111111";
function load(path, modules, globals = {}) {
  const exports = {};
  vm.runInNewContext(ts.transpileModule(source(path), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX } }).outputText, {
    exports, Response, URL, ...globals,
    require(name) { assert.ok(name in modules, `Unexpected dependency: ${name}`); return modules[name]; },
  });
  return exports;
}
const jsx = (type, props) => ({ type, props });

test("operational snapshot preserves the actual 3 / 11 / 66 / 69 development baseline", () => {
  const value = parseAdminObservabilitySnapshot(fixture);
  assert.ok(value);
  assert.equal(value.channels.length, 3);
  assert.equal(value.courses.length, 11);
  assert.equal(value.counts.connectedLessons, 66);
  assert.equal(value.counts.originalLectureCount, 307);
  assert.equal(value.counts.expiredCandidates, 69);
  assert.equal(value.runs.length, 5);
  assert.equal(value.channels.reduce((sum, row) => sum + row.candidates, 0), 69);
  assert.ok(value.channels.every((row) => row.lastSuccessfulRunAt !== null));
  assert.ok(value.channels.every((row) => row.monitoringEnabled === false));
});
test("invalid numbers, incomplete inventory, duplicate IDs and unsafe URLs fail closed", () => {
  const invalid = [
    (v) => { v.counts.profiles = -1; }, (v) => { v.counts.profiles = "0"; },
    (v) => { v.counts.profiles = null; }, (v) => { delete v.counts.notes; },
    (v) => { v.channels.pop(); }, (v) => { v.channels[1] = v.channels[0]; },
    (v) => { v.channels[0].channelUrl = "javascript:alert(1)"; },
    (v) => { v.channels[0].evidenceUrl = "https://user:password@example.com"; },
    (v) => { v.channels[0].channelUrl = "https://outside.example/channel/123"; },
    (v) => { v.courses[0].slug = "../../admin"; },
    (v) => { v.counts.connectedLessons++; }, (v) => { v.counts.expiredCandidates = 100; },
    (v) => { v.counts.originalLectureCount++; }, (v) => { v.courses[1] = { ...v.courses[1], slug: v.courses[0].slug }; },
    (v) => { v.channels[0].expiredCandidates = 100; },
    (v) => { v.snapshotAt = "yesterday"; }, (v) => { v.channels[0].monitoringEnabled = 1; },
  ];
  for (const mutate of invalid) { const v = structuredClone(fixture); mutate(v); assert.equal(parseAdminObservabilitySnapshot(v), null); }
});
test("matching global totals cannot disguise a channel/source or course assignment mismatch", () => {
  for (const mutate of [
    v => { v.sources[0].linkedCourses--; v.sources[1].linkedCourses++; },
    v => { v.courses[0].sourceKey = "missing-key"; },
    v => { v.channels[0].sourceKey = "other-channel"; },
    v => { v.channels[0].linkedCourses++; },
    v => { v.channels[0].candidates++; },
    v => { v.channels[0].historicalRuns = v.counts.syncRuns + 1; },
    v => { v.channels[0].channelUrl += "?unexpected=opaque"; },
    v => { v.channels[0].name = "   "; },
  ]) {
    const snapshot = structuredClone(fixture);
    mutate(snapshot);
    assert.equal(parseAdminObservabilitySnapshot(snapshot) === null, true, String(mutate));
  }
});
test("only whitelisted aggregate fields leave the parser", () => {
  const v = structuredClone(fixture);
  v.userEmails = ["private@example.com"]; v.channels[0].normalized_payload = { secret: "untrusted" }; v.runs[0].error_code = "private database detail";
  const parsed = JSON.stringify(parseAdminObservabilitySnapshot(v));
  assert.doesNotMatch(parsed, /private@example|normalized_payload|untrusted|database detail/);
});
test("channel search covers names, university, stable ID and independent monitoring states", () => {
  assert.equal(filterOperationalChannels(fixture.channels, "yale", "all")[0].name, "YaleCourses");
  assert.equal(filterOperationalChannels(fixture.channels, fixture.channels[0].channelId, "all").length, 1);
  assert.equal(filterOperationalChannels(fixture.channels, "", "paused").length, 3);
  assert.equal(filterOperationalChannels(fixture.channels, "", "monitoring").length, 0);
  assert.equal(filterOperationalChannels(fixture.channels, "", "expired").length, 3);
  assert.equal(channelMonitoringLabel(fixture.channels[0]), "감시 중지");
  assert.equal(channelMonitoringLabel({ ...fixture.channels[0], authorityState: "held", monitoringEnabled: true }), "승인 확인 필요");
  assert.equal(channelMonitoringLabel({ ...fixture.channels[0], monitoringEnabled: true }), "감시만 활성");
});
test("pagination cannot produce missing pages or negative offsets", () => {
  for (const raw of [null, "", "-1", "NaN", "Infinity", "1.2", "0"]) assert.equal(operationPage(raw, 70), 1);
  assert.equal(operationPage("999999", 70), 3);
  assert.equal(operationPage("2", 70), 2);
  assert.equal(operationPage("9", 0), 1);
});
test("run attention groups comparable completions by channel and scope, not by completion order", () => {
  const [mit, stanford] = fixture.channels;
  const stamp = (minute) => `2026-10-30T17:${String(minute).padStart(2, "0")}:00Z`;
  const attempt = (id, minute, status, details = {}) => ({
    ...fixture.runs[0], id, channelId: mit.channelId, sourceKey: mit.sourceKey,
    scope: "incremental", status, startedAt: stamp(minute), finishedAt: stamp(minute + 1), ...details,
  });
  const snapshot = { ...fixture, runs: [
    attempt(12, 12, "failed"), attempt(7, 7, "failed"), attempt(9, 9, "failed"),
    attempt(8, 8, "succeeded", { finishedAt: stamp(40) }), // Overlapping older attempt.
    attempt(13, 13, "running", { finishedAt: null }), attempt(14, 14, "cancelled"),
    attempt(15, 15, "succeeded", { scope: "full_audit" }),
    attempt(16, 16, "succeeded", { finishedAt: null }),
    attempt(17, 17, "succeeded", { finishedAt: stamp(0) }),
    attempt(18, 18, "succeeded", { sourceKey: stanford.sourceKey }),
    attempt(19, 19, "failed", { channelId: null }),
    attempt(20, 20, "failed", { scope: "unknown" }),
    attempt(21, 21, "succeeded", { finishedAt: "2026-10-30T18:30:00Z" }),
    attempt(22, 22, "succeeded", { channelId: stanford.channelId, sourceKey: stanford.sourceKey }),
  ] };
  const attention = summarizeOperationalRunAttention(snapshot);
  assert.equal(attention.checkedGroups, 3);
  assert.deepEqual(attention.failures.map(({ run, consecutiveFailures }) => [run.id, consecutiveFailures]), [[12, 2]]);
  assert.deepEqual(summarizeOperationalRunAttention(snapshot, stanford.channelId), { checkedGroups: 1, failures: [] });
  snapshot.runs.push(attempt(23, 23, "succeeded"));
  assert.deepEqual(summarizeOperationalRunAttention(snapshot, mit.channelId), { checkedGroups: 2, failures: [] });
  assert.deepEqual(summarizeOperationalRunAttention({ ...snapshot, runs: [attempt(30, 30, "running", { finishedAt: null })] }), { checkedGroups: 0, failures: [] });
});
test("microseconds order overlapping runs before the numeric ID tiebreaker", () => {
  const row = fixture.runs[0];
  const timestamp = (n) => `2026-10-01T00:00:00.00000${n}Z`;
  const s = { ...fixture, snapshotAt: timestamp(5), runs: [
    { ...row, id: 9, startedAt: timestamp(1), finishedAt: timestamp(2), status: "succeeded" },
    { ...row, id: 8, startedAt: timestamp(2), finishedAt: timestamp(3), status: "failed" },
    { ...row, id: 11, startedAt: timestamp(4), finishedAt: timestamp(6), status: "succeeded" },
  ] };
  assert.deepEqual(summarizeOperationalRunAttention(s).failures.map(r => r.run.id), [8]);
  assert.deepEqual(collectionActivity(s, "all").groups.completed.map(r => r.id), [8,9]);
});

test("history windows use KST, retain retries, expose unclassified rows and signal truncation", () => {
  const base = fixture.runs[0];
  const stamp = "2026-10-30T15:00:00.000Z";
  const now = "2026-10-31T13:30:00Z";
  const run = (id, extra = {}) => ({ ...base, id, startedAt: stamp, finishedAt: now, ...extra });
  const runs = [
    run(1, { startedAt: "2026-10-30T14:59:59.999Z" }),
    run(2, { status: "failed", unavailable: 2 }), run(3, { changed: 2 }),
    run(4, { status: "running", finishedAt: null }), run(5, { status: "cancelled" }),
    run(6, { channelId: null }), run(7, { sourceKey: "not-this-source" }),
    run(8, { finishedAt: "2026-11-01T00:00:00Z" }), run(9, { finishedAt: "2026-10-30T12:00:00Z" }),
    run(10, { scope: "legacy" }), run(11, { startedAt: "2026-10-31T20:00:00Z" }),
  ];
  const s = { ...fixture, snapshotAt: now, runs, counts: { ...fixture.counts, syncRuns: 180 } };
  const today = collectionActivity(s, "today");
  assert.equal(today.since, Date.parse(stamp));
  assert.equal(today.partial, false);
  assert.equal(today.succeeded, 1);
  assert.deepEqual(Object.fromEntries(Object.entries(today.groups).map(([k,v]) => [k,v.map(r => r.id)])), {
    completed: [3, 2], failed: [2], changed: [3], held: [3, 2], unavailable: [2], excluded: [4,5,6,7,8,9,10],
  });
  assert.equal(collectionActivity(s, "7d").partial, true);
  assert.equal(collectionActivity(s, "7d").groups.completed.length, 3);
  assert.equal(collectionActivity(s, "30d", fixture.channels[0].channelId).groups.completed.length, 0);
  assert.equal(collectionActivity(s, "all", base.channelId).groups.completed.length, 3);
  assert.equal(collectionActivity({ ...s, runs: runs.slice(1) }, "today").partial, true);
});
test("impossible calendar times, ambiguous zones and invalid channel paths are rejected", () => {
  for (const startedAt of ["2026-02-30T00:00:00Z", "2026-03-01T14:00:00", "2026-10-11T24:00:00Z"]) {
    assert.equal(parseAdminObservabilitySnapshot({ ...fixture, runs: [{ ...fixture.runs[0], startedAt }] }), null);
  }
  assert.equal(parseAdminObservabilitySnapshot({ ...fixture, runs: [{ ...fixture.runs[0], channelId: "../unbound" }] }), null);
});
test("CSV exports only the filtered result and escapes spreadsheet formulas and quotes", () => {
  const csv = makeOperationalChannelCsv(filterOperationalChannels(fixture.channels, "yale", "all"), fixture.snapshotAt);
  assert.match(csv, /YaleCourses/); assert.doesNotMatch(csv, /MIT|Stanford/);
  const escaped = makeOperationalChannelCsv([{ ...fixture.channels[0], name: '=HYPERLINK("bad")', institution: '+1' }], fixture.snapshotAt);
  assert.match(escaped, /'=HYPERLINK\(""bad""\)/); assert.match(escaped, /'\+1/);
  assert.ok(csv.startsWith("\uFEFF"));
});
test("CSV UTC columns honor both offset directions, day rollover, fractional seconds and absent success", () => {
  const selected = fixture.channels.slice(0, 2).map((channel, i) => ({ ...channel,
    lastSuccessfulRunAt: i ? null : "2026-12-13T01:05:00.123456+09:00" }));
  const [,first,second] = makeOperationalChannelCsv(selected, "2026-12-13T23:59:58-02:00").split("\r\n");
  assert.ok(first.endsWith('"2026-12-12T16:05:00.123456Z","2026-12-14T01:59:58Z","'+selected[0].sourceKey+'"'));
  assert.ok(second.endsWith('"","2026-12-14T01:59:58Z","'+selected[1].sourceKey+'"'));
  assert.equal(selected[0].lastSuccessfulRunAt, "2026-12-13T01:05:00.123456+09:00");
});
function backendHarness(options = {}) {
  const calls = [];
  const state = { hasClient: true, data: fixture, error: null, ...options };
  const backend = load("../src/lib/admin/observability-server.ts", {
    "server-only": {}, "@/data/admin-observability": { parseAdminObservabilitySnapshot },
    "@/lib/supabase/server": { async createClient() { calls.push("client"); return state.hasClient ? { async rpc(name, args) { calls.push({ name, args }); if (state.throw) throw new Error("secret provider text"); return { data: state.data, error: state.error }; } } : null; } },
  }, { process: { env: options.env ?? {} } });
  return { ...backend, calls };
}
test("the development label requires an explicitly configured, exact origin", () => {
  const ref = "s".repeat(20);
  const origin = `https://${ref}.supabase.co`;
  const label = (url, projectRef) => backendHarness({ env: {
    NEXT_PUBLIC_SUPABASE_URL: url, OPENBOUND_DEVELOPMENT_PROJECT_REF: projectRef,
  } }).operationalEnvironment();
  assert.equal(label(origin, ref), "개발 DB");
  assert.equal(label(origin + "/", ref), "개발 DB");
  assert.equal(label(origin), "연결 DB");
  assert.equal(label(origin + ".example.org", ref), "연결 DB");
  assert.equal(label("https://example.org/" + origin, ref), "연결 DB");
});
test("backend sends only the trusted actor ID to one uncached read RPC", async () => {
  const h = backendHarness();
  const result = await h.readAdminObservability(ACTOR);
  assert.equal(result.status, "ready");
  assert.deepEqual(JSON.parse(JSON.stringify(h.calls)), ["client", { name: "read_admin_operational_overview", args: { actor_id: ACTOR } }]);
  const invalid = backendHarness(); assert.equal((await invalid.readAdminObservability("preview-user")).code, "forbidden"); assert.equal(invalid.calls.length, 0);
});
test("setup, database denial, capacity and malformed data do not become zero counts", async () => {
  for (const [options, code] of [
    [{ hasClient: false }, "setup_required"], [{ error: { code: "42501" } }, "forbidden"],
    [{ error: { code: "PGRST202" } }, "setup_required"], [{ error: { message: "capacity_limit" } }, "capacity_limit"],
    [{ data: {} }, "storage_unavailable"], [{ throw: true }, "storage_unavailable"],
  ]) { const result = await backendHarness(options).readAdminObservability(ACTOR); assert.equal(result.code, code); assert.equal(result.snapshot, undefined); assert.doesNotMatch(JSON.stringify(result), /secret/); }
});
test("API authorizes before reading and returns private no-store responses", async () => {
  for (const [status, expected] of [["signed-out", 401], ["forbidden", 403], ["unavailable", 503], ["authorized", 200]]) {
    let reads = 0;
    const route = load("../src/app/api/admin/observability/route.ts", {
      "@/lib/auth/admin-access": { getAdminAccess: async () => ({ status, user: { id: ACTOR } }) },
      "@/lib/admin/observability-server": { readAdminObservability: async (id) => { reads++; assert.equal(id, ACTOR); return { status: "ready", snapshot: fixture }; } },
    });
    const response = await route.GET(new Request("https://example.com/api/admin/observability?actor_id=attacker", {
      headers: { "X-Openbound-Operator": ACTOR },
    }));
    assert.equal(response.status, expected); assert.equal(reads, status === "authorized" ? 1 : 0);
    assert.equal(response.headers.get("Cache-Control"), "private, no-store, max-age=0"); assert.equal(response.headers.get("Vary"), "Cookie");
  }
});
test("the actor header is a consistency guard, never authorization or an actor selector", async () => {
  let reads = 0;
  const route = load("../src/app/api/admin/observability/route.ts", {
    "@/lib/auth/admin-access": { getAdminAccess: async () => ({ status: "authorized", user: { id: ACTOR } }) },
    "@/lib/admin/observability-server": { readAdminObservability: async () => { reads++; return { status: "ready", snapshot: fixture }; } },
  });
  for (const headers of [{}, { "X-Openbound-Operator": "22222222-2222-4222-8222-222222222222" }]) {
    const response = await route.GET(new Request("https://example.com/api/admin/observability", { headers }));
    assert.equal(response.status, 403);
    assert.equal(reads, 0);
    assert.deepEqual(await response.json(), { code: "forbidden" });
    assert.ok(response.headers.get("Cache-Control").includes("no-store"));
  }
});
test("every real reporting page uses the shared fresh-auth server boundary", async () => {
  const Screen = () => null, Dashboard = () => null;
  for (const status of ["signed-out", "forbidden", "unavailable", "authorized"]) {
    let reads = 0;
    const page = load("../src/components/admin/admin-observability-page.tsx", {
      "server-only": {}, "react/jsx-runtime": { jsx, jsxs: jsx },
      "./admin-access-screen": { AdminAccessScreen: Screen }, "./admin-observability-dashboard": { AdminObservabilityDashboard: Dashboard },
      "@/lib/auth/admin-access": { getAdminAccess: async () => ({ status, configured: true, user: { id: ACTOR } }) },
      "@/lib/admin/observability-server": { readAdminObservability: async () => { reads++; return { status: "ready", snapshot: fixture }; }, operationalEnvironment: () => "개발 DB" },
      "@/lib/admin/preview-policy": { isAdminPreviewEnabled: () => false },
    });
    const tree = await page.AdminObservabilityPage({ section: "channels" });
    assert.equal(tree.props.operatorId, status === "authorized" ? ACTOR : undefined);
    assert.equal(tree.type, status === "authorized" ? Dashboard : Screen); assert.equal(reads, status === "authorized" ? 1 : 0);
  }
});
test("both new preview routes deny production before importing the snapshot or reading params", async () => {
  for (const path of ["../src/app/admin/preview/page.tsx", "../src/app/admin/preview/[...workspace]/page.tsx"]) {
    const signal = new Error("not found");
    const page = load(path, { "react/jsx-runtime": { jsx, jsxs: jsx }, "next/navigation": { notFound() { throw signal; } },
      "@/lib/admin/preview-policy": { isAdminPreviewEnabled: () => false },
      "@/components/admin/admin-observability-dashboard": {}, "@/data/admin-observability": {},
    });
    await assert.rejects(page.default({ params: { then() { assert.fail("production params read"); } } }), (error) => error === signal);
  }
});
test("initial migration keeps raw ingestion and learner data private", () => {
  const sql = source("../../../supabase/migrations/20261030181431_admin_operational_observability.sql");
  assert.match(sql, /public\.read_admin_operational_overview\(actor_id uuid\)[\s\S]*?security invoker/);
  assert.match(sql, /revoke all on function private\.admin_operational_snapshot\(\) from public, anon, authenticated, service_role/);
  assert.match(sql, /raw_app_meta_data->>'openbound_role' = 'admin'/);
  assert.match(sql, /account_status = 'active'/);
  assert.match(sql, /grant execute on function public\.read_admin_operational_overview\(uuid\) to service_role/);
  assert.doesNotMatch(sql, /grant execute[^;]+to (anon|authenticated)/i);
  assert.doesNotMatch(sql, /\b(insert into|update public|update private|delete from)\b/i);
  assert.doesNotMatch(sql, /actor\.email|normalized_payload|source_description|raw_user_meta_data/);
  assert.match(sql, /max\(finished_at\) filter \(where status = 'succeeded'\)/);
});
test("session binding migration authorizes only the same currently active administrator without a service key", () => {
  const sql = source("../../../supabase/migrations/20261031065527_bind_admin_observability_to_authenticated_operator.sql");
  assert.match(sql, /requested_actor is distinct from auth\.uid\(\)/);
  assert.match(sql, /actor\.raw_app_meta_data->>'openbound_role' = 'admin'/);
  assert.match(sql, /profile\.account_status = 'active'/);
  assert.match(sql, /not coalesce\(actor\.is_anonymous, false\)/);
  assert.match(sql, /grant execute on function public\.read_admin_operational_overview\(uuid\) to authenticated/);
  assert.match(sql, /revoke all on function public\.read_admin_operational_overview\(uuid\) from public, anon, authenticated, service_role/);
  assert.match(sql, /revoke all on function private\.admin_operational_snapshot\(\) from public, anon, authenticated, service_role/);
  assert.doesNotMatch(sql, /grant.*on.*table|raw_user_meta_data|actor\.email/);
  const server = source("../src/lib/admin/observability-server.ts");
  assert.match(server, /@\/lib\/supabase\/server/); assert.doesNotMatch(server, /createAdminClient|SERVICE_ROLE|SUPABASE_SECRET_KEY/);
});
test("shared navigation asks before losing edits and blocks departure during a write", () => {
  const icons = Object.fromEntries(["ChartBar", "SquaresFour", "YoutubeLogo", "ArrowsClockwise", "Books", "ArrowUpRight"].map((name) => [name, () => null]));
  const Link = () => null; let confirmed = false, prompts = 0;
  const frame = load("../src/components/admin/admin-frame.tsx", { "react/jsx-runtime": { jsx, jsxs: jsx }, "next/link": { __esModule: true, default: Link }, "@phosphor-icons/react/dist/ssr": icons }, {
    window: { confirm: () => { prompts++; return confirmed; } },
  });
  function links(tree) { if (Array.isArray(tree)) return tree.flatMap(links); if (!tree || typeof tree !== "object") return []; return [...(tree.type === Link ? [tree] : []), ...links(tree.props?.children)]; }
  for (const [hasUnsavedChanges, navigationBusy, confirmation, expected] of [[true, false, false, true], [true, false, true, false], [false, true, true, true], [false, false, false, false]]) {
    confirmed = confirmation;
    const tree = frame.AdminFrame({ mode: "preview", section: "content", children: null, hasUnsavedChanges, navigationBusy });
    for (const link of links(tree)) { let prevented = false; link.props.onClick({ button: 0, preventDefault() { prevented = true; } }); assert.equal(prevented, expected, link.props.href); }
  }
  assert.ok(prompts > 0);
});
