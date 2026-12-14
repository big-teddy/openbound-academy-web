import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const sql = [
  "20261027112809_admin_catalog_metadata_workflow.sql",
  "20261213061100_bind_catalog_approval_to_review_source.sql",
].map((name) => readFileSync(new URL(`../../../supabase/migrations/${name}`, import.meta.url), "utf8")).join("\n");
const functionBody = (name) => {
  const escaped = name.replaceAll(".", "\\.");
  // Test the effective definition, not the one replaced in the first migration.
  const pattern = new RegExp(`create (?:or replace )?function ${escaped}\\([\\s\\S]*?as \\$\\$([\\s\\S]*?)\\$\\$;`, "ig");
  const match = [...sql.matchAll(pattern)].at(-1);
  assert.ok(match, `${name} must exist`);
  return match[0];
};

test("new public presentation projection contains no operator identity or private review text", () => {
  const definition = sql.match(/create table public\.catalog_presentations \(([\s\S]*?)\n\);/)[1];
  for (const column of ["learning_object_id", "canonical_title_at_review", "korean_title", "primary_subject_id", "academic_stage", "normalized_level", "catalog_format", "lecture_series_context", "revision", "published_at"]) assert.match(definition, new RegExp(`\\b${column}\\b`));
  for (const privateField of ["editor_id", "reviewer_id", "actor_id", "reason", "review_note"]) assert.doesNotMatch(definition, new RegExp(`\\b${privateField}\\b`));
  assert.match(sql, /grant select on table public\.catalog_presentations to anon, authenticated;/);
  assert.match(sql, /private\.catalog_object_is_published\(learning_object_id\)/);
  assert.match(sql, /object\.canonical_title = catalog_presentations\.canonical_title_at_review/);
  assert.match(sql, /subject\.status = 'published'/);
});

test("all operational tables force RLS with no direct browser or service-role writes", () => {
  for (const name of ["private.catalog_metadata_drafts", "private.catalog_metadata_audit", "private.catalog_metadata_requests", "public.catalog_presentations"]) {
    assert.ok(sql.includes(`alter table ${name} enable row level security;`));
    assert.ok(sql.includes(`alter table ${name} force row level security;`));
    assert.ok(sql.includes(`revoke all on table ${name} from public, anon, authenticated, service_role;`));
  }
  assert.doesNotMatch(sql, /grant (?:all|insert|update|delete)[^;]*on (?:table )?(?:private\.catalog_metadata_|public\.catalog_presentations)/i);
});

test("public wrappers are non-elevating and private definers have empty search paths", () => {
  for (const [name, signature] of [["read_admin_catalog_metadata", "uuid"], ["command_admin_catalog_metadata", "jsonb"]]) {
    const wrapper = functionBody(`public.${name}`);
    assert.match(wrapper, /security invoker set search_path = ''/);
    assert.doesNotMatch(wrapper, /security definer/);
    assert.ok(sql.includes(`revoke all on function public.${name}(${signature}) from public, anon, authenticated, service_role;`));
    assert.ok(sql.includes(`grant execute on function public.${name}(${signature}) to service_role;`));
    const core = functionBody(`private.${name}_core`);
    assert.match(core, /security definer set search_path = ''/);
  }
});

test("live Auth role, ban status, active profile and active reviewer are transaction checked", () => {
  const role = functionBody("private.catalog_metadata_actor_role");
  assert.match(role, /from auth\.users actor/);
  assert.match(role, /actor\.raw_app_meta_data->>'openbound_role' = 'admin'/);
  assert.match(role, /actor\.deleted_at is null/);
  assert.match(role, /not coalesce\(actor\.is_anonymous, false\)/);
  assert.match(role, /actor\.banned_until <= now\(\)/);
  assert.match(role, /profile\.account_status = 'active'/);
  assert.match(role, /reviewer\.status = 'active'/);
  assert.match(role, /for share of actor, profile, reviewer/);
  assert.doesNotMatch(role, /raw_user_meta_data|email\s*=/);
});

test("optimistic revisions, canonical identity and explicit review checks protect publication", () => {
  const core = functionBody("private.command_admin_catalog_metadata_core");
  assert.match(core, /role_value <> 'lead_curator'/);
  assert.match(core, /current_revision <> expected_revision/);
  assert.match(core, /coalesce\(draft\.version, 0\) <> expected_version/);
  assert.match(core, /draft\.base_revision <> current_revision/);
  assert.match(core, /canonical_title_value <> request_payload->>'canonicalTitleAtReview'/);
  assert.match(core, /action_value = 'publish' and draft\.state <> 'approved'/);
  assert.match(core, /'checks' is distinct from '\{"source":true,"title":true,"classification":true\}'::jsonb/);
  assert.match(core, /char_length\(btrim\(draft\.review_note\)\) = 0/);
  assert.match(core, /draft\.editor_id = actor_id_value/);
  assert.match(sql, /self_review boolean not null default false/);
});

test("idempotency is actor-bound, full-payload compared and atomic with audit", () => {
  const core = functionBody("private.command_admin_catalog_metadata_core");
  assert.match(sql, /primary key \(actor_id, request_id\)/);
  assert.match(core, /pg_advisory_xact_lock/);
  assert.match(core, /receipt\.command_payload <> normalized_command/);
  assert.match(core, /message = 'request_conflict'/);
  assert.match(core, /insert into private\.catalog_metadata_audit/);
  assert.match(core, /insert into private\.catalog_metadata_requests/);
  assert.match(sql, /unique \(draft_id, version\)/);
  assert.match(sql, /where state <> 'published'/);
  assert.doesNotMatch(core, /\bcommit\b|\brollback\b/i);
});

test("every audit version retains immutable action-before and action-after metadata", () => {
  const definition = sql.match(/create table private\.catalog_metadata_audit \(([\s\S]*?)\n\);/)[1];
  assert.match(definition, /before_metadata jsonb not null check \(private\.catalog_metadata_is_valid\(before_metadata\)\)/);
  assert.match(definition, /after_metadata jsonb not null check \(private\.catalog_metadata_is_valid\(after_metadata\)\)/);
  const core = functionBody("private.command_admin_catalog_metadata_core");
  assert.match(core, /before_action_metadata := draft\.after_metadata/);
  assert.match(core, /before_action_metadata := baseline_value/);
  assert.match(core, /note_value, before_action_metadata, draft\.after_metadata/);
  assert.match(core, /note_value := case when action_value = 'save' then request_payload->>'reason'/);
  const snapshot = functionBody("private.catalog_metadata_snapshot");
  assert.match(snapshot, /'before', event\.before_metadata, 'after', event\.after_metadata/);
  assert.doesNotMatch(core, /update private\.catalog_metadata_audit|delete from private\.catalog_metadata_audit/);
});

test("source renames can rebase only by an explicit current-title save and must be reviewed anew", () => {
  const core = functionBody("private.command_admin_catalog_metadata_core");
  assert.match(core, /canonical_title_value <> request_payload->>'canonicalTitleAtReview'/);
  assert.match(core, /current_revision <> expected_revision/);
  assert.match(core, /draft\.base_revision <> current_revision/);
  assert.match(core, /if source_changed and action_value <> 'save' then[\s\S]*?message = 'source_changed'/);
  assert.match(core, /draft\.state = 'published'/);
  assert.match(core, /if draft\.id is null or source_changed then/);
  assert.match(core, /presentation\.canonical_title_at_review = canonical_title_value then[\s\S]*?baseline_value := request_payload->'baselineMetadata'/);
  assert.match(core, /before_metadata = case when source_changed then baseline_value else before_metadata end/);
  assert.match(core, /canonical_title_at_review = canonical_title_value,[\s\S]*?base_revision = current_revision/);
  assert.match(core, /state = 'draft', version = version \+ 1[\s\S]*?reviewer_id = null, review_note = '', approved_checks = null/);
  assert.match(core, /before_action_metadata := draft\.after_metadata/);
  assert.match(core, /if not source_changed and baseline_value = metadata_value/);
});

test("a lead reviewer can withdraw an approval without enabling direct approved edits", () => {
  const core = functionBody("private.command_admin_catalog_metadata_core");
  assert.match(core, /action_value in \('approve', 'request_changes', 'publish'\) and role_value <> 'lead_curator'/);
  assert.match(core, /action_value = 'request_changes' and draft\.state not in \('in_review', 'approved'\)/);
  assert.match(core, /action_value = 'approve' and draft\.state <> 'in_review'/);
  assert.match(core, /action_value in \('approve', 'request_changes'\) and char_length/);
  assert.match(core, /when 'request_changes' then 'changes_requested'/);
  assert.match(core, /when action_value = 'request_changes' then null else approved_checks end/);
  assert.match(core, /draft\.state not in \('draft', 'changes_requested'\) and not source_changed/);
});

test("the 501st new publication is rejected before any writes while updates remain allowed", () => {
  const core = functionBody("private.command_admin_catalog_metadata_core");
  const guard = core.indexOf("if presentation.learning_object_id is null then", core.indexOf("if action_value = 'publish' then"));
  const capacityLock = core.indexOf("hashtextextended('catalog-metadata-capacity', 0)", guard);
  const count = core.indexOf("(select count(*) from public.catalog_presentations) >= 500", guard);
  const reject = core.indexOf("message = 'capacity_limit'", guard);
  const insert = core.indexOf("insert into public.catalog_presentations", guard);
  assert.ok(guard > 0 && capacityLock > guard && count > capacityLock && reject > count && insert > reject);
  assert.ok(core.indexOf("insert into private.catalog_metadata_audit") > reject);
  assert.ok(core.indexOf("insert into private.catalog_metadata_requests") > reject);
});

test("independent source and exact approval checks precede every public write", () => {
  const core = functionBody("private.command_admin_catalog_metadata_core");
  const guard = core.indexOf("private.lock_catalog_review_source(object_id_value)");
  const proof = core.indexOf("a.source_digest = current_digest");
  assert.ok(guard > 0 && proof > guard && proof < core.indexOf("insert into public.catalog_presentations"));
  assert.match(core, /a\.draft_id = draft\.id and a\.version = draft\.version and a\.action = 'approve'/);
  assert.match(core, /a\.source_version = request_payload->>'sourceVersion'/);
  assert.match(core, /a\.actor_id = draft\.reviewer_id/);
  assert.match(core, /a\.after_metadata = draft\.after_metadata/);
  assert.match(functionBody("private.catalog_metadata_snapshot"), /'approvalSourceVersion', case when draft\.state = 'approved'/);
  assert.doesNotMatch(sql, /update private\.catalog_metadata_audit\b/i);
});

test("metadata edits never rewrite official course data, sources, lessons or New & Hot", () => {
  const core = functionBody("private.command_admin_catalog_metadata_core");
  assert.doesNotMatch(core, /(?:insert into|update|delete from) public\.(?:learning_objects|courses|course_editions|lectures|official_sources|catalog_change_events)\b/i);
  assert.doesNotMatch(sql, /insert into (?:auth\.users|private\.catalog_reviewers)|update auth\.users|openbound_role'\s*,\s*'admin'/i);
});
