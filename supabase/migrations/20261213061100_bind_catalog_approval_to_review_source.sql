-- Bind metadata approval to both the visible player mapping and its DB source.
-- No backfill: a previously approved row cannot prove what a curator inspected.
-- Leave existing drafts, audit history, reviewer permissions and projections intact.
alter table private.catalog_metadata_audit
  add column source_digest text,
  add column source_version text,
  add constraint catalog_metadata_audit_review_evidence check (
    (source_digest is null and source_version is null) or
    (action in ('approve', 'publish') and source_digest is not null and source_version is not null
      and source_digest ~ '^[a-f0-9]{64}$' and source_version ~ '^[a-f0-9]{64}$')
  );

-- A fresh read on its own leaves a window before projection. Lock just the
-- reviewed dependency tree in stable order. Parent FOR UPDATE locks also
-- block new FK memberships/editions until this transaction completes.
create function private.lock_catalog_review_source(object_key bigint)
returns text language plpgsql volatile security invoker set search_path = '' as $$
declare
  chosen_edition bigint;
  chosen_revision bigint;
  header text;
  items text;
begin
  -- After waiting for a concurrent writer, each query must see its commit.
  if current_setting('transaction_isolation') not in ('read committed', 'read uncommitted') then
    raise exception using errcode = 'P0001', message = 'source_changed';
  end if;

  -- The caller already holds this object's FOR UPDATE lock.
  perform 1 from public.learning_objects where id = object_key for update;
  perform 1 from public.courses where id = object_key for update;
  perform 1 from public.universities u join public.learning_objects o on o.university_id = u.id
    where o.id = object_key for share of u;
  perform 1 from public.official_sources s join public.learning_objects o on o.official_source_id = s.id
    where o.id = object_key for share of s;
  perform 1 from public.learning_object_subjects where learning_object_id = object_key
    order by subject_id for share;
  perform 1 from public.subjects s join public.learning_object_subjects b on b.subject_id = s.id
    where b.learning_object_id = object_key and b.is_primary order by s.id for share of s;

  perform 1 from public.course_editions where course_id = object_key order by id for share;
  perform 1 from public.course_revisions r join public.course_editions e on r.id = e.published_revision_id
    where e.course_id = object_key order by r.id for update of r;

  -- Same eligible edition + tie-break as selectPublishedEditions, including
  -- the public revision visibility rules. Never fall back to another syllabus.
  select e.id, r.id into chosen_edition, chosen_revision
  from public.course_editions e
  join public.course_revisions r on r.id = e.published_revision_id and r.course_edition_id = e.id
  where e.course_id = object_key and e.status = 'published' and r.status = 'published'
  order by e.recommended desc, e.year desc nulls last, e.id desc limit 1;
  if not found then return null; end if;

  perform 1 from public.revision_lectures where course_revision_id = chosen_revision
    order by lecture_id for share;
  perform 1 from public.lectures l join public.revision_lectures b on b.lecture_id = l.id
    where b.course_revision_id = chosen_revision order by l.id for share of l;

  -- Canonical UTF-8 wire format shared with catalog-server.ts: JSON arrays
  -- of strings/nulls; no clocks, sort-order ambiguity or JSON object keys.
  select array_to_json(array[
    'v1', o.id::text, o.slug, o.canonical_title, o.canonical_authority_url, o.summary,
    o.catalog_format::text, o.official_stage::text, o.normalized_level::text, o.completeness_status::text,
    u.id::text, u.slug, u.short_name, s.id::text, s.provider_kind::text, s.external_source_id, s.display_name,
    t.id::text, t.name, e.id::text, e.slug, e.edition_label, e.official_course_url,
    e.lecture_count::text, chosen_revision::text
  ])::text into header
  from public.learning_objects o
  join public.courses c on c.id = o.id and c.university_id = o.university_id and c.status = 'published'
  join public.course_editions e on e.course_id = c.id and e.id = chosen_edition
  join public.universities u on u.id = o.university_id and u.status = 'published'
  join public.official_sources s on s.id = o.official_source_id and s.university_id = u.id and s.source_state = 'approved'
  join public.learning_object_subjects m on m.learning_object_id = o.id and m.is_primary
  join public.subjects t on t.id = m.subject_id and t.status = 'published'
  where o.id = object_key and o.status = 'published'
    and 1 = (select count(*) from public.learning_object_subjects where learning_object_id = object_key and is_primary);
  if header is null then return null; end if;

  -- Reject a hidden, foreign, missing or gapped member rather than hashing a
  -- shorter list. The official lecture_count can exceed this published subset.
  select array_to_json(array_agg(array[
    b.position::text, case when b.required then '1' else '0' end,
    l.id::text, l.slug, l.source_label, l.title, l.source_url, l.availability_status::text,
    l.duration_seconds::text
  ] order by b.position))::text into items
  from public.revision_lectures b
  join public.lectures l on l.id = b.lecture_id
  where b.course_revision_id = chosen_revision
  having min(b.position) = 1 and max(b.position) = count(*)
    and bool_and(l.course_edition_id = chosen_edition and l.status = 'published'
      and l.availability_status in ('official_source', 'temporarily_unavailable')
      and btrim(l.slug) <> '');
  if items is null then return null; end if;
  return encode(sha256(convert_to('[' || header || ',' || items || ']', 'UTF8')), 'hex');
end;
$$;
revoke all on function private.lock_catalog_review_source(bigint) from public, anon, authenticated, service_role;

create or replace function private.catalog_metadata_snapshot(requested_actor uuid, requested_role text)
returns jsonb language sql security invoker set search_path = '' as $$
  select jsonb_build_object(
    'schemaVersion', 1,
    'approvalGuardVersion', 1,
    'actor', jsonb_build_object('id', requested_actor, 'role', requested_role),
    'drafts', coalesce((select jsonb_agg(jsonb_build_object(
      'id', draft.id, 'courseId', draft.course_id,
      'canonicalTitleAtReview', draft.canonical_title_at_review,
      'version', draft.version, 'baseRevision', draft.base_revision, 'state', draft.state,
      'before', draft.before_metadata, 'after', draft.after_metadata,
      'reason', draft.reason, 'reviewNote', draft.review_note,
      'approvalSourceVersion', case when draft.state = 'approved' then (
        select a.source_version from private.catalog_metadata_audit a
        where a.draft_id = draft.id and a.version = draft.version and a.action = 'approve'
          and a.learning_object_id = draft.learning_object_id and a.actor_id = draft.reviewer_id
          and a.after_metadata = draft.after_metadata and a.source_digest is not null
      ) end,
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

create or replace function private.command_admin_catalog_metadata_core(request_payload jsonb)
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
  current_digest text;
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
    or (request_payload - array['actorId', 'learningObjectId', 'baselineMetadata', 'action', 'requestId', 'draftId', 'courseId', 'expectedVersion', 'expectedPublishedRevision', 'canonicalTitleAtReview', 'metadata', 'reason', 'note', 'checks', 'sourceDigest', 'sourceVersion', 'approvalGuardVersion']) <> '{}'::jsonb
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
  -- An older RPC rejects the unknown key, even after a successful GET.
  -- This marker is for compatibility, not authorization.
  if request_payload ? 'approvalGuardVersion' and request_payload->'approvalGuardVersion' is distinct from '1'::jsonb then
    raise exception using errcode = 'P0001', message = 'approval_guard_unavailable';
  end if;
  if action_value in ('approve', 'publish') then
    if jsonb_typeof(request_payload->'sourceDigest') is distinct from 'string'
      or jsonb_typeof(request_payload->'sourceVersion') is distinct from 'string'
      or request_payload->>'sourceDigest' !~ '^[a-f0-9]{64}$'
      or request_payload->>'sourceVersion' !~ '^[a-f0-9]{64}$' then
      raise exception using errcode = 'P0001', message = 'source_changed';
    end if;
  elsif request_payload ?| array['sourceDigest', 'sourceVersion'] then
    raise exception using errcode = '22023', message = 'invalid_command';
  end if;
  normalized_command := request_payload - array['actorId', 'learningObjectId', 'baselineMetadata', 'approvalGuardVersion'];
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
    if action_value in ('approve', 'publish') then
      current_digest := private.lock_catalog_review_source(object_id_value);
      if current_digest is null or current_digest is distinct from request_payload->>'sourceDigest' then
        raise exception using errcode = 'P0001', message = 'source_changed';
      end if;
    end if;
    if action_value = 'publish' then
      -- A fresh browser must not be able to bless an old decision by merely
      -- loading the new source. Match the immutable approval, not the latest GET.
      if not exists (
        select 1 from private.catalog_metadata_audit a
        where a.draft_id = draft.id and a.version = draft.version and a.action = 'approve'
          and a.learning_object_id = object_id_value and a.actor_id = draft.reviewer_id
          and a.after_metadata = draft.after_metadata
          and a.source_digest = current_digest and a.source_version = request_payload->>'sourceVersion'
      ) then
        raise exception using errcode = 'P0001', message = 'source_changed';
      end if;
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
    note, before_metadata, after_metadata, self_review, source_digest, source_version
  ) values (
    draft.id, object_id_value, course_slug, action_value, draft.version, actor_id_value, occurred_at_value,
    note_value, before_action_metadata, draft.after_metadata,
    action_value in ('approve', 'request_changes', 'publish') and draft.editor_id = actor_id_value,
    current_digest, request_payload->>'sourceVersion'
  );
  insert into private.catalog_metadata_requests (actor_id, request_id, command_payload, result_draft_id, result_version)
  values (actor_id_value, request_id_value, normalized_command, draft.id, draft.version);
  return private.catalog_metadata_snapshot(actor_id_value, role_value);
end;
$$;
revoke all on function private.command_admin_catalog_metadata_core(jsonb) from public, anon, authenticated, service_role;
grant execute on function private.command_admin_catalog_metadata_core(jsonb) to service_role;
