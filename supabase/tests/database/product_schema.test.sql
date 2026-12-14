begin;

select plan(104);

select has_schema('private', 'private schema exists');
select has_table('public', 'learning_objects', 'learning objects table exists');
select has_table('public', 'course_editions', 'course editions table exists');
select has_table('public', 'lecture_progress', 'lecture progress table exists');
select has_table('public', 'notes', 'notes table exists');
select has_table('public', 'saved_learning_objects', 'saved objects table exists');
select has_table('private', 'source_sync_runs', 'private source sync runs table exists');
select has_table('private', 'source_candidates', 'private source review queue exists');
select has_table('private', 'source_collection_snapshots', 'private immutable source snapshots exist');
select has_table('private', 'source_collection_memberships', 'private ordered source memberships exist');
select has_table('private', 'source_connectors', 'private reviewed source connectors exist');
select has_table('public', 'catalog_change_events', 'reviewed catalog change feed exists');
select has_table('private', 'source_candidate_publications', 'source publication audit exists');
select has_table('private', 'catalog_reviewers', 'private catalog reviewer registry exists');

select col_is_pk('public', 'profiles', 'user_id', 'profile is keyed by auth user');
select has_column('public', 'profiles', 'theme_preference', 'profile stores the selected visual theme');
select has_column('public', 'learning_objects', 'thumbnail_url', 'catalog object stores source thumbnail URL');
select has_column('public', 'learning_objects', 'thumbnail_refresh_due_at', 'source thumbnail has refresh boundary');
select has_column('private', 'source_sync_runs', 'source_connector_id', 'sync runs bind to an exact connector');
select col_is_fk('public', 'lecture_progress', 'user_id', 'progress user is an auth foreign key');
select col_is_fk('public', 'lecture_progress', 'lecture_id', 'progress lecture is a catalog foreign key');
select col_is_fk(
  'private',
  'source_candidate_publications',
  'reviewer_id',
  'source publication reviewer is an auth foreign key'
);

select is(
  (select relrowsecurity from pg_class where oid = 'public.learning_objects'::regclass),
  true,
  'catalog RLS is enabled'
);
select is(
  (select relrowsecurity from pg_class where oid = 'public.lecture_progress'::regclass),
  true,
  'learner RLS is enabled'
);
select is(
  (select relforcerowsecurity from pg_class where oid = 'public.notes'::regclass),
  true,
  'learner RLS is forced'
);
select is(
  (select relrowsecurity from pg_class where oid = 'private.source_candidates'::regclass),
  true,
  'source review queue RLS is enabled'
);
select is(
  (select relforcerowsecurity from pg_class where oid = 'private.source_candidates'::regclass),
  true,
  'source review queue RLS is forced'
);
select is(
  (select relrowsecurity from pg_class where oid = 'private.source_collection_snapshots'::regclass),
  true,
  'source collection snapshot RLS is enabled'
);
select is(
  (select relforcerowsecurity from pg_class where oid = 'private.source_collection_snapshots'::regclass),
  true,
  'source collection snapshot RLS is forced'
);
select is(
  (select relrowsecurity from pg_class where oid = 'private.account_export_requests'::regclass),
  true,
  'account export request RLS is enabled'
);
select is(
  (select relforcerowsecurity from pg_class where oid = 'private.account_export_requests'::regclass),
  true,
  'account export request RLS is forced'
);
select is(
  (select relrowsecurity from pg_class where oid = 'private.account_deletion_requests'::regclass),
  true,
  'account deletion request RLS is enabled'
);
select is(
  (select relforcerowsecurity from pg_class where oid = 'private.account_deletion_requests'::regclass),
  true,
  'account deletion request RLS is forced'
);
select is(
  (select relrowsecurity from pg_class where oid = 'private.source_connectors'::regclass),
  true,
  'source connector RLS is enabled'
);
select is(
  (select relforcerowsecurity from pg_class where oid = 'private.source_connectors'::regclass),
  true,
  'source connector RLS is forced'
);
select is(
  (select relrowsecurity from pg_class where oid = 'private.source_candidate_publications'::regclass),
  true,
  'source publication audit RLS is enabled'
);
select is(
  (select relforcerowsecurity from pg_class where oid = 'private.source_candidate_publications'::regclass),
  true,
  'source publication audit RLS is forced'
);
select is(
  (select relrowsecurity from pg_class where oid = 'private.catalog_reviewers'::regclass),
  true,
  'catalog reviewer registry RLS is enabled'
);
select is(
  (select relforcerowsecurity from pg_class where oid = 'private.catalog_reviewers'::regclass),
  true,
  'catalog reviewer registry RLS is forced'
);

select is(
  has_function_privilege('anon', 'public.persist_source_collection_inventory(jsonb)', 'EXECUTE'),
  false,
  'anonymous role cannot persist source inventory'
);
select is(
  has_function_privilege('authenticated', 'public.persist_source_collection_inventory(jsonb)', 'EXECUTE'),
  false,
  'authenticated role cannot persist source inventory'
);
select is(
  has_function_privilege('service_role', 'public.persist_source_collection_inventory(jsonb)', 'EXECUTE'),
  true,
  'service role can invoke held source persistence'
);
select is(
  has_function_privilege('anon', 'public.publish_reviewed_catalog_change(jsonb)', 'EXECUTE'),
  false,
  'anonymous role cannot publish a reviewed catalog change'
);
select is(
  has_function_privilege('authenticated', 'public.publish_reviewed_catalog_change(jsonb)', 'EXECUTE'),
  false,
  'authenticated learner cannot publish a reviewed catalog change'
);
select is(
  has_function_privilege('service_role', 'public.publish_reviewed_catalog_change(jsonb)', 'EXECUTE'),
  true,
  'service role can submit the complete reviewed publication contract'
);
select is(
  has_function_privilege('anon', 'public.begin_account_export(uuid, uuid)', 'EXECUTE'),
  false,
  'anonymous role cannot begin an account export'
);
select is(
  has_function_privilege('authenticated', 'public.begin_account_export(uuid, uuid)', 'EXECUTE'),
  false,
  'authenticated browser role cannot begin an account export directly'
);
select is(
  has_function_privilege('service_role', 'public.begin_account_export(uuid, uuid)', 'EXECUTE'),
  true,
  'service role can begin an account export'
);
select is(
  has_function_privilege('anon', 'public.finish_account_export(uuid, boolean, text)', 'EXECUTE'),
  false,
  'anonymous role cannot finish an account export'
);
select is(
  has_function_privilege('authenticated', 'public.finish_account_export(uuid, boolean, text)', 'EXECUTE'),
  false,
  'authenticated browser role cannot finish an account export directly'
);
select is(
  has_function_privilege('service_role', 'public.finish_account_export(uuid, boolean, text)', 'EXECUTE'),
  true,
  'service role can finish an account export'
);
select is(
  has_function_privilege('anon', 'public.begin_account_deletion(uuid, uuid, timestamptz, text)', 'EXECUTE'),
  false,
  'anonymous role cannot begin account deletion'
);
select is(
  has_function_privilege('authenticated', 'public.begin_account_deletion(uuid, uuid, timestamptz, text)', 'EXECUTE'),
  false,
  'authenticated browser role cannot begin account deletion directly'
);
select is(
  has_function_privilege('service_role', 'public.begin_account_deletion(uuid, uuid, timestamptz, text)', 'EXECUTE'),
  true,
  'service role can begin account deletion'
);
select is(
  has_function_privilege('anon', 'public.advance_account_deletion(uuid, text)', 'EXECUTE'),
  false,
  'anonymous role cannot advance account deletion'
);
select is(
  has_function_privilege('authenticated', 'public.advance_account_deletion(uuid, text)', 'EXECUTE'),
  false,
  'authenticated browser role cannot advance account deletion directly'
);
select is(
  has_function_privilege('service_role', 'public.advance_account_deletion(uuid, text)', 'EXECUTE'),
  true,
  'service role can advance account deletion'
);
select is(
  has_function_privilege('anon', 'public.finish_account_deletion(uuid, boolean, text)', 'EXECUTE'),
  false,
  'anonymous role cannot finish account deletion'
);
select is(
  has_function_privilege('authenticated', 'public.finish_account_deletion(uuid, boolean, text)', 'EXECUTE'),
  false,
  'authenticated browser role cannot finish account deletion directly'
);
select is(
  has_function_privilege('service_role', 'public.finish_account_deletion(uuid, boolean, text)', 'EXECUTE'),
  true,
  'service role can finish account deletion'
);
select is(
  has_table_privilege('service_role', 'public.catalog_change_events', 'INSERT'),
  false,
  'service role cannot bypass review with a direct catalog event insert'
);
select is(
  has_table_privilege('service_role', 'public.catalog_change_events', 'UPDATE'),
  false,
  'service role cannot bypass review with a direct catalog event update'
);
select is(
  has_table_privilege('service_role', 'private.source_candidate_publications', 'INSERT'),
  false,
  'service role cannot forge a source publication audit row'
);
select is(
  has_table_privilege('service_role', 'private.catalog_reviewers', 'INSERT'),
  false,
  'service role cannot grant catalog reviewer authority'
);
select is(
  has_table_privilege('authenticated', 'private.catalog_reviewers', 'SELECT'),
  false,
  'authenticated learner cannot read the reviewer registry'
);
select is(
  has_table_privilege('anon', 'private.catalog_reviewers', 'SELECT'),
  false,
  'anonymous role cannot read the reviewer registry'
);

select policies_are(
  'public',
  'profiles',
  array['profiles_owner_insert', 'profiles_owner_select', 'profiles_owner_update'],
  'profile policies are explicit'
);
select policies_are(
  'public',
  'lecture_progress',
  array[
    'lecture_progress_owner_delete',
    'lecture_progress_owner_insert',
    'lecture_progress_owner_select',
    'lecture_progress_owner_update'
  ],
  'progress read and mutation policies are owner scoped'
);

select has_index('public', 'learning_objects', 'learning_objects_university_status_idx', 'browse index exists');
select has_index('public', 'lecture_progress', 'lecture_progress_user_revision_lecture_idx', 'progress identity index exists');
select has_index('public', 'notes', 'notes_active_target_idx', 'active note partial index exists');
select has_index(
  'private',
  'source_collection_snapshots',
  'source_collection_snapshots_one_committed_idx',
  'only one current collection snapshot can be committed'
);
select has_index(
  'private',
  'source_candidates',
  'source_candidates_last_sync_run_idx',
  'source candidate sync-run foreign key is indexed'
);
select has_index(
  'private',
  'source_candidates',
  'source_candidates_reviewed_by_idx',
  'source candidate reviewer foreign key is indexed'
);
select has_index(
  'private',
  'source_collection_snapshots',
  'source_collection_snapshots_prior_snapshot_idx',
  'source snapshot ancestry foreign key is indexed'
);
select has_index(
  'private',
  'source_connectors',
  'source_connectors_official_source_idx',
  'connector official-source foreign key is indexed'
);
select has_index(
  'private',
  'source_sync_runs',
  'source_sync_runs_connector_source_idx',
  'sync run connector authority foreign key is indexed'
);
select has_trigger(
  'private',
  'source_candidate_publications',
  'source_candidate_publications_reviewer_guard',
  'source publication audit requires an active reviewer'
);
select has_trigger(
  'private',
  'source_candidate_publications',
  'source_candidate_publications_target_authority_guard',
  'source publication audit requires an exact official catalog authority match'
);
select has_index(
  'private',
  'source_candidate_publications',
  'source_candidate_publications_reviewer_idx',
  'source publication reviewer foreign key is indexed'
);
select has_index(
  'private',
  'catalog_reviewers',
  'catalog_reviewers_approved_by_idx',
  'catalog reviewer approver foreign key is indexed'
);

select results_eq(
  $$ select count(*)::bigint from private.catalog_reviewers $$,
  array[0::bigint],
  'no catalog reviewer is activated by migration or seed'
);

select results_eq(
  $$ select count(*)::bigint from private.source_candidate_publications $$,
  array[0::bigint],
  'no source candidate is published by migration or seed'
);

select throws_ok(
  $$
    insert into private.source_candidate_publications (
      source_candidate_id,
      source_payload_hash,
      learning_object_id,
      event_type,
      catalog_change_event_id,
      reviewer_id,
      review_note
    ) values (
      -1,
      repeat('a', 64),
      -1,
      'new_to_openbound',
      -1,
      '00000000-0000-4000-8000-000000000000',
      'Unauthorized reviewer must fail before foreign-key checks.'
    )
  $$,
  'P0001',
  'catalog_change_review_reviewer_not_authorized',
  'review audit insert fails closed without an active reviewer'
);

select results_eq(
  $$ select count(*)::bigint from public.official_sources where ingestion_enabled or auto_publish $$,
  array[0::bigint],
  'presentation fixtures cannot activate ingestion or auto publication'
);

select results_eq(
  $$
    select count(*)::bigint
    from private.source_connectors
    where authority_state = 'approved'
      and not monitoring_enabled
  $$,
  array[3::bigint],
  'three reviewed pilot connectors remain monitoring-off'
);

-- Rollback-only behavioral fixtures: call existing production RPCs, never a
-- SQL simulation of the JavaScript hash. These hashes were produced by the
-- real hashSourcePayload for the exact candidate below (only authority URL
-- differs between versions). Running this file requires an isolated local DB.
insert into auth.users (id, email)
values ('22222222-2222-4222-8222-222222222222', 'catalog-regression@example.invalid');

create temporary table catalog_review_regression_fixture (
  payload jsonb not null,
  receipt jsonb,
  first_snapshot_id bigint,
  staged_snapshot_id bigint
);
insert into pg_temp.catalog_review_regression_fixture (payload)
values ($json${
  "schemaVersion": 1,
  "sourceConnectorKey": "youtube:UCEBb1b_L6zDS3xTUrIALZOw",
  "sourcePolicyKey": "mit_ocw",
  "collectionExternalId": "catalog-review-regression-2026-10-02",
  "providerCollectionId": "CATALOG-REGRESSION",
  "inventoryScope": "api_visible_public_exact_playlist",
  "snapshotHash": "cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc",
  "observedAt": "2026-10-02T00:00:00Z",
  "refreshDueAt": "2026-11-01T00:00:00Z",
  "requestRegion": "KR",
  "membershipCount": 1,
  "persistenceEligible": true,
  "activationEligible": false,
  "publicationImpact": "none",
  "homeImpact": "none",
  "memberships": [{
    "membershipExternalId": "REGRESSION-MEMBER", "itemExternalId": "HtSuA80QTyo", "position": 0,
    "availability": "available", "embedCapability": "embed_candidate",
    "normalizedPayloadHash": "dddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddd"
  }],
  "candidates": [{
    "externalItemId": "playlist:CATALOG-REGRESSION", "externalParentId": null, "itemKind": "playlist",
    "sourceTitle": "Fixture regression course", "sourceDescription": "Rollback-only source review fixture",
    "sourceUrl": "https://www.youtube.com/playlist?list=CATALOG-REGRESSION",
    "publishedAt": "2026-08-01T00:00:00Z", "durationSeconds": null, "thumbnail": null,
    "officialAuthority": {"status": "verified", "authority": "official_course_page", "url": "https://example.edu/course-a"},
    "availability": "available", "embedCapability": "unknown",
    "classification": {"classification": "course", "confidence": 0.98, "reasons": ["verified-official-course-authority"]},
    "payloadHash": "94c18d8a5b33fdd35a4a122c4e71cebe0756a8ae887a9781aab63909094bc59b",
    "reviewState": "pending", "publicationEligible": false
  }, {
    "externalItemId": "HtSuA80QTyo",
    "externalParentId": "playlist:CATALOG-REGRESSION",
    "itemKind": "video",
    "sourceTitle": "Fixture lecture",
    "sourceDescription": "",
    "sourceUrl": "https://www.youtube.com/watch?v=HtSuA80QTyo",
    "publishedAt": "2026-08-01T00:00:00Z",
    "durationSeconds": 2400,
    "thumbnail": null,
    "officialAuthority": null,
    "availability": "available",
    "embedCapability": "embed_candidate",
    "classification": {
      "classification": "lecture_series",
      "confidence": 0.82,
      "reasons": [
        "sequenced-video",
        "lecture-title-marker"
      ]
    },
    "reviewState": "pending",
    "publicationEligible": false,
    "payloadHash": "e892219412770b50b82f512027f8fd28d9729ebf7ca2f5d0bcbcda6ca78870ac"
  }]
}$json$::jsonb);

-- The observation clock is not part of the candidate hashes. Retain a valid
-- window whenever this isolated test runs, including long after the fixture.
update pg_temp.catalog_review_regression_fixture
set payload = payload || jsonb_build_object(
  'observedAt', now() - interval '2 minutes',
  'refreshDueAt', now() + interval '1 day'
);

update pg_temp.catalog_review_regression_fixture
set receipt = public.persist_source_collection_inventory(payload);
update pg_temp.catalog_review_regression_fixture
set first_snapshot_id = (receipt ->> 'snapshotId')::bigint;
select is(
  (select receipt ->> 'createdNewSnapshot' from pg_temp.catalog_review_regression_fixture),
  'true',
  'source review fixture creates an isolated committed membership snapshot'
);

update private.source_candidates
set review_state = 'approved',
    reviewed_at = '2026-10-02T01:00:00Z',
    reviewed_by = '22222222-2222-4222-8222-222222222222'
where external_item_id = 'playlist:CATALOG-REGRESSION'
  and official_source_id = (select official_source_id from private.source_connectors
    where connector_key = 'youtube:UCEBb1b_L6zDS3xTUrIALZOw');

update pg_temp.catalog_review_regression_fixture
set receipt = public.persist_source_collection_inventory(payload);
select results_eq(
  $$ select review_state, reviewed_at, reviewed_by from private.source_candidates
     where external_item_id = 'playlist:CATALOG-REGRESSION'
       and official_source_id = (select official_source_id from private.source_connectors
         where connector_key = 'youtube:UCEBb1b_L6zDS3xTUrIALZOw') $$,
  $$ values ('approved'::text, '2026-10-02T01:00:00Z'::timestamptz,
             '22222222-2222-4222-8222-222222222222'::uuid) $$,
  'unchanged candidate hash preserves approval and reviewer attribution'
);
select is(
  (select receipt ->> 'createdNewSnapshot' from pg_temp.catalog_review_regression_fixture),
  'false',
  'unchanged membership inventory reuses its committed snapshot'
);

update pg_temp.catalog_review_regression_fixture
set payload = jsonb_set(jsonb_set(payload || jsonb_build_object('observedAt', now() - interval '1 minute'),
  '{candidates,0,officialAuthority,url}', '"https://example.edu/course-b"'::jsonb),
  '{candidates,0,payloadHash}', '"1e7d887efbba2fec7d791778537ae31745ad0e2815998db5c86dda5d2f6e650d"'::jsonb);
update pg_temp.catalog_review_regression_fixture
set receipt = public.persist_source_collection_inventory(payload);
select results_eq(
  $$ select review_state, reviewed_at, reviewed_by,
            normalized_payload #>> '{officialAuthority,url}'
     from private.source_candidates where external_item_id = 'playlist:CATALOG-REGRESSION'
       and official_source_id = (select official_source_id from private.source_connectors
         where connector_key = 'youtube:UCEBb1b_L6zDS3xTUrIALZOw') $$,
  $$ values ('pending'::text, null::timestamptz, null::uuid, 'https://example.edu/course-b'::text) $$,
  'authority-only changed hash clears approval and both reviewer fields'
);
select results_eq(
  $$ select (receipt ->> 'snapshotId')::bigint, receipt ->> 'createdNewSnapshot'
     from pg_temp.catalog_review_regression_fixture $$,
  $$ select first_snapshot_id, 'false'::text from pg_temp.catalog_review_regression_fixture $$,
  'authority-only invalidation still reuses identical membership snapshot'
);
select throws_ok(
  $$ select public.publish_reviewed_catalog_change(jsonb_build_object(
    'schemaVersion', 1, 'reviewDecision', 'approved', 'publicationEligible', true, 'autoPublish', false,
    'publicationImpact', 'catalog_change_event', 'catalogFeedImpact', 'new_updated', 'homeImpact', 'none',
    'sourceCandidateId', (select id from private.source_candidates where external_item_id = 'playlist:CATALOG-REGRESSION'
      and official_source_id = (select official_source_id from private.source_connectors
        where connector_key = 'youtube:UCEBb1b_L6zDS3xTUrIALZOw')),
    'sourcePayloadHash', '94c18d8a5b33fdd35a4a122c4e71cebe0756a8ae887a9781aab63909094bc59b',
    'learningObjectId', 1, 'eventType', 'new_to_openbound',
    'title', 'Rollback-only review', 'summary', 'Old authority evidence must not publish.',
    'learnerImpact', 'No learner-visible changes.', 'reviewerId', '22222222-2222-4222-8222-222222222222',
    'reviewNote', 'Rollback-only test rejects an old source payload version.'
  )) $$,
  'P0001', 'catalog_change_review_candidate_version_changed',
  'old hash publication is rejected after authority-only candidate refresh'
);

with new_run as (
  insert into private.source_sync_runs (official_source_id, source_connector_id, adapter_key, sync_scope)
  select official_source_id, id, 'youtube-data-api-v3', 'full_audit'
  from private.source_connectors where connector_key = 'youtube:UCEBb1b_L6zDS3xTUrIALZOw'
  returning id, official_source_id
), staged as (
  insert into private.source_collection_snapshots (
    official_source_id, source_sync_run_id, collection_external_id, provider_collection_id,
    inventory_scope, snapshot_hash, expected_prior_snapshot_hash, membership_count, observed_at, refresh_due_at
  ) select official_source_id, id, 'catalog-review-regression-2026-10-02', 'CATALOG-REGRESSION',
    'api_visible_public_exact_playlist', repeat('e', 64), repeat('f', 64), 0,
    '2026-10-02T00:00:00Z'::timestamptz, '2026-11-01T00:00:00Z'::timestamptz from new_run
  returning id
)
update pg_temp.catalog_review_regression_fixture set staged_snapshot_id = (select id from staged);
select throws_ok(
  $$ select private.commit_source_collection_snapshot(
    (select staged_snapshot_id from pg_temp.catalog_review_regression_fixture), repeat('f', 64)) $$,
  '40001', 'source_snapshot_stale_compare_and_swap',
  'existing stale snapshot CAS rejection remains enforced'
);
select results_eq(
  $$ select state from private.source_collection_snapshots
     where id = (select staged_snapshot_id from pg_temp.catalog_review_regression_fixture) $$,
  array['staged'::text],
  'rejected stale CAS cannot commit or supersede the staged source snapshot'
);

-- A failed command must neither roll the queue back nor announce a stale release.
-- Keep the original v1 request, then prove a v2 retry uses the same run.
select is(
  (select public.persist_source_collection_inventory(payload || '{"schemaVersion":2}'::jsonb)->>'runId'
     from pg_temp.catalog_review_regression_fixture),
  (select receipt->>'runId' from pg_temp.catalog_review_regression_fixture),
  'versioned replay reuses the durable run rather than counting another observation'
);
select throws_ok(
  $$ select public.persist_source_collection_inventory(payload || '{"requestRegion":"CA"}'::jsonb)
       from pg_temp.catalog_review_regression_fixture $$,
  'P0001', 'source_observation_ambiguous',
  'two different results at the same observation time cannot replace each other'
);
select throws_ok(
  $$ select public.persist_source_collection_inventory(payload ||
       jsonb_build_object('observedAt',now()-interval '90 seconds'))
       from pg_temp.catalog_review_regression_fixture $$,
  'P0001', 'source_observation_stale',
  'a later-arriving old observation is held even if the membership hash is unchanged'
);
select throws_ok(
  $$ select public.persist_source_collection_inventory(jsonb_set(payload ||
       jsonb_build_object('observedAt',now()-interval '50 seconds'),
       '{memberships,0,position}','1'::jsonb))
       from pg_temp.catalog_review_regression_fixture $$,
  'P0001', 'source_snapshot_mismatch',
  'a reused hash cannot conceal changed positions'
);
select throws_ok(
  $$ select public.persist_source_collection_inventory((payload #- '{candidates,1}') ||
       jsonb_build_object('observedAt',now()-interval '50 seconds'))
       from pg_temp.catalog_review_regression_fixture $$,
  'P0001', 'source_inventory_mismatch',
  'a complete inventory needs evidence for every distinct video'
);

-- Use a temporary input, not a real account or a committed publication.
create temporary table pinned_review as
select jsonb_build_object(
  'schemaVersion',2,'reviewDecision','approved','publicationEligible',true,'autoPublish',false,
  'publicationImpact','catalog_change_event','catalogFeedImpact','new_updated','homeImpact','none',
  'sourceCandidateId',c.id,'sourcePayloadHash',c.payload_hash,
  'sourceSnapshotId',c.source_snapshot_id,'sourceRunId',c.last_sync_run_id,
  'learningObjectId',1,'eventType','major_update','reviewerId','22222222-2222-4222-8222-222222222222',
  'title','Fixture','learnerImpact','None','summary','Rollback only','reviewNote','Rollback test only'
) as request
from private.source_candidates c
join pg_temp.catalog_review_regression_fixture f on c.source_snapshot_id=f.first_snapshot_id
where c.external_item_id='playlist:CATALOG-REGRESSION';
select throws_ok(
  $$ select public.publish_reviewed_catalog_change((request - 'sourceRunId' - 'sourceSnapshotId')
       || '{"schemaVersion":1}'::jsonb) from pg_temp.pinned_review $$,
  'P0001','catalog_change_review_observation_changed',
  'a legacy approval cannot authorize a playlist change'
);

-- A -> B -> A may be a genuine reappearance. The first review is still old.
update pg_temp.catalog_review_regression_fixture
set receipt=public.persist_source_collection_inventory((payload #- '{candidates,1}') ||
  jsonb_build_object('observedAt',now()-interval '30 seconds','memberships','[]'::jsonb,
    'membershipCount',0,'snapshotHash',repeat('7',64)));
select results_eq(
  $$ select s.state from private.source_candidates c join private.source_collection_snapshots s
       on s.id=c.source_snapshot_id join pg_temp.catalog_review_regression_fixture f on f.first_snapshot_id=s.id
       where c.external_item_id='HtSuA80QTyo' $$,
  array['superseded'::text],
  'a removed video remains auditable, but its snapshot is not current'
);
update pg_temp.catalog_review_regression_fixture
set receipt=public.persist_source_collection_inventory(payload ||
  jsonb_build_object('observedAt',now()-interval '10 seconds','schemaVersion',2));
select results_eq(
  $$ select count(*),count(*) filter (where state='committed')
     from private.source_collection_snapshots s
     join pg_temp.catalog_review_regression_fixture f
       on s.official_source_id=(select official_source_id from private.source_collection_snapshots where id=f.first_snapshot_id)
     where s.collection_external_id=f.payload->>'collectionExternalId'
       and s.snapshot_hash=f.payload->>'snapshotHash' $$,
  $$ values (2::bigint,1::bigint) $$,
  'return to the first inventory retains history with exactly one active snapshot'
);
select throws_ok(
  $$ select public.publish_reviewed_catalog_change(request) from pg_temp.pinned_review $$,
  'P0001','catalog_change_review_observation_changed',
  'the old request is stale even when the original playlist and its contents return'
);
select results_eq(
  $$ select count(*)::bigint from private.source_candidate_publications $$,
  array[0::bigint],
  'observation, rejection and replay never created a publication'
);

select * from finish();
rollback;
