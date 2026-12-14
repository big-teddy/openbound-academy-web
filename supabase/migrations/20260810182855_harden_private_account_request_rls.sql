-- Defense in depth for server-only account lifecycle queues.
-- Browser roles remain fully revoked and no client-facing policies are created.

alter table private.account_export_requests enable row level security;
alter table private.account_export_requests force row level security;
alter table private.account_deletion_requests enable row level security;
alter table private.account_deletion_requests force row level security;

revoke all on table private.account_export_requests from public, anon, authenticated;
revoke all on table private.account_deletion_requests from public, anon, authenticated;
