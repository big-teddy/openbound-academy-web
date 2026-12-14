-- A request UUID identifies one explicit create intent, not note content.
-- Nullable for existing notes; no existing body, ID or timestamp is rewritten.
alter table public.notes add column if not exists client_request_id uuid;
create unique index if not exists notes_owner_client_request_id_key
  on public.notes (user_id, client_request_id);

create or replace function private.enforce_note_client_request_id()
returns trigger language plpgsql security invoker set search_path = '' as $$
begin
  if new.client_request_id is distinct from old.client_request_id then
    raise exception using errcode = '22023', message = 'note_request_id_immutable';
  end if;
  return new;
end;
$$;
revoke all on function private.enforce_note_client_request_id() from public, anon, authenticated;
drop trigger if exists notes_immutable_client_request_id on public.notes;
create trigger notes_immutable_client_request_id before update of client_request_id
  on public.notes for each row execute function private.enforce_note_client_request_id();

create or replace function public.create_learning_note(
  requested_user_id uuid,
  requested_request_id uuid,
  requested_course_edition_id bigint,
  requested_course_revision_id bigint,
  requested_learning_object_id bigint,
  requested_lecture_id bigint,
  requested_source_item_id text,
  requested_body text,
  requested_timestamp_seconds integer default null
)
returns setof public.notes language plpgsql security invoker set search_path = '' as $$
declare
  actor uuid := (select auth.uid());
  saved public.notes%rowtype;
begin
  if actor is null or requested_user_id is distinct from actor
     or requested_request_id is null
     or not (select private.account_is_active(actor)) then
    raise exception using errcode = '42501', message = 'authentication_required';
  end if;

  -- Read first so an acknowledged-elsewhere or subsequently edited/deleted
  -- result is returned, never rewritten or resurrected by an old create retry.
  select * into saved from public.notes
    where user_id = actor and client_request_id = requested_request_id;
  if not found then
    if requested_body is null or char_length(btrim(requested_body)) not between 1 and 10000
       or (requested_timestamp_seconds is not null and requested_timestamp_seconds < 0)
       or not (select private.catalog_scope_is_published(requested_learning_object_id, requested_course_edition_id, requested_lecture_id))
       or not (select private.catalog_revision_lecture_is_published(requested_course_revision_id, requested_lecture_id))
       or not exists (select 1 from public.lectures where id = requested_lecture_id
         and course_edition_id = requested_course_edition_id and slug = requested_source_item_id) then
      raise exception using errcode = '22023', message = 'invalid_note_request';
    end if;
    insert into public.notes (user_id, client_request_id, learning_object_id, lecture_id,
      course_revision_id, source_item_id_at_creation, timestamp_seconds, body)
    values (actor, requested_request_id, requested_learning_object_id, requested_lecture_id,
      requested_course_revision_id, requested_source_item_id, requested_timestamp_seconds, btrim(requested_body))
    on conflict (user_id, client_request_id) do nothing returning * into saved;
    if not found then
      select * into saved from public.notes
        where user_id = actor and client_request_id = requested_request_id;
    end if;
  end if;
  if saved.id is null then
    raise exception using errcode = '40001', message = 'note_request_not_settled';
  end if;
  if saved.learning_object_id is distinct from requested_learning_object_id
     or saved.lecture_id is distinct from requested_lecture_id
     or saved.course_revision_id is distinct from requested_course_revision_id
     or saved.source_item_id_at_creation is distinct from requested_source_item_id then
    raise exception using errcode = '22023', message = 'note_request_scope_conflict';
  end if;
  return next saved;
end;
$$;
revoke all on function public.create_learning_note(uuid,uuid,bigint,bigint,bigint,bigint,text,text,integer) from public, anon;
grant execute on function public.create_learning_note(uuid,uuid,bigint,bigint,bigint,bigint,text,text,integer) to authenticated;
