-- Local-only migration preparation. Activation, reviewer assignment and remote
-- application are separate operator-approved steps; this file grants no people.
-- Canonical source titles, source identifiers, lecture order and New & Hot
-- events are deliberately outside this presentation-only workflow.

create table public.catalog_presentations (
  learning_object_id bigint primary key references public.learning_objects(id) on delete cascade,
  canonical_title_at_review text not null check (char_length(canonical_title_at_review) between 1 and 500),
  korean_title text not null check (char_length(korean_title) between 1 and 160),
  primary_subject_id bigint not null references public.subjects(id),
  academic_stage text not null check (academic_stage in ('undergraduate', 'graduate', 'professional', 'public', 'unknown')),
  normalized_level text not null check (normalized_level in ('introductory', 'intermediate', 'advanced', 'mixed', 'unknown')),
  catalog_format text not null check (catalog_format in ('course', 'lecture_series', 'seminar_series', 'special_lecture', 'workshop', 'conference')),
  lecture_series_context text not null check (lecture_series_context in ('academic-course', 'public-program', 'unknown')),
  revision integer not null check (revision > 0),
  published_at timestamptz not null default now()
);
create index catalog_presentations_subject_idx on public.catalog_presentations(primary_subject_id);
alter table public.catalog_presentations enable row level security;
alter table public.catalog_presentations force row level security;
revoke all on table public.catalog_presentations from public, anon, authenticated, service_role;
grant select on table public.catalog_presentations to anon, authenticated;
create policy catalog_presentations_published_read on public.catalog_presentations
for select to anon, authenticated using (
  (select private.catalog_object_is_published(learning_object_id))
  and exists (
    select 1 from public.learning_objects object
    where object.id = catalog_presentations.learning_object_id
      and object.canonical_title = catalog_presentations.canonical_title_at_review
  )
  and exists (
    select 1 from public.subjects subject
    where subject.id = catalog_presentations.primary_subject_id and subject.status = 'published'
  )
);

create function private.catalog_metadata_is_valid(metadata jsonb)
returns boolean language sql immutable security invoker set search_path = '' as $$
  select case when jsonb_typeof(metadata) is distinct from 'object' then false else coalesce(
    (metadata - array['koreanTitle', 'subject', 'academicStage', 'normalizedLevel', 'catalogFormat', 'lectureSeriesContext']) = '{}'::jsonb
    and metadata ?& array['koreanTitle', 'subject', 'academicStage', 'normalizedLevel', 'catalogFormat', 'lectureSeriesContext']
    and jsonb_typeof(metadata->'koreanTitle') = 'string'
    and char_length(metadata->>'koreanTitle') between 1 and 160
    and metadata->>'koreanTitle' = btrim(metadata->>'koreanTitle')
    and not (metadata->>'koreanTitle' ~ '[[:cntrl:]]')
    and metadata->>'subject' in ('컴퓨터과학', '수학', '물리학', '심리학', '철학', '경영학', '경제학', '건축·디자인', '데이터과학')
    and metadata->>'academicStage' in ('undergraduate', 'graduate', 'professional', 'public', 'unknown')
    and metadata->>'normalizedLevel' in ('introductory', 'intermediate', 'advanced', 'mixed', 'unknown')
    and metadata->>'catalogFormat' in ('course', 'lecture_series', 'seminar_series', 'special_lecture', 'workshop', 'conference')
    and metadata->>'lectureSeriesContext' in ('academic-course', 'public-program', 'unknown'), false
  ) end;
$$;
revoke all on function private.catalog_metadata_is_valid(jsonb) from public, anon, authenticated, service_role;

create table private.catalog_metadata_drafts (
  id uuid primary key default gen_random_uuid(),
  learning_object_id bigint not null references public.learning_objects(id) on delete restrict,
  course_id text not null,
  canonical_title_at_review text not null check (char_length(canonical_title_at_review) between 1 and 500),
  version integer not null default 1 check (version > 0),
  base_revision integer not null check (base_revision >= 0),
  state text not null check (state in ('draft', 'in_review', 'approved', 'changes_requested', 'published')),
  before_metadata jsonb not null check (private.catalog_metadata_is_valid(before_metadata)),
  after_metadata jsonb not null check (private.catalog_metadata_is_valid(after_metadata)),
  reason text not null check (char_length(reason) between 1 and 2000),
  review_note text not null default '' check (char_length(review_note) <= 2000),
  editor_id uuid not null,
  reviewer_id uuid,
  approved_checks jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  published_at timestamptz,
  check ((state = 'published') = (published_at is not null)),
  check (state not in ('approved', 'published') or (
    reviewer_id is not null and char_length(btrim(review_note)) > 0
    and approved_checks is not null
    and approved_checks = '{"source":true,"title":true,"classification":true}'::jsonb
  ))
);
create unique index catalog_metadata_one_active_draft on private.catalog_metadata_drafts(learning_object_id)
where state <> 'published';
create index catalog_metadata_drafts_updated_idx on private.catalog_metadata_drafts(updated_at desc, id);

-- Actor UUIDs are private audit identifiers, not email addresses or public data.
-- No FK to auth.users: removing an account must not rewrite immutable history.
create table private.catalog_metadata_audit (
  id uuid primary key default gen_random_uuid(),
  draft_id uuid not null references private.catalog_metadata_drafts(id) on delete restrict,
  learning_object_id bigint not null references public.learning_objects(id) on delete restrict,
  course_id text not null,
  action text not null check (action in ('save', 'submit', 'request_changes', 'approve', 'publish')),
  version integer not null check (version > 0),
  actor_id uuid not null,
  occurred_at timestamptz not null default now(),
  note text not null default '' check (char_length(note) <= 2000),
  before_metadata jsonb not null check (private.catalog_metadata_is_valid(before_metadata)),
  after_metadata jsonb not null check (private.catalog_metadata_is_valid(after_metadata)),
  self_review boolean not null default false,
  unique (draft_id, version)
);
create index catalog_metadata_audit_object_idx on private.catalog_metadata_audit(learning_object_id, occurred_at desc);
create index catalog_metadata_audit_time_idx on private.catalog_metadata_audit(occurred_at desc, id);

create table private.catalog_metadata_requests (
  actor_id uuid not null,
  request_id uuid not null,
  command_payload jsonb not null check (jsonb_typeof(command_payload) = 'object'),
  result_draft_id uuid not null references private.catalog_metadata_drafts(id) on delete restrict,
  result_version integer not null check (result_version > 0),
  created_at timestamptz not null default now(),
  primary key (actor_id, request_id)
);
create index catalog_metadata_requests_draft_idx on private.catalog_metadata_requests(result_draft_id);

alter table private.catalog_metadata_drafts enable row level security;
alter table private.catalog_metadata_drafts force row level security;
alter table private.catalog_metadata_audit enable row level security;
alter table private.catalog_metadata_audit force row level security;
alter table private.catalog_metadata_requests enable row level security;
alter table private.catalog_metadata_requests force row level security;
revoke all on table private.catalog_metadata_drafts from public, anon, authenticated, service_role;
revoke all on table private.catalog_metadata_audit from public, anon, authenticated, service_role;
revoke all on table private.catalog_metadata_requests from public, anon, authenticated, service_role;

-- Revalidate the *current* Auth row, active profile and reviewer registry in the
-- transaction. Share locks prevent concurrent revocation racing a publication.
create function private.catalog_metadata_actor_role(requested_actor uuid)
returns text language plpgsql security definer set search_path = '' as $$
declare current_role_value text;
begin
  select reviewer.review_role into current_role_value
  from auth.users actor
  join public.profiles profile on profile.user_id = actor.id and profile.account_status = 'active'
  join private.catalog_reviewers reviewer on reviewer.user_id = actor.id and reviewer.status = 'active'
  where actor.id = requested_actor
    and actor.deleted_at is null
    and not coalesce(actor.is_anonymous, false)
    and (actor.banned_until is null or actor.banned_until <= now())
    and actor.raw_app_meta_data->>'openbound_role' = 'admin'
  for share of actor, profile, reviewer;
  if current_role_value is null then
    raise exception using errcode = '42501', message = 'forbidden';
  end if;
  return current_role_value;
end;
$$;
revoke all on function private.catalog_metadata_actor_role(uuid) from public, anon, authenticated, service_role;

create function private.catalog_metadata_snapshot(requested_actor uuid, requested_role text)
returns jsonb language sql security invoker set search_path = '' as $$
  select jsonb_build_object(
    'schemaVersion', 1,
    'actor', jsonb_build_object('id', requested_actor, 'role', requested_role),
    'drafts', coalesce((select jsonb_agg(jsonb_build_object(
      'id', draft.id, 'courseId', draft.course_id,
      'canonicalTitleAtReview', draft.canonical_title_at_review,
      'version', draft.version, 'baseRevision', draft.base_revision, 'state', draft.state,
      'before', draft.before_metadata, 'after', draft.after_metadata,
      'reason', draft.reason, 'reviewNote', draft.review_note,
      'editorId', draft.editor_id, 'reviewerId', draft.reviewer_id,
      'createdAt', draft.created_at, 'updatedAt', draft.updated_at, 'publishedAt', draft.published_at
    ) order by draft.updated_at desc, draft.id) from (
      select * from private.catalog_metadata_drafts order by (state = 'published'), updated_at desc, id limit 500
    ) draft), '[]'::jsonb),
    'publications', coalesce((select jsonb_agg(jsonb_build_object(
      'courseId', object.slug, 'canonicalTitleAtReview', presentation.canonical_title_at_review,
      'revision', presentation.revision, 'publishedAt', presentation.published_at,
      'metadata', jsonb_build_object(
        'koreanTitle', presentation.korean_title, 'subject', subject.name,
        'academicStage', presentation.academic_stage, 'normalizedLevel', presentation.normalized_level,
        'catalogFormat', presentation.catalog_format, 'lectureSeriesContext', presentation.lecture_series_context
      )
    ) order by presentation.learning_object_id)
    from public.catalog_presentations presentation
    join public.learning_objects object on object.id = presentation.learning_object_id
    join public.subjects subject on subject.id = presentation.primary_subject_id), '[]'::jsonb),
    'audit', coalesce((select jsonb_agg(jsonb_build_object(
      'id', event.id, 'draftId', event.draft_id, 'courseId', event.course_id, 'action', event.action,
      'version', event.version, 'actorId', event.actor_id, 'occurredAt', event.occurred_at,
      'note', event.note, 'selfReview', event.self_review,
      'before', event.before_metadata, 'after', event.after_metadata
    ) order by event.occurred_at desc, event.id) from (
      select * from private.catalog_metadata_audit order by occurred_at desc, id limit 2000
    ) event), '[]'::jsonb)
  );
$$;
revoke all on function private.catalog_metadata_snapshot(uuid, text) from public, anon, authenticated, service_role;

create function private.read_admin_catalog_metadata_core(requested_actor uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare current_role_value text;
begin
  current_role_value := private.catalog_metadata_actor_role(requested_actor);
  return private.catalog_metadata_snapshot(requested_actor, current_role_value);
end;
$$;
revoke all on function private.read_admin_catalog_metadata_core(uuid) from public, anon, authenticated, service_role;
grant execute on function private.read_admin_catalog_metadata_core(uuid) to service_role;

create function private.command_admin_catalog_metadata_core(request_payload jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  actor_id_value uuid;
  request_id_value uuid;
  object_id_value bigint;
  draft_id_value uuid;
  action_value text;
  role_value text;
  expected_version integer;
  expected_revision integer;
  current_revision integer;
  source_changed boolean;
  subject_id_value bigint;
  canonical_title_value text;
  course_slug text;
  metadata_value jsonb;
  baseline_value jsonb;
  before_action_metadata jsonb;
  normalized_command jsonb;
  receipt private.catalog_metadata_requests%rowtype;
  draft private.catalog_metadata_drafts%rowtype;
  presentation public.catalog_presentations%rowtype;
  occurred_at_value timestamptz := now();
  note_value text;
  next_state text;
begin
  if jsonb_typeof(request_payload) is distinct from 'object' then
    raise exception using errcode = '22023', message = 'invalid_command';
  end if;
  if octet_length(request_payload::text) > 20000
    or (request_payload - array['actorId', 'learningObjectId', 'baselineMetadata', 'action', 'requestId', 'draftId', 'courseId', 'expectedVersion', 'expectedPublishedRevision', 'canonicalTitleAtReview', 'metadata', 'reason', 'note', 'checks']) <> '{}'::jsonb
    or coalesce(request_payload->>'action', '') not in ('save', 'submit', 'request_changes', 'approve', 'publish')
    or coalesce(request_payload->>'actorId', '') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
    or coalesce(request_payload->>'requestId', '') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
    or coalesce(request_payload->>'learningObjectId', '') !~ '^[1-9][0-9]{0,14}$'
    or coalesce(request_payload->>'expectedVersion', '') !~ '^(0|[1-9][0-9]{0,8})$'
    or coalesce(request_payload->>'expectedPublishedRevision', '') !~ '^(0|[1-9][0-9]{0,8})$'
    or char_length(coalesce(request_payload->>'courseId', '')) not between 1 and 160
    or char_length(coalesce(request_payload->>'canonicalTitleAtReview', '')) not between 1 and 500
    or (request_payload ? 'draftId' and coalesce(request_payload->>'draftId', '') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$')
    or (request_payload ? 'reason' and (jsonb_typeof(request_payload->'reason') <> 'string' or char_length(request_payload->>'reason') > 2000))
    or (request_payload ? 'note' and (jsonb_typeof(request_payload->'note') <> 'string' or char_length(request_payload->>'note') > 2000))
    or (request_payload ? 'checks' and (jsonb_typeof(request_payload->'checks') <> 'object'
      or ((request_payload->'checks') - array['source', 'title', 'classification']) <> '{}'::jsonb
      or not (request_payload->'checks' ?& array['source', 'title', 'classification'])
      or jsonb_typeof(request_payload->'checks'->'source') <> 'boolean'
      or jsonb_typeof(request_payload->'checks'->'title') <> 'boolean'
      or jsonb_typeof(request_payload->'checks'->'classification') <> 'boolean')) then
    raise exception using errcode = '22023', message = 'invalid_command';
  end if;
  actor_id_value := (request_payload->>'actorId')::uuid;
  request_id_value := (request_payload->>'requestId')::uuid;
  object_id_value := (request_payload->>'learningObjectId')::bigint;
  draft_id_value := (request_payload->>'draftId')::uuid;
  action_value := request_payload->>'action';
  expected_version := (request_payload->>'expectedVersion')::integer;
  expected_revision := (request_payload->>'expectedPublishedRevision')::integer;
  role_value := private.catalog_metadata_actor_role(actor_id_value);
  if action_value in ('approve', 'request_changes', 'publish') and role_value <> 'lead_curator' then
    raise exception using errcode = '42501', message = 'forbidden';
  end if;

  -- The receipt compares the normalized browser command, not server-derived
  -- baseline data that may legitimately change after a successful publication.
  normalized_command := request_payload - array['actorId', 'learningObjectId', 'baselineMetadata'];
  perform pg_advisory_xact_lock(hashtextextended('catalog-metadata:' || actor_id_value::text || ':' || request_id_value::text, 0));
  select * into receipt from private.catalog_metadata_requests
  where actor_id = actor_id_value and request_id = request_id_value;
  if found then
    if receipt.command_payload <> normalized_command then
      raise exception using errcode = 'P0001', message = 'request_conflict';
    end if;
    return private.catalog_metadata_snapshot(actor_id_value, role_value);
  end if;

  -- One canonical object row serializes all draft and projection revisions.
  select object.canonical_title, object.slug into canonical_title_value, course_slug
  from public.learning_objects object where object.id = object_id_value for update;
  if not found or not private.catalog_object_is_published(object_id_value) then
    raise exception using errcode = 'P0001', message = 'not_found';
  end if;
  if course_slug <> request_payload->>'courseId'
    or canonical_title_value <> request_payload->>'canonicalTitleAtReview' then
    raise exception using errcode = 'P0001', message = 'source_changed';
  end if;
  select * into presentation from public.catalog_presentations where learning_object_id = object_id_value;
  current_revision := coalesce(presentation.revision, 0);
  if current_revision <> expected_revision then
    raise exception using errcode = 'P0001', message = 'version_conflict';
  end if;
  if draft_id_value is not null then
    select * into draft from private.catalog_metadata_drafts
    where id = draft_id_value and learning_object_id = object_id_value for update;
    if not found then raise exception using errcode = 'P0001', message = 'not_found'; end if;
  end if;
  if coalesce(draft.version, 0) <> expected_version
    or (draft.id is not null and draft.base_revision <> current_revision) then
    raise exception using errcode = 'P0001', message = 'version_conflict';
  end if;
  source_changed := case when draft.id is not null
    then draft.canonical_title_at_review <> canonical_title_value
    else presentation.learning_object_id is not null and presentation.canonical_title_at_review <> canonical_title_value end;
  if source_changed and action_value <> 'save' then
    raise exception using errcode = 'P0001', message = 'source_changed';
  end if;
  -- Unlike draft.before (the original published baseline), each audit event
  -- keeps the metadata immediately before and after this exact action.
  before_action_metadata := draft.after_metadata;

  if action_value = 'save' then
    metadata_value := request_payload->'metadata';
    if not private.catalog_metadata_is_valid(metadata_value)
      or char_length(coalesce(btrim(request_payload->>'reason'), '')) not between 1 and 2000 then
      raise exception using errcode = '22023', message = 'invalid_metadata';
    end if;
    select id into subject_id_value from public.subjects
    where name = metadata_value->>'subject' and status = 'published' order by id limit 1;
    if subject_id_value is null then raise exception using errcode = '22023', message = 'invalid_metadata'; end if;
    if draft.id is not null and (draft.state = 'published'
      or (draft.state not in ('draft', 'changes_requested') and not source_changed)) then
      raise exception using errcode = 'P0001', message = 'invalid_transition';
    end if;
    if draft.id is null or source_changed then
      -- A stale presentation retains its concurrency revision but cannot supply
      -- a baseline for the new official title. Only the trusted server baseline
      -- or an exactly title-matching publication may seed fresh review work.
      if presentation.learning_object_id is not null and presentation.canonical_title_at_review = canonical_title_value then
        select jsonb_build_object(
          'koreanTitle', presentation.korean_title, 'subject', subject.name,
          'academicStage', presentation.academic_stage, 'normalizedLevel', presentation.normalized_level,
          'catalogFormat', presentation.catalog_format, 'lectureSeriesContext', presentation.lecture_series_context
        ) into baseline_value from public.subjects subject where subject.id = presentation.primary_subject_id;
      else
        baseline_value := request_payload->'baselineMetadata';
      end if;
      if not private.catalog_metadata_is_valid(baseline_value) then
        raise exception using errcode = '22023', message = 'invalid_metadata';
      end if;
    end if;
    if draft.id is null then
      if exists (select 1 from private.catalog_metadata_drafts where learning_object_id = object_id_value and state <> 'published') then
        raise exception using errcode = 'P0001', message = 'version_conflict';
      end if;
      before_action_metadata := baseline_value;
      if not source_changed and baseline_value = metadata_value then raise exception using errcode = 'P0001', message = 'no_changes'; end if;
      insert into private.catalog_metadata_drafts (
        learning_object_id, course_id, canonical_title_at_review, base_revision, state,
        before_metadata, after_metadata, reason, editor_id
      ) values (
        object_id_value, course_slug, canonical_title_value, current_revision, 'draft',
        baseline_value, metadata_value, request_payload->>'reason', actor_id_value
      ) returning * into draft;
    else
      if not source_changed and (draft.before_metadata = metadata_value
        or (draft.after_metadata = metadata_value and draft.reason = request_payload->>'reason')) then
        raise exception using errcode = 'P0001', message = 'no_changes';
      end if;
      update private.catalog_metadata_drafts set
        canonical_title_at_review = canonical_title_value,
        base_revision = current_revision,
        before_metadata = case when source_changed then baseline_value else before_metadata end,
        after_metadata = metadata_value, reason = request_payload->>'reason',
        state = 'draft', version = version + 1, editor_id = actor_id_value,
        reviewer_id = null, review_note = '', approved_checks = null, updated_at = occurred_at_value
      where id = draft.id returning * into draft;
    end if;
  else
    if draft.id is null then raise exception using errcode = 'P0001', message = 'not_found'; end if;
    if (action_value = 'submit' and draft.state <> 'draft')
      or (action_value = 'approve' and draft.state <> 'in_review')
      or (action_value = 'request_changes' and draft.state not in ('in_review', 'approved'))
      or (action_value = 'publish' and draft.state <> 'approved') then
      raise exception using errcode = 'P0001', message = 'invalid_transition';
    end if;
    if action_value in ('approve', 'request_changes') and char_length(coalesce(btrim(request_payload->>'note'), '')) not between 1 and 2000 then
      raise exception using errcode = '22023', message = 'invalid_command';
    end if;
    if action_value = 'approve' and request_payload->'checks' is distinct from '{"source":true,"title":true,"classification":true}'::jsonb then
      raise exception using errcode = '22023', message = 'invalid_command';
    end if;
    if action_value = 'publish' then
      -- Only the exact approved draft version may publish. It cannot be edited
      -- in this state and its original base revision must still be current.
      if draft.approved_checks is distinct from '{"source":true,"title":true,"classification":true}'::jsonb
        or char_length(btrim(draft.review_note)) = 0 then
        raise exception using errcode = 'P0001', message = 'invalid_transition';
      end if;
      select id into subject_id_value from public.subjects
      where name = draft.after_metadata->>'subject' and status = 'published' order by id limit 1;
      if subject_id_value is null then raise exception using errcode = '22023', message = 'invalid_metadata'; end if;
      if presentation.learning_object_id is null then
        -- Keep the current bounded snapshot contract honest. Serialize new
        -- additions globally so simultaneous different-course publications
        -- cannot both pass the final slot. Existing revisions remain editable.
        perform pg_advisory_xact_lock(hashtextextended('catalog-metadata-capacity', 0));
        if (select count(*) from public.catalog_presentations) >= 500 then
          raise exception using errcode = 'P0001', message = 'capacity_limit';
        end if;
      end if;
      insert into public.catalog_presentations (
        learning_object_id, canonical_title_at_review, korean_title, primary_subject_id,
        academic_stage, normalized_level, catalog_format, lecture_series_context, revision, published_at
      ) values (
        object_id_value, canonical_title_value, draft.after_metadata->>'koreanTitle', subject_id_value,
        draft.after_metadata->>'academicStage', draft.after_metadata->>'normalizedLevel',
        draft.after_metadata->>'catalogFormat', draft.after_metadata->>'lectureSeriesContext', current_revision + 1, occurred_at_value
      ) on conflict (learning_object_id) do update set
        canonical_title_at_review = excluded.canonical_title_at_review, korean_title = excluded.korean_title,
        primary_subject_id = excluded.primary_subject_id, academic_stage = excluded.academic_stage,
        normalized_level = excluded.normalized_level, catalog_format = excluded.catalog_format,
        lecture_series_context = excluded.lecture_series_context, revision = excluded.revision, published_at = excluded.published_at;
    end if;
    next_state := case action_value when 'submit' then 'in_review' when 'approve' then 'approved'
      when 'request_changes' then 'changes_requested' when 'publish' then 'published' end;
    update private.catalog_metadata_drafts set
      state = next_state, version = version + 1, updated_at = occurred_at_value,
      reviewer_id = case when action_value in ('approve', 'request_changes') then actor_id_value else reviewer_id end,
      review_note = case when action_value in ('approve', 'request_changes') then request_payload->>'note' else review_note end,
      approved_checks = case when action_value = 'approve' then request_payload->'checks'
        when action_value = 'request_changes' then null else approved_checks end,
      published_at = case when action_value = 'publish' then occurred_at_value else null end
    where id = draft.id returning * into draft;
  end if;
  note_value := case when action_value = 'save' then request_payload->>'reason'
    else coalesce(nullif(request_payload->>'note', ''), nullif(draft.review_note, ''), '') end;
  insert into private.catalog_metadata_audit (
    draft_id, learning_object_id, course_id, action, version, actor_id, occurred_at,
    note, before_metadata, after_metadata, self_review
  ) values (
    draft.id, object_id_value, course_slug, action_value, draft.version, actor_id_value, occurred_at_value,
    note_value, before_action_metadata, draft.after_metadata,
    action_value in ('approve', 'request_changes', 'publish') and draft.editor_id = actor_id_value
  );
  insert into private.catalog_metadata_requests (actor_id, request_id, command_payload, result_draft_id, result_version)
  values (actor_id_value, request_id_value, normalized_command, draft.id, draft.version);
  return private.catalog_metadata_snapshot(actor_id_value, role_value);
end;
$$;
revoke all on function private.command_admin_catalog_metadata_core(jsonb) from public, anon, authenticated, service_role;
grant execute on function private.command_admin_catalog_metadata_core(jsonb) to service_role;

-- Exposed RPC wrappers do not elevate privileges. The service caller alone may
-- reach narrowly scoped, non-exposed private definer functions.
create function public.read_admin_catalog_metadata(actor_id uuid)
returns jsonb language sql security invoker set search_path = '' as $$
  select private.read_admin_catalog_metadata_core(actor_id);
$$;
create function public.command_admin_catalog_metadata(request_payload jsonb)
returns jsonb language sql security invoker set search_path = '' as $$
  select private.command_admin_catalog_metadata_core(request_payload);
$$;
revoke all on function public.read_admin_catalog_metadata(uuid) from public, anon, authenticated, service_role;
revoke all on function public.command_admin_catalog_metadata(jsonb) from public, anon, authenticated, service_role;
grant usage on schema private to service_role;
grant execute on function public.read_admin_catalog_metadata(uuid) to service_role;
grant execute on function public.command_admin_catalog_metadata(jsonb) to service_role;
