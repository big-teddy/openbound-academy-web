import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
const sql = readFileSync(new URL("../../../supabase/migrations/20261102103720_add_note_create_request_idempotency.sql", import.meta.url), "utf8");
test("note create identity is a per-owner unique nullable request key, never a body signature", () => {
  assert.match(sql, /add column if not exists client_request_id uuid;/);
  assert.match(sql, /unique index[^;]+\(user_id, client_request_id\)/s);
  assert.match(sql, /on conflict \(user_id, client_request_id\) do nothing/);
  assert.doesNotMatch(sql, /unique[^;]+\bbody\b/i);
});
test("the request function uses caller RLS, authenticated grants and full published ancestry", () => {
  assert.doesNotMatch(sql, /security definer/i);
  assert.match(sql, /requested_user_id is distinct from actor/);
  for (const predicate of ["account_is_active", "catalog_scope_is_published", "catalog_revision_lecture_is_published"]) assert.ok(sql.includes(predicate));
  assert.match(sql, /from public, anon;/); assert.match(sql, /to authenticated;/);
  assert.doesNotMatch(sql, /alter .*policy|grant .* to anon|disable row level|delete from|update public.notes/i);
});
test("retries return the existing edited or deleted note and reject moving a request key to a new scope", () => {
  assert.match(sql, /select \* into saved from public.notes/); assert.match(sql, /note_request_scope_conflict/);
  assert.match(sql, /note_request_id_immutable/); assert.doesNotMatch(sql, /set\s+(body|deleted_at)\s*=/i);
});
