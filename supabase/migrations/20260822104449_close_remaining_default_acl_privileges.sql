-- Forward-fix the earlier narrow default ACL revokes. PostgreSQL table
-- privileges also include TRUNCATE, REFERENCES, TRIGGER and MAINTAIN, while
-- sequence privileges include UPDATE. Future Data API objects must therefore
-- start with no inherited browser or service-role privileges at all and opt in
-- explicitly in the migration that creates them.

alter default privileges for role postgres in schema public
  revoke all on tables
  from public, anon, authenticated, service_role;

alter default privileges for role postgres in schema public
  revoke all on sequences
  from public, anon, authenticated, service_role;

alter default privileges for role postgres in schema public
  revoke all on functions
  from public, anon, authenticated, service_role;

alter default privileges for role postgres in schema public
  revoke all on types
  from public, anon, authenticated, service_role;

alter default privileges for role postgres in schema private
  revoke all on tables
  from public, anon, authenticated, service_role;

alter default privileges for role postgres in schema private
  revoke all on sequences
  from public, anon, authenticated, service_role;

alter default privileges for role postgres in schema private
  revoke all on functions
  from public, anon, authenticated, service_role;

alter default privileges for role postgres in schema private
  revoke all on types
  from public, anon, authenticated, service_role;
