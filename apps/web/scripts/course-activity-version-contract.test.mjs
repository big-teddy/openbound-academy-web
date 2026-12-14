import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const sql = readFileSync(new URL("../../../supabase/migrations/20261102110744_add_versioned_course_activity.sql", import.meta.url), "utf8");
const prior = readFileSync(new URL("../../../supabase/migrations/20260822150000_align_learner_rpc_publication_ancestry.sql", import.meta.url), "utf8");
function routine(source, name) {
  const start = source.indexOf(`create or replace function public.${name}(`);
  assert.ok(start >= 0);
  return source.slice(start, source.indexOf("$$;", start) + 3);
}
const activity = routine(sql, "record_course_activity");
const completion = routine(sql, "set_lecture_completion");

test("activity version is a positive non-null column with a constant default, not a content backfill", () => {
  assert.match(sql, /alter table public\.course_enrollments\s+add column activity_version bigint not null default 1\s+constraint \w+ check \(activity_version > 0\)/);
  const ddl = sql.slice(0, sql.indexOf("create or replace function"));
  assert.doesNotMatch(ddl, /\b(update|delete|insert|truncate)\s+(into\s+|from\s+)?public\./i);
});

test("the new six-argument overload requires an explicit expected version and returns the committed version", () => {
  assert.match(activity, /requested_lecture_id bigint,\s+expected_activity_version bigint\s*\)\s*returns bigint/);
  assert.doesNotMatch(activity, /expected_activity_version bigint\s+default/);
  assert.match(activity, /return next_activity_version;/);
});

test("authorization and full published ancestry precede locking and every mutation", () => {
  assert.match(activity, /security definer\s+set search_path = ''/);
  for (const predicate of ["account_is_active", "catalog_scope_is_published", "catalog_revision_lecture_is_published"]) assert.ok(activity.includes(predicate));
  assert.match(activity, /requested_user_id is distinct from current_user_id/);
  assert.ok(activity.indexOf("authentication_required") < activity.indexOf("pg_advisory_xact_lock"));
  assert.ok(activity.indexOf("invalid_learning_binding") < activity.indexOf("pg_advisory_xact_lock"));
  assert.match(activity, /current_user_id::text \|\| ':' \|\| requested_course_edition_id::text/);
  assert.match(activity, /where user_id = current_user_id\s+and course_edition_id = requested_course_edition_id\s+for update;/);
});

test("lost acknowledgements require the same revision and lecture, and never bump version or activity time", () => {
  const start = activity.indexOf("if current_enrollment.course_revision_id");
  const branch = activity.slice(start, activity.indexOf("    else", start));
  assert.match(branch, /course_revision_id is not distinct from requested_course_revision_id/);
  assert.match(branch, /last_lecture_id is not distinct from requested_lecture_id/);
  assert.match(branch, /next_activity_version := current_enrollment.activity_version;/);
  assert.doesNotMatch(branch, /update public|last_activity_at\s*=|activity_version\s*\+\s*1/);
  assert.ok(start < activity.indexOf("if expected_activity_version is distinct"));
});

test("a different anchor is conditional on its exact version, including a NULL base only for insert", () => {
  assert.match(activity, /if expected_activity_version is distinct from current_enrollment.activity_version then\s+raise exception using errcode = '40001', message = 'learning_activity_conflict';/);
  assert.match(activity, /else\s+if expected_activity_version is not null then\s+raise exception using errcode = '40001', message = 'learning_activity_conflict';/);
  assert.match(activity, /activity_version = enrollment.activity_version \+ 1/);
  assert.match(activity, /'active', null, requested_lecture_id, now\(\), 1/);
});

test("navigation preserves same-revision completion status and resets it only across revisions", () => {
  assert.match(activity, /status = case\s+when enrollment.course_revision_id is distinct from requested_course_revision_id\s+then 'active'\s+else enrollment.status/);
  assert.match(activity, /completed_at = case\s+when enrollment.course_revision_id is distinct from requested_course_revision_id\s+then null\s+else enrollment.completed_at/);
  assert.match(activity, /delete from public.saved_learning_objects\s+where user_id = current_user_id\s+and learning_object_id = requested_learning_object_id;/);
});

test("completion is exactly the prior authorized CAS implementation except preserving the existing navigation anchor", () => {
  const original = routine(prior, "set_lecture_completion");
  assert.equal(completion, original.replace("last_lecture_id = excluded.last_lecture_id", "last_lecture_id = enrollment.last_lecture_id"));
  assert.doesNotMatch(completion, /activity_version\s*=/);
});

test("old unversioned calls cannot bypass CAS and only authenticated may invoke the new overload", () => {
  assert.match(sql, /revoke all on function public\.record_course_activity\(uuid, bigint, bigint, bigint, bigint\)\s+from public, anon, authenticated;/);
  assert.match(sql, /revoke all on function public\.record_course_activity\(uuid, bigint, bigint, bigint, bigint, bigint\)\s+from public, anon;/);
  assert.match(sql, /grant execute on function public\.record_course_activity\(uuid, bigint, bigint, bigint, bigint, bigint\)\s+to authenticated;/);
  assert.doesNotMatch(sql, /grant execute on function public\.record_course_activity\(uuid, bigint, bigint, bigint, bigint\)\s+to authenticated;/);
  assert.doesNotMatch(sql, /disable row level security|alter policy|alter role|grant .* to anon/i);
});

test("completion privileges remain the existing authenticated-only contract", () => {
  assert.match(sql, /revoke all on function public\.set_lecture_completion\(uuid, bigint, bigint, bigint, bigint, text, boolean, bigint\)\s+from public, anon;/);
  assert.match(sql, /grant execute on function public\.set_lecture_completion\(uuid, bigint, bigint, bigint, bigint, text, boolean, bigint\)\s+to authenticated;/);
});
