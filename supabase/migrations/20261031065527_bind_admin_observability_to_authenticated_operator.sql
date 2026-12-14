-- Reporting uses the ordinary signed-in session, not an application service key.
-- Granting EXECUTE is not granting the data: the core binds the requested actor
-- to auth.uid() and verifies the current non-anonymous, active administrator.
create or replace function private.read_admin_operational_overview_core(requested_actor uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if auth.uid() is null or requested_actor is distinct from auth.uid() then
    raise exception using errcode = '42501', message = 'forbidden';
  end if;
  if not exists (
    select 1 from auth.users actor
    join public.profiles profile on profile.user_id = actor.id and profile.account_status = 'active'
    where actor.id = requested_actor and actor.deleted_at is null and not coalesce(actor.is_anonymous, false)
      and (actor.banned_until is null or actor.banned_until <= now())
      and actor.raw_app_meta_data->>'openbound_role' = 'admin'
  ) then raise exception using errcode = '42501', message = 'forbidden'; end if;
  if (select count(*) from private.source_connectors) > 500
    or (select count(*) from public.official_sources) > 1000
    or (select count(*) from public.learning_objects where status = 'published') > 1000
  then raise exception using errcode = '54000', message = 'capacity_limit'; end if;
  return private.admin_operational_snapshot();
end;
$$;

-- The private schema stays absent from the Data API. USAGE alone grants no
-- table reads; only this checked core is callable. Raw snapshot remains owner-only.
revoke all on function private.read_admin_operational_overview_core(uuid) from public, anon, authenticated, service_role;
revoke all on function public.read_admin_operational_overview(uuid) from public, anon, authenticated, service_role;
grant usage on schema private to authenticated;
grant execute on function private.read_admin_operational_overview_core(uuid) to authenticated;
grant execute on function public.read_admin_operational_overview(uuid) to authenticated;
revoke all on function private.admin_operational_snapshot() from public, anon, authenticated, service_role;
