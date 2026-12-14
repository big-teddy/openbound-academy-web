alter table public.saved_learning_objects
  add column id bigint generated always as identity;

alter table public.saved_learning_objects
  add constraint saved_learning_objects_pkey primary key (id);

create index catalog_resources_course_edition_idx
  on public.catalog_resources(course_edition_id)
  where course_edition_id is not null;

create index catalog_resources_lecture_idx
  on public.catalog_resources(lecture_id)
  where lecture_id is not null;

create index detail_blocks_course_edition_idx
  on public.learning_object_detail_blocks(course_edition_id)
  where course_edition_id is not null;

create index learning_object_people_course_edition_idx
  on public.learning_object_people(course_edition_id)
  where course_edition_id is not null;

create index lecture_progress_revision_idx
  on public.lecture_progress(course_revision_id);

create index spotlight_items_learning_object_idx
  on public.spotlight_items(learning_object_id);
