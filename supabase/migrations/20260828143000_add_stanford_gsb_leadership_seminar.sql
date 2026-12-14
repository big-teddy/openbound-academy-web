-- Add one fully reviewed, internally playable Stanford GSB seminar series.
--
-- Evidence captured 2026-08-28:
-- - official program authority: Stanford GSB Leadership for Society
-- - exact owned YouTube playlist: PLxq_lXOUlvQClSOleoWgOI9CBVwtaO1iw
-- - six public items, all owned by the Stanford GSB channel and embeddable
--
-- This migration publishes only the bounded 2026 collection. It does not
-- activate channel-wide ingestion or automatic publication.

insert into public.subjects (slug, name, description, sort_order, status)
values (
  'business',
  '경영학',
  '조직, 리더십, 전략과 사회혁신',
  70,
  'published'
)
on conflict (slug) do update set
  name = excluded.name,
  description = excluded.description,
  sort_order = excluded.sort_order,
  status = excluded.status;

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
  source_state,
  ingestion_enabled,
  auto_publish
)
select
  university.id,
  'official_site',
  'stanford-gsb-leadership-for-society',
  'Stanford Graduate School of Business',
  'https://www.gsb.stanford.edu/experience/learning/leadership/leadership-society-program',
  'https://www.gsb.stanford.edu/experience/learning/leadership/leadership-society-program',
  'official_program',
  'graduate leadership seminars',
  'official-site-series-v1',
  'global-source-policy-v1',
  'approved',
  false,
  false
from public.universities university
where university.slug = 'stanford'
  and university.status = 'published'
on conflict (provider_kind, external_source_id) do update set
  display_name = excluded.display_name,
  canonical_url = excluded.canonical_url,
  official_evidence_url = excluded.official_evidence_url,
  content_scope = excluded.content_scope,
  source_state = excluded.source_state,
  ingestion_enabled = false,
  auto_publish = false;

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
  source.id,
  'youtube:UCGwuxdEeCf0TIA2RbPOj-8g',
  'stanford_gsb',
  'youtube_channel',
  'UCGwuxdEeCf0TIA2RbPOj-8g',
  'https://www.youtube.com/channel/UCGwuxdEeCf0TIA2RbPOj-8g',
  source.official_evidence_url,
  'youtube-data-api-v3',
  'approved',
  false
from public.official_sources source
where source.provider_kind = 'official_site'
  and source.external_source_id = 'stanford-gsb-leadership-for-society'
  and source.source_state = 'approved'
on conflict (provider_kind, provider_external_id) do update set
  official_source_id = excluded.official_source_id,
  connector_key = excluded.connector_key,
  source_policy_key = excluded.source_policy_key,
  canonical_url = excluded.canonical_url,
  official_evidence_url = excluded.official_evidence_url,
  adapter_key = excluded.adapter_key,
  authority_state = excluded.authority_state,
  monitoring_enabled = false,
  updated_at = now();

do $$
declare
  stanford_id bigint;
  source_id bigint;
begin
  select id into stanford_id
  from public.universities
  where slug = 'stanford' and status = 'published';

  select id into source_id
  from public.official_sources
  where university_id = stanford_id
    and provider_kind = 'official_site'
    and external_source_id = 'stanford-gsb-leadership-for-society'
    and source_state = 'approved';

  if stanford_id is null or source_id is null then
    raise exception 'published Stanford university and approved Stanford GSB source are required';
  end if;

  if not exists (
    select 1
    from private.source_connectors connector
    where connector.official_source_id = source_id
      and connector.connector_key = 'youtube:UCGwuxdEeCf0TIA2RbPOj-8g'
      and connector.source_policy_key = 'stanford_gsb'
      and connector.authority_state = 'approved'
      and connector.monitoring_enabled = false
  ) then
    raise exception 'approved, fail-closed Stanford GSB YouTube connector is required';
  end if;

  if exists (
    select 1
    from public.learning_objects object
    where object.slug = 'stanford-gsb-leadership-divisive-times-2026'
      and (
        object.university_id is distinct from stanford_id
        or object.official_source_id is distinct from source_id
      )
  ) then
    raise exception 'Stanford GSB seminar slug is already owned by another authority';
  end if;
end
$$;

insert into public.learning_objects (
  university_id,
  official_source_id,
  slug,
  canonical_title,
  summary,
  catalog_format,
  normalized_level,
  official_stage,
  curriculum_role,
  completeness_status,
  canonical_authority_url,
  artwork_path,
  thumbnail_kind,
  thumbnail_url,
  thumbnail_source_id,
  thumbnail_provider,
  thumbnail_attribution,
  thumbnail_width,
  thumbnail_height,
  thumbnail_fetched_at,
  thumbnail_refresh_due_at,
  source_published_at,
  catalog_published_at,
  last_verified_at,
  status
)
select
  university.id,
  source.id,
  'stanford-gsb-leadership-divisive-times-2026',
  'Leadership for Society: Leading in Divisive Times',
  'Stanford GSB의 Leadership for Society 프로그램이 공개한 2026년 대화 시리즈입니다. 정치적 양극화와 공동체, 외교, 보건, 시민 리더십을 서로 다른 분야의 리더와 함께 탐구합니다.',
  'seminar_series',
  'advanced',
  'graduate',
  'research',
  'complete',
  'https://www.gsb.stanford.edu/experience/learning/leadership/leadership-society-program',
  'https://i.ytimg.com/vi/4J79Avr1RqI/maxresdefault.jpg',
  'youtube_original',
  'https://i.ytimg.com/vi/4J79Avr1RqI/hqdefault.jpg',
  '4J79Avr1RqI',
  'youtube',
  'Stanford Graduate School of Business',
  480,
  360,
  '2026-08-28T00:00:00Z'::timestamptz,
  '2026-09-27T00:00:00Z'::timestamptz,
  '2026-03-25T18:02:17Z'::timestamptz,
  '2026-08-28T00:00:00Z'::timestamptz,
  '2026-08-28T00:00:00Z'::timestamptz,
  'published'
from public.universities university
join public.official_sources source
  on source.university_id = university.id
 and source.provider_kind = 'official_site'
 and source.external_source_id = 'stanford-gsb-leadership-for-society'
 and source.source_state = 'approved'
where university.slug = 'stanford'
on conflict (slug) do update set
  canonical_title = excluded.canonical_title,
  summary = excluded.summary,
  catalog_format = excluded.catalog_format,
  normalized_level = excluded.normalized_level,
  official_stage = excluded.official_stage,
  curriculum_role = excluded.curriculum_role,
  completeness_status = excluded.completeness_status,
  canonical_authority_url = excluded.canonical_authority_url,
  artwork_path = excluded.artwork_path,
  thumbnail_kind = excluded.thumbnail_kind,
  thumbnail_url = excluded.thumbnail_url,
  thumbnail_source_id = excluded.thumbnail_source_id,
  thumbnail_provider = excluded.thumbnail_provider,
  thumbnail_attribution = excluded.thumbnail_attribution,
  thumbnail_width = excluded.thumbnail_width,
  thumbnail_height = excluded.thumbnail_height,
  thumbnail_fetched_at = excluded.thumbnail_fetched_at,
  thumbnail_refresh_due_at = excluded.thumbnail_refresh_due_at,
  source_published_at = excluded.source_published_at,
  catalog_published_at = excluded.catalog_published_at,
  last_verified_at = excluded.last_verified_at,
  status = excluded.status;

insert into public.courses (
  id,
  university_id,
  canonical_course_key,
  primary_official_course_code,
  status
)
select
  object.id,
  object.university_id,
  'leadership-for-society-leading-in-divisive-times-2026',
  'Leadership for Society',
  'published'
from public.learning_objects object
where object.slug = 'stanford-gsb-leadership-divisive-times-2026'
on conflict (id) do update set
  canonical_course_key = excluded.canonical_course_key,
  primary_official_course_code = excluded.primary_official_course_code,
  status = excluded.status;

insert into public.course_editions (
  course_id,
  slug,
  edition_label,
  year,
  academic_level,
  instructor_summary,
  completeness_status,
  lecture_count,
  official_course_url,
  recommended,
  last_verified_at,
  status
)
select
  object.id,
  '2026-leading-in-divisive-times',
  '2026',
  2026,
  'graduate',
  'Brian Lowery · invited speakers',
  'complete',
  6,
  object.canonical_authority_url,
  true,
  object.last_verified_at,
  'published'
from public.learning_objects object
where object.slug = 'stanford-gsb-leadership-divisive-times-2026'
on conflict (course_id, slug) do update set
  edition_label = excluded.edition_label,
  year = excluded.year,
  academic_level = excluded.academic_level,
  instructor_summary = excluded.instructor_summary,
  completeness_status = excluded.completeness_status,
  lecture_count = excluded.lecture_count,
  official_course_url = excluded.official_course_url,
  recommended = excluded.recommended,
  last_verified_at = excluded.last_verified_at,
  status = excluded.status;

update public.learning_object_subjects binding
set is_primary = false
from public.learning_objects object
where binding.learning_object_id = object.id
  and object.slug = 'stanford-gsb-leadership-divisive-times-2026'
  and binding.subject_id <> (select id from public.subjects where slug = 'business');

insert into public.learning_object_subjects (
  learning_object_id,
  subject_id,
  is_primary
)
select object.id, subject.id, true
from public.learning_objects object
join public.subjects subject on subject.slug = 'business'
where object.slug = 'stanford-gsb-leadership-divisive-times-2026'
on conflict (learning_object_id, subject_id) do update set is_primary = true;

insert into public.course_revisions (
  course_edition_id,
  revision_number,
  status,
  change_type,
  change_summary,
  published_at,
  structure_hash
)
select
  edition.id,
  1,
  'published',
  'initial',
  'Initial verified Stanford GSB seminar publication',
  '2026-08-28T00:00:00Z'::timestamptz,
  'fixture:stanford-gsb-leadership-divisive-times-2026:v1'
from public.course_editions edition
join public.learning_objects object on object.id = edition.course_id
where object.slug = 'stanford-gsb-leadership-divisive-times-2026'
  and edition.slug = '2026-leading-in-divisive-times'
on conflict (course_edition_id, revision_number) do nothing;

do $$
begin
  if not exists (
    select 1
    from public.learning_objects object
    join public.course_editions edition on edition.course_id = object.id
    join public.course_revisions revision on revision.course_edition_id = edition.id
    where object.slug = 'stanford-gsb-leadership-divisive-times-2026'
      and edition.slug = '2026-leading-in-divisive-times'
      and revision.revision_number = 1
      and revision.status = 'published'
      and revision.structure_hash = 'fixture:stanford-gsb-leadership-divisive-times-2026:v1'
  ) then
    raise exception 'Stanford GSB seminar revision 1 conflicts with the reviewed structure';
  end if;
end
$$;

update public.course_editions edition
set published_revision_id = revision.id
from public.course_revisions revision,
     public.learning_objects object
where edition.course_id = object.id
  and object.slug = 'stanford-gsb-leadership-divisive-times-2026'
  and edition.slug = '2026-leading-in-divisive-times'
  and revision.course_edition_id = edition.id
  and revision.revision_number = 1
  and revision.status = 'published'
  and edition.published_revision_id is null;

with lecture_seed(
  lecture_slug,
  lecture_number,
  source_label,
  title,
  duration_seconds,
  video_id
) as (
  values
    ('session-1', 1, '2026-03-25', 'Depolarization through Courageous Citizenship', 2171, '4J79Avr1RqI'),
    ('session-2', 2, '2026-04-07', 'Polarized Politics and Global Consequences', 2035, 'ZfV9U_HKSNs'),
    ('session-3', 3, '2026-05-21', 'Love Thy Neighbor: Community Building', 2530, 'Z9ifHPA2aaw'),
    ('session-4', 4, '2026-05-21', 'Community, Polarization, and Why Nothing Works', 2535, 'PpJ5cF1wfc8'),
    ('session-5', 5, '2026-06-22', 'Perception vs. Data: What Consumers Really Think About Gun Policy', 1481, '0jJZF_-vUNc'),
    ('session-6', 6, '2026-06-25', 'Polarization in Healthcare', 1579, '7DxZnJBRASQ')
)
insert into public.lectures (
  course_edition_id,
  slug,
  lecture_number,
  source_label,
  title,
  section_label,
  duration_seconds,
  source_url,
  availability_status,
  status
)
select
  edition.id,
  seed.lecture_slug,
  seed.lecture_number,
  seed.source_label,
  seed.title,
  'Leadership for Society · 2026',
  seed.duration_seconds,
  'https://www.youtube.com/watch?v=' || seed.video_id,
  'official_source',
  'published'
from lecture_seed seed
join public.learning_objects object
  on object.slug = 'stanford-gsb-leadership-divisive-times-2026'
join public.course_editions edition
  on edition.course_id = object.id
 and edition.slug = '2026-leading-in-divisive-times'
on conflict (course_edition_id, slug) do update set
  source_label = excluded.source_label,
  title = excluded.title,
  section_label = excluded.section_label,
  duration_seconds = excluded.duration_seconds,
  source_url = excluded.source_url,
  availability_status = excluded.availability_status,
  status = excluded.status;

insert into public.revision_lectures (
  course_revision_id,
  lecture_id,
  position,
  required
)
select revision.id, lecture.id, lecture.lecture_number, true
from public.learning_objects object
join public.course_editions edition
  on edition.course_id = object.id
 and edition.slug = '2026-leading-in-divisive-times'
join public.course_revisions revision
  on revision.course_edition_id = edition.id
 and revision.revision_number = 1
 and revision.status = 'published'
join public.lectures lecture on lecture.course_edition_id = edition.id
where object.slug = 'stanford-gsb-leadership-divisive-times-2026'
on conflict (course_revision_id, lecture_id) do update set
  position = excluded.position,
  required = excluded.required;

insert into public.catalog_resources (
  learning_object_id,
  course_edition_id,
  lecture_id,
  resource_type,
  title,
  official_url,
  sort_order,
  status
)
select
  object.id,
  edition.id,
  null,
  resource.resource_type,
  resource.title,
  resource.official_url,
  resource.sort_order,
  'published'
from (values
  (
    'official_program',
    'Leadership for Society 프로그램',
    'https://www.gsb.stanford.edu/experience/learning/leadership/leadership-society-program',
    10
  ),
  (
    'lecture_videos',
    'Leading in Divisive Times 공식 재생목록',
    'https://www.youtube.com/playlist?list=PLxq_lXOUlvQClSOleoWgOI9CBVwtaO1iw',
    20
  )
) as resource(resource_type, title, official_url, sort_order)
join public.learning_objects object
  on object.slug = 'stanford-gsb-leadership-divisive-times-2026'
join public.course_editions edition
  on edition.course_id = object.id
 and edition.slug = '2026-leading-in-divisive-times'
where not exists (
  select 1
  from public.catalog_resources existing
  where existing.learning_object_id = object.id
    and existing.course_edition_id = edition.id
    and existing.lecture_id is null
    and existing.official_url = resource.official_url
);

insert into public.catalog_change_events (
  learning_object_id,
  course_edition_id,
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
  edition.id,
  'new_to_openbound',
  object.canonical_title,
  'Stanford GSB의 공식 2026 세미나 시리즈가 Openbound 카탈로그에 검증되어 추가되었습니다.',
  '여섯 개 회차를 Openbound 안에서 순서대로 시청하고 학습 기록을 남길 수 있습니다.',
  '2026-08-28T00:00:00Z'::timestamptz,
  object.source_published_at,
  object.last_verified_at,
  'new_to_openbound:stanford-gsb-leadership-divisive-times-2026',
  'published'
from public.learning_objects object
join public.course_editions edition
  on edition.course_id = object.id
 and edition.slug = '2026-leading-in-divisive-times'
where object.slug = 'stanford-gsb-leadership-divisive-times-2026'
on conflict (dedupe_key) do nothing;

do $$
begin
  if (
    select count(*)
    from public.learning_objects object
    join public.course_editions edition on edition.course_id = object.id
    join public.course_revisions revision on revision.id = edition.published_revision_id
    join public.revision_lectures binding on binding.course_revision_id = revision.id
    join public.lectures lecture on lecture.id = binding.lecture_id
    where object.slug = 'stanford-gsb-leadership-divisive-times-2026'
      and object.status = 'published'
      and edition.status = 'published'
      and revision.status = 'published'
      and lecture.status = 'published'
  ) <> 6 then
    raise exception 'Stanford GSB seminar publication chain must contain six sessions';
  end if;
end
$$;
