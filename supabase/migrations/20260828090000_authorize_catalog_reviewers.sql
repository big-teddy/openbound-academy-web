-- Keep catalog curation authority separate from learner authentication. No
-- account becomes a reviewer merely by signing in, holding a server secret or
-- submitting its own user id to the reviewed-publication RPC.

create table private.catalog_reviewers (
  user_id uuid primary key references auth.users(id) on delete cascade,
  review_role text not null
    check (review_role in ('curator', 'lead_curator')),
  status text not null
    check (status in ('active', 'revoked')),
  approval_note text not null
    check (char_length(btrim(approval_note)) between 12 and 1000),
  approved_by uuid references auth.users(id) on delete set null,
  approved_at timestamptz not null default now(),
  revoked_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (
    (status = 'active' and revoked_at is null)
    or (status = 'revoked' and revoked_at is not null)
  )
);

create index catalog_reviewers_approved_by_idx
  on private.catalog_reviewers(approved_by)
  where approved_by is not null;

alter table private.catalog_reviewers enable row level security;
alter table private.catalog_reviewers force row level security;

revoke all on table private.catalog_reviewers
from public, anon, authenticated, service_role;

create or replace function private.enforce_active_catalog_reviewer()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  -- Preserve an immutable decision if the associated Auth account is later
  -- deleted. PostgreSQL's foreign-key SET NULL action is the only intended
  -- path to an empty reviewer id; ordinary roles have no table mutation grant.
  if tg_op = 'UPDATE'
    and old.reviewer_id is not null
    and new.reviewer_id is null then
    return new;
  end if;

  if new.reviewer_id is null or not exists (
    select 1
    from private.catalog_reviewers reviewer
    where reviewer.user_id = new.reviewer_id
      and reviewer.status = 'active'
  ) then
    raise exception 'catalog_change_review_reviewer_not_authorized';
  end if;

  return new;
end;
$$;

revoke all on function private.enforce_active_catalog_reviewer()
from public, anon, authenticated, service_role;

create trigger source_candidate_publications_reviewer_guard
before insert or update of reviewer_id
on private.source_candidate_publications
for each row execute function private.enforce_active_catalog_reviewer();

-- Fail rather than silently grandfathering any publication created between
-- the publication-boundary and reviewer-authorization migrations.
do $$
begin
  if exists (
    select 1
    from private.source_candidate_publications publication
    left join private.catalog_reviewers reviewer
      on reviewer.user_id = publication.reviewer_id
     and reviewer.status = 'active'
    where publication.reviewer_id is null
       or reviewer.user_id is null
  ) then
    raise exception 'catalog_change_existing_reviewer_not_authorized';
  end if;
end;
$$;

comment on table private.catalog_reviewers is
  'Owner-approved catalog curation authority. Authentication alone never grants review rights.';
comment on function private.enforce_active_catalog_reviewer() is
  'Fail-closed guard requiring an active catalog reviewer for each new audited publication.';
