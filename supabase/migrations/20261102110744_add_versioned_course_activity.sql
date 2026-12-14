-- Navigation intent has its own CAS version. Completion does not select a
-- lecture, and an older document cannot overwrite a newer navigation anchor.
alter table public.course_enrollments
  add column activity_version bigint not null default 1
  constraint course_enrollments_activity_version_positive check (activity_version > 0);

create or replace function public.record_course_activity(
  requested_user_id uuid,
  requested_course_edition_id bigint,
  requested_course_revision_id bigint,
  requested_learning_object_id bigint,
  requested_lecture_id bigint,
  expected_activity_version bigint
)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_user_id uuid := (select auth.uid());
  current_enrollment public.course_enrollments%rowtype;
  next_activity_version bigint;
begin
  if current_user_id is null
     or requested_user_id is distinct from current_user_id
     or not (select private.account_is_active(current_user_id)) then
    raise exception using errcode = '42501', message = 'authentication_required';
  end if;

  if not (
    (select private.catalog_scope_is_published(
      requested_learning_object_id,
      requested_course_edition_id,
      requested_lecture_id
    ))
    and (select private.catalog_revision_lecture_is_published(
      requested_course_revision_id,
      requested_lecture_id
    ))
  ) then
    raise exception using errcode = '22023', message = 'invalid_learning_binding';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(
      current_user_id::text || ':' || requested_course_edition_id::text,
      0
    )
  );

  select * into current_enrollment
  from public.course_enrollments
  where user_id = current_user_id
    and course_edition_id = requested_course_edition_id
  for update;

  if found then
    -- Replaying a lost ACK is safe only for the complete desired anchor.
    -- This also permits replay of a first insert whose original base was NULL.
    if current_enrollment.course_revision_id is not distinct from requested_course_revision_id
       and current_enrollment.last_lecture_id is not distinct from requested_lecture_id then
      next_activity_version := current_enrollment.activity_version;
    else
      if expected_activity_version is distinct from current_enrollment.activity_version then
        raise exception using errcode = '40001', message = 'learning_activity_conflict';
      end if;

      update public.course_enrollments as enrollment
      set course_revision_id = requested_course_revision_id,
          status = case
            when enrollment.course_revision_id is distinct from requested_course_revision_id
              then 'active'
            else enrollment.status
          end,
          completed_at = case
            when enrollment.course_revision_id is distinct from requested_course_revision_id
              then null
            else enrollment.completed_at
          end,
          last_lecture_id = requested_lecture_id,
          last_activity_at = now(),
          activity_version = enrollment.activity_version + 1
      where enrollment.user_id = current_user_id
        and enrollment.course_edition_id = requested_course_edition_id
      returning activity_version into next_activity_version;
    end if;
  else
    if expected_activity_version is not null then
      raise exception using errcode = '40001', message = 'learning_activity_conflict';
    end if;

    insert into public.course_enrollments (
      user_id, course_edition_id, course_revision_id, status, completed_at,
      last_lecture_id, last_activity_at, activity_version
    ) values (
      current_user_id, requested_course_edition_id, requested_course_revision_id,
      'active', null, requested_lecture_id, now(), 1
    )
    returning activity_version into next_activity_version;
  end if;

  delete from public.saved_learning_objects
  where user_id = current_user_id
    and learning_object_id = requested_learning_object_id;

  return next_activity_version;
end;
$$;

-- Keep the existing completion authorization, progress CAS and status rules.
-- Only the conflict-update anchor assignment differs from the prior function.
create or replace function public.set_lecture_completion(
  requested_user_id uuid,
  requested_course_edition_id bigint,
  requested_course_revision_id bigint,
  requested_learning_object_id bigint,
  requested_lecture_id bigint,
  requested_source_item_id text,
  requested_completed boolean,
  expected_sync_version bigint default null
)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_user_id uuid := (select auth.uid());
  current_sync_version bigint;
  next_sync_version bigint;
  affected_rows integer;
  course_is_completed boolean;
begin
  if current_user_id is null
     or requested_user_id is distinct from current_user_id
     or not (select private.account_is_active(current_user_id)) then
    raise exception using errcode = '42501', message = 'authentication_required';
  end if;

  if requested_source_item_id is null
     or char_length(btrim(requested_source_item_id)) = 0
     or char_length(btrim(requested_source_item_id)) > 512 then
    raise exception using errcode = '22023', message = 'invalid_source_item';
  end if;

  if requested_completed is null then
    raise exception using errcode = '22023', message = 'invalid_completion_state';
  end if;

  if not (
    (select private.catalog_scope_is_published(
      requested_learning_object_id,
      requested_course_edition_id,
      requested_lecture_id
    ))
    and (select private.catalog_revision_lecture_is_published(
      requested_course_revision_id,
      requested_lecture_id
    ))
  ) then
    raise exception using errcode = '22023', message = 'invalid_learning_binding';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(
      current_user_id::text || ':' || requested_course_edition_id::text,
      0
    )
  );

  select sync_version
  into current_sync_version
  from public.lecture_progress
  where user_id = current_user_id
    and course_revision_id = requested_course_revision_id
    and lecture_id = requested_lecture_id
  for update;

  if found then
    if expected_sync_version is null
       or expected_sync_version <> current_sync_version then
      raise exception using errcode = '40001', message = 'learning_progress_conflict';
    end if;
    next_sync_version := current_sync_version + 1;
    update public.lecture_progress
    set position_seconds = 0,
        duration_seconds = null,
        completion_status = case when requested_completed then 'completed' else 'not_started' end,
        completion_reason = case when requested_completed then 'manual' else null end,
        source_item_id_at_last_progress = btrim(requested_source_item_id),
        sync_version = next_sync_version,
        completed_at = case when requested_completed then now() else null end,
        last_played_at = now()
    where user_id = current_user_id
      and course_revision_id = requested_course_revision_id
      and lecture_id = requested_lecture_id;
    get diagnostics affected_rows = row_count;
    if affected_rows <> 1 then
      raise exception using errcode = '40001', message = 'learning_progress_conflict';
    end if;
  else
    if expected_sync_version is not null then
      raise exception using errcode = '40001', message = 'learning_progress_conflict';
    end if;
    next_sync_version := 1;
    insert into public.lecture_progress (
      user_id,
      course_edition_id,
      course_revision_id,
      lecture_id,
      position_seconds,
      duration_seconds,
      completion_status,
      completion_reason,
      source_item_id_at_last_progress,
      sync_version,
      completed_at,
      last_played_at
    ) values (
      current_user_id,
      requested_course_edition_id,
      requested_course_revision_id,
      requested_lecture_id,
      0,
      null,
      case when requested_completed then 'completed' else 'not_started' end,
      case when requested_completed then 'manual' else null end,
      btrim(requested_source_item_id),
      next_sync_version,
      case when requested_completed then now() else null end,
      now()
    );
  end if;

  select
    count(*) > 0
    and count(*) filter (where progress.completion_status = 'completed') = count(*)
  into course_is_completed
  from public.revision_lectures binding
  left join public.lecture_progress progress
    on progress.user_id = current_user_id
   and progress.course_revision_id = requested_course_revision_id
   and progress.lecture_id = binding.lecture_id
  where binding.course_revision_id = requested_course_revision_id
    and binding.required;

  insert into public.course_enrollments as enrollment (
    user_id,
    course_edition_id,
    course_revision_id,
    status,
    completed_at,
    last_lecture_id,
    last_activity_at
  ) values (
    current_user_id,
    requested_course_edition_id,
    requested_course_revision_id,
    case when course_is_completed then 'completed' else 'active' end,
    case when course_is_completed then now() else null end,
    requested_lecture_id,
    now()
  )
  on conflict (user_id, course_edition_id) do update
  set course_revision_id = excluded.course_revision_id,
      status = excluded.status,
      completed_at = case
        when excluded.status = 'completed'
         and enrollment.course_revision_id = excluded.course_revision_id
          then coalesce(enrollment.completed_at, excluded.completed_at)
        when excluded.status = 'completed'
          then excluded.completed_at
        else null
      end,
      last_lecture_id = enrollment.last_lecture_id,
      last_activity_at = excluded.last_activity_at;

  delete from public.saved_learning_objects
  where user_id = current_user_id
    and learning_object_id = requested_learning_object_id;

  return next_sync_version;
end;
$$;

-- Block delayed legacy callers from bypassing the new expected-version guard.
revoke all on function public.record_course_activity(uuid, bigint, bigint, bigint, bigint)
from public, anon, authenticated;
revoke all on function public.record_course_activity(uuid, bigint, bigint, bigint, bigint, bigint)
from public, anon;
grant execute on function public.record_course_activity(uuid, bigint, bigint, bigint, bigint, bigint)
to authenticated;
revoke all on function public.set_lecture_completion(uuid, bigint, bigint, bigint, bigint, text, boolean, bigint)
from public, anon;
grant execute on function public.set_lecture_completion(uuid, bigint, bigint, bigint, bigint, text, boolean, bigint)
to authenticated;
