-- Disposable local database only. No real accounts, courses or persistent effects.
-- No dependency on the demo seed or the order of the other pgTAP suites.
begin;
set local search_path = public, extensions;
select plan(28);

select ok(not has_function_privilege('anon', 'private.lock_catalog_review_source(bigint)', 'EXECUTE')
  and not has_function_privilege('authenticated', 'private.lock_catalog_review_source(bigint)', 'EXECUTE')
  and not has_function_privilege('service_role', 'private.lock_catalog_review_source(bigint)', 'EXECUTE'),
  'the lock/digest helper is internal, not a callable RPC');
select ok(not has_function_privilege('authenticated','public.command_admin_catalog_metadata(jsonb)','EXECUTE')
  and not has_function_privilege('anon','public.command_admin_catalog_metadata(jsonb)','EXECUTE')
  and has_function_privilege('service_role','public.command_admin_catalog_metadata(jsonb)','EXECUTE'),
  'the public wrapper remains server-only');
select ok(not has_table_privilege('service_role','private.catalog_metadata_audit','UPDATE')
  and not has_table_privilege('authenticated','private.catalog_metadata_audit','SELECT'),
  'no approval evidence write or reader grants');

-- BEGIN disposable approval fixture
insert into auth.users(id, email, raw_app_meta_data) values
  ('7a000000-0000-4000-8000-000000000001','approvals@example.invalid','{"openbound_role":"admin"}'),
  ('7a000000-0000-4000-8000-000000000002','curator@example.invalid','{"openbound_role":"admin"}');
insert into private.catalog_reviewers(user_id, review_role, status, approval_note) values
  ('7a000000-0000-4000-8000-000000000001','lead_curator','active','Synthetic test fixture.'),
  ('7a000000-0000-4000-8000-000000000002','curator','active','Synthetic test fixture.');

insert into public.universities(id,slug,official_name,short_name,country_code,official_domain,non_affiliation_copy,status)
  overriding system value values (9900001,'review-demo','Test Institution','Demo','US','example.invalid','Test only','published');
insert into public.subjects(id,slug,name,status)
  overriding system value values (9900001,'review-physics','물리학','published');
insert into public.official_sources(id,university_id,provider_kind,external_source_id,display_name,canonical_url,
  official_evidence_url,trust_tier,content_scope,adapter_profile_key,global_policy_binding,source_state)
  overriding system value values (9900001,9900001,'official_site','review-demo','Test Source','https://example.invalid',
    'https://example.invalid','official_program','test','local-only','local-only','approved');
insert into public.learning_objects(id,university_id,official_source_id,slug,canonical_title,summary,normalized_level,
  official_stage,curriculum_role,completeness_status,canonical_authority_url,last_verified_at,status,thumbnail_url)
  overriding system value values (9900001,9900001,9900001,'review-demo','Demo Title','합성 자료','introductory',
    'undergraduate','test','partial','https://example.invalid',now(),'published','/images/test.png');
insert into public.learning_object_subjects(learning_object_id,subject_id,is_primary) values (9900001,9900001,true);
insert into public.courses(id,university_id,canonical_course_key,status) values (9900001,9900001,'review-demo','published');
insert into public.course_editions(id,course_id,slug,edition_label,academic_level,instructor_summary,completeness_status,
  lecture_count,official_course_url,last_verified_at,status,recommended) overriding system value
  values (9900001,9900001,'review-edition','2026','introductory','Test','partial',3,'https://example.invalid',now(),'published',true);
insert into public.course_revisions(id,course_edition_id,revision_number,status,change_summary,structure_hash,published_at)
  overriding system value values (9900001,9900001,1,'published','Test',repeat('a',64),now());
update public.course_editions set published_revision_id=9900001 where id=9900001;
insert into public.lectures(id,course_edition_id,slug,lecture_number,source_label,title,source_url,status)
  overriding system value values
    (9900001,9900001,'one',1,'1','첫 번째','https://example.invalid/one','published'),
    (9900002,9900001,'two',2,'2','두 번째','https://example.invalid/two','published');
insert into public.revision_lectures(course_revision_id,lecture_id,position,required)
  values (9900001,9900001,1,true),(9900001,9900002,2,false);
-- END disposable approval fixture

create temp table review_evidence as select private.lock_catalog_review_source(9900001) as digest;
select matches((select digest from review_evidence), '^[a-f0-9]{64}$', 'a reviewed partial syllabus is eligible');
-- Build each payload in the test, not from the browser or client-provided IDs.
create function pg_temp.review_command(verb text, expected integer, fields jsonb default '{}')
returns jsonb language sql as $$
  select jsonb_build_object(
    'approvalGuardVersion',1,
    'action',verb,'actorId','7a000000-0000-4000-8000-000000000001','requestId',gen_random_uuid(),
    'learningObjectId',9900001,'courseId','review-demo','canonicalTitleAtReview','Demo Title',
    'expectedPublishedRevision',0,'expectedVersion',expected,
    'baselineMetadata','{"koreanTitle":"강의","subject":"물리학","academicStage":"undergraduate",
      "normalizedLevel":"introductory","catalogFormat":"course","lectureSeriesContext":"academic-course"}'::jsonb
  ) || case when expected=0 then '{}'::jsonb else jsonb_build_object('draftId',
    (select id from private.catalog_metadata_drafts where learning_object_id=9900001)) end
  || case when verb in ('approve','publish') then jsonb_build_object(
    'sourceDigest',(select digest from review_evidence),'sourceVersion',repeat('b',64)) else '{}'::jsonb end
  || case when verb='approve' then '{"checks":{"title":true,"source":true,"classification":true},"note":"원본 확인"}'::jsonb
    else '{}'::jsonb end || fields;
$$;

create function pg_temp.invoke_review(payload jsonb)
returns text language sql as $$
  select format('select public.command_admin_catalog_metadata(%L::jsonb)',payload);
$$;
select is(public.read_admin_catalog_metadata('7a000000-0000-4000-8000-000000000001')->'approvalGuardVersion',
  '1'::jsonb,'even an empty queue advertises the approval protocol');
select throws_ok(pg_temp.invoke_review(pg_temp.review_command('save',0,'{"approvalGuardVersion":"1"}')),
  'P0001','approval_guard_unavailable','reject an incompatible writer before any draft or receipt');
select lives_ok(pg_temp.invoke_review(pg_temp.review_command('save',0,jsonb_build_object(
  'metadata',(pg_temp.review_command('save',0)->'baselineMetadata') || '{"koreanTitle":"검수본"}'::jsonb,
  'reason','번역 검수'))),'save without source evidence');
select lives_ok(pg_temp.invoke_review(pg_temp.review_command('submit',1)), 'submit still works');
select throws_ok(pg_temp.invoke_review(pg_temp.review_command('approve',2,
  '{"actorId":"7a000000-0000-4000-8000-000000000002"}')), '42501','forbidden','a digest does not grant approval authority');
select throws_ok(pg_temp.invoke_review(pg_temp.review_command('approve',2)-'sourceDigest'),
  'P0001','source_changed','an outdated client cannot approve');
select throws_ok(pg_temp.invoke_review(pg_temp.review_command('approve',2,'{"sourceVersion":false}')),
  'P0001','source_changed','invalid proof shape is not trusted');
update public.revision_lectures set required=true where lecture_id=9900002;
select throws_ok(pg_temp.invoke_review(pg_temp.review_command('approve',2)),
  'P0001','source_changed','a changed requirement between GET and approval is rejected');
update public.revision_lectures set required=false where lecture_id=9900002;
create temp table approval as select pg_temp.review_command('approve',2) as payload;
select lives_ok(pg_temp.invoke_review((select payload from approval)), 'approve the exact source');
select lives_ok(pg_temp.invoke_review((select payload from approval)), 'an identical request is safe to retry');
select lives_ok(pg_temp.invoke_review((select payload from approval) - 'approvalGuardVersion'),
  'the transport protocol is not part of the saved command identity');
select throws_ok(pg_temp.invoke_review((select payload from approval) || jsonb_build_object('sourceVersion',repeat('c',64))),
  'P0001','request_conflict','cannot change evidence when retrying a request');
select is((select count(*) from private.catalog_metadata_audit where learning_object_id=9900001 and action='approve'),
  1::bigint,'only one approval event is written');
select is((select d->>'approvalSourceVersion' from jsonb_array_elements(
    public.read_admin_catalog_metadata('7a000000-0000-4000-8000-000000000001')->'drafts') d
    where d->>'courseId'='review-demo'),repeat('b',64),'fresh reads return exact approval evidence');

select throws_ok(pg_temp.invoke_review(pg_temp.review_command('publish',3)-'sourceVersion'),
  'P0001','source_changed','legacy senders cannot publish');
select throws_ok(pg_temp.invoke_review(pg_temp.review_command('publish',3,jsonb_build_object('sourceVersion',repeat('c',64)))),
  'P0001','source_changed','a different player mapping cannot reuse approved DB rows');

update public.lectures set source_url='https://example.invalid/changed' where id=9900001;
select throws_ok(pg_temp.invoke_review(pg_temp.review_command('publish',3)),
  'P0001','source_changed','an open tab cannot publish after a recording change');
select throws_ok(pg_temp.invoke_review(pg_temp.review_command('publish',3,
  jsonb_build_object('sourceDigest',private.lock_catalog_review_source(9900001),'sourceVersion',repeat('c',64)))),
  'P0001','source_changed','a new session with fresh evidence still cannot reuse the previous approval');
update public.lectures set source_url='https://example.invalid/one' where id=9900001;
update public.revision_lectures set position=3 where lecture_id=9900002;
select is(private.lock_catalog_review_source(9900001),null::text,'a gapped syllabus is never approved');
update public.revision_lectures set position=2 where lecture_id=9900002;
update public.lectures set status='archived' where id=9900002;
select is(private.lock_catalog_review_source(9900001),null::text,'hidden members cannot be silently omitted');
update public.lectures set status='published' where id=9900002;
select is((select count(*) from public.catalog_presentations where learning_object_id=9900001),
  0::bigint,'all failed attempts left the public listing untouched');
select is((select count(*) from private.catalog_metadata_requests r
  join private.catalog_metadata_drafts d on r.result_draft_id=d.id where d.learning_object_id=9900001),
  3::bigint,'rejections did not leave a successful receipt');
update public.learning_objects set last_verified_at=now()+interval '1 day' where id=9900001;
select lives_ok(pg_temp.invoke_review(pg_temp.review_command('publish',3)),
  'unchanged source with a new observation time can pass the final check inside rollback');
select is((select source_digest from private.catalog_metadata_audit where learning_object_id=9900001 and action='publish'),
  (select digest from review_evidence),'the publication audit references the same original');
select * from finish();
rollback;
