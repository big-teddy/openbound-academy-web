// Optional release check: node scripts/check-admin-approval-postgres.mjs
// PostgreSQL 17 + pgTAP must already exist locally. Deliberately accepts no
// database target, credentials, seed or network listener. This is not db reset.
import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { mkdtempSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { join } from "node:path";

assert.equal(process.argv.length, 2, "No arguments or database URLs accepted");
assert.notEqual(process.platform, "win32", "This isolated test needs Unix sockets");
const env = { PATH: process.env.PATH, LC_ALL: "C", PGCLIENTENCODING: "UTF8", PGCONNECT_TIMEOUT: "3" };
const options = { env, encoding: "utf8", timeout: 45_000, maxBuffer: 4 * 1024 * 1024 };
const bin = execFileSync("pg_config", ["--bindir"], options).trim();
const run = (name, args, input) => execFileSync(join(bin, name), args, { ...options, input });
assert.match(run("postgres", ["--version"]), /PostgreSQL\) 17\./);

// Explicit dependencies only. The baseline already defines the split policies.
// Do not load the three historical publication waves or any candidate courses.
// This verifies the workflow, NOT a replay of production migration history.
const migrations = [
  "20260806153548_product_schema_baseline.sql",
  "20260806162210_performance_index_baseline.sql",
  "20260806162653_enable_pgtap.sql",
  "20260810060604_add_profile_theme_preference.sql",
  "20260810162938_youtube_source_observations.sql",
  "20260810164411_atomic_source_collection_snapshots.sql",
  "20260810182855_harden_private_account_request_rls.sql",
  "20260810183244_index_source_sync_foreign_keys.sql",
  "20260810183707_source_connectors_and_persistence_rpc.sql",
  "20260810184234_index_source_connector_foreign_keys.sql",
  "20260813122429_atomic_learner_progress_rpc.sql",
  "20260822093949_harden_future_data_api_defaults.sql",
  "20260822104449_close_remaining_default_acl_privileges.sql",
  "20260822140500_harden_public_catalog_publication_rls.sql",
  "20260822150000_align_learner_rpc_publication_ancestry.sql",
  "20260824053153_catalog_change_events.sql",
  "20260824053756_index_catalog_change_event_foreign_keys.sql",
  "20260827190627_publish_reviewed_catalog_changes.sql",
  "20260828090000_authorize_catalog_reviewers.sql",
  "20260828103000_enforce_source_candidate_target_authority.sql",
  "20260901151702_harden_account_lifecycle_requests.sql",
  "20261027112809_admin_catalog_metadata_workflow.sql",
  "20261030181431_admin_operational_observability.sql",
  "20261031065527_bind_admin_observability_to_authenticated_operator.sql",
  "20261102103720_add_note_create_request_idempotency.sql",
  "20261102110744_add_versioned_course_activity.sql",
  "20261102113237_return_activity_conflicts_as_http_409.sql",
  "20261213061100_bind_catalog_approval_to_review_source.sql",
];
const setup = `
create role anon nologin;
create role authenticated nologin;
create role service_role nologin bypassrls;
set search_path = public, extensions;
create schema extensions;
create schema auth;
grant usage on schema extensions, auth to authenticated, anon, service_role;
create table auth.users (
  id uuid primary key, email text, raw_app_meta_data jsonb,
  is_anonymous boolean default false, deleted_at timestamptz, banned_until timestamptz
);
create function auth.uid() returns uuid language sql stable as $$
  select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid
$$;
`;
const read = (path) => readFileSync(new URL("../supabase/" + path, import.meta.url), "utf8");
const guard = read("migrations/" + migrations.at(-1));
const chain = migrations.slice(0,-1).map((name) => read("migrations/" + name)).join("\n");
const suite = read("tests/database/catalog_approval_source.test.sql");
const readiness = readFileSync(new URL("./check-admin-approval-readiness.sql", import.meta.url), "utf8");
const inspect = (dbQuery) => dbQuery("begin read only;\n" + readiness + "\nrollback;").trim().split("|")[0];
const root = realpathSync("/tmp");
const work = mkdtempSync(join(root, "openbound-approval-"));
const data = join(work, "data");
const pg = (args) => run("pg_ctl", ["-D", data, "-w", "-t", "25", ...args]);
const connectionArgs = (db) => [
  "-X", "-h", work, "-p", "57931", "-d", db, "-U", "postgres",
  "--no-password", "-qAt", "-v", "ON_ERROR_STOP=1",
];
const query = (input) => run("psql", connectionArgs("postgres"), "set client_min_messages=warning;\n" + input);
let started = false;
try {
  run("initdb", ["-D", data, "-U", "postgres", "--encoding=UTF8", "--no-locale",
    "--auth-local=trust", "--auth-host=reject"]);
  pg(["-l", join(work, "local.log"), "-o", "-c listen_addresses= -p 57931 -k " + work, "start"]);
  started = true;
  assert.equal(query("select current_setting('data_directory'), current_setting('listen_addresses');").trim(), data + "|");
  query("begin;\n" + setup + chain + "\ncommit;");
  assert.equal(inspect(query), "legacy_review_only");
  const partial = query("begin; alter table private.catalog_metadata_audit add column source_digest text;\n" +
    readiness + "\nrollback;");
  assert.match(partial, /^blocked\|/);
  const drift = guard.replace("chosen_edition bigint;", "chosen_edition bigint; -- unreviewed body");
  assert.notEqual(drift, guard);
  assert.match(query("begin;\n" + drift + "\n" + readiness + "\nrollback;"), /^blocked\|/);
  assert.equal(inspect(query), "legacy_review_only");
  query("create database approval_upgrade template postgres;");
  query("begin;\n" + guard + "\ncommit;");
  assert.equal(inspect(query), "guard_ready");
  console.log("PASS read-only approval preflight; legacy / partial / unexpected body / guarded");
  const inventory = "select (select count(*) from public.learning_objects), (select count(*) from auth.users), " +
    "(select count(*) from private.catalog_metadata_audit), (select count(*) from public.catalog_presentations);";
  assert.equal(query(inventory).trim(), "0|0|0|0");
  const report = query(suite);
  process.stdout.write(report);
  const planned = Number(report.match(/^1\.\.(\d+)$/m)?.[1]);
  assert.ok(planned > 0 && !/^(?:not ok|Bail out!|# Looks like)/mi.test(report));
  assert.equal(report.match(/^ok \d+ - /gm)?.length, planned, "incomplete pgTAP run");
  assert.equal(query(inventory).trim(), "0|0|0|0", "rollback left test state");
  console.log("PASS fresh schema; synthetic pgTAP data rolled back");
  await checkUpgradeAndRaces();
} finally {
  if (started) {
    pg(["-m", "fast", "stop"]);
    // Only dispose of the private directory created by this process after a clean stop.
    assert.equal(realpathSync(work), work);
    assert.ok(work.startsWith(join(root, "openbound-approval-")));
    rmSync(work, { recursive: true });
  }
}

// Work only on the extra, socket-local copy, never the schema test's DB.
// Exercise an upgrade over a real pre-guard approval, then two backends
// contending for the same source. Every projection is inside a rollback.
async function checkUpgradeAndRaces() {
  const args = connectionArgs("approval_upgrade");
  const runSQL = (sql) => run("psql", args, sql).trim();
  const fixtures = suite.split("-- BEGIN disposable approval fixture");
  assert.equal(fixtures.length, 2);
  const pieces = fixtures[1].split("-- END disposable approval fixture");
  assert.equal(pieces.length, 2);
  const actorId = "7a000000-0000-4000-8000-000000000001";
  const readQueue = () => JSON.parse(runSQL(
    `set role service_role; select public.read_admin_catalog_metadata('${actorId}');`));
  const baselineMetadata = {
    koreanTitle: "강의", subject: "물리학", academicStage: "undergraduate", normalizedLevel: "introductory",
    catalogFormat: "course", lectureSeriesContext: "academic-course",
  };
  const save = { metadata: { ...baselineMetadata, koreanTitle: "검수본" }, reason: "번역 검수" };
  const approve = { checks: { source: true, title: true, classification: true }, note: "원본 확인" };
  const command = (action, draft, fields = {}) => ({
    action, actorId, requestId: randomUUID(), learningObjectId: 9900001, courseId: "review-demo",
    canonicalTitleAtReview: "Demo Title", expectedPublishedRevision: 0, expectedVersion: draft?.version ?? 0,
    draftId: draft?.id, baselineMetadata, ...fields,
  });
  const invoke = (payload) =>
    "select public.command_admin_catalog_metadata('" + JSON.stringify(payload).replaceAll("'", "''") + "'::jsonb);";
  const edit = (payload) => {
    assert.notEqual(payload.action, "publish");
    return JSON.parse(runSQL("set role service_role;" + invoke(payload))).drafts[0];
  };
  runSQL("begin;" + pieces[0] + "commit;");
  const draft = edit(command("save", null, save));
  const pending = edit(command("submit", draft));
  const old = edit(command("approve", pending, approve));
  assert.equal(old.state, "approved");
  assert.equal(readQueue().approvalGuardVersion, undefined);
  assert.equal(inspect(runSQL), "legacy_review_only");
  runSQL("begin;" + guard + "commit;");
  assert.equal(inspect(runSQL), "guard_ready");
  const upgraded = readQueue();
  assert.equal(upgraded.approvalGuardVersion, 1);
  assert.deepEqual(upgraded.drafts[0], { ...old, approvalSourceVersion: null });
  const evidence = {
    approvalGuardVersion: 1,
    sourceDigest: runSQL("select private.lock_catalog_review_source(9900001);"),
    sourceVersion: "b".repeat(64),
  };
  const deny = (payload) => {
    const attempt = spawnSync(join(bin, "psql"), args, {
      ...options, input: "begin; set local role service_role;" + invoke(payload) + "rollback;",
    });
    assert.equal(attempt.status, 3, attempt.stderr);
    assert.match(attempt.stderr, /ERROR:\s+source_changed\b/);
  };
  deny(command("publish", old));
  deny(command("publish", old, evidence));
  assert.deepEqual(readQueue(), upgraded);
  const revised = edit(command("request_changes", old, { note: "원본 재확인" }));
  const next = edit(command("save", revised, { ...save, reason: "번역 재확인" }));
  const updated = edit(command("approve", edit(command("submit", next)), { ...approve, ...evidence }));
  assert.equal(updated.version, 7);
  assert.equal(updated.approvalSourceVersion, evidence.sourceVersion);
  const publication = () => "set local role service_role;" + invoke(command("publish", updated, evidence));
  const snapshot = readQueue();
  console.log("PASS upgrade: history retained, old and newly opened clients blocked until reapproval");

  // A timer alone does not prove contention. Release the first transaction
  // only after the second PID is actually waiting for that transaction.
  const live = new Set();
  function connect(label) {
    const client = spawn(join(bin, "psql"), args, {
      env: { ...env, PGAPPNAME: label }, timeout: 20_000,
    });
    let output = "", error = "";
    client.stdout.on("data", (data) => { output += data; });
    client.stderr.on("data", (data) => { error += data; });
    client.stdin.on("error", (err) => { error += err.message; });
    const result = new Promise((resolve, reject) => {
      client.once("error", reject);
      client.once("close", (code) => {
        live.delete(client);
        resolve({ code, output: output.trim(), error });
      });
    });
    live.add(client);
    client.stdin.write("set statement_timeout = '12s'; set idle_in_transaction_session_timeout = '15s'; begin;\n");
    return { client, result };
  }
  async function until(condition) {
    const deadline = Date.now() + 6000;
    while (Date.now() < deadline) {
      if (runSQL("select exists(" + condition + ");") === "t") return;
      await delay(20);
    }
    assert.fail("PostgreSQL did not reach the expected lock barrier: " + condition);
  }
  async function contend(firstSQL, secondSQL, endFirst, expectedError) {
    const first = connect("holder");
    first.client.stdin.write(firstSQL + "\n");
    await until("select from pg_stat_activity where application_name='holder' and state='idle in transaction'");
    const second = connect("waiter");
    second.client.stdin.end(secondSQL + "rollback;\n");
    await until("select from pg_stat_activity a, pg_stat_activity b where a.application_name='waiter' " +
      "and b.application_name='holder' and b.pid=any(pg_blocking_pids(a.pid))");
    first.client.stdin.end(endFirst + ";\n");
    const [holder, waiter] = await Promise.all([first.result, second.result]);
    assert.equal(holder.code, 0, holder.error);
    assert.equal(waiter.code, expectedError ? 3 : 0, waiter.error);
    if (expectedError) assert.match(waiter.error, expectedError);
    return waiter.output;
  }
  const change = "update public.lectures set duration_seconds=75 where id=9900001;";
  try {
    const unchanged = await contend(change, publication(), "rollback");
    assert.equal(JSON.parse(unchanged).drafts[0].state, "published");
    await contend(change, publication(), "commit", /ERROR:\s+source_changed\b/);
    runSQL("update public.lectures set duration_seconds=null where id=9900001;");
    runSQL("insert into public.lectures(course_edition_id,slug,lecture_number,source_label,title,source_url,status)" +
      " values (9900001,'three',3,'3','추가 회차','https://example.invalid/three','published');");
    const append = "insert into public.revision_lectures(course_revision_id,lecture_id,position,required)" +
      " select 9900001,id,3,true from public.lectures where course_edition_id=9900001 and slug='three';";
    await contend(publication(), append, "rollback");
    await contend(append, publication(), "commit", /ERROR:\s+source_changed\b/);
    assert.deepEqual(readQueue(), snapshot);
    const withdraw = "set local role service_role;" + invoke(command("request_changes", updated, { note: "회차 추가" }));
    await contend(withdraw, publication(), "commit", /ERROR:\s+version_conflict\b/);
    assert.equal(readQueue().drafts[0].state, "changes_requested");
    assert.equal(runSQL("select count(*) from public.catalog_presentations;"), "0");
    assert.equal(runSQL("select count(*) from private.catalog_metadata_audit where action='publish';"), "0");
    console.log("PASS five actual DB lock waits: rollback, edit, projection, membership, withdrawal; zero public writes retained");
  } finally {
    for (const client of live) client.kill();
  }
}
