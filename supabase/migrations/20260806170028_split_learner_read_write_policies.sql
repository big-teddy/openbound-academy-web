drop policy profiles_owner_update on public.profiles;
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

drop policy saved_learning_objects_owner_all on public.saved_learning_objects;
create policy saved_learning_objects_owner_select on public.saved_learning_objects
for select to authenticated using ((select auth.uid()) = user_id);
create policy saved_learning_objects_owner_insert on public.saved_learning_objects
for insert to authenticated with check (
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
for delete to authenticated using (
  (select auth.uid()) = user_id
  and (select private.account_is_active((select auth.uid())))
);

drop policy course_enrollments_owner_all on public.course_enrollments;
create policy course_enrollments_owner_select on public.course_enrollments
for select to authenticated using ((select auth.uid()) = user_id);
create policy course_enrollments_owner_insert on public.course_enrollments
for insert to authenticated with check (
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
for delete to authenticated using (
  (select auth.uid()) = user_id
  and (select private.account_is_active((select auth.uid())))
);

drop policy lecture_progress_owner_all on public.lecture_progress;
create policy lecture_progress_owner_select on public.lecture_progress
for select to authenticated using ((select auth.uid()) = user_id);
create policy lecture_progress_owner_insert on public.lecture_progress
for insert to authenticated with check (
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
for delete to authenticated using (
  (select auth.uid()) = user_id
  and (select private.account_is_active((select auth.uid())))
);

drop policy notes_owner_all on public.notes;
create policy notes_owner_select on public.notes
for select to authenticated using ((select auth.uid()) = user_id);
create policy notes_owner_insert on public.notes
for insert to authenticated with check (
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
for delete to authenticated using (
  (select auth.uid()) = user_id
  and (select private.account_is_active((select auth.uid())))
);

drop policy bookmarks_owner_all on public.bookmarks;
create policy bookmarks_owner_select on public.bookmarks
for select to authenticated using ((select auth.uid()) = user_id);
create policy bookmarks_owner_insert on public.bookmarks
for insert to authenticated with check (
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
for delete to authenticated using (
  (select auth.uid()) = user_id
  and (select private.account_is_active((select auth.uid())))
);
