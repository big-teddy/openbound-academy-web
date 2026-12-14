create table private.source_collection_snapshots (
  id bigint generated always as identity primary key,
  official_source_id bigint not null references public.official_sources(id) on delete restrict,
  source_sync_run_id bigint not null references private.source_sync_runs(id) on delete restrict,
  collection_external_id text not null,
  provider_collection_id text not null,
  inventory_scope text not null
    check (inventory_scope in ('api_visible_public_exact_playlist')),
  snapshot_hash text not null check (snapshot_hash ~ '^[a-f0-9]{64}$'),
  expected_prior_snapshot_hash text
    check (expected_prior_snapshot_hash is null or expected_prior_snapshot_hash ~ '^[a-f0-9]{64}$'),
  prior_snapshot_id bigint references private.source_collection_snapshots(id) on delete restrict,
  membership_count integer not null check (membership_count >= 0),
  state text not null default 'staged'
    check (state in ('staged', 'committed', 'superseded', 'rejected')),
  observed_at timestamptz not null,
  refresh_due_at timestamptz not null,
  committed_at timestamptz,
  created_at timestamptz not null default now(),
  unique (official_source_id, collection_external_id, snapshot_hash),
  unique (source_sync_run_id, collection_external_id),
  check (refresh_due_at > observed_at),
  check (refresh_due_at <= observed_at + interval '30 days'),
  check ((state = 'committed') = (committed_at is not null))
);

create table private.source_collection_memberships (
  snapshot_id bigint not null references private.source_collection_snapshots(id) on delete cascade,
  membership_external_id text not null,
  item_external_id text not null,
  position integer not null check (position >= 0),
  item_owner_channel_id text,
  item_added_at timestamptz,
  item_published_at timestamptz,
  availability text not null default 'unknown'
    check (availability in ('available', 'unlisted_via_exact_playlist', 'unavailable_or_restricted', 'unknown')),
  embed_capability text not null default 'unknown'
    check (embed_capability in ('embed_candidate', 'external_only_candidate', 'unlisted_playlist_candidate', 'unavailable_or_restricted', 'unknown')),
  normalized_payload_hash text not null check (normalized_payload_hash ~ '^[a-f0-9]{64}$'),
  primary key (snapshot_id, membership_external_id),
  unique (snapshot_id, position)
);

alter table private.source_candidates
  add column source_snapshot_id bigint
    references private.source_collection_snapshots(id) on delete set null;

create unique index source_collection_snapshots_one_committed_idx
  on private.source_collection_snapshots(official_source_id, collection_external_id)
  where state = 'committed';
create index source_collection_snapshots_collection_observed_idx
  on private.source_collection_snapshots(
    official_source_id,
    collection_external_id,
    observed_at desc
  );
create index source_collection_memberships_item_idx
  on private.source_collection_memberships(item_external_id, snapshot_id);
create index source_candidates_snapshot_idx
  on private.source_candidates(source_snapshot_id)
  where source_snapshot_id is not null;

alter table private.source_collection_snapshots enable row level security;
alter table private.source_collection_snapshots force row level security;
alter table private.source_collection_memberships enable row level security;
alter table private.source_collection_memberships force row level security;

create or replace function private.commit_source_collection_snapshot(
  requested_snapshot_id bigint,
  requested_expected_prior_snapshot_hash text
)
returns bigint
language plpgsql
security invoker
set search_path = ''
as $$
declare
  target private.source_collection_snapshots%rowtype;
  current_snapshot private.source_collection_snapshots%rowtype;
  persisted_membership_count bigint;
  first_position integer;
  last_position integer;
begin
  select *
  into target
  from private.source_collection_snapshots
  where id = requested_snapshot_id
  for update;

  if not found then
    raise exception 'source_snapshot_not_found';
  end if;
  if target.state <> 'staged' then
    raise exception 'source_snapshot_not_staged';
  end if;
  if target.expected_prior_snapshot_hash is distinct from requested_expected_prior_snapshot_hash then
    raise exception 'source_snapshot_expected_hash_mismatch';
  end if;

  select *
  into current_snapshot
  from private.source_collection_snapshots
  where official_source_id = target.official_source_id
    and collection_external_id = target.collection_external_id
    and state = 'committed'
  for update;

  if current_snapshot.snapshot_hash is distinct from requested_expected_prior_snapshot_hash then
    raise exception 'source_snapshot_stale_compare_and_swap' using errcode = '40001';
  end if;

  select count(*), min(position), max(position)
  into persisted_membership_count, first_position, last_position
  from private.source_collection_memberships
  where snapshot_id = target.id;

  if persisted_membership_count <> target.membership_count then
    raise exception 'source_snapshot_membership_count_mismatch';
  end if;
  if persisted_membership_count > 0 and (
    first_position <> 0 or last_position <> persisted_membership_count - 1
  ) then
    raise exception 'source_snapshot_positions_not_contiguous';
  end if;

  if current_snapshot.id is not null then
    update private.source_collection_snapshots
    set state = 'superseded', committed_at = null
    where id = current_snapshot.id;
  end if;

  update private.source_collection_snapshots
  set
    state = 'committed',
    committed_at = now(),
    prior_snapshot_id = current_snapshot.id
  where id = target.id;

  return target.id;
end;
$$;

revoke all on table private.source_collection_snapshots from public, anon, authenticated;
revoke all on table private.source_collection_memberships from public, anon, authenticated;
revoke all on sequence private.source_collection_snapshots_id_seq from public, anon, authenticated;
revoke execute on function private.commit_source_collection_snapshot(bigint, text)
  from public, anon, authenticated;

grant all on table private.source_collection_snapshots to service_role;
grant all on table private.source_collection_memberships to service_role;
grant usage, select on sequence private.source_collection_snapshots_id_seq to service_role;
grant execute on function private.commit_source_collection_snapshot(bigint, text)
  to service_role;

comment on table private.source_collection_snapshots is
  'Immutable exact-collection inventory candidates. A complete snapshot is committed only by compare-and-swap.';
comment on table private.source_collection_memberships is
  'Ordered playlist membership identity for one immutable source snapshot; never a learner-facing catalog sequence.';
