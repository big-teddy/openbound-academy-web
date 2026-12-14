import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
const previous = readFileSync(new URL("../../../supabase/migrations/20261102110744_add_versioned_course_activity.sql", import.meta.url), "utf8");
const current = readFileSync(new URL("../../../supabase/migrations/20261102113237_return_activity_conflicts_as_http_409.sql", import.meta.url), "utf8");
const body = sql => sql.slice(sql.indexOf("create or replace function public.record_course_activity("), sql.indexOf("$$;", sql.indexOf("create or replace function public.record_course_activity(")) + 3);
test("HTTP conflict follow-up changes only the serialization SQLSTATE to explicit HTTP 409", () => {
  assert.equal(body(current), body(previous).replaceAll("errcode = '40001'", "errcode = 'PT409'"));
  assert.equal((body(current).match(/errcode = 'PT409'/g) ?? []).length, 2);
});
test("HTTP conflict follow-up does not rewrite learner data or alter authentication settings", () => {
  assert.doesNotMatch(current, /alter table|alter role|auth\.users|delete from public\.notes/i);
  assert.match(current, /from public, anon/);
  assert.match(current, /to authenticated/);
});
