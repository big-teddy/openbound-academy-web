-- Operator only. One read-only result, no raw source, reviewer or learner data.
-- Run in a read-only transaction. This is NOT a permit to write or activate.
with expected(f,definer,old_sha,new_sha) as (values
  ('persist_source_collection_inventory',false,
    '4a9c3ec7af5e217f146df66af35d87f1ee18436906d0c6a8598dda8339f88b0f',
    '834fb8d73b2c3edc044f9e0f60b62fc221914e06f15dc3ef1dee7cea0b6d14b0'),
  ('publish_reviewed_catalog_change',true,
    'e6581e7ddde7bc62f7b7bd8125412e619acd82ceded6be1e1e8b5d4c3206fe23',
    'aa9a2811f6541a8482089fb1f2f242786fe8490b0bec419265e6de6f1fec1af0')
), actual as (
  select e.*,encode(sha256(convert_to(p.prosrc,'UTF8')),'hex') as body_sha,
    p.prosecdef=e.definer and p.proconfig=array['search_path=""']
    and p.prorettype='jsonb'::regtype and p.prokind='f'
    and p.proargnames[1]='request_payload' and p.provolatile='v'
    and not has_function_privilege('anon',p.oid,'execute')
    and not has_function_privilege('authenticated',p.oid,'execute')
    and has_function_privilege('service_role',p.oid,'execute')
    and (select count(*) from pg_proc other where other.pronamespace=p.pronamespace and other.proname=p.proname)=1 as safe
  from expected e left join pg_proc p on p.oid=to_regprocedure('public.'||e.f||'(jsonb)')
), protocol as (
  select case when count(*) filter(where safe and body_sha=new_sha)=2 then 'guarded_pair'
    when count(*) filter(where safe and body_sha=old_sha)=2 then 'legacy_hold'
    else 'unknown_or_partial_hold' end as pair
  from actual
), expected_channels(source,key,policy) as (values
  ('mit-ocw','youtube:UCEBb1b_L6zDS3xTUrIALZOw','mit_ocw'),
  ('open-yale-courses','youtube:UC4EY_qnSeAP1xGsh61eOoJA','open_yale_courses'),
  ('stanford-online','youtube:UCBa5G_ESCn8Yd4vw5U-gIcg','stanford_online')
), channel_check as (
  select count(*) filter(where c.id is not null) as matching
  from expected_channels e
  left join public.official_sources o on o.provider_kind='official_site'
    and o.external_source_id=e.source and o.source_state='approved'
  left join private.source_connectors c on c.official_source_id=o.id
    and c.connector_key=e.key and c.source_policy_key=e.policy and c.authority_state='approved'
    and c.provider_kind='youtube_channel' and c.provider_external_id=split_part(e.key,':',2)
    and c.adapter_key='youtube-data-api-v3'
), queue as (
  select c.item_kind,c.review_state,c.payload_refresh_due_at,
    c.source_snapshot_id is not null or c.external_item_id like 'playlist:%'
      or coalesce(c.external_parent_id like 'playlist:%',false) as from_list,
    coalesce(j.status='succeeded'
      and j.metadata->>'inventorySnapshotId'=s.id::text
      and j.metadata->>'snapshotHash'=s.snapshot_hash
      and j.metadata->>'inventoryPolicyKey'=sc.source_policy_key
      and j.metadata->>'inventoryClock'=to_char(c.payload_observed_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"')
      and sc.authority_state='approved',false) as bound,
    coalesce(s.state='committed' and (
        (c.item_kind='playlist' and c.external_item_id='playlist:'||s.provider_collection_id and s.membership_count>0)
        or (c.item_kind='video' and c.external_parent_id='playlist:'||s.provider_collection_id
          and exists (select 1 from private.source_collection_memberships m
            where m.snapshot_id=s.id and m.item_external_id=c.external_item_id))),false) as retained
  from private.source_candidates c
  left join private.source_collection_snapshots s on s.id=c.source_snapshot_id and s.official_source_id=c.official_source_id
  left join private.source_sync_runs j on j.id=c.last_sync_run_id and j.official_source_id=c.official_source_id
  left join private.source_connectors sc on sc.id=j.source_connector_id and sc.official_source_id=c.official_source_id
), counts as (
  select count(*) as tracked,
    count(*) filter(where item_kind='video') as videos,
    count(*) filter(where item_kind='playlist') as playlists,
    count(*) filter(where review_state in ('pending','held')) as review_queue,
    count(*) filter(where from_list and not retained) as list_evidence_gap,
    count(*) filter(where from_list and retained and not bound) as unpinned,
    count(*) filter(where (from_list and not (bound and retained))
      or payload_refresh_due_at<=statement_timestamp()) as refresh_union,
    count(*) filter(where payload_refresh_due_at<=statement_timestamp()) as expired
  from queue
), health as (
  select (select count(*) from private.source_connectors) as configured,
    (select count(*) from private.source_connectors where monitoring_enabled) as monitoring,
    (select count(*) from public.official_sources where ingestion_enabled or auto_publish) as enabled_sources,
    (select count(*) from private.source_sync_runs where status='running') as in_flight,
    (select count(*) from private.source_sync_runs where status='failed') as failed_history,
    (select count(*) from private.source_collection_snapshots where state='committed') as current_lists,
    (select count(*) from private.source_collection_memberships m join private.source_collection_snapshots s
      on s.id=m.snapshot_id where s.state='committed') as active_memberships
)
select jsonb_build_object(
  'protocol',p.pair, 'pilotsMatched',cc.matching,'connections',h.configured,
  'connectionCheck',case when cc.matching<>3 or h.configured<>3 then 'verify_bindings'
    when h.monitoring+h.enabled_sources<>0 then 'activation_changed' else 'three_pilots_off' end,
  'runsInProgress',h.in_flight,'failedRunsHistorical',h.failed_history,
  'currentLists',h.current_lists,'currentMemberships',h.active_memberships,
  'tracked',c.tracked,'videoCandidates',c.videos,'playlistCandidates',c.playlists,
  'pendingOrHeld',c.review_queue,'missingListEvidence',c.list_evidence_gap,'expiredEvidence',c.expired,
  'unboundObservations',c.unpinned,'needsRefreshOrReconciliation',c.refresh_union,
  -- Historical snapshot times are immutable. Later checks can reuse the same
  -- membership set. Count current deadlines against the most recent binding.
  'listsNeedingRefresh',(select count(*) from private.source_collection_snapshots s
    where s.state='committed' and not exists (
      select 1 from private.source_candidates p
      join private.source_sync_runs r on r.id=p.last_sync_run_id and r.official_source_id=s.official_source_id
      join private.source_connectors sc on sc.id=r.source_connector_id and sc.authority_state='approved'
        and sc.official_source_id=s.official_source_id
      where p.official_source_id=s.official_source_id and p.item_kind='playlist'
        and p.external_item_id='playlist:'||s.provider_collection_id and p.source_snapshot_id=s.id
        and p.payload_refresh_due_at>statement_timestamp() and r.status='succeeded'
        and r.metadata->>'inventorySnapshotId'=s.id::text and r.metadata->>'snapshotHash'=s.snapshot_hash
        and r.metadata->>'inventoryPolicyKey'=sc.source_policy_key
        and r.metadata->>'inventoryClock'=to_char(p.payload_observed_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'))),
  'expiredListSnapshots',(select count(*) from private.source_collection_snapshots
    where state='committed' and refresh_due_at<=statement_timestamp()),
  'publishedOriginalsPastRefresh',(select count(*) from public.learning_objects where status='published'
    and thumbnail_kind='youtube_original' and thumbnail_refresh_due_at<=statement_timestamp()),
  'checkedAtUtc',to_char(statement_timestamp() at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"'),
  'writesAuthorized',false
) from protocol p cross join channel_check cc cross join counts c cross join health h;
