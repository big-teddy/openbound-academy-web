-- Keep the learner-visible transition from Saved -> Started/Completed atomic.
-- Both functions are narrowly granted security-definer boundaries. They
-- verify JWT identity, active-account state and the exact published catalog
-- binding before touching RPC-owned completion/enrollment columns.

create or replace function public.record_course_activity(
  requested_user_id uuid,
  requested_course_edition_id bigint,
  requested_course_revision_id bigint,
  requested_learning_object_id bigint,
  requested_lecture_id bigint
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_user_id uuid := (select auth.uid());
begin
  if current_user_id is null
     or requested_user_id is distinct from current_user_id
     or not (select private.account_is_active(current_user_id)) then
    raise exception using errcode = '42501', message = 'authentication_required';
  end if;

  if not exists (
    select 1
    from public.course_editions edition
    join public.course_revisions revision
      on revision.id = requested_course_revision_id
     and revision.course_edition_id = edition.id
    join public.lectures lecture
      on lecture.id = requested_lecture_id
     and lecture.course_edition_id = edition.id
    join public.revision_lectures binding
      on binding.course_revision_id = revision.id
     and binding.lecture_id = lecture.id
    where edition.id = requested_course_edition_id
      and edition.course_id = requested_learning_object_id
      and edition.status = 'published'
      and edition.published_revision_id = revision.id
      and revision.status = 'published'
      and lecture.status = 'published'
  ) then
    raise exception using errcode = '22023', message = 'invalid_learning_binding';
  end if;

  -- Serialize every activity/completion transition for one learner and course.
  -- In particular, two tabs completing the final two required lectures must
  -- not both aggregate against snapshots that omit the other's progress.
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(
      current_user_id::text || ':' || requested_course_edition_id::text,
      0
    )
  );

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
    'active',
    null,
    requested_lecture_id,
    now()
  )
  on conflict (user_id, course_edition_id) do update
  set course_revision_id = excluded.course_revision_id,
      status = case
        when enrollment.course_revision_id is distinct from excluded.course_revision_id
          then 'active'
        else enrollment.status
      end,
      completed_at = case
        when enrollment.course_revision_id is distinct from excluded.course_revision_id
          then null
        else enrollment.completed_at
      end,
      last_lecture_id = excluded.last_lecture_id,
      last_activity_at = excluded.last_activity_at;

  delete from public.saved_learning_objects
  where user_id = current_user_id
    and learning_object_id = requested_learning_object_id;
end;
$$;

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

  if requested_source_item_id is null or char_length(btrim(requested_source_item_id)) = 0 then
    raise exception using errcode = '22023', message = 'invalid_source_item';
  end if;

  if requested_completed is null then
    raise exception using errcode = '22023', message = 'invalid_completion_state';
  end if;

  if not exists (
    select 1
    from public.course_editions edition
    join public.course_revisions revision
      on revision.id = requested_course_revision_id
     and revision.course_edition_id = edition.id
    join public.lectures lecture
      on lecture.id = requested_lecture_id
     and lecture.course_edition_id = edition.id
    join public.revision_lectures binding
      on binding.course_revision_id = revision.id
     and binding.lecture_id = lecture.id
    where edition.id = requested_course_edition_id
      and edition.course_id = requested_learning_object_id
      and edition.status = 'published'
      and edition.published_revision_id = revision.id
      and revision.status = 'published'
      and lecture.status = 'published'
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
    if expected_sync_version is null or
       expected_sync_version <> current_sync_version then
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
    count(*) > 0 and
    count(*) filter (where progress.completion_status = 'completed') = count(*)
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
      last_lecture_id = excluded.last_lecture_id,
      last_activity_at = excluded.last_activity_at;

  delete from public.saved_learning_objects
  where user_id = current_user_id
    and learning_object_id = requested_learning_object_id;

  return next_sync_version;
end;
$$;

revoke all on function public.record_course_activity(uuid, bigint, bigint, bigint, bigint)
from public, anon;
revoke all on function public.set_lecture_completion(uuid, bigint, bigint, bigint, bigint, text, boolean, bigint)
from public, anon;
grant execute on function public.record_course_activity(uuid, bigint, bigint, bigint, bigint)
to authenticated;
grant execute on function public.set_lecture_completion(uuid, bigint, bigint, bigint, bigint, text, boolean, bigint)
to authenticated;

-- Direct browser writes remain necessary only for bounded playback-position
-- saves. Enrollment and completion semantics are RPC-only; RLS plus column
-- grants retain just the position-save contract.
revoke insert, update, delete on table public.course_enrollments
from authenticated;
revoke insert, update, delete on table public.lecture_progress
from authenticated;
grant insert (
  user_id,
  course_edition_id,
  course_revision_id,
  lecture_id,
  position_seconds,
  completion_status,
  source_item_id_at_last_progress
) on table public.lecture_progress to authenticated;
grant update (
  position_seconds,
  source_item_id_at_last_progress,
  sync_version,
  last_played_at
) on table public.lecture_progress to authenticated;

drop policy if exists course_enrollments_owner_insert
on public.course_enrollments;
create policy course_enrollments_owner_insert
on public.course_enrollments
for insert to authenticated
with check (
  (select auth.uid()) = user_id
  and (select private.account_is_active((select auth.uid())))
  and exists (
    select 1
    from public.course_editions ce
    join public.course_revisions cr
      on cr.id = course_enrollments.course_revision_id
     and cr.course_edition_id = ce.id
    where ce.id = course_enrollments.course_edition_id
      and ce.status = 'published'
      and ce.published_revision_id = cr.id
      and cr.status = 'published'
      and (
        course_enrollments.last_lecture_id is null
        or exists (
          select 1
          from public.lectures l
          join public.revision_lectures rl
            on rl.course_revision_id = cr.id
           and rl.lecture_id = l.id
          where l.id = course_enrollments.last_lecture_id
            and l.course_edition_id = ce.id
            and l.status = 'published'
        )
      )
  )
);

drop policy if exists course_enrollments_owner_update
on public.course_enrollments;
create policy course_enrollments_owner_update
on public.course_enrollments
for update to authenticated
using (
  (select auth.uid()) = user_id
  and (select private.account_is_active((select auth.uid())))
)
with check (
  (select auth.uid()) = user_id
  and (select private.account_is_active((select auth.uid())))
  and exists (
    select 1
    from public.course_editions ce
    join public.course_revisions cr
      on cr.id = course_enrollments.course_revision_id
     and cr.course_edition_id = ce.id
    where ce.id = course_enrollments.course_edition_id
      and ce.status = 'published'
      and ce.published_revision_id = cr.id
      and cr.status = 'published'
      and (
        course_enrollments.last_lecture_id is null
        or exists (
          select 1
          from public.lectures l
          join public.revision_lectures rl
            on rl.course_revision_id = cr.id
           and rl.lecture_id = l.id
          where l.id = course_enrollments.last_lecture_id
            and l.course_edition_id = ce.id
            and l.status = 'published'
        )
      )
  )
);

drop policy if exists lecture_progress_owner_insert
on public.lecture_progress;
create policy lecture_progress_owner_insert
on public.lecture_progress
for insert to authenticated
with check (
  (select auth.uid()) = user_id
  and (select private.account_is_active((select auth.uid())))
  and sync_version = 1
  and position_seconds <= 1209600
  and completion_status = case
    when position_seconds > 0 then 'in_progress'
    else 'not_started'
  end
  and duration_seconds is null
  and completion_reason is null
  and completed_at is null
  and source_item_id_at_last_progress is not null
  and char_length(btrim(source_item_id_at_last_progress)) > 0
  and exists (
    select 1
    from public.course_editions ce
    join public.course_revisions cr
      on cr.id = lecture_progress.course_revision_id
     and cr.course_edition_id = ce.id
    join public.lectures l
      on l.id = lecture_progress.lecture_id
     and l.course_edition_id = ce.id
    join public.revision_lectures rl
      on rl.course_revision_id = cr.id
     and rl.lecture_id = l.id
    where ce.id = lecture_progress.course_edition_id
      and ce.status = 'published'
      and ce.published_revision_id = cr.id
      and cr.status = 'published'
      and l.status = 'published'
  )
);

drop policy if exists lecture_progress_owner_update
on public.lecture_progress;
create policy lecture_progress_owner_update
on public.lecture_progress
for update to authenticated
using (
  (select auth.uid()) = user_id
  and (select private.account_is_active((select auth.uid())))
)
with check (
  (select auth.uid()) = user_id
  and (select private.account_is_active((select auth.uid())))
  and position_seconds <= 1209600
  and source_item_id_at_last_progress is not null
  and char_length(btrim(source_item_id_at_last_progress)) > 0
  and exists (
    select 1
    from public.course_editions ce
    join public.course_revisions cr
      on cr.id = lecture_progress.course_revision_id
     and cr.course_edition_id = ce.id
    join public.lectures l
      on l.id = lecture_progress.lecture_id
     and l.course_edition_id = ce.id
    join public.revision_lectures rl
      on rl.course_revision_id = cr.id
     and rl.lecture_id = l.id
    where ce.id = lecture_progress.course_edition_id
      and ce.status = 'published'
      and ce.published_revision_id = cr.id
      and cr.status = 'published'
      and l.status = 'published'
  )
);

create or replace function private.enforce_lecture_progress_sync_version()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if new.sync_version is distinct from old.sync_version + 1 then
    raise exception using
      errcode = '40001',
      message = 'learning_progress_conflict';
  end if;
  return new;
end;
$$;

revoke all on function private.enforce_lecture_progress_sync_version()
from public, anon, authenticated;
drop trigger if exists lecture_progress_enforce_sync_version
on public.lecture_progress;
create trigger lecture_progress_enforce_sync_version
before update on public.lecture_progress
for each row
execute function private.enforce_lecture_progress_sync_version();
