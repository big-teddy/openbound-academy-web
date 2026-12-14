create index catalog_change_events_course_edition_idx
  on public.catalog_change_events (course_edition_id)
  where course_edition_id is not null;

create index catalog_change_events_lecture_idx
  on public.catalog_change_events (lecture_id)
  where lecture_id is not null;
