-- Cover the connector registry and composite run-authority foreign keys.

create index source_connectors_official_source_idx
  on private.source_connectors(official_source_id);

create index source_sync_runs_connector_source_idx
  on private.source_sync_runs(source_connector_id, official_source_id);
