-- Openbound Academy product schema baseline (created with Supabase CLI).
-- This migration is safe to review and version without creating a remote project.
-- Public catalog rows are readable only when published; learner state is owner-only.

create schema if not exists private;

revoke all on schema private from public, anon, authenticated;

create table public.universities (
  id bigint generated always as identity primary key,
  slug text not null unique,
  official_name text not null,
  short_name text not null,
  country_code text not null check (char_length(country_code) = 2),
  official_domain text not null,
  non_affiliation_copy text not null,
  status text not null default 'draft'
    check (status in ('draft', 'published', 'archived')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.subjects (
  id bigint generated always as identity primary key,
  parent_id bigint references public.subjects(id) on delete restrict,
  slug text not null unique,
  name text not null,
  description text,
  sort_order integer not null default 0,
  status text not null default 'draft'
    check (status in ('draft', 'published', 'archived')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.official_sources (
  id bigint generated always as identity primary key,
  university_id bigint not null references public.universities(id) on delete restrict,
  provider_kind text not null
    check (provider_kind in ('official_site', 'youtube', 'podcast', 'direct_media')),
  external_source_id text not null,
  display_name text not null,
  canonical_url text not null,
  official_evidence_url text not null,
  trust_tier text not null check (trust_tier in ('official_program', 'official_unit', 'official_university')),
  content_scope text not null,
  default_language text not null default 'en',
  adapter_profile_key text not null,
  global_policy_binding text not null,
  ingestion_enabled boolean not null default false,
  auto_publish boolean not null default false,
  last_successful_sync_at timestamptz,
  last_full_audit_at timestamptz,
  source_state text not null default 'discovered'
    check (source_state in ('discovered', 'review', 'approved', 'held', 'archived')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (provider_kind, external_source_id),
  check (not auto_publish),
  check (not ingestion_enabled or source_state = 'approved')
);

create table public.learning_objects (
  id bigint generated always as identity primary key,
  university_id bigint not null references public.universities(id) on delete restrict,
  official_source_id bigint not null references public.official_sources(id) on delete restrict,
  slug text not null unique,
  canonical_title text not null,
  summary text not null,
  academic_origin text not null default 'university_course',
  catalog_format text not null default 'course'
    check (catalog_format in ('course', 'lecture_series', 'seminar_series', 'special_lecture', 'workshop', 'conference')),
  sequence_behavior text not null default 'strict'
    check (sequence_behavior in ('strict', 'recommended', 'independent')),
  normalized_level text not null,
  official_stage text not null,
  curriculum_role text not null,
  level_confidence text not null default 'verified'
    check (level_confidence in ('verified', 'supported', 'unknown')),
  completeness_status text not null
    check (completeness_status in ('complete', 'representative', 'partial', 'unknown')),
  canonical_authority_url text not null,
  artwork_path text,
  last_verified_at timestamptz not null,
  status text not null default 'draft'
    check (status in ('draft', 'published', 'archived')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.courses (
  id bigint primary key references public.learning_objects(id) on delete cascade,
  university_id bigint not null references public.universities(id) on delete restrict,
  canonical_course_key text not null,
  primary_official_course_code text,
  status text not null default 'draft'
    check (status in ('draft', 'published', 'archived')),
  unique (university_id, canonical_course_key)
);

create table public.learning_object_subjects (
  learning_object_id bigint not null references public.learning_objects(id) on delete cascade,
  subject_id bigint not null references public.subjects(id) on delete restrict,
  is_primary boolean not null default false,
  created_at timestamptz not null default now(),
  primary key (learning_object_id, subject_id)
);

create table public.course_editions (
  id bigint generated always as identity primary key,
  course_id bigint not null references public.courses(id) on delete cascade,
  slug text not null,
  edition_label text not null,
  term text,
  year integer check (year between 1800 and 2200),
  academic_delivery_label text,
  language text not null default 'en',
  academic_level text not null,
  instructor_summary text not null,
  completeness_status text not null
    check (completeness_status in ('complete', 'representative', 'partial', 'unknown')),
  estimated_duration_seconds integer check (estimated_duration_seconds is null or estimated_duration_seconds >= 0),
  duration_status text not null default 'unknown'
    check (duration_status in ('verified', 'inferred', 'conflicted', 'unknown')),
  lecture_count integer not null check (lecture_count >= 0),
  official_course_url text not null,
  recommended boolean not null default false,
  published_revision_id bigint,
  last_verified_at timestamptz not null,
  status text not null default 'draft'
    check (status in ('draft', 'published', 'archived')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (course_id, slug)
);

create table public.course_revisions (
  id bigint generated always as identity primary key,
  course_edition_id bigint not null references public.course_editions(id) on delete cascade,
  revision_number integer not null check (revision_number > 0),
  status text not null default 'draft'
    check (status in ('draft', 'published', 'superseded')),
  change_type text not null default 'initial'
    check (change_type in ('initial', 'structure', 'availability', 'metadata')),
  change_summary text not null,
  published_at timestamptz,
  supersedes_revision_id bigint references public.course_revisions(id) on delete restrict,
  structure_hash text not null,
  created_at timestamptz not null default now(),
  unique (course_edition_id, revision_number),
  check ((status = 'published') = (published_at is not null))
);

alter table public.course_editions
  add constraint course_editions_published_revision_id_fkey
  foreign key (published_revision_id) references public.course_revisions(id) on delete set null;

create table public.lectures (
  id bigint generated always as identity primary key,
  course_edition_id bigint not null references public.course_editions(id) on delete cascade,
  slug text not null,
  lecture_number integer not null check (lecture_number > 0),
  source_label text not null,
  title text not null,
  summary text,
  duration_seconds integer check (duration_seconds is null or duration_seconds >= 0),
  section_label text,
  source_url text not null,
  availability_status text not null default 'official_source'
    check (availability_status in ('official_source', 'temporarily_unavailable')),
  status text not null default 'draft'
    check (status in ('draft', 'published', 'archived')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (course_edition_id, slug),
  unique (course_edition_id, lecture_number)
);

create table public.revision_lectures (
  course_revision_id bigint not null references public.course_revisions(id) on delete cascade,
  lecture_id bigint not null references public.lectures(id) on delete restrict,
  position integer not null check (position > 0),
  required boolean not null default true,
  primary key (course_revision_id, lecture_id),
  unique (course_revision_id, position)
);

create table public.learning_object_detail_blocks (
  id bigint generated always as identity primary key,
  learning_object_id bigint not null references public.learning_objects(id) on delete cascade,
  course_edition_id bigint references public.course_editions(id) on delete cascade,
  block_type text not null
    check (block_type in ('overview', 'outcome', 'audience', 'prerequisite', 'abstract')),
  body text not null,
  provenance text not null,
  evidence_url text,
  sort_order integer not null default 0,
  status text not null default 'draft'
    check (status in ('draft', 'published', 'archived')),
  created_at timestamptz not null default now()
);

create table public.learning_object_people (
  id bigint generated always as identity primary key,
  learning_object_id bigint not null references public.learning_objects(id) on delete cascade,
  course_edition_id bigint references public.course_editions(id) on delete cascade,
  role text not null check (role in ('instructor', 'speaker', 'host', 'moderator', 'participant')),
  display_name text not null,
  affiliation_at_recording text,
  source_profile_url text,
  sort_order integer not null default 0,
  created_at timestamptz not null default now()
);

create table public.catalog_resources (
  id bigint generated always as identity primary key,
  learning_object_id bigint not null references public.learning_objects(id) on delete cascade,
  course_edition_id bigint references public.course_editions(id) on delete cascade,
  lecture_id bigint references public.lectures(id) on delete cascade,
  resource_type text not null,
  title text not null,
  official_url text not null,
  sort_order integer not null default 0,
  status text not null default 'draft'
    check (status in ('draft', 'published', 'archived')),
  created_at timestamptz not null default now()
);

create table public.spotlight_items (
  id bigint generated always as identity primary key,
  learning_object_id bigint not null references public.learning_objects(id) on delete cascade,
  eyebrow text not null,
  headline text not null,
  short_description text not null,
  feature_reason text not null,
  sort_order integer not null default 0,
  starts_at timestamptz,
  ends_at timestamptz,
  status text not null default 'draft'
    check (status in ('draft', 'active', 'archived')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (ends_at is null or starts_at is null or ends_at > starts_at)
);

create table public.profiles (
  user_id uuid primary key references auth.users(id) on delete cascade,
  display_name text check (display_name is null or char_length(display_name) between 1 and 80),
  locale text not null default 'system',
  timezone text not null default 'device',
  reduced_motion_override boolean,
  reduced_transparency_override boolean,
  increased_contrast_override boolean,
  reading_surface_preference text,
  account_status text not null default 'active'
    check (account_status in ('active', 'deletion_pending')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.saved_learning_objects (
  user_id uuid not null references auth.users(id) on delete cascade,
  learning_object_id bigint not null references public.learning_objects(id) on delete cascade,
  course_edition_id bigint references public.course_editions(id) on delete cascade,
  saved_at timestamptz not null default now(),
  constraint saved_learning_objects_identity
    unique nulls not distinct (user_id, learning_object_id, course_edition_id)
);

create table public.course_enrollments (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  course_edition_id bigint not null references public.course_editions(id) on delete cascade,
  course_revision_id bigint not null references public.course_revisions(id) on delete restrict,
  status text not null default 'active' check (status in ('active', 'completed')),
  started_at timestamptz not null default now(),
  completed_at timestamptz,
  last_lecture_id bigint references public.lectures(id) on delete set null,
  last_activity_at timestamptz not null default now(),
  unique (user_id, course_edition_id),
  check ((status = 'completed') = (completed_at is not null))
);

create table public.lecture_progress (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  course_edition_id bigint not null references public.course_editions(id) on delete cascade,
  course_revision_id bigint not null references public.course_revisions(id) on delete restrict,
  lecture_id bigint not null references public.lectures(id) on delete cascade,
  position_seconds integer not null default 0 check (position_seconds >= 0),
  duration_seconds integer check (duration_seconds is null or duration_seconds >= 0),
  completion_status text not null default 'not_started'
    check (completion_status in ('not_started', 'in_progress', 'completed')),
  completion_reason text
    check (completion_reason is null or completion_reason in ('playback_threshold', 'ended', 'manual')),
  source_item_id_at_last_progress text,
  sync_version bigint not null default 1 check (sync_version > 0),
  completed_at timestamptz,
  last_played_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, course_revision_id, lecture_id),
  check (duration_seconds is null or position_seconds <= duration_seconds + 30),
  check ((completion_status = 'completed') = (completed_at is not null))
);

create table public.notes (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  learning_object_id bigint not null references public.learning_objects(id) on delete cascade,
  target_type text not null default 'course_lecture' check (target_type = 'course_lecture'),
  lecture_id bigint not null references public.lectures(id) on delete cascade,
  course_revision_id bigint not null references public.course_revisions(id) on delete restrict,
  source_item_id_at_creation text,
  timestamp_seconds integer check (timestamp_seconds is null or timestamp_seconds >= 0),
  body text not null check (char_length(body) between 1 and 10000),
  sync_version bigint not null default 1 check (sync_version > 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);

create table public.bookmarks (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  learning_object_id bigint not null references public.learning_objects(id) on delete cascade,
  target_type text not null default 'course_lecture' check (target_type = 'course_lecture'),
  lecture_id bigint not null references public.lectures(id) on delete cascade,
  course_revision_id bigint not null references public.course_revisions(id) on delete restrict,
  source_item_id_at_creation text,
  timestamp_seconds integer not null check (timestamp_seconds >= 0),
  label text check (label is null or char_length(label) <= 160),
  created_at timestamptz not null default now()
);

create table private.account_export_requests (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  status text not null default 'requested'
    check (status in ('requested', 'processing', 'ready', 'expired', 'failed')),
  schema_version integer not null default 1,
  idempotency_key uuid not null,
  requested_at timestamptz not null default now(),
  completed_at timestamptz,
  expires_at timestamptz,
  storage_object_key text,
  safe_error_code text,
  unique (user_id, idempotency_key)
);

create table private.account_deletion_requests (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  status text not null default 'requested'
    check (status in ('requested', 'processing', 'completed', 'failed')),
  idempotency_key uuid not null,
  reauthenticated_at timestamptz not null,
  retention_policy_version text not null,
  current_step text not null default 'requested',
  safe_error_code text,
  requested_at timestamptz not null default now(),
  completed_at timestamptz,
  unique (user_id, idempotency_key)
);

create index subjects_parent_id_idx on public.subjects(parent_id);
create index official_sources_university_id_idx on public.official_sources(university_id);
create index learning_objects_university_status_idx
  on public.learning_objects(university_id, status, last_verified_at desc);
create index learning_objects_source_id_idx on public.learning_objects(official_source_id);
create index learning_objects_format_status_idx
  on public.learning_objects(catalog_format, status, last_verified_at desc);
create index courses_university_id_idx on public.courses(university_id);
create index learning_object_subjects_subject_idx
  on public.learning_object_subjects(subject_id, learning_object_id);
create index course_editions_course_status_idx
  on public.course_editions(course_id, status, recommended);
create index course_editions_published_revision_idx
  on public.course_editions(published_revision_id) where published_revision_id is not null;
create index course_revisions_supersedes_idx
  on public.course_revisions(supersedes_revision_id) where supersedes_revision_id is not null;
create index lectures_edition_number_idx on public.lectures(course_edition_id, lecture_number);
create index revision_lectures_lecture_id_idx on public.revision_lectures(lecture_id);
create index detail_blocks_object_edition_type_idx
  on public.learning_object_detail_blocks(learning_object_id, course_edition_id, block_type, sort_order);
create index learning_object_people_object_edition_idx
  on public.learning_object_people(learning_object_id, course_edition_id, sort_order);
create index catalog_resources_object_edition_idx
  on public.catalog_resources(learning_object_id, course_edition_id, lecture_id, sort_order);
create index spotlight_active_schedule_idx
  on public.spotlight_items(starts_at, ends_at, sort_order) where status = 'active';
create index saved_learning_objects_user_saved_idx
  on public.saved_learning_objects(user_id, saved_at desc);
create index saved_learning_objects_object_idx
  on public.saved_learning_objects(learning_object_id);
create index saved_learning_objects_edition_idx
  on public.saved_learning_objects(course_edition_id) where course_edition_id is not null;
create index course_enrollments_user_status_idx
  on public.course_enrollments(user_id, status, last_activity_at desc);
create index course_enrollments_edition_idx on public.course_enrollments(course_edition_id);
create index course_enrollments_revision_idx on public.course_enrollments(course_revision_id);
create index course_enrollments_last_lecture_idx
  on public.course_enrollments(last_lecture_id) where last_lecture_id is not null;
create index lecture_progress_user_revision_lecture_idx
  on public.lecture_progress(user_id, course_revision_id, lecture_id);
create index lecture_progress_edition_idx on public.lecture_progress(course_edition_id);
create index lecture_progress_lecture_idx on public.lecture_progress(lecture_id);
create index notes_active_target_idx
  on public.notes(user_id, target_type, learning_object_id, lecture_id, updated_at desc)
  where deleted_at is null;
create index notes_learning_object_idx on public.notes(learning_object_id);
create index notes_lecture_idx on public.notes(lecture_id);
create index notes_revision_idx on public.notes(course_revision_id);
create index bookmarks_target_idx
  on public.bookmarks(user_id, target_type, learning_object_id, lecture_id, created_at desc);
create index bookmarks_learning_object_idx on public.bookmarks(learning_object_id);
create index bookmarks_lecture_idx on public.bookmarks(lecture_id);
create index bookmarks_revision_idx on public.bookmarks(course_revision_id);
create index account_export_requests_user_requested_idx
  on private.account_export_requests(user_id, requested_at desc);
create index account_deletion_requests_user_requested_idx
  on private.account_deletion_requests(user_id, requested_at desc);

create or replace function private.set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

revoke execute on function private.set_updated_at() from public, anon, authenticated;

create trigger universities_set_updated_at
before update on public.universities
for each row execute function private.set_updated_at();
create trigger subjects_set_updated_at
before update on public.subjects
for each row execute function private.set_updated_at();
create trigger official_sources_set_updated_at
before update on public.official_sources
for each row execute function private.set_updated_at();
create trigger learning_objects_set_updated_at
before update on public.learning_objects
for each row execute function private.set_updated_at();
create trigger course_editions_set_updated_at
before update on public.course_editions
for each row execute function private.set_updated_at();
create trigger lectures_set_updated_at
before update on public.lectures
for each row execute function private.set_updated_at();
create trigger spotlight_items_set_updated_at
before update on public.spotlight_items
for each row execute function private.set_updated_at();
create trigger profiles_set_updated_at
before update on public.profiles
for each row execute function private.set_updated_at();
create trigger lecture_progress_set_updated_at
before update on public.lecture_progress
for each row execute function private.set_updated_at();
create trigger notes_set_updated_at
before update on public.notes
for each row execute function private.set_updated_at();

create or replace function private.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profiles (user_id)
  values (new.id)
  on conflict (user_id) do nothing;
  return new;
exception when others then
  return new;
end;
$$;

revoke execute on function private.handle_new_user() from public, anon, authenticated;

create trigger on_auth_user_created
after insert on auth.users
for each row execute function private.handle_new_user();

create or replace function private.account_is_active(requested_user_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select
    requested_user_id is not null
    and requested_user_id = (select auth.uid())
    and exists (
      select 1
      from public.profiles
      where user_id = requested_user_id
        and account_status = 'active'
    );
$$;

revoke execute on function private.account_is_active(uuid) from public, anon;
grant execute on function private.account_is_active(uuid) to authenticated;

alter table public.universities enable row level security;
alter table public.subjects enable row level security;
alter table public.official_sources enable row level security;
alter table public.learning_objects enable row level security;
alter table public.courses enable row level security;
alter table public.learning_object_subjects enable row level security;
alter table public.course_editions enable row level security;
alter table public.course_revisions enable row level security;
alter table public.lectures enable row level security;
alter table public.revision_lectures enable row level security;
alter table public.learning_object_detail_blocks enable row level security;
alter table public.learning_object_people enable row level security;
alter table public.catalog_resources enable row level security;
alter table public.spotlight_items enable row level security;
alter table public.profiles enable row level security;
alter table public.saved_learning_objects enable row level security;
alter table public.course_enrollments enable row level security;
alter table public.lecture_progress enable row level security;
alter table public.notes enable row level security;
alter table public.bookmarks enable row level security;

alter table public.universities force row level security;
alter table public.subjects force row level security;
alter table public.official_sources force row level security;
alter table public.learning_objects force row level security;
alter table public.courses force row level security;
alter table public.learning_object_subjects force row level security;
alter table public.course_editions force row level security;
alter table public.course_revisions force row level security;
alter table public.lectures force row level security;
alter table public.revision_lectures force row level security;
alter table public.learning_object_detail_blocks force row level security;
alter table public.learning_object_people force row level security;
alter table public.catalog_resources force row level security;
alter table public.spotlight_items force row level security;
alter table public.profiles force row level security;
alter table public.saved_learning_objects force row level security;
alter table public.course_enrollments force row level security;
alter table public.lecture_progress force row level security;
alter table public.notes force row level security;
alter table public.bookmarks force row level security;

create policy universities_published_read on public.universities
for select to anon, authenticated using (status = 'published');
create policy subjects_published_read on public.subjects
for select to anon, authenticated using (status = 'published');
create policy official_sources_approved_read on public.official_sources
for select to anon, authenticated using (source_state = 'approved');
create policy learning_objects_published_read on public.learning_objects
for select to anon, authenticated using (status = 'published');
create policy courses_published_read on public.courses
for select to anon, authenticated using (status = 'published');
create policy learning_object_subjects_published_read on public.learning_object_subjects
for select to anon, authenticated using (
  exists (
    select 1 from public.learning_objects
    where id = learning_object_id and status = 'published'
  )
);
create policy course_editions_published_read on public.course_editions
for select to anon, authenticated using (status = 'published');
create policy course_revisions_published_read on public.course_revisions
for select to anon, authenticated using (status = 'published');
create policy lectures_published_read on public.lectures
for select to anon, authenticated using (status = 'published');
create policy revision_lectures_published_read on public.revision_lectures
for select to anon, authenticated using (
  exists (
    select 1 from public.course_revisions
    where id = course_revision_id and status = 'published'
  )
);
create policy detail_blocks_published_read on public.learning_object_detail_blocks
for select to anon, authenticated using (status = 'published');
create policy learning_object_people_published_read on public.learning_object_people
for select to anon, authenticated using (
  exists (
    select 1 from public.learning_objects
    where id = learning_object_id and status = 'published'
  )
);
create policy catalog_resources_published_read on public.catalog_resources
for select to anon, authenticated using (status = 'published');
create policy spotlight_active_read on public.spotlight_items
for select to anon, authenticated using (
  status = 'active'
  and (starts_at is null or starts_at <= now())
  and (ends_at is null or ends_at > now())
);

create policy profiles_owner_select on public.profiles
for select to authenticated using ((select auth.uid()) = user_id);
create policy profiles_owner_insert on public.profiles
for insert to authenticated with check ((select auth.uid()) = user_id);
create policy profiles_owner_update on public.profiles
for update to authenticated
using (
  (select auth.uid()) = user_id
  and (select private.account_is_active((select auth.uid())))
)
with check (
  (select auth.uid()) = user_id
  and (select private.account_is_active((select auth.uid())))
);

create policy saved_learning_objects_owner_select on public.saved_learning_objects
for select to authenticated
using ((select auth.uid()) = user_id);
create policy saved_learning_objects_owner_insert on public.saved_learning_objects
for insert to authenticated
with check (
  (select auth.uid()) = user_id
  and (select private.account_is_active((select auth.uid())))
);
create policy saved_learning_objects_owner_update on public.saved_learning_objects
for update to authenticated
using (
  (select auth.uid()) = user_id
  and (select private.account_is_active((select auth.uid())))
)
with check (
  (select auth.uid()) = user_id
  and (select private.account_is_active((select auth.uid())))
);
create policy saved_learning_objects_owner_delete on public.saved_learning_objects
for delete to authenticated
using (
  (select auth.uid()) = user_id
  and (select private.account_is_active((select auth.uid())))
);

create policy course_enrollments_owner_select on public.course_enrollments
for select to authenticated
using ((select auth.uid()) = user_id);
create policy course_enrollments_owner_insert on public.course_enrollments
for insert to authenticated
with check (
  (select auth.uid()) = user_id
  and (select private.account_is_active((select auth.uid())))
);
create policy course_enrollments_owner_update on public.course_enrollments
for update to authenticated
using (
  (select auth.uid()) = user_id
  and (select private.account_is_active((select auth.uid())))
)
with check (
  (select auth.uid()) = user_id
  and (select private.account_is_active((select auth.uid())))
);
create policy course_enrollments_owner_delete on public.course_enrollments
for delete to authenticated
using (
  (select auth.uid()) = user_id
  and (select private.account_is_active((select auth.uid())))
);

create policy lecture_progress_owner_select on public.lecture_progress
for select to authenticated
using ((select auth.uid()) = user_id);
create policy lecture_progress_owner_insert on public.lecture_progress
for insert to authenticated
with check (
  (select auth.uid()) = user_id
  and (select private.account_is_active((select auth.uid())))
);
create policy lecture_progress_owner_update on public.lecture_progress
for update to authenticated
using (
  (select auth.uid()) = user_id
  and (select private.account_is_active((select auth.uid())))
)
with check (
  (select auth.uid()) = user_id
  and (select private.account_is_active((select auth.uid())))
);
create policy lecture_progress_owner_delete on public.lecture_progress
for delete to authenticated
using (
  (select auth.uid()) = user_id
  and (select private.account_is_active((select auth.uid())))
);

create policy notes_owner_select on public.notes
for select to authenticated
using ((select auth.uid()) = user_id);
create policy notes_owner_insert on public.notes
for insert to authenticated
with check (
  (select auth.uid()) = user_id
  and (select private.account_is_active((select auth.uid())))
);
create policy notes_owner_update on public.notes
for update to authenticated
using (
  (select auth.uid()) = user_id
  and (select private.account_is_active((select auth.uid())))
)
with check (
  (select auth.uid()) = user_id
  and (select private.account_is_active((select auth.uid())))
);
create policy notes_owner_delete on public.notes
for delete to authenticated
using (
  (select auth.uid()) = user_id
  and (select private.account_is_active((select auth.uid())))
);

create policy bookmarks_owner_select on public.bookmarks
for select to authenticated
using ((select auth.uid()) = user_id);
create policy bookmarks_owner_insert on public.bookmarks
for insert to authenticated
with check (
  (select auth.uid()) = user_id
  and (select private.account_is_active((select auth.uid())))
);
create policy bookmarks_owner_update on public.bookmarks
for update to authenticated
using (
  (select auth.uid()) = user_id
  and (select private.account_is_active((select auth.uid())))
)
with check (
  (select auth.uid()) = user_id
  and (select private.account_is_active((select auth.uid())))
);
create policy bookmarks_owner_delete on public.bookmarks
for delete to authenticated
using (
  (select auth.uid()) = user_id
  and (select private.account_is_active((select auth.uid())))
);

revoke all on all tables in schema public from anon, authenticated;
revoke all on all sequences in schema public from anon, authenticated;

grant usage on schema public to anon, authenticated;
grant select on table
  public.universities,
  public.subjects,
  public.official_sources,
  public.learning_objects,
  public.courses,
  public.learning_object_subjects,
  public.course_editions,
  public.course_revisions,
  public.lectures,
  public.revision_lectures,
  public.learning_object_detail_blocks,
  public.learning_object_people,
  public.catalog_resources,
  public.spotlight_items
to anon, authenticated;

grant select on table public.profiles to authenticated;
grant insert (
  user_id, display_name, locale, timezone, reduced_motion_override,
  reduced_transparency_override, increased_contrast_override,
  reading_surface_preference
) on public.profiles to authenticated;
grant update (
  display_name, locale, timezone, reduced_motion_override,
  reduced_transparency_override, increased_contrast_override,
  reading_surface_preference
) on public.profiles to authenticated;

grant select, insert, update, delete on table
  public.saved_learning_objects,
  public.course_enrollments,
  public.lecture_progress,
  public.notes,
  public.bookmarks
to authenticated;

grant usage, select on sequence public.course_enrollments_id_seq to authenticated;
grant usage, select on sequence public.lecture_progress_id_seq to authenticated;
grant usage, select on sequence public.notes_id_seq to authenticated;
grant usage, select on sequence public.bookmarks_id_seq to authenticated;

revoke all on table private.account_export_requests from public, anon, authenticated;
revoke all on table private.account_deletion_requests from public, anon, authenticated;
