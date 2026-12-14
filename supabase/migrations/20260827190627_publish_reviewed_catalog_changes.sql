-- Close the gap between private source monitoring and learner-visible catalog
-- changes. Source discovery remains fail-closed: only an explicit reviewed
-- decision may bind one observed payload version to one published event.

create table private.source_candidate_publications (
  id bigint generated always as identity primary key,
  source_candidate_id bigint not null
    references private.source_candidates(id) on delete restrict,
  source_payload_hash text not null
    check (source_payload_hash ~ '^[a-f0-9]{64}$'),
  learning_object_id bigint not null
    references public.learning_objects(id) on delete restrict,
  course_edition_id bigint
    references public.course_editions(id) on delete restrict,
  lecture_id bigint
    references public.lectures(id) on delete restrict,
  event_type text not null
    check (event_type in (
      'new_learning_object',
      'new_to_openbound',
      'new_edition',
      'new_session',
      'major_update'
    )),
  catalog_change_event_id bigint not null unique
    references public.catalog_change_events(id) on delete restrict,
  reviewer_id uuid references auth.users(id) on delete set null,
  review_note text not null
    check (char_length(btrim(review_note)) between 8 and 1000),
  reviewed_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  unique (source_candidate_id, source_payload_hash),
  check (lecture_id is null or course_edition_id is not null)
);

create index source_candidate_publications_learning_object_idx
  on private.source_candidate_publications(learning_object_id, reviewed_at desc);
create index source_candidate_publications_course_edition_idx
  on private.source_candidate_publications(course_edition_id)
  where course_edition_id is not null;
create index source_candidate_publications_lecture_idx
  on private.source_candidate_publications(lecture_id)
  where lecture_id is not null;
create index source_candidate_publications_reviewer_idx
  on private.source_candidate_publications(reviewer_id, reviewed_at desc);

alter table private.source_candidate_publications enable row level security;
alter table private.source_candidate_publications force row level security;

revoke all on table private.source_candidate_publications
from public, anon, authenticated, service_role;
revoke all on sequence private.source_candidate_publications_id_seq
from public, anon, authenticated, service_role;

-- A server secret may request a reviewed publication, but it may not bypass
-- the review contract with direct writes to the learner-visible feed.
revoke insert, update, delete on table public.catalog_change_events
from service_role;
revoke usage on sequence public.catalog_change_events_id_seq
from service_role;

create or replace function private.enforce_catalog_change_event_scope()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if new.event_type = 'new_session'
    and (new.course_edition_id is null or new.lecture_id is null) then
    raise exception 'catalog_change_event_session_target_required';
  end if;
  if new.event_type = 'new_edition'
    and (new.course_edition_id is null or new.lecture_id is not null) then
    raise exception 'catalog_change_event_edition_target_required';
  end if;
  if new.event_type in ('new_learning_object', 'new_to_openbound')
    and (new.course_edition_id is not null or new.lecture_id is not null) then
    raise exception 'catalog_change_event_object_target_required';
  end if;
  if new.event_type in ('new_learning_object', 'new_edition', 'new_session')
    and new.source_published_at is null then
    raise exception 'catalog_change_event_source_time_required';
  end if;

  if new.course_edition_id is not null and not exists (
    select 1
    from public.course_editions edition
    join public.courses course on course.id = edition.course_id
    where edition.id = new.course_edition_id
      and course.id = new.learning_object_id
  ) then
    raise exception 'catalog_change_event_edition_scope_invalid';
  end if;
  if new.lecture_id is not null and not exists (
    select 1
    from public.lectures lecture
    where lecture.id = new.lecture_id
      and lecture.course_edition_id = new.course_edition_id
  ) then
    raise exception 'catalog_change_event_lecture_scope_invalid';
  end if;

  if new.status = 'published' and not exists (
    select 1
    from public.learning_objects object
    join public.universities university on university.id = object.university_id
    join public.official_sources source on source.id = object.official_source_id
    where object.id = new.learning_object_id
      and object.status = 'published'
      and university.status = 'published'
      and source.source_state = 'approved'
      and source.university_id = university.id
  ) then
    raise exception 'catalog_change_event_object_not_published';
  end if;
  if new.status = 'published' and new.course_edition_id is not null and not exists (
    select 1
    from public.course_editions edition
    join public.courses course on course.id = edition.course_id
    join public.course_revisions revision
      on revision.id = edition.published_revision_id
    where edition.id = new.course_edition_id
      and course.id = new.learning_object_id
      and course.status = 'published'
      and edition.status = 'published'
      and revision.status = 'published'
  ) then
    raise exception 'catalog_change_event_edition_not_published';
  end if;
  if new.status = 'published' and new.lecture_id is not null and not exists (
    select 1
    from public.lectures lecture
    join public.course_editions edition
      on edition.id = lecture.course_edition_id
    join public.course_revisions revision
      on revision.id = edition.published_revision_id
    join public.revision_lectures binding
      on binding.course_revision_id = revision.id
     and binding.lecture_id = lecture.id
    where lecture.id = new.lecture_id
      and edition.id = new.course_edition_id
      and edition.status = 'published'
      and revision.status = 'published'
      and lecture.status = 'published'
  ) then
    raise exception 'catalog_change_event_lecture_not_published';
  end if;
  if new.status = 'published'
    and new.event_type = 'new_session'
    and new.course_edition_id is distinct from (
      select edition.id
      from public.course_editions edition
      join public.course_revisions revision
        on revision.id = edition.published_revision_id
      where edition.course_id = new.learning_object_id
        and edition.status = 'published'
        and revision.status = 'published'
      order by
        edition.recommended desc,
        edition.year desc nulls last,
        edition.id desc
      limit 1
    ) then
    raise exception 'catalog_change_event_session_edition_not_current';
  end if;

  return new;
end;
$$;

revoke all on function private.enforce_catalog_change_event_scope()
from public, anon, authenticated, service_role;

create trigger catalog_change_events_scope_guard
before insert or update on public.catalog_change_events
for each row execute function private.enforce_catalog_change_event_scope();

-- Validate rows created before this guard was introduced without changing
-- their timestamps or presentation order.
update public.catalog_change_events
set updated_at = updated_at;

create or replace function public.publish_reviewed_catalog_change(
  request_payload jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  candidate private.source_candidates%rowtype;
  target_object public.learning_objects%rowtype;
  existing_publication private.source_candidate_publications%rowtype;
  requested_candidate_id bigint;
  requested_learning_object_id bigint;
  requested_course_edition_id bigint;
  requested_lecture_id bigint;
  requested_reviewer_id uuid;
  requested_event_type text;
  requested_payload_hash text;
  requested_title text;
  requested_summary text;
  requested_learner_impact text;
  requested_review_note text;
  event_occurred_at timestamptz;
  change_event_id bigint;
begin
  if jsonb_typeof(request_payload) is distinct from 'object' then
    raise exception 'catalog_change_review_payload_required';
  end if;
  if coalesce((request_payload ->> 'schemaVersion')::integer, 0) <> 1 then
    raise exception 'catalog_change_review_schema_version_unsupported';
  end if;
  if (request_payload ->> 'reviewDecision') is distinct from 'approved'
    or (request_payload ->> 'publicationEligible') is distinct from 'true'
    or (request_payload ->> 'autoPublish') is distinct from 'false'
    or (request_payload ->> 'publicationImpact') is distinct from 'catalog_change_event'
    or (request_payload ->> 'catalogFeedImpact') is distinct from 'new_updated'
    or (request_payload ->> 'homeImpact') is distinct from 'none' then
    raise exception 'catalog_change_review_explicit_approval_required';
  end if;

  if coalesce(request_payload ->> 'sourceCandidateId', '') !~ '^[1-9][0-9]*$'
    or coalesce(request_payload ->> 'learningObjectId', '') !~ '^[1-9][0-9]*$' then
    raise exception 'catalog_change_review_target_invalid';
  end if;
  requested_candidate_id := (request_payload ->> 'sourceCandidateId')::bigint;
  requested_learning_object_id := (request_payload ->> 'learningObjectId')::bigint;

  if nullif(request_payload ->> 'courseEditionId', '') is not null then
    if request_payload ->> 'courseEditionId' !~ '^[1-9][0-9]*$' then
      raise exception 'catalog_change_review_edition_invalid';
    end if;
    requested_course_edition_id := (request_payload ->> 'courseEditionId')::bigint;
  end if;
  if nullif(request_payload ->> 'lectureId', '') is not null then
    if request_payload ->> 'lectureId' !~ '^[1-9][0-9]*$' then
      raise exception 'catalog_change_review_lecture_invalid';
    end if;
    requested_lecture_id := (request_payload ->> 'lectureId')::bigint;
  end if;

  requested_event_type := request_payload ->> 'eventType';
  if requested_event_type not in (
    'new_learning_object',
    'new_to_openbound',
    'new_edition',
    'new_session',
    'major_update'
  ) then
    raise exception 'catalog_change_review_event_type_invalid';
  end if;
  if requested_event_type = 'new_session'
    and (requested_course_edition_id is null or requested_lecture_id is null) then
    raise exception 'catalog_change_review_session_target_required';
  end if;
  if requested_event_type = 'new_edition'
    and (requested_course_edition_id is null or requested_lecture_id is not null) then
    raise exception 'catalog_change_review_edition_target_required';
  end if;
  if requested_event_type in ('new_learning_object', 'new_to_openbound')
    and (requested_course_edition_id is not null or requested_lecture_id is not null) then
    raise exception 'catalog_change_review_object_target_required';
  end if;

  requested_payload_hash := request_payload ->> 'sourcePayloadHash';
  if coalesce(requested_payload_hash, '') !~ '^[a-f0-9]{64}$' then
    raise exception 'catalog_change_review_payload_hash_invalid';
  end if;
  if coalesce(request_payload ->> 'reviewerId', '')
    !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$' then
    raise exception 'catalog_change_review_reviewer_invalid';
  end if;
  requested_reviewer_id := (request_payload ->> 'reviewerId')::uuid;

  requested_title := btrim(coalesce(request_payload ->> 'title', ''));
  requested_summary := btrim(coalesce(request_payload ->> 'summary', ''));
  requested_learner_impact := btrim(coalesce(request_payload ->> 'learnerImpact', ''));
  requested_review_note := btrim(coalesce(request_payload ->> 'reviewNote', ''));
  if char_length(requested_title) not between 1 and 160
    or char_length(requested_summary) not between 1 and 500
    or char_length(requested_learner_impact) not between 1 and 500
    or char_length(requested_review_note) not between 8 and 1000 then
    raise exception 'catalog_change_review_copy_invalid';
  end if;

  select source_candidates.*
  into candidate
  from private.source_candidates
  where id = requested_candidate_id
  for update;

  if not found then
    raise exception 'catalog_change_review_candidate_not_found';
  end if;
  if candidate.payload_hash is distinct from requested_payload_hash then
    raise exception 'catalog_change_review_candidate_version_changed';
  end if;

  select source_candidate_publications.*
  into existing_publication
  from private.source_candidate_publications
  where source_candidate_id = candidate.id
    and source_payload_hash = candidate.payload_hash;

  if found then
    if existing_publication.learning_object_id is distinct from requested_learning_object_id
      or existing_publication.course_edition_id is distinct from requested_course_edition_id
      or existing_publication.lecture_id is distinct from requested_lecture_id
      or existing_publication.event_type is distinct from requested_event_type
      or (
        existing_publication.reviewer_id is not null
        and existing_publication.reviewer_id is distinct from requested_reviewer_id
      ) then
      raise exception 'catalog_change_review_idempotency_conflict';
    end if;
    return jsonb_build_object(
      'sourceCandidateId', candidate.id,
      'sourcePayloadHash', candidate.payload_hash,
      'changeEventId', existing_publication.catalog_change_event_id,
      'eventType', existing_publication.event_type,
      'createdNewEvent', false,
      'reviewState', 'approved',
      'publicationChanged', false,
      'catalogFeedChanged', false,
      'homeChanged', false
    );
  end if;

  if candidate.review_state not in ('pending', 'held')
    or candidate.classification not in ('course', 'lecture_series', 'special_lecture')
    or candidate.availability not in ('available', 'unlisted_via_exact_playlist') then
    raise exception 'catalog_change_review_candidate_not_publishable';
  end if;
  if candidate.payload_refresh_due_at < now() then
    raise exception 'catalog_change_review_candidate_stale';
  end if;
  if candidate.published_at > now() + interval '5 minutes' then
    raise exception 'catalog_change_review_source_time_invalid';
  end if;
  if requested_event_type in ('new_learning_object', 'new_edition', 'new_session')
    and candidate.published_at is null then
    raise exception 'catalog_change_review_source_time_required';
  end if;
  if requested_event_type = 'new_session' and candidate.item_kind <> 'video' then
    raise exception 'catalog_change_review_session_candidate_invalid';
  end if;
  if requested_event_type = 'new_edition'
    and candidate.item_kind not in ('playlist', 'learning_program', 'course_page', 'series') then
    raise exception 'catalog_change_review_edition_candidate_invalid';
  end if;

  select learning_objects.*
  into target_object
  from public.learning_objects
  where id = requested_learning_object_id
    and status = 'published'
  for share;

  if not found or target_object.official_source_id <> candidate.official_source_id then
    raise exception 'catalog_change_review_source_authority_mismatch';
  end if;

  if requested_course_edition_id is not null and not exists (
    select 1
    from public.course_editions edition
    join public.courses course on course.id = edition.course_id
    join public.course_revisions revision
      on revision.id = edition.published_revision_id
    where edition.id = requested_course_edition_id
      and course.id = target_object.id
      and course.status = 'published'
      and edition.status = 'published'
      and revision.status = 'published'
  ) then
    raise exception 'catalog_change_review_edition_not_published';
  end if;

  if requested_lecture_id is not null and not exists (
    select 1
    from public.lectures lecture
    join public.course_editions edition
      on edition.id = lecture.course_edition_id
    join public.courses course on course.id = edition.course_id
    join public.course_revisions revision
      on revision.id = edition.published_revision_id
    join public.revision_lectures binding
      on binding.course_revision_id = revision.id
     and binding.lecture_id = lecture.id
    where lecture.id = requested_lecture_id
      and edition.id = requested_course_edition_id
      and course.id = target_object.id
      and course.status = 'published'
      and edition.status = 'published'
      and revision.status = 'published'
      and lecture.status = 'published'
  ) then
    raise exception 'catalog_change_review_lecture_not_published';
  end if;

  if requested_event_type = 'new_session'
    and requested_course_edition_id is distinct from (
      select edition.id
      from public.course_editions edition
      join public.course_revisions revision
        on revision.id = edition.published_revision_id
      where edition.course_id = target_object.id
        and edition.status = 'published'
        and revision.status = 'published'
      order by
        edition.recommended desc,
        edition.year desc nulls last,
        edition.id desc
      limit 1
    ) then
    raise exception 'catalog_change_review_session_edition_not_current';
  end if;

  event_occurred_at := case
    when requested_event_type = 'new_to_openbound'
      then coalesce(target_object.catalog_published_at, now())
    when requested_event_type = 'major_update'
      then now()
    else candidate.published_at
  end;

  if requested_event_type = 'new_learning_object' then
    update public.learning_objects
    set
      source_published_at = coalesce(source_published_at, candidate.published_at),
      updated_at = now()
    where id = target_object.id;
  elsif requested_event_type = 'new_to_openbound'
    and target_object.catalog_published_at is null then
    update public.learning_objects
    set catalog_published_at = now(), updated_at = now()
    where id = target_object.id;
    event_occurred_at := now();
  end if;

  insert into public.catalog_change_events (
    learning_object_id,
    course_edition_id,
    lecture_id,
    event_type,
    title,
    summary,
    learner_impact,
    occurred_at,
    source_published_at,
    verified_at,
    dedupe_key,
    status
  ) values (
    target_object.id,
    requested_course_edition_id,
    requested_lecture_id,
    requested_event_type,
    requested_title,
    requested_summary,
    requested_learner_impact,
    event_occurred_at,
    candidate.published_at,
    now(),
    'source_candidate:' || candidate.id::text || ':' || candidate.payload_hash || ':' || requested_event_type,
    'published'
  )
  returning id into change_event_id;

  insert into private.source_candidate_publications (
    source_candidate_id,
    source_payload_hash,
    learning_object_id,
    course_edition_id,
    lecture_id,
    event_type,
    catalog_change_event_id,
    reviewer_id,
    review_note
  ) values (
    candidate.id,
    candidate.payload_hash,
    target_object.id,
    requested_course_edition_id,
    requested_lecture_id,
    requested_event_type,
    change_event_id,
    requested_reviewer_id,
    requested_review_note
  );

  update private.source_candidates
  set
    review_state = 'approved',
    reviewed_at = now(),
    reviewed_by = requested_reviewer_id
  where id = candidate.id;

  return jsonb_build_object(
    'sourceCandidateId', candidate.id,
    'sourcePayloadHash', candidate.payload_hash,
    'changeEventId', change_event_id,
    'eventType', requested_event_type,
    'createdNewEvent', true,
    'reviewState', 'approved',
    'publicationChanged', true,
    'catalogFeedChanged', true,
    'homeChanged', false
  );
end;
$$;

revoke all on function public.publish_reviewed_catalog_change(jsonb)
from public, anon, authenticated, service_role;
grant execute on function public.publish_reviewed_catalog_change(jsonb)
to service_role;

comment on table private.source_candidate_publications is
  'Immutable audit binding between one reviewed source payload version and one learner-visible catalog change.';
comment on function public.publish_reviewed_catalog_change(jsonb) is
  'Service-role-only reviewed publication boundary. Monitoring never calls it automatically.';
