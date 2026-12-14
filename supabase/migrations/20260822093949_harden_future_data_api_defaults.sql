-- Existing objects already use explicit revoke/grant statements. Harden the
-- postgres-owned defaults as well. Supabase-managed supabase_admin defaults
-- are platform-owned, so repository checks still require every new object to
-- declare its own revoke/grant boundary in the migration that creates it.

alter default privileges for role postgres in schema public
  revoke select, insert, update, delete on tables
  from anon, authenticated, service_role;

alter default privileges for role postgres in schema public
  revoke usage, select on sequences
  from anon, authenticated, service_role;

alter default privileges for role postgres in schema public
  revoke execute on functions
  from public, anon, authenticated, service_role;

-- The private schema is not exposed by PostgREST, but default ACLs remain
-- least-privilege so that exposure settings cannot become the only boundary.
alter default privileges for role postgres in schema private
  revoke select, insert, update, delete on tables
  from public, anon, authenticated;

alter default privileges for role postgres in schema private
  revoke usage, select on sequences
  from public, anon, authenticated;

alter default privileges for role postgres in schema private
  revoke execute on functions
  from public, anon, authenticated;
