-- A stale navigation version is an application conflict, not a retryable
-- serialization failure. Return an explicit HTTP 409 through PostgREST.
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
        raise exception using errcode = 'PT409', message = 'learning_activity_conflict';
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
      raise exception using errcode = 'PT409', message = 'learning_activity_conflict';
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


revoke all on function public.record_course_activity(uuid,bigint,bigint,bigint,bigint,bigint) from public, anon;
grant execute on function public.record_course_activity(uuid,bigint,bigint,bigint,bigint,bigint) to authenticated;
