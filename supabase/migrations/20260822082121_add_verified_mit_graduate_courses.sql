-- Publish three MIT OpenCourseWare graduate courses that were independently
-- reviewed against their official OCW course and lecture-video pages.
--
-- This migration is deliberately idempotent: verified metadata is updated in
-- place, while a conflicting authority, structural identity, or newer
-- publication fails closed instead of rewriting learner-owned history.

do $$
declare
  mit_university_id bigint;
  mit_source_id bigint;
begin
  select id into mit_university_id
  from public.universities
  where slug = 'mit'
    and status = 'published';

  if mit_university_id is null then
    raise exception 'published MIT university is required';
  end if;

  select id into mit_source_id
  from public.official_sources
  where university_id = mit_university_id
    and provider_kind = 'official_site'
    and external_source_id = 'mit-ocw'
    and source_state = 'approved';

  if mit_source_id is null then
    raise exception 'approved MIT OpenCourseWare source is required';
  end if;

  if (
    select count(*)
    from public.subjects
    where slug in ('computer-science', 'economics', 'physics')
      and status = 'published'
  ) <> 3 then
    raise exception 'published graduate-course subjects are required';
  end if;

  if exists (
    select 1
    from public.learning_objects object
    where object.slug in ('mit-14-310x', 'mit-6-s897', 'mit-8-701')
      and (
        object.university_id is distinct from mit_university_id
        or object.official_source_id is distinct from mit_source_id
      )
  ) then
    raise exception 'graduate-course slug is already owned by another authority';
  end if;

  if exists (
    select 1
    from (values
      ('mit-14-310x', '14-310x-data-analysis-for-social-scientists'),
      ('mit-6-s897', '6-s897-machine-learning-for-healthcare'),
      ('mit-8-701', '8-701-introduction-to-nuclear-and-particle-physics')
    ) as target(object_slug, course_key)
    join public.learning_objects object on object.slug = target.object_slug
    join public.courses course
      on course.university_id = mit_university_id
     and course.canonical_course_key = target.course_key
    where course.id <> object.id
  ) then
    raise exception 'graduate-course key is already attached to another object';
  end if;

  if exists (
    select 1
    from public.learning_objects object
    join public.courses course on course.id = object.id
    where object.slug in ('mit-14-310x', 'mit-6-s897', 'mit-8-701')
      and course.university_id is distinct from mit_university_id
  ) then
    raise exception 'graduate-course row is already owned by another university';
  end if;
end
$$;

with course_seed(
  slug, title, summary, subject_slug, authority_url, artwork_path,
  course_key, course_code, edition_slug, edition_label, edition_year,
  instructors, lecture_count, thumbnail_video_id
) as (
  values
    (
      'mit-14-310x',
      'Data Analysis for Social Scientists',
      '확률과 통계에서 회귀, 인과추론, 실험 설계와 데이터 시각화까지 실제 사회과학 문제로 배우는 MIT 공식 대학원 공개강의입니다.',
      'economics',
      'https://ocw.mit.edu/courses/14-310x-data-analysis-for-social-scientists-spring-2023/',
      'https://i.ytimg.com/vi/YzdxbWqtiYg/maxresdefault.jpg',
      '14-310x-data-analysis-for-social-scientists',
      '14.310x',
      'spring-2023',
      'Spring 2023',
      2023,
      'Esther Duflo · Sara Ellison',
      23,
      'YzdxbWqtiYg'
    ),
    (
      'mit-6-s897',
      'Machine Learning for Healthcare',
      '임상 데이터, 위험 예측, 정밀의료, 공정성, 데이터셋 변화와 해석 가능성을 다루는 MIT 공식 대학원 공개강의입니다.',
      'computer-science',
      'https://ocw.mit.edu/courses/6-s897-machine-learning-for-healthcare-spring-2019/',
      'https://i.ytimg.com/vi/vof7x8r_ZUA/maxresdefault.jpg',
      '6-s897-machine-learning-for-healthcare',
      '6.S897',
      'spring-2019',
      'Spring 2019',
      2019,
      'Peter Szolovits · David Sontag',
      25,
      'vof7x8r_ZUA'
    ),
    (
      'mit-8-701',
      'Introduction to Nuclear and Particle Physics',
      '입자와 장, 대칭성, QED·QCD, 약한 상호작용, 힉스·중성미자·핵물리와 검출기를 연결하는 MIT 공식 대학원 공개강의입니다.',
      'physics',
      'https://ocw.mit.edu/courses/8-701-introduction-to-nuclear-and-particle-physics-fall-2020/',
      'https://i.ytimg.com/vi/B53W30-GJ10/maxresdefault.jpg',
      '8-701-introduction-to-nuclear-and-particle-physics',
      '8.701',
      'fall-2020',
      'Fall 2020',
      2020,
      'Markus Klute',
      67,
      'B53W30-GJ10'
    )
), upserted_objects as (
  insert into public.learning_objects (
    university_id, official_source_id, slug, canonical_title, summary,
    catalog_format, normalized_level, official_stage, curriculum_role,
    completeness_status, canonical_authority_url, artwork_path,
    thumbnail_kind, thumbnail_url, thumbnail_source_id, thumbnail_provider,
    thumbnail_attribution, thumbnail_width, thumbnail_height,
    thumbnail_fetched_at, thumbnail_refresh_due_at, last_verified_at, status
  )
  select
    university.id,
    source.id,
    seed.slug,
    seed.title,
    seed.summary,
    'course',
    'advanced',
    'graduate',
    'advanced',
    'complete',
    seed.authority_url,
    seed.artwork_path,
    'youtube_original',
    'https://i.ytimg.com/vi/' || seed.thumbnail_video_id || '/hqdefault.jpg',
    seed.thumbnail_video_id,
    'youtube',
    'MIT OpenCourseWare',
    480,
    360,
    '2026-08-22T00:00:00Z'::timestamptz,
    '2026-09-21T00:00:00Z'::timestamptz,
    '2026-08-22T00:00:00Z'::timestamptz,
    'published'
  from course_seed seed
  join public.universities university on university.slug = 'mit'
  join public.official_sources source
    on source.university_id = university.id
   and source.provider_kind = 'official_site'
   and source.external_source_id = 'mit-ocw'
   and source.source_state = 'approved'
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
    last_verified_at = excluded.last_verified_at,
    status = excluded.status
  returning id, slug, university_id
)
insert into public.courses (
  id, university_id, canonical_course_key, primary_official_course_code, status
)
select
  object.id,
  object.university_id,
  seed.course_key,
  seed.course_code,
  'published'
from course_seed seed
join upserted_objects object on object.slug = seed.slug
on conflict (id) do update set
  canonical_course_key = excluded.canonical_course_key,
  primary_official_course_code = excluded.primary_official_course_code,
  status = excluded.status;

with edition_seed(
  slug, edition_slug, edition_label, edition_year, instructors, lecture_count
) as (
  values
    ('mit-14-310x', 'spring-2023', 'Spring 2023', 2023, 'Esther Duflo · Sara Ellison', 23),
    ('mit-6-s897', 'spring-2019', 'Spring 2019', 2019, 'Peter Szolovits · David Sontag', 25),
    ('mit-8-701', 'fall-2020', 'Fall 2020', 2020, 'Markus Klute', 67)
)
insert into public.course_editions (
  course_id, slug, edition_label, year, academic_level, instructor_summary,
  completeness_status, lecture_count, official_course_url, recommended,
  last_verified_at, status
)
select
  course.id,
  seed.edition_slug,
  seed.edition_label,
  seed.edition_year,
  'graduate',
  seed.instructors,
  'complete',
  seed.lecture_count,
  object.canonical_authority_url,
  true,
  '2026-08-22T00:00:00Z'::timestamptz,
  'published'
from edition_seed seed
join public.learning_objects object on object.slug = seed.slug
join public.courses course on course.id = object.id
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

with primary_subject_seed(object_slug, subject_slug) as (
  values
    ('mit-14-310x', 'economics'),
    ('mit-6-s897', 'computer-science'),
    ('mit-8-701', 'physics')
)
update public.learning_object_subjects binding
set is_primary = false
from primary_subject_seed seed
join public.learning_objects object on object.slug = seed.object_slug
join public.subjects subject on subject.slug = seed.subject_slug
where binding.learning_object_id = object.id
  and binding.subject_id <> subject.id
  and binding.is_primary;

insert into public.learning_object_subjects (
  learning_object_id, subject_id, is_primary
)
select object.id, subject.id, true
from (values
  ('mit-14-310x', 'economics'),
  ('mit-6-s897', 'computer-science'),
  ('mit-8-701', 'physics')
) as mapping(object_slug, subject_slug)
join public.learning_objects object on object.slug = mapping.object_slug
join public.subjects subject on subject.slug = mapping.subject_slug
on conflict (learning_object_id, subject_id) do update set
  is_primary = true;

do $$
begin
  if exists (
    select 1
    from (values
      ('mit-14-310x', 'economics'),
      ('mit-6-s897', 'computer-science'),
      ('mit-8-701', 'physics')
    ) as target(object_slug, subject_slug)
    join public.learning_objects object on object.slug = target.object_slug
    where (
      select count(*)
      from public.learning_object_subjects binding
      where binding.learning_object_id = object.id
        and binding.is_primary
    ) <> 1
    or not exists (
      select 1
      from public.learning_object_subjects binding
      join public.subjects subject on subject.id = binding.subject_id
      where binding.learning_object_id = object.id
        and binding.is_primary
        and subject.slug = target.subject_slug
    )
  ) then
    raise exception 'graduate course must have exactly one verified primary subject';
  end if;
end
$$;

do $$
begin
  if exists (
    select 1
    from (values
      ('mit-14-310x', 'spring-2023'),
      ('mit-6-s897', 'spring-2019'),
      ('mit-8-701', 'fall-2020')
    ) as target(object_slug, edition_slug)
    join public.learning_objects object on object.slug = target.object_slug
    join public.course_editions edition
      on edition.course_id = object.id
     and edition.slug = target.edition_slug
    join public.course_revisions revision
      on revision.course_edition_id = edition.id
     and revision.revision_number = 1
    join (
      select course_revision_id from public.course_enrollments
      union all
      select course_revision_id from public.lecture_progress
      union all
      select course_revision_id from public.notes
      union all
      select course_revision_id from public.bookmarks
    ) learner_reference on learner_reference.course_revision_id = revision.id
    where revision.change_type <> 'initial'
      or revision.structure_hash <> 'fixture:' || object.slug || ':v1'
  ) then
    raise exception 'learner-owned revision history does not match the verified graduate fixture';
  end if;
end
$$;

insert into public.course_revisions (
  course_edition_id, revision_number, status, change_type, change_summary,
  published_at, structure_hash
)
select
  edition.id,
  1,
  'published',
  'initial',
  'Initial verified MIT OpenCourseWare graduate fixture',
  '2026-08-22T00:00:00Z'::timestamptz,
  'fixture:' || object.slug || ':v1'
from (values
  ('mit-14-310x', 'spring-2023'),
  ('mit-6-s897', 'spring-2019'),
  ('mit-8-701', 'fall-2020')
) as target(object_slug, edition_slug)
join public.learning_objects object on object.slug = target.object_slug
join public.course_editions edition
  on edition.course_id = object.id
 and edition.slug = target.edition_slug
on conflict (course_edition_id, revision_number) do update set
  status = excluded.status,
  change_type = excluded.change_type,
  change_summary = excluded.change_summary,
  published_at = excluded.published_at,
  structure_hash = excluded.structure_hash
where public.course_revisions.status = 'draft';

do $$
begin
  if exists (
    select 1
    from (values
      ('mit-14-310x', 'spring-2023'),
      ('mit-6-s897', 'spring-2019'),
      ('mit-8-701', 'fall-2020')
    ) as target(object_slug, edition_slug)
    join public.learning_objects object on object.slug = target.object_slug
    join public.course_editions edition
      on edition.course_id = object.id
     and edition.slug = target.edition_slug
    join public.course_revisions revision
      on revision.course_edition_id = edition.id
     and revision.revision_number = 1
    where revision.status <> 'published'
      or revision.change_type <> 'initial'
      or revision.structure_hash <> 'fixture:' || object.slug || ':v1'
      or revision.published_at is null
  ) then
    raise exception 'existing graduate-course revision is not the verified v1 publication';
  end if;

  if exists (
    select 1
    from (values
      ('mit-14-310x', 'spring-2023'),
      ('mit-6-s897', 'spring-2019'),
      ('mit-8-701', 'fall-2020')
    ) as target(object_slug, edition_slug)
    join public.learning_objects object on object.slug = target.object_slug
    join public.course_editions edition
      on edition.course_id = object.id
     and edition.slug = target.edition_slug
    join public.course_revisions revision
      on revision.course_edition_id = edition.id
     and revision.revision_number = 1
    where edition.published_revision_id is not null
      and edition.published_revision_id <> revision.id
  ) then
    raise exception 'existing graduate-course publication will not be rewound to revision 1';
  end if;

  if exists (
    select 1
    from (values
      ('mit-14-310x', 'spring-2023'),
      ('mit-6-s897', 'spring-2019'),
      ('mit-8-701', 'fall-2020')
    ) as target(object_slug, edition_slug)
    join public.learning_objects object on object.slug = target.object_slug
    join public.course_editions edition
      on edition.course_id = object.id
     and edition.slug = target.edition_slug
    join public.course_revisions revision_one
      on revision_one.course_edition_id = edition.id
     and revision_one.revision_number = 1
    join (
      select course_edition_id, course_revision_id
      from public.course_enrollments
      union all
      select course_edition_id, course_revision_id
      from public.lecture_progress
      union all
      select revision.course_edition_id, note.course_revision_id
      from public.notes note
      join public.course_revisions revision on revision.id = note.course_revision_id
      union all
      select revision.course_edition_id, bookmark.course_revision_id
      from public.bookmarks bookmark
      join public.course_revisions revision on revision.id = bookmark.course_revision_id
    ) learner_reference on learner_reference.course_edition_id = edition.id
    where learner_reference.course_revision_id <> revision_one.id
  ) then
    raise exception 'existing learner data is attached to a different graduate-course revision';
  end if;
end
$$;

update public.course_editions edition
set published_revision_id = revision.id
from public.course_revisions revision,
  public.learning_objects object,
  (values
    ('mit-14-310x', 'spring-2023'),
    ('mit-6-s897', 'spring-2019'),
    ('mit-8-701', 'fall-2020')
  ) as target(object_slug, edition_slug)
where revision.course_edition_id = edition.id
  and object.id = edition.course_id
  and object.slug = target.object_slug
  and edition.slug = target.edition_slug
  and revision.revision_number = 1
  and revision.status = 'published'
  and edition.published_revision_id is distinct from revision.id;

do $$
begin
  if exists (
    select 1
    from (values
      ('mit-14-310x', 'spring-2023', 'lecture-1', 1),
      ('mit-14-310x', 'spring-2023', 'lecture-2', 2),
      ('mit-14-310x', 'spring-2023', 'lecture-3', 3),
      ('mit-14-310x', 'spring-2023', 'lecture-4', 4),
      ('mit-14-310x', 'spring-2023', 'lecture-5', 5),
      ('mit-14-310x', 'spring-2023', 'lecture-6', 6),
      ('mit-6-s897', 'spring-2019', 'lecture-1', 1),
      ('mit-6-s897', 'spring-2019', 'lecture-2', 2),
      ('mit-6-s897', 'spring-2019', 'lecture-3', 3),
      ('mit-6-s897', 'spring-2019', 'lecture-4', 4),
      ('mit-6-s897', 'spring-2019', 'lecture-5', 5),
      ('mit-6-s897', 'spring-2019', 'lecture-6', 6),
      ('mit-8-701', 'fall-2020', 'lecture-0-5', 1),
      ('mit-8-701', 'fall-2020', 'lecture-0-6', 2),
      ('mit-8-701', 'fall-2020', 'lecture-1-1', 3),
      ('mit-8-701', 'fall-2020', 'lecture-1-2', 4),
      ('mit-8-701', 'fall-2020', 'lecture-1-4', 5),
      ('mit-8-701', 'fall-2020', 'lecture-2-1', 6)
    ) as target(object_slug, edition_slug, lecture_slug, lecture_number)
    join public.learning_objects object on object.slug = target.object_slug
    join public.course_editions edition
      on edition.course_id = object.id
     and edition.slug = target.edition_slug
    left join public.lectures slug_match
      on slug_match.course_edition_id = edition.id
     and slug_match.slug = target.lecture_slug
    left join public.lectures number_match
      on number_match.course_edition_id = edition.id
     and number_match.lecture_number = target.lecture_number
    where (
      slug_match.id is not null
      and slug_match.lecture_number <> target.lecture_number
    ) or (
      number_match.id is not null
      and number_match.slug <> target.lecture_slug
    )
  ) then
    raise exception 'existing graduate-course lecture identity conflicts with the verified sequence';
  end if;
end
$$;

with lecture_seed(
  course_slug, lecture_slug, lecture_number, source_label, title
) as (
  values
    ('mit-14-310x', 'lecture-1', 1, 'Lecture 1', 'Introduction to 14.310x Data Analysis for Social Scientists'),
    ('mit-14-310x', 'lecture-2', 2, 'Lecture 2', 'Fundamentals of Probability'),
    ('mit-14-310x', 'lecture-3', 3, 'Lecture 3', 'Random Variables, Distributions, and Joint Distributions'),
    ('mit-14-310x', 'lecture-4', 4, 'Lecture 4', 'Gathering and Collecting Data'),
    ('mit-14-310x', 'lecture-5', 5, 'Lecture 5', 'Summarizing and Describing Data'),
    ('mit-14-310x', 'lecture-6', 6, 'Lecture 6', 'Joint, Marginal, and Conditional Distributions'),
    ('mit-6-s897', 'lecture-1', 1, 'Lecture 1', 'What Makes Healthcare Unique?'),
    ('mit-6-s897', 'lecture-2', 2, 'Lecture 2', 'Overview of Clinical Care'),
    ('mit-6-s897', 'lecture-3', 3, 'Lecture 3', 'Deep Dive Into Clinical Data'),
    ('mit-6-s897', 'lecture-4', 4, 'Lecture 4', 'Risk Stratification, Part 1'),
    ('mit-6-s897', 'lecture-5', 5, 'Lecture 5', 'Risk Stratification, Part 2'),
    ('mit-6-s897', 'lecture-6', 6, 'Lecture 6', 'Physiological Time-Series'),
    ('mit-8-701', 'lecture-0-5', 1, 'Lecture 0.5', 'Early History and People in Nuclear and Particle Physics'),
    ('mit-8-701', 'lecture-0-6', 2, 'Lecture 0.6', 'Particles'),
    ('mit-8-701', 'lecture-1-1', 3, 'Lecture 1.1', 'Quantum Field and Matter'),
    ('mit-8-701', 'lecture-1-2', 4, 'Lecture 1.2', 'Feynman Diagram'),
    ('mit-8-701', 'lecture-1-4', 5, 'Lecture 1.4', 'Decays'),
    ('mit-8-701', 'lecture-2-1', 6, 'Lecture 2.1', 'Symmetries and Noether''s Theorem')
)
insert into public.lectures (
  course_edition_id, slug, lecture_number, source_label, title,
  section_label, source_url, availability_status, status
)
select
  edition.id,
  seed.lecture_slug,
  seed.lecture_number,
  seed.source_label,
  seed.title,
  'verified representative sequence',
  object.canonical_authority_url,
  'official_source',
  'published'
from lecture_seed seed
join public.learning_objects object on object.slug = seed.course_slug
join (values
  ('mit-14-310x', 'spring-2023'),
  ('mit-6-s897', 'spring-2019'),
  ('mit-8-701', 'fall-2020')
) as target(object_slug, edition_slug) on target.object_slug = object.slug
join public.course_editions edition
  on edition.course_id = object.id
 and edition.slug = target.edition_slug
on conflict (course_edition_id, slug) do update set
  source_label = excluded.source_label,
  title = excluded.title,
  section_label = excluded.section_label,
  source_url = excluded.source_url,
  availability_status = excluded.availability_status,
  status = excluded.status;

do $$
begin
  if exists (
    select 1
    from (values
      ('mit-14-310x', 'spring-2023', 'lecture-1', 1),
      ('mit-14-310x', 'spring-2023', 'lecture-2', 2),
      ('mit-14-310x', 'spring-2023', 'lecture-3', 3),
      ('mit-14-310x', 'spring-2023', 'lecture-4', 4),
      ('mit-14-310x', 'spring-2023', 'lecture-5', 5),
      ('mit-14-310x', 'spring-2023', 'lecture-6', 6),
      ('mit-6-s897', 'spring-2019', 'lecture-1', 1),
      ('mit-6-s897', 'spring-2019', 'lecture-2', 2),
      ('mit-6-s897', 'spring-2019', 'lecture-3', 3),
      ('mit-6-s897', 'spring-2019', 'lecture-4', 4),
      ('mit-6-s897', 'spring-2019', 'lecture-5', 5),
      ('mit-6-s897', 'spring-2019', 'lecture-6', 6),
      ('mit-8-701', 'fall-2020', 'lecture-0-5', 1),
      ('mit-8-701', 'fall-2020', 'lecture-0-6', 2),
      ('mit-8-701', 'fall-2020', 'lecture-1-1', 3),
      ('mit-8-701', 'fall-2020', 'lecture-1-2', 4),
      ('mit-8-701', 'fall-2020', 'lecture-1-4', 5),
      ('mit-8-701', 'fall-2020', 'lecture-2-1', 6)
    ) as target(object_slug, edition_slug, lecture_slug, position)
    join public.learning_objects object on object.slug = target.object_slug
    join public.course_editions edition
      on edition.course_id = object.id
     and edition.slug = target.edition_slug
    join public.course_revisions revision
      on revision.course_edition_id = edition.id
     and revision.revision_number = 1
    join public.lectures lecture
      on lecture.course_edition_id = edition.id
     and lecture.slug = target.lecture_slug
    left join public.revision_lectures lecture_binding
      on lecture_binding.course_revision_id = revision.id
     and lecture_binding.lecture_id = lecture.id
    left join public.revision_lectures position_binding
      on position_binding.course_revision_id = revision.id
     and position_binding.position = target.position
    where (
      lecture_binding.lecture_id is not null
      and (
        lecture_binding.position <> target.position
        or not lecture_binding.required
      )
    ) or (
      position_binding.lecture_id is not null
      and position_binding.lecture_id <> lecture.id
    )
  ) then
    raise exception 'existing graduate-course revision bindings conflict with the verified sequence';
  end if;
end
$$;

insert into public.revision_lectures (
  course_revision_id, lecture_id, position, required
)
select revision.id, lecture.id, target.position, true
from (values
  ('mit-14-310x', 'spring-2023', 'lecture-1', 1),
  ('mit-14-310x', 'spring-2023', 'lecture-2', 2),
  ('mit-14-310x', 'spring-2023', 'lecture-3', 3),
  ('mit-14-310x', 'spring-2023', 'lecture-4', 4),
  ('mit-14-310x', 'spring-2023', 'lecture-5', 5),
  ('mit-14-310x', 'spring-2023', 'lecture-6', 6),
  ('mit-6-s897', 'spring-2019', 'lecture-1', 1),
  ('mit-6-s897', 'spring-2019', 'lecture-2', 2),
  ('mit-6-s897', 'spring-2019', 'lecture-3', 3),
  ('mit-6-s897', 'spring-2019', 'lecture-4', 4),
  ('mit-6-s897', 'spring-2019', 'lecture-5', 5),
  ('mit-6-s897', 'spring-2019', 'lecture-6', 6),
  ('mit-8-701', 'fall-2020', 'lecture-0-5', 1),
  ('mit-8-701', 'fall-2020', 'lecture-0-6', 2),
  ('mit-8-701', 'fall-2020', 'lecture-1-1', 3),
  ('mit-8-701', 'fall-2020', 'lecture-1-2', 4),
  ('mit-8-701', 'fall-2020', 'lecture-1-4', 5),
  ('mit-8-701', 'fall-2020', 'lecture-2-1', 6)
) as target(object_slug, edition_slug, lecture_slug, position)
join public.learning_objects object on object.slug = target.object_slug
join public.course_editions edition
  on edition.course_id = object.id
 and edition.slug = target.edition_slug
join public.course_revisions revision
  on revision.course_edition_id = edition.id
join public.lectures lecture
  on lecture.course_edition_id = edition.id
 and lecture.slug = target.lecture_slug
where revision.revision_number = 1
  and revision.status = 'published'
on conflict (course_revision_id, lecture_id) do update set
  position = excluded.position,
  required = excluded.required;

do $$
begin
  if (
    select count(*)
    from (values
      ('mit-14-310x', 'spring-2023'),
      ('mit-6-s897', 'spring-2019'),
      ('mit-8-701', 'fall-2020')
    ) as target(object_slug, edition_slug)
    join public.learning_objects object on object.slug = target.object_slug
    join public.course_editions edition
      on edition.course_id = object.id
     and edition.slug = target.edition_slug
    join public.course_revisions revision
      on revision.course_edition_id = edition.id
     and revision.revision_number = 1
     and revision.status = 'published'
    where edition.published_revision_id = revision.id
  ) <> 3 then
    raise exception 'graduate-course publication chain is incomplete';
  end if;

  if exists (
    select 1
    from (values
      ('mit-14-310x', 'spring-2023'),
      ('mit-6-s897', 'spring-2019'),
      ('mit-8-701', 'fall-2020')
    ) as target(object_slug, edition_slug)
    join public.learning_objects object on object.slug = target.object_slug
    join public.course_editions edition
      on edition.course_id = object.id
     and edition.slug = target.edition_slug
    join public.course_revisions revision
      on revision.course_edition_id = edition.id
     and revision.revision_number = 1
    where (
      select count(*)
      from public.revision_lectures binding
      where binding.course_revision_id = revision.id
    ) <> 6
  ) then
    raise exception 'graduate-course revision must contain exactly six verified bindings';
  end if;

  if exists (
    select 1
    from (values
      ('mit-14-310x', 'spring-2023', 'lecture-1', 1),
      ('mit-14-310x', 'spring-2023', 'lecture-2', 2),
      ('mit-14-310x', 'spring-2023', 'lecture-3', 3),
      ('mit-14-310x', 'spring-2023', 'lecture-4', 4),
      ('mit-14-310x', 'spring-2023', 'lecture-5', 5),
      ('mit-14-310x', 'spring-2023', 'lecture-6', 6),
      ('mit-6-s897', 'spring-2019', 'lecture-1', 1),
      ('mit-6-s897', 'spring-2019', 'lecture-2', 2),
      ('mit-6-s897', 'spring-2019', 'lecture-3', 3),
      ('mit-6-s897', 'spring-2019', 'lecture-4', 4),
      ('mit-6-s897', 'spring-2019', 'lecture-5', 5),
      ('mit-6-s897', 'spring-2019', 'lecture-6', 6),
      ('mit-8-701', 'fall-2020', 'lecture-0-5', 1),
      ('mit-8-701', 'fall-2020', 'lecture-0-6', 2),
      ('mit-8-701', 'fall-2020', 'lecture-1-1', 3),
      ('mit-8-701', 'fall-2020', 'lecture-1-2', 4),
      ('mit-8-701', 'fall-2020', 'lecture-1-4', 5),
      ('mit-8-701', 'fall-2020', 'lecture-2-1', 6)
    ) as target(object_slug, edition_slug, lecture_slug, expected_position)
    join public.learning_objects object on object.slug = target.object_slug
    join public.course_editions edition
      on edition.course_id = object.id
     and edition.slug = target.edition_slug
    join public.course_revisions revision
      on revision.course_edition_id = edition.id
     and revision.revision_number = 1
    left join public.lectures lecture
      on lecture.course_edition_id = edition.id
     and lecture.slug = target.lecture_slug
    left join public.revision_lectures binding
      on binding.course_revision_id = revision.id
     and binding.lecture_id = lecture.id
    where lecture.id is null
      or binding.lecture_id is null
      or binding.position <> target.expected_position
      or not binding.required
  ) then
    raise exception 'graduate-course verified binding postcondition failed';
  end if;
end
$$;

insert into public.catalog_resources (
  learning_object_id, course_edition_id, lecture_id, resource_type, title,
  official_url, sort_order, status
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
  ('mit-14-310x', 'lecture_videos', '전체 강의 영상', 'https://ocw.mit.edu/courses/14-310x-data-analysis-for-social-scientists-spring-2023/video_galleries/lecture-videos/', 10),
  ('mit-14-310x', 'course_materials', '주차별 강의 노트와 문제', 'https://ocw.mit.edu/courses/14-310x-data-analysis-for-social-scientists-spring-2023/pages/week-1/', 20),
  ('mit-14-310x', 'review', '종합 복습 문제', 'https://ocw.mit.edu/courses/14-310x-data-analysis-for-social-scientists-spring-2023/pages/comprehensive-review/', 30),
  ('mit-6-s897', 'lecture_videos', '전체 강의 영상', 'https://ocw.mit.edu/courses/6-s897-machine-learning-for-healthcare-spring-2019/resources/lecture-videos/', 10),
  ('mit-6-s897', 'lecture_notes', '강의 노트', 'https://ocw.mit.edu/courses/6-s897-machine-learning-for-healthcare-spring-2019/pages/lecture-notes/', 20),
  ('mit-6-s897', 'readings', '필수·선택 읽기 자료', 'https://ocw.mit.edu/courses/6-s897-machine-learning-for-healthcare-spring-2019/pages/readings/', 30),
  ('mit-6-s897', 'projects', '프로젝트 안내', 'https://ocw.mit.edu/courses/6-s897-machine-learning-for-healthcare-spring-2019/pages/projects/', 40),
  ('mit-8-701', 'lecture_videos', '전체 강의 영상', 'https://ocw.mit.edu/courses/8-701-introduction-to-nuclear-and-particle-physics-fall-2020/resources/lecture-videos/', 10),
  ('mit-8-701', 'slides', '장별 강의 슬라이드', 'https://ocw.mit.edu/courses/8-701-introduction-to-nuclear-and-particle-physics-fall-2020/pages/lecture-slides/', 20),
  ('mit-8-701', 'assignments', '문제 세트와 풀이', 'https://ocw.mit.edu/courses/8-701-introduction-to-nuclear-and-particle-physics-fall-2020/pages/assignments/', 30)
) as resource(course_slug, resource_type, title, official_url, sort_order)
join public.learning_objects object on object.slug = resource.course_slug
join (values
  ('mit-14-310x', 'spring-2023'),
  ('mit-6-s897', 'spring-2019'),
  ('mit-8-701', 'fall-2020')
) as target(object_slug, edition_slug) on target.object_slug = object.slug
join public.course_editions edition
  on edition.course_id = object.id
 and edition.slug = target.edition_slug
where not exists (
  select 1
  from public.catalog_resources existing
  where existing.learning_object_id = object.id
    and existing.course_edition_id = edition.id
    and existing.lecture_id is null
    and existing.official_url = resource.official_url
);

do $$
begin
  if exists (
    select 1
    from (values
      ('mit-14-310x', 'lecture_videos', '전체 강의 영상', 'https://ocw.mit.edu/courses/14-310x-data-analysis-for-social-scientists-spring-2023/video_galleries/lecture-videos/', 10),
      ('mit-14-310x', 'course_materials', '주차별 강의 노트와 문제', 'https://ocw.mit.edu/courses/14-310x-data-analysis-for-social-scientists-spring-2023/pages/week-1/', 20),
      ('mit-14-310x', 'review', '종합 복습 문제', 'https://ocw.mit.edu/courses/14-310x-data-analysis-for-social-scientists-spring-2023/pages/comprehensive-review/', 30),
      ('mit-6-s897', 'lecture_videos', '전체 강의 영상', 'https://ocw.mit.edu/courses/6-s897-machine-learning-for-healthcare-spring-2019/resources/lecture-videos/', 10),
      ('mit-6-s897', 'lecture_notes', '강의 노트', 'https://ocw.mit.edu/courses/6-s897-machine-learning-for-healthcare-spring-2019/pages/lecture-notes/', 20),
      ('mit-6-s897', 'readings', '필수·선택 읽기 자료', 'https://ocw.mit.edu/courses/6-s897-machine-learning-for-healthcare-spring-2019/pages/readings/', 30),
      ('mit-6-s897', 'projects', '프로젝트 안내', 'https://ocw.mit.edu/courses/6-s897-machine-learning-for-healthcare-spring-2019/pages/projects/', 40),
      ('mit-8-701', 'lecture_videos', '전체 강의 영상', 'https://ocw.mit.edu/courses/8-701-introduction-to-nuclear-and-particle-physics-fall-2020/resources/lecture-videos/', 10),
      ('mit-8-701', 'slides', '장별 강의 슬라이드', 'https://ocw.mit.edu/courses/8-701-introduction-to-nuclear-and-particle-physics-fall-2020/pages/lecture-slides/', 20),
      ('mit-8-701', 'assignments', '문제 세트와 풀이', 'https://ocw.mit.edu/courses/8-701-introduction-to-nuclear-and-particle-physics-fall-2020/pages/assignments/', 30)
    ) as expected(course_slug, resource_type, title, official_url, sort_order)
    join public.learning_objects object on object.slug = expected.course_slug
    join (values
      ('mit-14-310x', 'spring-2023'),
      ('mit-6-s897', 'spring-2019'),
      ('mit-8-701', 'fall-2020')
    ) as target(object_slug, edition_slug)
      on target.object_slug = object.slug
    join public.course_editions edition
      on edition.course_id = object.id
     and edition.slug = target.edition_slug
    left join public.catalog_resources resource
      on resource.learning_object_id = object.id
     and resource.course_edition_id = edition.id
     and resource.lecture_id is null
     and resource.official_url = expected.official_url
    where resource.id is null
      or resource.resource_type <> expected.resource_type
      or resource.title <> expected.title
      or resource.sort_order <> expected.sort_order
      or resource.status <> 'published'
  ) then
    raise exception 'graduate-course verified resource postcondition failed';
  end if;
end
$$;
