-- A reviewed source candidate may only be published against the exact
-- official course page that established its authority. Sharing a university
-- or YouTube channel is not sufficient evidence of catalog identity.

create or replace function private.enforce_source_candidate_catalog_authority()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
declare
  candidate_source_id bigint;
  candidate_parent_id text;
  candidate_authority_url text;
  target_source_id bigint;
  target_authority_url text;
  normalized_candidate_authority_url text;
  normalized_target_authority_url text;
begin
  select
    candidate.official_source_id,
    candidate.external_parent_id,
    candidate.normalized_payload #>> '{officialAuthority,url}'
  into
    candidate_source_id,
    candidate_parent_id,
    candidate_authority_url
  from private.source_candidates candidate
  where candidate.id = new.source_candidate_id;

  if not found then
    raise exception 'catalog_change_review_candidate_not_found';
  end if;

  if nullif(btrim(candidate_authority_url), '') is null
    and candidate_parent_id is not null then
    select parent.normalized_payload #>> '{officialAuthority,url}'
    into candidate_authority_url
    from private.source_candidates parent
    where parent.official_source_id = candidate_source_id
      and parent.external_item_id = candidate_parent_id;
  end if;

  select object.official_source_id, object.canonical_authority_url
  into target_source_id, target_authority_url
  from public.learning_objects object
  where object.id = new.learning_object_id;

  if not found or target_source_id is distinct from candidate_source_id then
    raise exception 'catalog_change_review_source_authority_mismatch';
  end if;

  normalized_candidate_authority_url := regexp_replace(
    regexp_replace(btrim(coalesce(candidate_authority_url, '')), '[?#].*$', ''),
    '/+$',
    ''
  );
  normalized_target_authority_url := regexp_replace(
    regexp_replace(btrim(coalesce(target_authority_url, '')), '[?#].*$', ''),
    '/+$',
    ''
  );

  if normalized_candidate_authority_url !~ '^https://'
    or normalized_target_authority_url !~ '^https://'
    or normalized_candidate_authority_url is distinct from normalized_target_authority_url then
    raise exception 'catalog_change_review_target_authority_mismatch';
  end if;

  return new;
end;
$$;

revoke all on function private.enforce_source_candidate_catalog_authority()
from public, anon, authenticated, service_role;

create trigger source_candidate_publications_target_authority_guard
before insert or update of source_candidate_id, learning_object_id
on private.source_candidate_publications
for each row execute function private.enforce_source_candidate_catalog_authority();

-- Refuse to install the guard over any historical publication whose exact
-- catalog identity cannot be reconstructed from official authority evidence.
do $$
begin
  if exists (
    select 1
    from private.source_candidate_publications publication
    join private.source_candidates candidate
      on candidate.id = publication.source_candidate_id
    join public.learning_objects object
      on object.id = publication.learning_object_id
    left join private.source_candidates parent
      on parent.official_source_id = candidate.official_source_id
     and parent.external_item_id = candidate.external_parent_id
    where object.official_source_id is distinct from candidate.official_source_id
       or regexp_replace(
            regexp_replace(
              btrim(coalesce(
                candidate.normalized_payload #>> '{officialAuthority,url}',
                parent.normalized_payload #>> '{officialAuthority,url}',
                ''
              )),
              '[?#].*$',
              ''
            ),
            '/+$',
            ''
          ) is distinct from regexp_replace(
            regexp_replace(btrim(object.canonical_authority_url), '[?#].*$', ''),
            '/+$',
            ''
          )
  ) then
    raise exception 'catalog_change_existing_target_authority_mismatch';
  end if;
end;
$$;

comment on function private.enforce_source_candidate_catalog_authority() is
  'Fail-closed catalog identity guard: candidate or parent official course authority must match the exact target learning object.';
