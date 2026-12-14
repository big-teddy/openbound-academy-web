-- LOCAL RELEASE CANDIDATE ONLY. Not part of the dev installation.
-- Never run against a populated service without a separately reviewed DB window.
-- One explicit transaction; preserve every snapshot and every membership row.
begin;
set local lock_timeout = '2s';
set local statement_timeout = '20s';
set local search_path = pg_catalog, pg_temp;

do $preflight$
declare
  rel regclass := 'private.source_collection_snapshots'::regclass;
  previous text;
begin
  if not exists (
    select 1 from pg_proc p where p.oid='public.persist_source_collection_inventory(jsonb)'::regprocedure
      and not p.prosecdef and p.proconfig=array['search_path=""']
      and encode(sha256(convert_to(p.prosrc,'UTF8')), 'hex')='4a9c3ec7af5e217f146df66af35d87f1ee18436906d0c6a8598dda8339f88b0f'
      and not has_function_privilege('anon',p.oid,'execute')
      and not has_function_privilege('authenticated',p.oid,'execute')
      and has_function_privilege('service_role',p.oid,'execute')
  ) then raise exception 'inventory_predecessor_mismatch'; end if;
  if not exists (select 1 from pg_proc p
      where p.oid='public.publish_reviewed_catalog_change(jsonb)'::regprocedure and p.prosecdef
        and p.proconfig=array['search_path=""']
        and encode(sha256(convert_to(p.prosrc,'UTF8')), 'hex')='e6581e7ddde7bc62f7b7bd8125412e619acd82ceded6be1e1e8b5d4c3206fe23'
        and not has_function_privilege('anon',p.oid,'execute')
        and not has_function_privilege('authenticated',p.oid,'execute')
        and has_function_privilege('service_role',p.oid,'execute'))
     or (select count(*) from pg_proc p join pg_namespace n on n.oid=p.pronamespace
           where n.nspname='private' and (p.proname, encode(sha256(convert_to(p.prosrc,'UTF8')), 'hex')) in (
            ('enforce_source_candidate_catalog_authority','a517fbc35b06a202f9775622966d9c1e7bbd72fd61bfd954ef108eb44516b89d'),
            ('enforce_active_catalog_reviewer','595448a0e139477d2caadc0efa13ac1f9e7ad0beb03a12d8a44239f24deb4808'),
            ('commit_source_collection_snapshot','e03399a9c540fd7f641d6fe38a3f8a31e4123aa12e7b135e5691a8cdfa27b880')))<>3
     or (select count(*) from pg_trigger t where t.tgrelid='private.source_candidate_publications'::regclass
        and t.tgenabled in ('A','O') and t.tgtype=23 and t.tgqual is null and not t.tgisinternal
        and t.tgfoid in ('private.enforce_source_candidate_catalog_authority()'::regprocedure,
                         'private.enforce_active_catalog_reviewer()'::regprocedure))<>2
    then raise exception 'inventory_publication_predecessor_mismatch'; end if;
  if exists(select 1 from private.source_sync_runs where status='running') then
    raise exception 'inventory_writer_active';
  end if;

  -- Exact-content reuse is legitimate after an intervening revision. Keep
  -- uniqueness for live/staged copies and retain the one-committed guard.
  select conname into strict previous from pg_constraint
    where conrelid=rel and contype='u'
      and pg_get_constraintdef(oid)='UNIQUE (official_source_id, collection_external_id, snapshot_hash)';
  if not exists(select 1 from pg_index i where i.indrelid=rel and i.indisunique and i.indisvalid
      and i.indisready and i.indexrelid='private.source_collection_snapshots_one_committed_idx'::regclass
      and pg_get_expr(i.indpred,rel)='(state = ''committed''::text)') then
    raise exception 'missing_single_active_guard';
  end if;
  create unique index source_inventory_active_hash on private.source_collection_snapshots
    (official_source_id, collection_external_id, snapshot_hash) where state in ('staged','committed');
  execute format('alter table private.source_collection_snapshots drop constraint %I restrict',previous);
end;
$preflight$;

create unique index source_inventory_one_observation on private.source_sync_runs
  (official_source_id,(metadata->>'collectionExternalId'),(metadata->>'inventoryClock'))
  where metadata ? 'inventoryClock' and status='succeeded';

create or replace function public.persist_source_collection_inventory(
  request_payload jsonb
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  connector private.source_connectors%rowtype;
  official_source public.official_sources%rowtype;
  run_id bigint;
  snapshot_id bigint;
  current_snapshot_hash text;
  observed_at timestamptz;
  refresh_due_at timestamptz;
  membership_count integer;
  candidate_count integer;
  unavailable_candidate_count integer;
  collection_key text;
  playlist_key text;
  observation_clock text;
  request_digest text;
  latest private.source_sync_runs%rowtype;
  active private.source_collection_snapshots%rowtype;
  latest_item_at timestamptz;
  changed_candidates integer := 0;
  saved_candidates integer := 0;
  related_only integer := 0;
  latest_review_queue integer := 0;
  created_new_snapshot boolean := false;
begin
  if jsonb_typeof(request_payload) is distinct from 'object' then
    raise exception 'source_persistence_payload_required';
  end if;
  if (request_payload->'schemaVersion' in ('1'::jsonb,'2'::jsonb)) is not true then
    raise exception 'source_persistence_schema_version_unsupported';
  end if;
  if (request_payload ->> 'persistenceEligible') is distinct from 'true'
    or (request_payload ->> 'activationEligible') is distinct from 'false'
    or (request_payload ->> 'publicationImpact') is distinct from 'none'
    or (request_payload ->> 'homeImpact') is distinct from 'none' then
    raise exception 'source_persistence_fail_closed_flags_required';
  end if;

  select source_connectors.*
  into connector
  from private.source_connectors
  where connector_key = request_payload ->> 'sourceConnectorKey'
  for share;

  if not found or connector.authority_state <> 'approved' then
    raise exception 'source_connector_not_approved';
  end if;
  if connector.source_policy_key is distinct from request_payload ->> 'sourcePolicyKey' then
    raise exception 'source_connector_policy_mismatch';
  end if;

  select official_sources.*
  into official_source
  from public.official_sources
  where id = connector.official_source_id
  for share;

  if not found or official_source.source_state <> 'approved' or official_source.auto_publish then
    raise exception 'official_source_not_safe_for_staging';
  end if;

  if coalesce(request_payload ->> 'collectionExternalId', '') = ''
    or coalesce(request_payload ->> 'providerCollectionId', '') = ''
    or request_payload ->> 'inventoryScope' <> 'api_visible_public_exact_playlist'
    or coalesce(request_payload ->> 'snapshotHash', '') !~ '^[a-f0-9]{64}$' then
    raise exception 'source_collection_identity_invalid';
  end if;

  observed_at := (request_payload ->> 'observedAt')::timestamptz;
  refresh_due_at := (request_payload ->> 'refreshDueAt')::timestamptz;
  if refresh_due_at <= observed_at
    or refresh_due_at > observed_at + interval '30 days' then
    raise exception 'source_collection_retention_window_invalid';
  end if;

  if jsonb_typeof(request_payload -> 'memberships') is distinct from 'array'
    or jsonb_typeof(request_payload -> 'candidates') is distinct from 'array' then
    raise exception 'source_collection_arrays_required';
  end if;

  membership_count := jsonb_array_length(request_payload -> 'memberships');
  candidate_count := jsonb_array_length(request_payload -> 'candidates');
  if membership_count <> (request_payload ->> 'membershipCount')::integer
    or candidate_count < 1 then
    raise exception 'source_collection_count_mismatch';
  end if;

  if exists (
    select 1
    from jsonb_array_elements(request_payload -> 'candidates') as candidate
    where candidate ->> 'reviewState' is distinct from 'pending'
      or candidate ->> 'publicationEligible' is distinct from 'false'
      or jsonb_typeof(candidate #> '{classification,reasons}') is distinct from 'array'
  ) then
    raise exception 'source_candidate_review_hold_required';
  end if;

  collection_key := request_payload->>'collectionExternalId';
  playlist_key := 'playlist:' || (request_payload->>'providerCollectionId');
  if current_setting('transaction_isolation') <> 'read committed' then
    raise exception 'inventory_requires_read_committed';
  end if;
  if observed_at is null or refresh_due_at is null or not isfinite(observed_at)
    or not isfinite(refresh_due_at) or observed_at > clock_timestamp() + interval '5 minutes'
    or refresh_due_at <= clock_timestamp() or candidate_count is null or membership_count is null
    or (request_payload->>'membershipCount')::int is distinct from membership_count
    or request_payload->>'inventoryScope' is distinct from 'api_visible_public_exact_playlist'
    or length(collection_key) > 200 or btrim(collection_key)=''
    or length(playlist_key) > 240 or btrim(request_payload->>'providerCollectionId')=''
  then raise exception 'source_observation_invalid'; end if;
  -- One parent, one video candidate per distinct video. Repeated positions
  -- for the same video are still real separate playlist memberships.
  if (select count(*) from jsonb_array_elements(request_payload->'candidates') c
        where c->>'itemKind'='playlist' and c->>'externalItemId'=playlist_key
          and c->>'externalParentId' is null) <> 1
    or (select count(distinct c->>'externalItemId') from jsonb_array_elements(request_payload->'candidates') c) <> candidate_count
    or exists (
      select 1 from jsonb_array_elements(request_payload->'candidates') c
      where (c->>'payloadHash' ~ '^[a-f0-9]{64}$') is not true or
        ((c->>'itemKind'='playlist' and c->>'externalItemId'=playlist_key) or
         (c->>'itemKind'='video' and c->>'externalParentId'=playlist_key
          and c->>'externalItemId' ~ '^[A-Za-z0-9_-]{11}$')) is not true
    ) or exists (
      select 1 from (
        select distinct item->>'itemExternalId' as id from jsonb_array_elements(request_payload->'memberships') item
      ) m full join (
        select c->>'externalItemId' as id from jsonb_array_elements(request_payload->'candidates') c
         where c->>'itemKind'='video'
      ) vids using(id) where m.id is null or vids.id is null
    ) then raise exception 'source_inventory_mismatch'; end if;

  -- Serialize across playlists of a source, including the first occurrence.
  -- Waiting is unnecessary: the caller can inspect the last confirmed run.
  if not pg_try_advisory_xact_lock(hashtextextended('oa:source-inventory:'||connector.official_source_id::text,0)) then
    raise exception using errcode='40001', message='source_inventory_busy';
  end if;
  select s.* into active from private.source_collection_snapshots s
    where s.official_source_id=connector.official_source_id
      and s.collection_external_id=collection_key and s.state='committed' for update;
  if (active.id is not null and active.provider_collection_id is distinct from request_payload->>'providerCollectionId')
    or exists (select 1 from private.source_collection_snapshots x
        where x.official_source_id=connector.official_source_id
          and x.provider_collection_id=request_payload->>'providerCollectionId'
          and x.state='committed' and x.collection_external_id<>collection_key)
    or exists (select 1 from private.source_candidates p
        join private.source_sync_runs sr on sr.id=p.last_sync_run_id
        where p.official_source_id=connector.official_source_id and p.external_item_id=playlist_key
          and sr.source_connector_id is distinct from connector.id)
  then raise exception 'source_collection_binding_changed'; end if;
  observation_clock:=to_char(observed_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"');
  request_digest:=encode(sha256(convert_to((request_payload-'schemaVersion')::text,'UTF8')),'hex');
  select sr.* into latest from private.source_sync_runs sr
    where sr.official_source_id=connector.official_source_id and sr.metadata->>'collectionExternalId'=collection_key
      and sr.metadata ? 'inventoryClock' and sr.status='succeeded'
    order by (sr.metadata->>'inventoryClock') desc limit 1;
  select p.payload_observed_at into latest_item_at from private.source_candidates p
    where p.official_source_id=connector.official_source_id and p.external_item_id=playlist_key;
  if observed_at < greatest(latest_item_at,active.observed_at,(latest.metadata->>'inventoryClock')::timestamptz) then
    raise exception 'source_observation_stale';
  end if;
  if latest.metadata->>'inventoryClock'=observation_clock
    and latest.metadata->>'inventoryDigest'=request_digest
    and (latest.metadata->>'inventorySnapshotId')::bigint=active.id
    and latest.source_connector_id=connector.id and active.snapshot_hash=request_payload->>'snapshotHash'
  then
    return jsonb_build_object('runId',latest.id,'snapshotId',active.id,'createdNewSnapshot',false,
      'candidateCount',candidate_count,'activationChanged',false,'publicationChanged',false,'homeChanged',false,
      'relatedOnly',(latest.metadata->>'relatedOnly')::int,'replayed',true,
      'heldAtReceipt',latest.held_count,'changedCandidates',latest.changed_count);
  end if;
  if observed_at=greatest(latest_item_at,active.observed_at,(latest.metadata->>'inventoryClock')::timestamptz) then
    raise exception 'source_observation_ambiguous';
  end if;
  if active.snapshot_hash=request_payload->>'snapshotHash' and (
    active.membership_count<>membership_count or exists (
      select 1 from (select * from private.source_collection_memberships where source_collection_memberships.snapshot_id=active.id) x
      full join jsonb_array_elements(request_payload->'memberships') m on x.membership_external_id=m->>'membershipExternalId'
      where x.membership_external_id is null or m is null
        or x.item_external_id is distinct from m->>'itemExternalId'
        or x.position is distinct from (m->>'position')::int
        or x.normalized_payload_hash is distinct from m->>'normalizedPayloadHash'
        or x.item_owner_channel_id is distinct from nullif(m->>'itemOwnerChannelId','')
        or x.item_added_at is distinct from nullif(m->>'itemAddedAt','')::timestamptz
        or x.item_published_at is distinct from nullif(m->>'itemPublishedAt','')::timestamptz
        or x.availability is distinct from coalesce(nullif(m->>'availability',''),'unknown')
        or x.embed_capability is distinct from coalesce(nullif(m->>'embedCapability',''),'unknown')
    )
  ) then raise exception 'source_snapshot_mismatch'; end if;

  perform 1 from private.source_candidates old
    join jsonb_array_elements(request_payload->'candidates') c on old.external_item_id=c->>'externalItemId'
    where old.official_source_id=connector.official_source_id order by old.id for update of old;
  -- Only the original parent may replace the review payload, and even it
  -- cannot refresh a changed item under its old proof. Another playlist adds
  -- membership only. Conflicting recordings require reconciliation first.
  if exists (
    select 1 from private.source_candidates old
    join jsonb_array_elements(request_payload->'candidates') c on old.external_item_id=c->>'externalItemId'
    where old.official_source_id=connector.official_source_id and (
      old.item_kind is distinct from c->>'itemKind' or
      (old.external_parent_id is not distinct from c->>'externalParentId' and old.payload_observed_at >= observed_at)
      or ((old.external_parent_id is distinct from c->>'externalParentId' or old.payload_hash=c->>'payloadHash') and (
        old.source_title is distinct from c->>'sourceTitle' or old.source_url is distinct from c->>'sourceUrl'
        or old.source_description is distinct from coalesce(c->>'sourceDescription','')
        or old.duration_seconds is distinct from nullif(c->>'durationSeconds','')::integer
        or old.published_at is distinct from nullif(c->>'publishedAt','')::timestamptz
        or old.availability is distinct from coalesce(nullif(c->>'availability',''),'available')
        or old.normalized_payload->>'embedCapability' is distinct from c->>'embedCapability'
        or (old.payload_hash=c->>'payloadHash' and (
          old.normalized_payload->'officialAuthority' is distinct from coalesce(c->'officialAuthority','null'::jsonb)
          or old.normalized_payload->'classification' is distinct from c->'classification'
          or old.normalized_payload->'thumbnail' is distinct from coalesce(c->'thumbnail','null'::jsonb)))
      ))
    )
  ) then raise exception 'source_candidate_evidence_conflict'; end if;

  select count(*) filter(where old.external_parent_id is distinct from c->>'externalParentId'),
    count(*) filter(where old.external_parent_id is not distinct from c->>'externalParentId' and old.payload_hash<>c->>'payloadHash')
  into related_only,changed_candidates from private.source_candidates old
    join jsonb_array_elements(request_payload->'candidates') c on old.external_item_id=c->>'externalItemId'
    where old.official_source_id=connector.official_source_id;

  insert into private.source_sync_runs (
    official_source_id,
    source_connector_id,
    adapter_key,
    sync_scope,
    metadata
  ) values (
    connector.official_source_id,
    connector.id,
    connector.adapter_key,
    'full_audit',
    jsonb_build_object(
      'collectionExternalId', request_payload ->> 'collectionExternalId',
      'snapshotHash', request_payload ->> 'snapshotHash',
      'requestRegion', request_payload ->> 'requestRegion',
      'publicationImpact', 'none',
      'homeImpact', 'none'
    )
  )
  returning id into run_id;

  select source_collection_snapshots.id
  into snapshot_id
  from private.source_collection_snapshots
  where official_source_id = connector.official_source_id
    and collection_external_id = request_payload ->> 'collectionExternalId'
    and snapshot_hash = request_payload ->> 'snapshotHash'
    and state = 'committed';

  if snapshot_id is null then
    select source_collection_snapshots.snapshot_hash
    into current_snapshot_hash
    from private.source_collection_snapshots
    where official_source_id = connector.official_source_id
      and collection_external_id = request_payload ->> 'collectionExternalId'
      and state = 'committed';

    insert into private.source_collection_snapshots (
      official_source_id,
      source_sync_run_id,
      collection_external_id,
      provider_collection_id,
      inventory_scope,
      snapshot_hash,
      expected_prior_snapshot_hash,
      membership_count,
      observed_at,
      refresh_due_at
    ) values (
      connector.official_source_id,
      run_id,
      request_payload ->> 'collectionExternalId',
      request_payload ->> 'providerCollectionId',
      request_payload ->> 'inventoryScope',
      request_payload ->> 'snapshotHash',
      current_snapshot_hash,
      membership_count,
      observed_at,
      refresh_due_at
    )
    returning id into snapshot_id;

    insert into private.source_collection_memberships (
      snapshot_id,
      membership_external_id,
      item_external_id,
      position,
      item_owner_channel_id,
      item_added_at,
      item_published_at,
      availability,
      embed_capability,
      normalized_payload_hash
    )
    select
      snapshot_id,
      membership ->> 'membershipExternalId',
      membership ->> 'itemExternalId',
      (membership ->> 'position')::integer,
      nullif(membership ->> 'itemOwnerChannelId', ''),
      nullif(membership ->> 'itemAddedAt', '')::timestamptz,
      nullif(membership ->> 'itemPublishedAt', '')::timestamptz,
      coalesce(nullif(membership ->> 'availability', ''), 'unknown'),
      coalesce(nullif(membership ->> 'embedCapability', ''), 'unknown'),
      membership ->> 'normalizedPayloadHash'
    from jsonb_array_elements(request_payload -> 'memberships') as membership;

    perform private.commit_source_collection_snapshot(snapshot_id, current_snapshot_hash);
    created_new_snapshot := true;
  end if;

  insert into private.source_candidates (
    official_source_id,
    last_sync_run_id,
    source_snapshot_id,
    external_item_id,
    external_parent_id,
    item_kind,
    source_title,
    source_description,
    source_url,
    published_at,
    duration_seconds,
    thumbnail_url,
    thumbnail_width,
    thumbnail_height,
    classification,
    classification_confidence,
    classification_reasons,
    review_state,
    availability,
    payload_hash,
    normalized_payload,
    payload_observed_at,
    payload_refresh_due_at,
    first_seen_at,
    last_seen_at
  )
  select
    connector.official_source_id,
    run_id,
    snapshot_id,
    candidate ->> 'externalItemId',
    nullif(candidate ->> 'externalParentId', ''),
    candidate ->> 'itemKind',
    candidate ->> 'sourceTitle',
    coalesce(candidate ->> 'sourceDescription', ''),
    candidate ->> 'sourceUrl',
    nullif(candidate ->> 'publishedAt', '')::timestamptz,
    nullif(candidate ->> 'durationSeconds', '')::integer,
    nullif(candidate #>> '{thumbnail,url}', ''),
    nullif(candidate #>> '{thumbnail,width}', '')::integer,
    nullif(candidate #>> '{thumbnail,height}', '')::integer,
    candidate #>> '{classification,classification}',
    (candidate #>> '{classification,confidence}')::numeric,
    candidate #> '{classification,reasons}',
    'pending',
    coalesce(nullif(candidate ->> 'availability', ''), 'available'),
    candidate ->> 'payloadHash',
    jsonb_build_object(
      'externalItemId', candidate -> 'externalItemId',
      'externalParentId', candidate -> 'externalParentId',
      'itemKind', candidate -> 'itemKind',
      'sourceTitle', candidate -> 'sourceTitle',
      'sourceDescription', candidate -> 'sourceDescription',
      'sourceUrl', candidate -> 'sourceUrl',
      'publishedAt', candidate -> 'publishedAt',
      'durationSeconds', candidate -> 'durationSeconds',
      'thumbnail', candidate -> 'thumbnail',
      'officialAuthority', candidate -> 'officialAuthority',
      'availability', candidate -> 'availability',
      'embedCapability', candidate -> 'embedCapability',
      'classification', candidate -> 'classification'
    ),
    observed_at,
    refresh_due_at,
    observed_at,
    observed_at
  from jsonb_array_elements(request_payload -> 'candidates') as candidate
  on conflict (official_source_id, external_item_id) do update set
    last_sync_run_id = excluded.last_sync_run_id,
    source_snapshot_id = excluded.source_snapshot_id,
    external_parent_id = excluded.external_parent_id,
    item_kind = excluded.item_kind,
    source_title = excluded.source_title,
    source_description = excluded.source_description,
    source_url = excluded.source_url,
    published_at = excluded.published_at,
    duration_seconds = excluded.duration_seconds,
    thumbnail_url = excluded.thumbnail_url,
    thumbnail_width = excluded.thumbnail_width,
    thumbnail_height = excluded.thumbnail_height,
    classification = excluded.classification,
    classification_confidence = excluded.classification_confidence,
    classification_reasons = excluded.classification_reasons,
    review_state = case
      when source_candidates.payload_hash = excluded.payload_hash
        then source_candidates.review_state
      else 'pending'
    end,
    availability = excluded.availability,
    payload_hash = excluded.payload_hash,
    normalized_payload = excluded.normalized_payload,
    payload_observed_at = excluded.payload_observed_at,
    payload_refresh_due_at = excluded.payload_refresh_due_at,
    last_seen_at = excluded.last_seen_at,
    reviewed_at = case
      when source_candidates.payload_hash = excluded.payload_hash
        then source_candidates.reviewed_at
      else null
    end,
    reviewed_by = case
      when source_candidates.payload_hash = excluded.payload_hash
        then source_candidates.reviewed_by
      else null
    end
  where source_candidates.external_parent_id is not distinct from excluded.external_parent_id
    and source_candidates.payload_observed_at < excluded.payload_observed_at;
  get diagnostics saved_candidates = row_count;
  if saved_candidates+related_only<>candidate_count then raise exception 'inventory_candidates_changed'; end if;

  select count(*) into latest_review_queue from private.source_candidates old
    where old.official_source_id=connector.official_source_id and old.last_sync_run_id=run_id
      and old.review_state in ('pending','held');
  select count(*)
  into unavailable_candidate_count
  from jsonb_array_elements(request_payload -> 'candidates') as candidate
  where coalesce(candidate ->> 'availability', 'available') <> 'available';

  update private.source_sync_runs
  set
    status = 'succeeded',
    finished_at = now(),
    discovered_count = candidate_count,
    changed_count = changed_candidates,
    held_count = latest_review_queue,
    metadata = metadata || jsonb_build_object('inventoryClock',observation_clock,'inventoryDigest',request_digest,
      'inventoryPolicyKey',connector.source_policy_key,'inventorySnapshotId',snapshot_id,'relatedOnly',related_only),
    unavailable_count = unavailable_candidate_count
  where id = run_id;

  return jsonb_build_object(
    'runId', run_id,
    'snapshotId', snapshot_id,
    'createdNewSnapshot', created_new_snapshot,
    'candidateCount', candidate_count,
    'relatedOnly',related_only, 'replayed',false,
    'heldAtReceipt',latest_review_queue,'changedCandidates',changed_candidates,
    'activationChanged', false,
    'publicationChanged', false,
    'homeChanged', false
  );
end;
$$;

revoke execute on function public.persist_source_collection_inventory(jsonb)
  from public, anon, authenticated;
grant execute on function public.persist_source_collection_inventory(jsonb)
  to service_role;

-- Keep the prior review, audit, target and idempotency checks intact.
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
  if coalesce((request_payload ->> 'schemaVersion')::integer, 0) not in (1,2) then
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

  -- The hash identifies the candidate, not its membership in a dated list.
  -- Require the exact observation reviewed, even on A -> B -> A. An old
  -- caller cannot publish an inventory row; v2 also fails on an old DB.
  if candidate.source_snapshot_id is not null
     or candidate.external_parent_id like 'playlist:%'
     or candidate.external_item_id like 'playlist:%'
     or exists (select 1 from private.source_sync_runs r
       where r.id=candidate.last_sync_run_id and r.metadata ? 'collectionExternalId') then
    if request_payload->'schemaVersion' is distinct from '2'::jsonb
       or candidate.source_snapshot_id is null or candidate.last_sync_run_id is null
       or request_payload->'sourceSnapshotId' is distinct from to_jsonb(candidate.source_snapshot_id)
       or request_payload->'sourceRunId' is distinct from to_jsonb(candidate.last_sync_run_id) then
      raise exception 'catalog_change_review_observation_changed';
    end if;
    -- Do not wait for the collector while holding a candidate row lock.
    if current_setting('transaction_isolation') <> 'read committed'
      or not pg_try_advisory_xact_lock(hashtextextended('oa:source-inventory:'||candidate.official_source_id::text,0)) then
      raise exception using errcode='40001',message='catalog_change_review_inventory_busy';
    end if;
    perform 1 from private.source_collection_snapshots s
      join private.source_sync_runs r on r.id=candidate.last_sync_run_id
        and r.official_source_id=s.official_source_id and r.status='succeeded'
      join private.source_connectors c on c.id=r.source_connector_id
        and c.official_source_id=s.official_source_id and c.authority_state='approved'
      join public.official_sources o on o.id=s.official_source_id and o.source_state='approved' and not o.auto_publish
      where s.id=candidate.source_snapshot_id and s.official_source_id=candidate.official_source_id
        and s.state='committed' and s.inventory_scope='api_visible_public_exact_playlist'
        and r.metadata->>'collectionExternalId'=s.collection_external_id
        and r.metadata->>'snapshotHash'=s.snapshot_hash
        and r.metadata->>'inventoryPolicyKey'=c.source_policy_key
        and r.metadata->>'inventorySnapshotId'=s.id::text
        and r.metadata->>'inventoryClock'=to_char(candidate.payload_observed_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"')
        and candidate.payload_refresh_due_at>clock_timestamp()
        and candidate.normalized_payload #>> '{officialAuthority,status}'='verified'
        and ((candidate.item_kind='playlist' and candidate.external_item_id='playlist:'||s.provider_collection_id
             and s.membership_count>0)
          or (candidate.item_kind='video' and candidate.external_parent_id='playlist:'||s.provider_collection_id
            and exists (select 1 from private.source_collection_memberships m
              where m.snapshot_id=s.id and m.item_external_id=candidate.external_item_id
                and m.availability=candidate.availability
                and m.embed_capability='embed_candidate'
                and candidate.normalized_payload->>'embedCapability'='embed_candidate'
                and (m.item_owner_channel_id is null or m.item_owner_channel_id=c.provider_external_id)
              for share of m)))
      for share of s,r,c,o;
    if not found then raise exception 'catalog_change_review_membership_stale'; end if;
  elsif request_payload->>'schemaVersion'='2' or request_payload ?| array['sourceRunId','sourceSnapshotId'] then
    raise exception 'catalog_change_review_observation_changed';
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

  -- A course URL proves the course, not the recording. A session announcement
  -- also needs the exact published revision, lesson and canonical video URL.
  -- Do not infer a playable binding from a slug, ordinal or shared parent.
  if request_payload->'schemaVersion'='2'::jsonb then
    if requested_course_edition_id is not null then
      perform 1 from public.course_editions e
        join public.course_revisions rev on rev.id=e.published_revision_id and rev.course_edition_id=e.id
        where e.id=requested_course_edition_id and e.course_id=target_object.id
          and e.status='published' and rev.status='published'
          and request_payload->'targetRevisionId'=to_jsonb(rev.id)
        for share of e,rev;
      if not found then raise exception 'catalog_change_review_revision_changed'; end if;
    elsif request_payload ? 'targetRevisionId' then
      raise exception 'catalog_change_review_revision_changed';
    end if;
    if requested_lecture_id is not null then
      perform 1 from public.lectures l
        join public.revision_lectures b on b.lecture_id=l.id
        where l.id=requested_lecture_id and l.course_edition_id=requested_course_edition_id
          and to_jsonb(b.course_revision_id)=request_payload->'targetRevisionId'
          and l.status='published' and l.availability_status='official_source'
          and candidate.item_kind='video' and l.source_url=candidate.source_url
          and l.source_url='https://www.youtube.com/watch?v='||candidate.external_item_id
        for share of l,b;
      if not found then raise exception 'catalog_change_review_lecture_source_mismatch'; end if;
    end if;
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

commit;
