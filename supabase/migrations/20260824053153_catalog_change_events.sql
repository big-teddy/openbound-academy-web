-- Distinguish when an official source published material, when Openbound
-- published it, and when a curator last verified it. These timestamps answer
-- different learner questions and must never be collapsed into one "recent"
-- value.
alter table public.learning_objects
  add column if not exists source_published_at timestamptz,
  add column if not exists catalog_published_at timestamptz;

update public.learning_objects
set catalog_published_at = created_at
where status = 'published'
  and catalog_published_at is null;

create table public.catalog_change_events (
  id bigint generated always as identity primary key,
  learning_object_id bigint not null
    references public.learning_objects(id) on delete cascade,
  course_edition_id bigint
    references public.course_editions(id) on delete cascade,
  lecture_id bigint
    references public.lectures(id) on delete cascade,
  event_type text not null
    check (event_type in (
      'new_learning_object',
      'new_to_openbound',
      'new_edition',
      'new_session',
      'major_update'
    )),
  title text not null,
  summary text not null,
  learner_impact text not null,
  occurred_at timestamptz not null,
  source_published_at timestamptz,
  verified_at timestamptz not null,
  dedupe_key text not null unique,
  status text not null default 'draft'
    check (status in ('draft', 'published', 'archived')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (lecture_id is null or course_edition_id is not null)
);

comment on table public.catalog_change_events is
  'Reviewed learner-visible catalog changes. Raw source uploads never appear here automatically.';

create index catalog_change_events_published_feed_idx
  on public.catalog_change_events (occurred_at desc, id desc)
  where status = 'published';

create index catalog_change_events_learning_object_idx
  on public.catalog_change_events (learning_object_id, occurred_at desc);

alter table public.catalog_change_events enable row level security;
alter table public.catalog_change_events force row level security;

create policy catalog_change_events_published_read
on public.catalog_change_events
for select
to anon, authenticated
using (
  status = 'published'
  and (select private.catalog_object_is_published(learning_object_id))
);

revoke all on table public.catalog_change_events from anon, authenticated;
revoke all on table public.catalog_change_events from public, service_role;
revoke all on sequence public.catalog_change_events_id_seq
from anon, authenticated;
revoke all on sequence public.catalog_change_events_id_seq
from public, service_role;

grant select on table public.catalog_change_events to anon, authenticated;
grant select, insert, update, delete on table public.catalog_change_events
to service_role;
grant usage, select on sequence public.catalog_change_events_id_seq
to service_role;

-- Existing reviewed publications enter the feed as "new to Openbound", not
-- as recently released university courses. This preserves provenance while
-- making the initial catalog history visible.
insert into public.catalog_change_events (
  learning_object_id,
  event_type,
  title,
  summary,
  learner_impact,
  occurred_at,
  source_published_at,
  verified_at,
  dedupe_key,
  status
)
select
  object.id,
  'new_to_openbound',
  object.canonical_title,
  'Openbound 카탈로그에 검증되어 추가되었습니다.',
  '과정 상세와 연결된 강의를 Openbound 안에서 학습할 수 있습니다.',
  coalesce(object.catalog_published_at, object.created_at),
  object.source_published_at,
  object.last_verified_at,
  'new_to_openbound:' || object.id::text,
  'published'
from public.learning_objects object
where object.status = 'published'
on conflict (dedupe_key) do nothing;
