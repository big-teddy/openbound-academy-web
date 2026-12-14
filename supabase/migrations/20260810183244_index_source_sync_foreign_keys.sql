-- Cover nullable source-sync foreign keys reported by the database advisor.

create index source_candidates_last_sync_run_idx
  on private.source_candidates(last_sync_run_id)
  where last_sync_run_id is not null;

create index source_candidates_reviewed_by_idx
  on private.source_candidates(reviewed_by)
  where reviewed_by is not null;

create index source_collection_snapshots_prior_snapshot_idx
  on private.source_collection_snapshots(prior_snapshot_id)
  where prior_snapshot_id is not null;
