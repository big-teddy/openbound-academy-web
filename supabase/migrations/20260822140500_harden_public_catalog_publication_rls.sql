-- Bind every anonymous catalog child to a fully published authority and
-- current parent chain. Security-definer predicates avoid recursive RLS while
-- returning only a boolean publication decision for supplied public ids.

create or replace function private.catalog_object_is_published(
  requested_object_id bigint
)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.learning_objects object
    join public.universities university
      on university.id = object.university_id
     and university.status = 'published'
    join public.official_sources source
      on source.id = object.official_source_id
     and source.university_id = university.id
     and source.source_state = 'approved'
    where object.id = requested_object_id
      and object.status = 'published'
  );
$$;

create or replace function private.catalog_edition_is_published(
  requested_edition_id bigint
)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.course_editions edition
    join public.courses course
      on course.id = edition.course_id
     and course.status = 'published'
    join public.learning_objects object
      on object.id = course.id
     and object.university_id = course.university_id
    join public.universities university
      on university.id = object.university_id
     and university.status = 'published'
    join public.official_sources source
      on source.id = object.official_source_id
     and source.university_id = university.id
     and source.source_state = 'approved'
    join public.course_revisions revision
      on revision.id = edition.published_revision_id
     and revision.course_edition_id = edition.id
     and revision.status = 'published'
    where edition.id = requested_edition_id
      and edition.status = 'published'
      and object.status = 'published'
  );
$$;

create or replace function private.catalog_revision_is_published(
  requested_revision_id bigint
)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.course_revisions revision
    join public.course_editions edition
      on edition.id = revision.course_edition_id
     and edition.published_revision_id = revision.id
     and edition.status = 'published'
    join public.courses course
      on course.id = edition.course_id
     and course.status = 'published'
    join public.learning_objects object
      on object.id = course.id
     and object.university_id = course.university_id
     and object.status = 'published'
    join public.universities university
      on university.id = object.university_id
     and university.status = 'published'
    join public.official_sources source
      on source.id = object.official_source_id
     and source.university_id = university.id
     and source.source_state = 'approved'
    where revision.id = requested_revision_id
      and revision.status = 'published'
  );
$$;

create or replace function private.catalog_lecture_is_published(
  requested_lecture_id bigint,
  requested_edition_id bigint
)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.lectures lecture
    join public.course_editions edition
      on edition.id = lecture.course_edition_id
     and edition.id = requested_edition_id
     and edition.status = 'published'
    join public.course_revisions revision
      on revision.id = edition.published_revision_id
     and revision.course_edition_id = edition.id
     and revision.status = 'published'
    join public.revision_lectures binding
      on binding.course_revision_id = revision.id
     and binding.lecture_id = lecture.id
    join public.courses course
      on course.id = edition.course_id
     and course.status = 'published'
    join public.learning_objects object
      on object.id = course.id
     and object.university_id = course.university_id
     and object.status = 'published'
    join public.universities university
      on university.id = object.university_id
     and university.status = 'published'
    join public.official_sources source
      on source.id = object.official_source_id
     and source.university_id = university.id
     and source.source_state = 'approved'
    where lecture.id = requested_lecture_id
      and lecture.status = 'published'
  );
$$;

create or replace function private.catalog_revision_lecture_is_published(
  requested_revision_id bigint,
  requested_lecture_id bigint
)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.revision_lectures binding
    join public.course_revisions revision
      on revision.id = binding.course_revision_id
     and revision.id = requested_revision_id
     and revision.status = 'published'
    join public.course_editions edition
      on edition.id = revision.course_edition_id
     and edition.published_revision_id = revision.id
     and edition.status = 'published'
    join public.lectures lecture
      on lecture.id = binding.lecture_id
     and lecture.id = requested_lecture_id
     and lecture.course_edition_id = edition.id
     and lecture.status = 'published'
    join public.courses course
      on course.id = edition.course_id
     and course.status = 'published'
    join public.learning_objects object
      on object.id = course.id
     and object.university_id = course.university_id
     and object.status = 'published'
    join public.universities university
      on university.id = object.university_id
     and university.status = 'published'
    join public.official_sources source
      on source.id = object.official_source_id
     and source.university_id = university.id
     and source.source_state = 'approved'
    where binding.course_revision_id = requested_revision_id
      and binding.lecture_id = requested_lecture_id
  );
$$;

create or replace function private.catalog_scope_is_published(
  requested_object_id bigint,
  requested_edition_id bigint,
  requested_lecture_id bigint
)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select
    (select private.catalog_object_is_published(requested_object_id))
    and (
      (
        requested_edition_id is null
        and requested_lecture_id is null
      )
      or (
        requested_edition_id is not null
        and exists (
          select 1
          from public.course_editions edition
          where edition.id = requested_edition_id
            and edition.course_id = requested_object_id
            and (select private.catalog_edition_is_published(edition.id))
        )
        and (
          requested_lecture_id is null
          or (select private.catalog_lecture_is_published(
            requested_lecture_id,
            requested_edition_id
          ))
        )
      )
    );
$$;

revoke all on function private.catalog_object_is_published(bigint)
from public, anon, authenticated;
revoke all on function private.catalog_edition_is_published(bigint)
from public, anon, authenticated;
revoke all on function private.catalog_revision_is_published(bigint)
from public, anon, authenticated;
revoke all on function private.catalog_lecture_is_published(bigint, bigint)
from public, anon, authenticated;
revoke all on function private.catalog_revision_lecture_is_published(bigint, bigint)
from public, anon, authenticated;
revoke all on function private.catalog_scope_is_published(bigint, bigint, bigint)
from public, anon, authenticated;

grant execute on function private.catalog_object_is_published(bigint)
to anon, authenticated;
grant execute on function private.catalog_edition_is_published(bigint)
to anon, authenticated;
grant execute on function private.catalog_revision_is_published(bigint)
to anon, authenticated;
grant execute on function private.catalog_lecture_is_published(bigint, bigint)
to anon, authenticated;
grant execute on function private.catalog_revision_lecture_is_published(bigint, bigint)
to anon, authenticated;
grant execute on function private.catalog_scope_is_published(bigint, bigint, bigint)
to anon, authenticated;

drop policy if exists official_sources_approved_read on public.official_sources;
create policy official_sources_approved_read on public.official_sources
for select to anon, authenticated using (
  source_state = 'approved'
  and exists (
    select 1
    from public.universities university
    where university.id = official_sources.university_id
      and university.status = 'published'
  )
);

drop policy if exists learning_objects_published_read on public.learning_objects;
create policy learning_objects_published_read on public.learning_objects
for select to anon, authenticated using (
  (select private.catalog_object_is_published(id))
);

drop policy if exists courses_published_read on public.courses;
create policy courses_published_read on public.courses
for select to anon, authenticated using (
  status = 'published'
  and (select private.catalog_object_is_published(id))
);

drop policy if exists learning_object_subjects_published_read
on public.learning_object_subjects;
create policy learning_object_subjects_published_read
on public.learning_object_subjects
for select to anon, authenticated using (
  (select private.catalog_object_is_published(learning_object_id))
  and exists (
    select 1
    from public.subjects subject
    where subject.id = learning_object_subjects.subject_id
      and subject.status = 'published'
  )
);

drop policy if exists course_editions_published_read on public.course_editions;
create policy course_editions_published_read on public.course_editions
for select to anon, authenticated using (
  (select private.catalog_edition_is_published(id))
);

drop policy if exists course_revisions_published_read on public.course_revisions;
create policy course_revisions_published_read on public.course_revisions
for select to anon, authenticated using (
  (select private.catalog_revision_is_published(id))
);

drop policy if exists lectures_published_read on public.lectures;
create policy lectures_published_read on public.lectures
for select to anon, authenticated using (
  (select private.catalog_lecture_is_published(id, course_edition_id))
);

drop policy if exists revision_lectures_published_read
on public.revision_lectures;
create policy revision_lectures_published_read
on public.revision_lectures
for select to anon, authenticated using (
  (select private.catalog_revision_lecture_is_published(
    course_revision_id,
    lecture_id
  ))
);

drop policy if exists detail_blocks_published_read
on public.learning_object_detail_blocks;
create policy detail_blocks_published_read
on public.learning_object_detail_blocks
for select to anon, authenticated using (
  status = 'published'
  and (select private.catalog_scope_is_published(
    learning_object_id,
    course_edition_id,
    null
  ))
);

drop policy if exists learning_object_people_published_read
on public.learning_object_people;
create policy learning_object_people_published_read
on public.learning_object_people
for select to anon, authenticated using (
  (select private.catalog_scope_is_published(
    learning_object_id,
    course_edition_id,
    null
  ))
);

drop policy if exists catalog_resources_published_read
on public.catalog_resources;
create policy catalog_resources_published_read
on public.catalog_resources
for select to anon, authenticated using (
  status = 'published'
  and (select private.catalog_scope_is_published(
    learning_object_id,
    course_edition_id,
    lecture_id
  ))
);

drop policy if exists spotlight_active_read on public.spotlight_items;
create policy spotlight_active_read on public.spotlight_items
for select to anon, authenticated using (
  status = 'active'
  and (starts_at is null or starts_at <= now())
  and (ends_at is null or ends_at > now())
  and (select private.catalog_object_is_published(learning_object_id))
);
