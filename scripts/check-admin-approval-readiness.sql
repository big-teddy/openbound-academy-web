-- Read-only fingerprint of this metadata workflow, not a migration or an enable switch.
-- Run as the approved DB inspector in an isolated, identified project (PostgreSQL 17).
-- Never call product functions or read user/content rows. Any error is a hold.
-- A reviewed SQL body change requires regenerating its SHA-256 here and rerunning
-- check-admin-approval-postgres.mjs against both exact schema generations.
with signatures(signature, lang, privileged, volatility, server_exec, prior_sha, guard_sha) as (values
  ('private.catalog_metadata_actor_role(uuid)', 'plpgsql', true, 'v', false,
   'ee36d71dbb1f11584f7e916b434b54f8b98a885870bdadeb050fcdbd889c64c4',
   'ee36d71dbb1f11584f7e916b434b54f8b98a885870bdadeb050fcdbd889c64c4'),
  ('private.catalog_metadata_is_valid(jsonb)', 'sql', false, 'i', false,
   '370199fdb24359494b5e00bc80600bd7994d35489c98b1112f4bdb46607d7ab7',
   '370199fdb24359494b5e00bc80600bd7994d35489c98b1112f4bdb46607d7ab7'),
  ('private.catalog_metadata_snapshot(uuid,text)', 'sql', false, 'v', false,
   '7b8fc5a9c991ffa0b0cb3a6340449410290fdf2c8d20ff361685c3debb014fa0',
   'd54b404428755d75862a726112b7c8bfc827a723b66c3ef1255df8ad5390dce4'),
  ('private.command_admin_catalog_metadata_core(jsonb)', 'plpgsql', true, 'v', true,
   '1abc227411674d773e5e96319b77647cddf75d1ec30203700bb5dccdb6e8db27',
   'd6dd6f4fac27e8db6a1503d1c4157bec05a0970960576245bdb1af26ea8160e5'),
  ('private.lock_catalog_review_source(bigint)', 'plpgsql', false, 'v', false,
   null,
   '66ef92546c2cd5b32a69f14b0e197cdcb53732866428e3b6ee2004c31832a25d'),
  ('private.read_admin_catalog_metadata_core(uuid)', 'plpgsql', true, 'v', true,
   'af25199d232ce3cddce254be3e3c559a9edc921621bd40573ab07e04191d0797',
   'af25199d232ce3cddce254be3e3c559a9edc921621bd40573ab07e04191d0797'),
  ('public.command_admin_catalog_metadata(jsonb)', 'sql', false, 'v', true,
   '8d33018a725b6064e67976e310991f117d6355895d29cab7c130bcdc139a1cd4',
   '8d33018a725b6064e67976e310991f117d6355895d29cab7c130bcdc139a1cd4'),
  ('public.read_admin_catalog_metadata(uuid)', 'sql', false, 'v', true,
   'f1390470a28b23b539359b815baaff54c63900d5e27134bf2cc30071094c19fe',
   'f1390470a28b23b539359b815baaff54c63900d5e27134bf2cc30071094c19fe')
), routines as (
  select signature, prior_sha, guard_sha, p.oid,
    encode(sha256(convert_to(p.prosrc, 'UTF8')), 'hex') as actual_sha,
    l.lanname = s.lang and p.prosecdef = s.privileged and p.provolatile::text = s.volatility
      and p.proconfig = array['search_path=""']
      and has_function_privilege('service_role', p.oid, 'EXECUTE') = s.server_exec
      and not has_function_privilege('anon', p.oid, 'EXECUTE')
      and not has_function_privilege('authenticated', p.oid, 'EXECUTE') as permissions_ok
  from signatures s
  left join pg_proc p on p.oid = to_regprocedure(s.signature)
  left join pg_language l on l.oid = p.prolang
), bodies as (
  select bool_and(case when prior_sha is null then oid is null
    else (permissions_ok and actual_sha = prior_sha) is true end) as old_ok,
    bool_and((permissions_ok and actual_sha = guard_sha) is true) as new_ok
  from routines
), tables as (
  select bool_and((c.relrowsecurity and c.relforcerowsecurity
    and not has_table_privilege(role_name, c.oid, 'INSERT, UPDATE, DELETE, TRUNCATE, TRIGGER')
    and not has_any_column_privilege(role_name, c.oid, 'INSERT, UPDATE')
    and case when t = 'public.catalog_presentations' then true
      else not has_any_column_privilege(role_name, c.oid, 'SELECT') end) is true) as private_ok
  from (values ('private.catalog_metadata_drafts'), ('private.catalog_metadata_requests'),
               ('private.catalog_metadata_audit'), ('public.catalog_presentations')) as targets(t)
  cross join (values ('anon'), ('authenticated'), ('service_role')) as roles(role_name)
  left join pg_class c on c.oid = to_regclass(t)
), membership as (
  -- Parent locks protect new children only with immediate, live FK checks.
  select bool_and((c.contype = 'f' and c.convalidated and not c.condeferrable
    and c.confrelid = to_regclass(parent_table)
    and c.conkey = array[child.attnum] and c.confkey = array[parent.attnum]
    and (select count(*) = 4 and bool_and(t.tgenabled in ('O', 'A'))
         from pg_trigger t where t.tgconstraint = c.oid) is true) is true) as locks_ok
  from (values
    ('public.course_editions', 'course_id', 'public.courses'),
    ('public.revision_lectures', 'course_revision_id', 'public.course_revisions'),
    ('public.learning_object_subjects', 'learning_object_id', 'public.learning_objects')
  ) as f(child_table, fk, parent_table)
  left join pg_constraint c on c.conrelid = to_regclass(child_table)
    and c.conname = split_part(child_table, '.', 2) || '_' || fk || '_fkey'
  left join pg_attribute child on child.attrelid = c.conrelid and child.attname = fk
  left join pg_attribute parent on parent.attrelid = c.confrelid and parent.attname = 'id'
), evidence as (
  select (select count(*) from pg_attribute where attrelid = to_regclass('private.catalog_metadata_audit')
      and attname in ('source_version','source_digest') and not attisdropped) as fields,
    (select count(*) = 2 from pg_attribute where attrelid = to_regclass('private.catalog_metadata_audit')
      and attname in ('source_version','source_digest') and not attisdropped
      and atttypid = 'text'::regtype and not attnotnull and not atthasdef) as shape_ok,
    (select case when convalidated and contype = 'c'
            then encode(sha256(convert_to(pg_get_expr(conbin,conrelid), 'UTF8')), 'hex')
            else 'invalid' end
     from pg_constraint where conrelid = to_regclass('private.catalog_metadata_audit')
       and conname = 'catalog_metadata_audit_review_evidence') as check_sha
), gates as (
  select current_setting('server_version_num')::int / 10000 = 17 as version_ok,
    private_ok, locks_ok, old_ok, new_ok,
    fields = 0 and check_sha is null as no_evidence,
    shape_ok and check_sha = 'af173843f948ff0fb583b5449e51c950138831f78097c7599e52455e784ba54d' as evidence_ok
  from bodies cross join tables cross join membership cross join evidence
)
select case when (version_ok and private_ok and locks_ok) is not true then 'blocked'
  when old_ok and no_evidence then 'legacy_review_only'
  when new_ok and evidence_ok then 'guard_ready'
  else 'blocked' end as approval_schema,
  version_ok, private_ok, locks_ok, old_ok, new_ok, no_evidence, coalesce(evidence_ok,false) as evidence_ok
from gates;
