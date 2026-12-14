-- Bind reviewed academic programs to exact provider endpoints. The connector is
-- operational metadata and never becomes a learner-facing catalog object.

insert into public.official_sources (
  university_id,
  provider_kind,
  external_source_id,
  display_name,
  canonical_url,
  official_evidence_url,
  trust_tier,
  content_scope,
  adapter_profile_key,
  global_policy_binding,
  ingestion_enabled,
  auto_publish,
  source_state
)
select
  universities.id,
  'official_site',
  'stanford-online',
  'Stanford Online',
  'https://online.stanford.edu/',
  'https://online.stanford.edu/',
  'official_unit',
  'official Stanford online courses and lectures',
  'official-site-course-v1',
  'global-source-policy-v1',
  false,
  false,
  'approved'
from public.universities
where universities.slug = 'stanford'
on conflict (provider_kind, external_source_id) do update set
  display_name = excluded.display_name,
  canonical_url = excluded.canonical_url,
  official_evidence_url = excluded.official_evidence_url,
  content_scope = excluded.content_scope,
  ingestion_enabled = false,
  auto_publish = false,
  source_state = 'approved';

create table private.source_connectors (
  id bigint generated always as identity primary key,
  official_source_id bigint not null references public.official_sources(id) on delete restrict,
  connector_key text not null unique
    check (connector_key ~ '^youtube:UC[A-Za-z0-9_-]{20,}$'),
  source_policy_key text not null,
  provider_kind text not null check (provider_kind = 'youtube_channel'),
  provider_external_id text not null
    check (provider_external_id ~ '^UC[A-Za-z0-9_-]{20,}$'),
  canonical_url text not null,
  official_evidence_url text not null,
  adapter_key text not null check (adapter_key = 'youtube-data-api-v3'),
  authority_state text not null default 'held'
    check (authority_state in ('approved', 'held', 'retired')),
  monitoring_enabled boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (provider_kind, provider_external_id),
  unique (id, official_source_id),
  check (connector_key = 'youtube:' || provider_external_id),
  check (not monitoring_enabled or authority_state = 'approved')
);

insert into private.source_connectors (
  official_source_id,
  connector_key,
  source_policy_key,
  provider_kind,
  provider_external_id,
  canonical_url,
  official_evidence_url,
  adapter_key,
  authority_state,
  monitoring_enabled
)
select
  official_sources.id,
  connector.connector_key,
  connector.source_policy_key,
  'youtube_channel',
  connector.provider_external_id,
  'https://www.youtube.com/channel/' || connector.provider_external_id,
  connector.official_evidence_url,
  'youtube-data-api-v3',
  'approved',
  false
from public.official_sources
join (values
  (
    'mit-ocw',
    'youtube:UCEBb1b_L6zDS3xTUrIALZOw',
    'mit_ocw',
    'UCEBb1b_L6zDS3xTUrIALZOw',
    'https://ocw.mit.edu/'
  ),
  (
    'open-yale-courses',
    'youtube:UC4EY_qnSeAP1xGsh61eOoJA',
    'open_yale_courses',
    'UC4EY_qnSeAP1xGsh61eOoJA',
    'https://oyc.yale.edu/'
  ),
  (
    'stanford-online',
    'youtube:UCBa5G_ESCn8Yd4vw5U-gIcg',
    'stanford_online',
    'UCBa5G_ESCn8Yd4vw5U-gIcg',
    'https://cs336.stanford.edu/'
  )
) as connector(
  official_source_external_id,
  connector_key,
  source_policy_key,
  provider_external_id,
  official_evidence_url
) on official_sources.external_source_id = connector.official_source_external_id
  and official_sources.provider_kind = 'official_site'
on conflict (provider_kind, provider_external_id) do update set
  official_source_id = excluded.official_source_id,
  connector_key = excluded.connector_key,
  source_policy_key = excluded.source_policy_key,
  canonical_url = excluded.canonical_url,
  official_evidence_url = excluded.official_evidence_url,
  adapter_key = excluded.adapter_key,
  authority_state = 'approved',
  monitoring_enabled = false,
  updated_at = now();

alter table private.source_sync_runs
  add column source_connector_id bigint not null;

alter table private.source_sync_runs
  add constraint source_sync_runs_connector_source_fkey
  foreign key (source_connector_id, official_source_id)
  references private.source_connectors(id, official_source_id)
  on delete restrict;

create index source_sync_runs_connector_started_idx
  on private.source_sync_runs(source_connector_id, started_at desc);

alter table private.source_candidates
  drop constraint source_candidates_availability_check,
  add constraint source_candidates_availability_check
    check (availability in (
      'available',
      'unlisted_via_exact_playlist',
      'unavailable_or_restricted',
      'unknown',
      'unavailable'
    )),
  add constraint source_candidates_payload_hash_format
    check (payload_hash ~ '^[a-f0-9]{64}$');

alter table private.source_connectors enable row level security;
alter table private.source_connectors force row level security;

revoke all on table private.source_connectors from public, anon, authenticated;
revoke all on sequence private.source_connectors_id_seq from public, anon, authenticated;

grant all on table private.source_connectors to service_role;
grant usage, select on sequence private.source_connectors_id_seq to service_role;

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
  created_new_snapshot boolean := false;
begin
  if jsonb_typeof(request_payload) is distinct from 'object' then
    raise exception 'source_persistence_payload_required';
  end if;
  if coalesce((request_payload ->> 'schemaVersion')::integer, 0) <> 1 then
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
    end;

  select count(*)
  into unavailable_candidate_count
  from jsonb_array_elements(request_payload -> 'candidates') as candidate
  where coalesce(candidate ->> 'availability', 'available') <> 'available';

  update private.source_sync_runs
  set
    status = 'succeeded',
    finished_at = now(),
    discovered_count = candidate_count,
    changed_count = 0,
    held_count = candidate_count,
    unavailable_count = unavailable_candidate_count
  where id = run_id;

  return jsonb_build_object(
    'runId', run_id,
    'snapshotId', snapshot_id,
    'createdNewSnapshot', created_new_snapshot,
    'candidateCount', candidate_count,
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

comment on table private.source_connectors is
  'Reviewed provider endpoints bound to one official academic source. Monitoring is separately activated.';
comment on function public.persist_source_collection_inventory(jsonb) is
  'Service-role-only transaction for complete normalized inventory. It never activates or publishes content.';
