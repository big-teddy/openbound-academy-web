-- Account exports and deletion use private, service-only request records so a
-- browser retry cannot produce an untracked or partially completed mutation.
-- The deletion receipt intentionally loses its user reference after Auth
-- deletion: operational outcome remains auditable without retaining identity.

alter table private.account_deletion_requests
  drop constraint account_deletion_requests_user_id_fkey;

alter table private.account_deletion_requests
  alter column user_id drop not null;

alter table private.account_deletion_requests
  add constraint account_deletion_requests_user_id_fkey
  foreign key (user_id) references auth.users(id) on delete set null;

revoke all on table private.account_export_requests
from public, anon, authenticated, service_role;
revoke all on table private.account_deletion_requests
from public, anon, authenticated, service_role;

create or replace function public.begin_account_export(
  requested_user_id uuid,
  requested_idempotency_key uuid
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  request_id uuid;
begin
  if requested_user_id is null or requested_idempotency_key is null then
    raise exception 'account_export_identity_required';
  end if;
  if not exists (
    select 1 from auth.users where id = requested_user_id
  ) then
    raise exception 'account_export_user_not_found';
  end if;

  insert into private.account_export_requests (
    user_id,
    status,
    schema_version,
    idempotency_key
  ) values (
    requested_user_id,
    'processing',
    1,
    requested_idempotency_key
  )
  on conflict (user_id, idempotency_key) do update set
    status = 'processing',
    completed_at = null,
    expires_at = null,
    storage_object_key = null,
    safe_error_code = null
  returning id into request_id;

  return request_id;
end;
$$;

create or replace function public.finish_account_export(
  requested_request_id uuid,
  requested_succeeded boolean,
  requested_safe_error_code text default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if requested_request_id is null or requested_succeeded is null then
    raise exception 'account_export_result_required';
  end if;
  if requested_safe_error_code is not null
    and requested_safe_error_code !~ '^[a-z0-9_]{1,80}$' then
    raise exception 'account_export_error_code_invalid';
  end if;

  update private.account_export_requests
  set
    status = case when requested_succeeded then 'ready' else 'failed' end,
    completed_at = now(),
    expires_at = case
      when requested_succeeded then now() + interval '5 minutes'
      else null
    end,
    safe_error_code = case
      when requested_succeeded then null
      else coalesce(requested_safe_error_code, 'export_failed')
    end
  where id = requested_request_id;

  if not found then
    raise exception 'account_export_request_not_found';
  end if;
end;
$$;

create or replace function public.begin_account_deletion(
  requested_user_id uuid,
  requested_idempotency_key uuid,
  requested_reauthenticated_at timestamptz,
  requested_retention_policy_version text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  request_id uuid;
begin
  if requested_user_id is null
    or requested_idempotency_key is null
    or requested_reauthenticated_at is null
    or coalesce(requested_retention_policy_version, '') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then
    raise exception 'account_deletion_contract_invalid';
  end if;
  if requested_reauthenticated_at < now() - interval '15 minutes'
    or requested_reauthenticated_at > now() + interval '1 minute' then
    raise exception 'account_deletion_recent_authentication_required';
  end if;
  if not exists (
    select 1 from auth.users where id = requested_user_id
  ) then
    raise exception 'account_deletion_user_not_found';
  end if;

  insert into private.account_deletion_requests (
    user_id,
    status,
    idempotency_key,
    reauthenticated_at,
    retention_policy_version,
    current_step
  ) values (
    requested_user_id,
    'processing',
    requested_idempotency_key,
    requested_reauthenticated_at,
    requested_retention_policy_version,
    'profile_locked'
  )
  on conflict (user_id, idempotency_key) do update set
    status = 'processing',
    reauthenticated_at = excluded.reauthenticated_at,
    retention_policy_version = excluded.retention_policy_version,
    current_step = 'profile_locked',
    safe_error_code = null,
    completed_at = null
  returning id into request_id;

  update public.profiles
  set account_status = 'deletion_pending'
  where user_id = requested_user_id;

  if not found then
    raise exception 'account_deletion_profile_not_found';
  end if;

  return request_id;
end;
$$;

create or replace function public.advance_account_deletion(
  requested_request_id uuid,
  requested_step text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if requested_request_id is null
    or requested_step not in ('profile_locked', 'sessions_revoked', 'auth_deleted') then
    raise exception 'account_deletion_step_invalid';
  end if;

  update private.account_deletion_requests
  set current_step = requested_step
  where id = requested_request_id and status = 'processing';

  if not found then
    raise exception 'account_deletion_request_not_processing';
  end if;
end;
$$;

create or replace function public.finish_account_deletion(
  requested_request_id uuid,
  requested_succeeded boolean,
  requested_safe_error_code text default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  request_user_id uuid;
begin
  if requested_request_id is null or requested_succeeded is null then
    raise exception 'account_deletion_result_required';
  end if;
  if requested_safe_error_code is not null
    and requested_safe_error_code !~ '^[a-z0-9_]{1,80}$' then
    raise exception 'account_deletion_error_code_invalid';
  end if;

  update private.account_deletion_requests
  set
    status = case when requested_succeeded then 'completed' else 'failed' end,
    current_step = case
      when requested_succeeded then 'completed'
      else 'failed'
    end,
    safe_error_code = case
      when requested_succeeded then null
      else coalesce(requested_safe_error_code, 'account_deletion_failed')
    end,
    completed_at = now()
  where id = requested_request_id
  returning user_id into request_user_id;

  if not found then
    raise exception 'account_deletion_request_not_found';
  end if;

  if not requested_succeeded and request_user_id is not null then
    update public.profiles
    set account_status = 'active'
    where user_id = request_user_id;
  end if;
end;
$$;

revoke all on function public.begin_account_export(uuid, uuid)
from public, anon, authenticated;
revoke all on function public.finish_account_export(uuid, boolean, text)
from public, anon, authenticated;
revoke all on function public.begin_account_deletion(uuid, uuid, timestamptz, text)
from public, anon, authenticated;
revoke all on function public.advance_account_deletion(uuid, text)
from public, anon, authenticated;
revoke all on function public.finish_account_deletion(uuid, boolean, text)
from public, anon, authenticated;

grant execute on function public.begin_account_export(uuid, uuid) to service_role;
grant execute on function public.finish_account_export(uuid, boolean, text) to service_role;
grant execute on function public.begin_account_deletion(uuid, uuid, timestamptz, text) to service_role;
grant execute on function public.advance_account_deletion(uuid, text) to service_role;
grant execute on function public.finish_account_deletion(uuid, boolean, text) to service_role;
