-- Read-only operational reporting. Does not register/activate sources or change content.
-- Private invoker query is callable only by its owner. The guarded definer core
-- is needed to aggregate private ingestion tables without exposing them via REST.
create function private.admin_operational_snapshot()
returns jsonb language sql stable security invoker set search_path = '' as $$
with ranked_editions as (
  select ce.*, row_number() over (partition by ce.course_id order by ce.recommended desc, ce.year desc nulls last, ce.id desc) as rank
  from public.course_editions ce
  join public.course_revisions cr on cr.id = ce.published_revision_id and cr.course_edition_id = ce.id and cr.status = 'published'
  where ce.status = 'published'
), published_courses as (
  select lo.id, lo.slug, lo.canonical_title, lo.official_source_id, u.short_name as institution,
    os.external_source_id as source_key, re.id as edition_id, re.published_revision_id, re.lecture_count
  from public.learning_objects lo
  join public.universities u on u.id = lo.university_id and u.status = 'published'
  join public.official_sources os on os.id = lo.official_source_id and os.source_state = 'approved'
  join public.courses c on c.id = lo.id and c.status = 'published'
  join ranked_editions re on re.course_id = lo.id and re.rank = 1
  where lo.status = 'published'
), current_lessons as (
  select distinct l.id, pc.id as course_id
  from published_courses pc
  join public.revision_lectures rl on rl.course_revision_id = pc.published_revision_id
  join public.lectures l on l.id = rl.lecture_id and l.course_edition_id = pc.edition_id and l.status = 'published'
), candidate_totals as (
  select official_source_id, count(*) as total,
    count(*) filter (where payload_refresh_due_at <= current_timestamp) as expired,
    count(*) filter (where item_kind = 'playlist') as playlists,
    count(*) filter (where item_kind = 'video') as videos
  from private.source_candidates group by official_source_id
), run_totals as (
  select source_connector_id, count(*) as total,
    max(finished_at) filter (where status = 'succeeded') as last_success
  from private.source_sync_runs group by source_connector_id
), source_courses as (
  select official_source_id, count(*) as total from published_courses group by official_source_id
)
select jsonb_build_object(
  'schemaVersion', 1, 'snapshotAt', current_timestamp,
  'counts', jsonb_build_object(
    'publishedCourses', (select count(*) from published_courses),
    'connectedLessons', (select count(*) from current_lessons),
    'originalLectureCount', (select coalesce(sum(lecture_count), 0) from published_courses),
    'universities', (select count(*) from public.universities where status = 'published'),
    'officialSources', (select count(*) from public.official_sources),
    'registeredChannels', (select count(*) from private.source_connectors),
    'monitoringChannels', (select count(*) from private.source_connectors where monitoring_enabled),
    'candidates', (select count(*) from private.source_candidates),
    'expiredCandidates', (select count(*) from private.source_candidates where payload_refresh_due_at <= current_timestamp),
    'syncRuns', (select count(*) from private.source_sync_runs),
    'profiles', (select count(*) from public.profiles),
    'activeProfiles', (select count(*) from public.profiles where account_status = 'active'),
    'enrollments', (select count(*) from public.course_enrollments),
    'progressRows', (select count(*) from public.lecture_progress),
    'savedCourses', (select count(*) from public.saved_learning_objects),
    'notes', (select count(*) from public.notes where deleted_at is null),
    'bookmarks', (select count(*) from public.bookmarks)
  ),
  'channels', coalesce((select jsonb_agg(jsonb_build_object(
    'channelId', sc.provider_external_id, 'connectorKey', sc.connector_key,
    'name', case when os.external_source_id = 'open-yale-courses' then 'YaleCourses' else os.display_name end,
    'institution', u.short_name, 'sourceKey', os.external_source_id,
    'channelUrl', sc.canonical_url, 'evidenceUrl', sc.official_evidence_url,
    'authorityState', sc.authority_state, 'sourceState', os.source_state, 'contentScope', os.content_scope,
    'monitoringEnabled', sc.monitoring_enabled, 'ingestionEnabled', os.ingestion_enabled, 'autoPublish', os.auto_publish,
    'linkedCourses', coalesce(pc.total, 0), 'candidates', coalesce(ct.total, 0),
    'expiredCandidates', coalesce(ct.expired, 0), 'playlists', coalesce(ct.playlists, 0), 'videos', coalesce(ct.videos, 0),
    'historicalRuns', coalesce(rt.total, 0), 'lastSuccessfulRunAt', rt.last_success
  ) order by u.short_name, os.display_name)
    from private.source_connectors sc
    join public.official_sources os on os.id = sc.official_source_id
    join public.universities u on u.id = os.university_id
    left join candidate_totals ct on ct.official_source_id = os.id
    left join run_totals rt on rt.source_connector_id = sc.id
    left join source_courses pc on pc.official_source_id = os.id), '[]'::jsonb),
  'sources', coalesce((select jsonb_agg(jsonb_build_object(
    'sourceKey', os.external_source_id, 'name', os.display_name, 'institution', u.short_name,
    'providerKind', os.provider_kind, 'linkedCourses', coalesce(pc.total, 0)
  ) order by u.short_name, os.display_name)
    from public.official_sources os join public.universities u on u.id = os.university_id
    left join source_courses pc on pc.official_source_id = os.id), '[]'::jsonb),
  'courses', coalesce((select jsonb_agg(jsonb_build_object(
    'slug', pc.slug, 'title', pc.canonical_title, 'institution', pc.institution, 'sourceKey', pc.source_key,
    'connectedLessons', (select count(*) from current_lessons cl where cl.course_id = pc.id),
    'originalLectureCount', pc.lecture_count
  ) order by pc.institution, pc.canonical_title) from published_courses pc), '[]'::jsonb),
  'runs', coalesce((select jsonb_agg(jsonb_build_object(
    'id', sr.id, 'channelId', sc.provider_external_id, 'sourceKey', os.external_source_id,
    'status', sr.status, 'scope', sr.sync_scope, 'startedAt', sr.started_at, 'finishedAt', sr.finished_at,
    'discovered', sr.discovered_count, 'changed', sr.changed_count, 'held', sr.held_count, 'unavailable', sr.unavailable_count
  ) order by sr.started_at desc, sr.id desc)
    from (select * from private.source_sync_runs order by started_at desc, id desc limit 100) sr
    left join private.source_connectors sc on sc.id = sr.source_connector_id
    join public.official_sources os on os.id = sr.official_source_id), '[]'::jsonb)
);
$$;
revoke all on function private.admin_operational_snapshot() from public, anon, authenticated, service_role;

create function private.read_admin_operational_overview_core(requested_actor uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare result jsonb;
begin
  -- Read capability is separate from the catalog_reviewers write registry.
  -- Recheck the current account, not a cached JWT or user-editable metadata.
  if not exists (
    select 1 from auth.users actor
    join public.profiles profile on profile.user_id = actor.id and profile.account_status = 'active'
    where actor.id = requested_actor and actor.deleted_at is null and not coalesce(actor.is_anonymous, false)
      and (actor.banned_until is null or actor.banned_until <= now())
      and actor.raw_app_meta_data->>'openbound_role' = 'admin'
  ) then raise exception using errcode = '42501', message = 'forbidden'; end if;
  -- Bound the serialized response; never silently report a truncated inventory.
  if (select count(*) from private.source_connectors) > 500
    or (select count(*) from public.official_sources) > 1000
    or (select count(*) from public.learning_objects where status = 'published') > 1000
  then raise exception using errcode = '54000', message = 'capacity_limit'; end if;
  result := private.admin_operational_snapshot();
  return result;
end;
$$;
revoke all on function private.read_admin_operational_overview_core(uuid) from public, anon, authenticated, service_role;
grant execute on function private.read_admin_operational_overview_core(uuid) to service_role;
grant usage on schema private to service_role;

create function public.read_admin_operational_overview(actor_id uuid)
returns jsonb language sql stable security invoker set search_path = '' as $$
  select private.read_admin_operational_overview_core(actor_id);
$$;
revoke all on function public.read_admin_operational_overview(uuid) from public, anon, authenticated, service_role;
grant execute on function public.read_admin_operational_overview(uuid) to service_role;
