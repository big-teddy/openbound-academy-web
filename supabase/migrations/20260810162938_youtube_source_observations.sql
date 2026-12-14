alter table public.learning_objects
  add column thumbnail_kind text not null default 'editorial'
    check (thumbnail_kind in ('editorial', 'youtube_original', 'official_source')),
  add column thumbnail_url text,
  add column thumbnail_source_id text,
  add column thumbnail_provider text,
  add column thumbnail_attribution text,
  add column thumbnail_width integer check (thumbnail_width is null or thumbnail_width > 0),
  add column thumbnail_height integer check (thumbnail_height is null or thumbnail_height > 0),
  add column thumbnail_fetched_at timestamptz,
  add column thumbnail_refresh_due_at timestamptz;

update public.learning_objects
set
  thumbnail_url = artwork_path,
  thumbnail_attribution = 'Openbound editorial artwork'
where thumbnail_url is null;

alter table public.learning_objects
  alter column thumbnail_url set not null,
  add constraint learning_objects_youtube_thumbnail_metadata
    check (
      thumbnail_kind <> 'youtube_original'
      or (
        thumbnail_provider = 'youtube'
        and thumbnail_source_id is not null
        and thumbnail_source_id ~ '^[A-Za-z0-9_-]{11}$'
        and thumbnail_url ~ '^https://i\.ytimg\.com/vi/[A-Za-z0-9_-]{11}/[A-Za-z0-9_-]+\.jpg$'
        and thumbnail_attribution is not null
        and thumbnail_fetched_at is not null
        and thumbnail_refresh_due_at is not null
        and thumbnail_refresh_due_at > thumbnail_fetched_at
        and thumbnail_refresh_due_at <= thumbnail_fetched_at + interval '30 days'
      )
    );

comment on column public.learning_objects.artwork_path is
  'Editorial wide-format artwork used for feature stages; never substitutes for source thumbnail attribution.';
comment on column public.learning_objects.thumbnail_url is
  'Source-preserving catalog thumbnail. YouTube originals must remain visually unaltered and refresh within 30 days.';

create table private.source_sync_runs (
  id bigint generated always as identity primary key,
  official_source_id bigint not null references public.official_sources(id) on delete restrict,
  adapter_key text not null,
  sync_scope text not null check (sync_scope in ('incremental', 'full_audit')),
  status text not null default 'running'
    check (status in ('running', 'succeeded', 'failed', 'cancelled')),
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  discovered_count integer not null default 0 check (discovered_count >= 0),
  changed_count integer not null default 0 check (changed_count >= 0),
  held_count integer not null default 0 check (held_count >= 0),
  unavailable_count integer not null default 0 check (unavailable_count >= 0),
  error_code text,
  metadata jsonb not null default '{}'::jsonb,
  check (
    (status = 'running' and finished_at is null)
    or (status <> 'running' and finished_at is not null)
  )
);

create table private.source_candidates (
  id bigint generated always as identity primary key,
  official_source_id bigint not null references public.official_sources(id) on delete restrict,
  last_sync_run_id bigint references private.source_sync_runs(id) on delete set null,
  external_item_id text not null,
  external_parent_id text,
  item_kind text not null
    check (item_kind in ('video', 'playlist', 'learning_program', 'course_page', 'series')),
  source_title text not null,
  source_description text not null default '',
  source_url text not null,
  published_at timestamptz,
  duration_seconds integer check (duration_seconds is null or duration_seconds >= 0),
  thumbnail_url text,
  thumbnail_width integer check (thumbnail_width is null or thumbnail_width > 0),
  thumbnail_height integer check (thumbnail_height is null or thumbnail_height > 0),
  classification text not null default 'review_required'
    check (classification in (
      'course', 'lecture_series', 'special_lecture', 'promotional', 'unrelated', 'review_required'
    )),
  classification_confidence numeric(4, 3) not null default 0
    check (classification_confidence between 0 and 1),
  classification_reasons jsonb not null default '[]'::jsonb,
  review_state text not null default 'pending'
    check (review_state in ('pending', 'approved', 'held', 'rejected')),
  availability text not null default 'available'
    check (availability in ('available', 'unavailable')),
  payload_hash text not null,
  normalized_payload jsonb not null default '{}'::jsonb,
  payload_observed_at timestamptz not null default now(),
  payload_refresh_due_at timestamptz not null default (now() + interval '30 days'),
  first_seen_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  reviewed_at timestamptz,
  reviewed_by uuid references auth.users(id) on delete set null,
  unique (official_source_id, external_item_id),
  check (review_state <> 'approved' or reviewed_at is not null),
  check (review_state <> 'approved' or reviewed_by is not null),
  check (payload_refresh_due_at > payload_observed_at),
  check (payload_refresh_due_at <= payload_observed_at + interval '30 days')
);

comment on column private.source_candidates.normalized_payload is
  'Normalized source fields only. Raw provider responses and credentials are never stored here.';

create index source_sync_runs_source_started_idx
  on private.source_sync_runs(official_source_id, started_at desc);
create index source_candidates_review_queue_idx
  on private.source_candidates(review_state, classification, last_seen_at desc);
create index source_candidates_source_seen_idx
  on private.source_candidates(official_source_id, last_seen_at desc);

alter table private.source_sync_runs enable row level security;
alter table private.source_sync_runs force row level security;
alter table private.source_candidates enable row level security;
alter table private.source_candidates force row level security;

revoke all on table private.source_sync_runs from public, anon, authenticated;
revoke all on table private.source_candidates from public, anon, authenticated;
revoke all on sequence private.source_sync_runs_id_seq from public, anon, authenticated;
revoke all on sequence private.source_candidates_id_seq from public, anon, authenticated;

grant usage on schema private to service_role;
grant all on table private.source_sync_runs to service_role;
grant all on table private.source_candidates to service_role;
grant usage, select on sequence private.source_sync_runs_id_seq to service_role;
grant usage, select on sequence private.source_candidates_id_seq to service_role;
