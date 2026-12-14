-- Publish three bounded academic-event collections after item-level review.
--
-- Evidence captured 2026-08-28 in
-- docs/fixtures/collection-onboarding-wave-3-2026-08-28.json:
-- - each collection is anchored to an official university program page;
-- - each exact playlist is owned by the approved university unit channel;
-- - all 39 items are public, embeddable, captioned and owner-matched;
-- - channel-wide ingestion, monitoring and automatic publication stay disabled.

insert into public.universities
  (slug, official_name, short_name, country_code, official_domain, non_affiliation_copy, status)
values
  ('harvard', 'Harvard University', 'Harvard', 'US', 'harvard.edu', 'Openbound Academy is not affiliated with Harvard University.', 'published'),
  ('cambridge', 'University of Cambridge', 'Cambridge', 'GB', 'cam.ac.uk', 'Openbound Academy is not affiliated with the University of Cambridge.', 'published'),
  ('uc-berkeley', 'University of California, Berkeley', 'UC Berkeley', 'US', 'berkeley.edu', 'Openbound Academy is not affiliated with the University of California, Berkeley.', 'published')
on conflict (slug) do update set
  official_name = excluded.official_name,
  short_name = excluded.short_name,
  country_code = excluded.country_code,
  official_domain = excluded.official_domain,
  non_affiliation_copy = excluded.non_affiliation_copy,
  status = excluded.status;

insert into public.subjects (slug, name, description, sort_order, status)
values
  ('architecture-design', '건축·디자인', '공간, 도시와 시각 문화를 사회·환경·기술의 관점에서 연구하는 학문', 80, 'published'),
  ('data-science', '데이터과학', '데이터를 수집하고 분석해 복잡한 현상에서 의미를 찾는 학문', 90, 'published')
on conflict (slug) do update set
  name = excluded.name,
  description = excluded.description,
  sort_order = excluded.sort_order,
  status = excluded.status;

do $migration$
declare
  collection jsonb;
  item jsonb;
  resource jsonb;
  university_id_value bigint;
  source_id_value bigint;
  object_id_value bigint;
  edition_id_value bigint;
  revision_id_value bigint;
  lecture_id_value bigint;
  item_count integer;
begin
  for collection in
    select value
    from jsonb_array_elements($collections$
    [
      {
        "slug": "cambridge-sfx-symposium-2025",
        "universitySlug": "cambridge",
        "subjectSlug": "economics",
        "sourceExternalId": "cambridge-judge-sfx-2025",
        "sourceName": "Cambridge Judge Business School",
        "sourceScope": "foreign exchange research symposium",
        "policyKey": "cambridge_judge",
        "channelId": "UC8e2EkwjttwJ_uhTcUIYiaQ",
        "title": "Cambridge Symposium on Foreign Exchange Markets 2025",
        "summary": "Cambridge Judge Business School이 공개한 외환시장 연구 심포지엄입니다. 환율, 통화 위험, 시장 중개, 달러 조달과 자산가격을 최신 연구 발표로 살펴봅니다.",
        "format": "conference",
        "level": "advanced",
        "stage": "public",
        "role": "research",
        "authorityUrl": "https://www.jbs.cam.ac.uk/events/symposium-on-foreign-exchange-markets/",
        "courseKey": "cambridge-sfx-2025",
        "courseCode": "Cambridge SFX 2025",
        "editionSlug": "2025",
        "editionLabel": "2025",
        "year": 2025,
        "instructors": "Lucio Sarno · invited researchers",
        "thumbnailVideoId": "QhDPbpgf-SE",
        "playlistUrl": "https://www.youtube.com/playlist?list=PLfM9jeQoF5E04Nkt48i0lGLYdQBFR-ZiS",
        "structureHash": "f56938c8b21195b0a50d70815d1206bf14851d1f1519fdcfef4f3ba508f9d64d",
        "resources": [
          ["Cambridge SFX 2025 공식 프로그램", "https://www.jbs.cam.ac.uk/events/symposium-on-foreign-exchange-markets/", "official_program"],
          ["Cambridge SFX 2025 공식 재생목록", "https://www.youtube.com/playlist?list=PLfM9jeQoF5E04Nkt48i0lGLYdQBFR-ZiS", "lecture_videos"]
        ],
        "items": [
          [1, "발표 1", "Exchange Rates: How CIP, UIP & Intermediaries Shape Currency Markets", "QhDPbpgf-SE", "PT43M5S"],
          [2, "발표 2", "Understanding CIP Deviations in Emerging Markets", "cGhvF697wUU", "PT41M13S"],
          [3, "발표 3", "How US EM Bond Funds Manage Currency Risk", "d3KBJHrLdrg", "PT38M6S"],
          [4, "발표 4", "Hong Kong Dollar Peg: Credibility, Market Risks & Financial Modelling", "ScMQKBZbLrg", "PT41M24S"],
          [5, "발표 5", "Understanding China’s Dual Currency System", "vL9yZ1-i7us", "PT37M3S"],
          [6, "발표 6", "Beyond Bilateral Flows: Indirect Connections and Exchange Rates", "UyJ0hUmo5r0", "PT40M46S"],
          [7, "발표 7", "US Treasury Convenience Yields and Long-Term Supply", "A1RqfNVTb-I", "PT38M41S"],
          [8, "발표 8", "CIP Deviations and FX Funding Frictions", "qAoWZ3hHeo8", "PT39M52S"],
          [9, "발표 9", "The World’s Largest FX Derivatives Market", "yVyYrGvusgc", "PT46M35S"],
          [10, "발표 10", "Unlocking Currency Option Returns", "TYRauMMAmPc", "PT32M46S"],
          [11, "발표 11", "How Demand Shocks Ripple Across FX and Asset Markets", "h2DDQYpRNeE", "PT40M6S"],
          [12, "발표 12", "Uncovered Interest Parity in High Frequency", "j6AfRsrgPTY", "PT37M30S"],
          [13, "발표 13", "Conditional Dollar and Carry Factor Model", "MJIYKShjfpU", "PT41M11S"]
        ]
      },
      {
        "slug": "harvard-gsd-public-programs-spring-2026",
        "universitySlug": "harvard",
        "subjectSlug": "architecture-design",
        "sourceExternalId": "harvard-gsd-spring-2026",
        "sourceName": "Harvard Graduate School of Design",
        "sourceScope": "architecture and design public programs",
        "policyKey": "harvard_gsd",
        "channelId": "UCcA1don221rKq1EmbvQB27g",
        "title": "Harvard GSD Public Programs: Spring 2026",
        "summary": "Harvard GSD의 2026년 봄 공개 프로그램 전체 기록입니다. 건축과 도시, 기후, 공공주택, 디자인 문화와 디지털 인프라를 강연과 대화, 심포지엄으로 탐구합니다.",
        "format": "lecture_series",
        "level": "mixed",
        "stage": "public",
        "role": "research",
        "authorityUrl": "https://www.gsd.harvard.edu/2026/01/announcing-the-gsd-spring-2026-public-programs/",
        "courseKey": "harvard-gsd-public-programs-spring-2026",
        "courseCode": "GSD Public Programs",
        "editionSlug": "spring-2026",
        "editionLabel": "Spring 2026",
        "year": 2026,
        "instructors": "Harvard GSD Public Programs · invited speakers",
        "thumbnailVideoId": "A8D5hxZ-v3E",
        "playlistUrl": "https://www.youtube.com/playlist?list=PLqxr4aBubkPYhod5DdloP_gTssrCjJ-nR",
        "structureHash": "d60370f06703eba735a040d91f943f398913d322bf1c01b2949f622156b10be6",
        "resources": [
          ["Spring 2026 Public Programs 공식 안내", "https://www.gsd.harvard.edu/2026/01/announcing-the-gsd-spring-2026-public-programs/", "official_program"],
          ["Public Program Spring 2026 공식 재생목록", "https://www.youtube.com/playlist?list=PLqxr4aBubkPYhod5DdloP_gTssrCjJ-nR", "lecture_videos"]
        ],
        "items": [
          [1, "2026-02-04", "Mayors Imagining the Just City: Volume 6", "HPkWCpJP7to", "PT1H15M33S"],
          [2, "2026-02-05/06", "Designers of Mountain and Water: Marisa Chearavanont", "quqSTUBY4ac", "PT1H35M39S"],
          [3, "2026-02-05/06", "Designers of Mountain and Water: Panel 1", "OFjbpU3DXDw", "PT1H27M57S"],
          [4, "2026-02-05/06", "Designers of Mountain and Water: Panel 2", "FSLvD8JBqI4", "PT1H34M1S"],
          [5, "2026-02-05/06", "Designers of Mountain and Water: Panel 3", "qmi2OK-tvMk", "PT1H25M14S"],
          [6, "2026-02-05/06", "Designers of Mountain and Water: Panel 4", "m5bOqUpcrPk", "PT2H4M9S"],
          [7, "2026-02-12", "Permanence and Transformation", "TRgdc9_GSTk", "PT1H37M21S"],
          [8, "2026-02-17", "Unreal by Design", "nIh9bKRl848", "PT1H17M2S"],
          [9, "2026-03-04", "Identity Crisis", "3rT2ed-J6SI", "PT1H21M5S"],
          [10, "2026-03-05", "The Past, Present, and Future of Public Housing", "pZiB1CLndNc", "PT1H27M17S"],
          [11, "2026-03-09", "Feral Clouds", "RI9anDtWq2Q", "PT1H21M25S"],
          [12, "2026-03-12", "Selected Work", "iqwdKa_GPow", "PT1H25M14S"],
          [13, "2026-03-26", "A Fresh Start for Our Cities", "fVUX9lO8A5M", "PT1H28M6S"],
          [14, "2026-03-31", "Bangkok Bastards", "41jtnlunObk", "PT1H26M38S"],
          [15, "2026-04-10", "Living Together by Design: Housing to Connect Generations", "ncu9U9gb2g4", "PT3H45M29S"],
          [16, "2026-04-14", "Transportation, Infrastructure, and Race in American Cities", "JFj2gxa-U2M", "PT1H39M30S"],
          [17, "2026-04-15", "Against the Environmentalism of the Rich", "12v0AgMKVt4", "PT1H30M43S"],
          [18, "2026-04-16", "Lifeforms", "_UkwfR3OAWs", "PT1H21M22S"],
          [19, "2026-04-21", "Jacques Herzog in Conversation with Grace La", "A8D5hxZ-v3E", "PT1H48M30S"]
        ]
      },
      {
        "slug": "berkeley-cultural-analytics-workshop-week-2026",
        "universitySlug": "uc-berkeley",
        "subjectSlug": "data-science",
        "sourceExternalId": "uc-berkeley-cultural-analytics-workshop-week-2026",
        "sourceName": "UC Berkeley School of Information",
        "sourceScope": "graduate cultural analytics workshops",
        "policyKey": "uc_berkeley_ischool",
        "channelId": "UCJhehVBcZFRMfNPHVV_-2TA",
        "title": "Cultural Analytics Workshop Week",
        "summary": "UC Berkeley School of Information이 공개한 Cultural Analytics Workshop Week입니다. 멀티모달 검색, 공연예술 임베딩, 문화 네트워크와 영상 분석을 데이터과학과 인문학의 접점에서 탐구합니다.",
        "format": "workshop",
        "level": "advanced",
        "stage": "graduate",
        "role": "research",
        "authorityUrl": "https://www.ischool.berkeley.edu/events/cultural-analytics/workshop-week",
        "courseKey": "cultural-analytics-workshop-week-2026",
        "courseCode": "INFO 230 · Workshop Week",
        "editionSlug": "spring-2026",
        "editionLabel": "Spring 2026",
        "year": 2026,
        "instructors": "Timothy Tangherlini · Cultural Analytics Group · invited researchers",
        "thumbnailVideoId": "v4X0x4p59Lw",
        "playlistUrl": "https://www.youtube.com/playlist?list=PLwfBYctkntMcu_kyz08tZ8Ebw0ZjmtJt2",
        "structureHash": "83564a5117029783b6a7ea6521725a4332c6aaf3f14a9557306dec7af2409fbb",
        "resources": [
          ["Cultural Analytics Workshop Week 공식 일정", "https://www.ischool.berkeley.edu/events/cultural-analytics/workshop-week", "official_program"],
          ["INFO 230 Cultural Analytics 과목 안내", "https://www.ischool.berkeley.edu/courses/info/230", "course_information"],
          ["Workshop Week 공식 재생목록", "https://www.youtube.com/playlist?list=PLwfBYctkntMcu_kyz08tZ8Ebw0ZjmtJt2", "lecture_videos"]
        ],
        "items": [
          [1, "워크숍 1", "Multimodal Cinemetrics", "QrLoF3nIg4I", "PT39M14S"],
          [2, "워크숍 2", "Computational Approaches to Pacing and Style in Television Comedy", "o8q-Aiwgta4", "PT54M34S"],
          [3, "워크숍 3", "What Dance Scholars Can Learn from Warehouse Surveillance", "R2-gcIWTFUs", "PT1H26M5S"],
          [4, "워크숍 4", "The Social Foundations of Creative Influence", "BbNDHgMTYMY", "PT1H24M44S"],
          [5, "워크숍 5", "Gesamtkunstvektoren: Perceptual Embeddings for the Performing Arts", "qp9qukhX97g", "PT44M40S"],
          [6, "워크숍 6", "Three Obstructions: Multimodal Retrieval", "Z2gposQa9TM", "PT35M6S"],
          [7, "워크숍 7", "Graph Cities and Their Applications", "v4X0x4p59Lw", "PT50M36S"]
        ]
      }
    ]
    $collections$::jsonb)
  loop
    select id into university_id_value
    from public.universities
    where slug = collection->>'universitySlug' and status = 'published';

    if university_id_value is null then
      raise exception 'published university is missing for %', collection->>'slug';
    end if;

    if exists (
      select 1
      from public.official_sources existing
      where existing.provider_kind = 'official_site'
        and existing.external_source_id = collection->>'sourceExternalId'
        and existing.university_id is distinct from university_id_value
    ) then
      raise exception 'official source authority conflict for %', collection->>'slug';
    end if;

    insert into public.official_sources (
      university_id, provider_kind, external_source_id, display_name,
      canonical_url, official_evidence_url, trust_tier, content_scope,
      adapter_profile_key, global_policy_binding, source_state,
      ingestion_enabled, auto_publish
    ) values (
      university_id_value,
      'official_site',
      collection->>'sourceExternalId',
      collection->>'sourceName',
      collection->>'authorityUrl',
      collection->>'authorityUrl',
      'official_program',
      collection->>'sourceScope',
      'official-site-series-v1',
      'global-source-policy-v1',
      'approved',
      false,
      false
    )
    on conflict (provider_kind, external_source_id) do update set
      university_id = excluded.university_id,
      display_name = excluded.display_name,
      canonical_url = excluded.canonical_url,
      official_evidence_url = excluded.official_evidence_url,
      content_scope = excluded.content_scope,
      source_state = excluded.source_state,
      ingestion_enabled = false,
      auto_publish = false;

    select id into source_id_value
    from public.official_sources
    where provider_kind = 'official_site'
      and external_source_id = collection->>'sourceExternalId'
      and university_id = university_id_value
      and source_state = 'approved';

    if source_id_value is null then
      raise exception 'approved official source is missing for %', collection->>'slug';
    end if;

    if exists (
      select 1
      from private.source_connectors existing
      where existing.provider_kind = 'youtube_channel'
        and existing.provider_external_id = collection->>'channelId'
        and existing.official_source_id is distinct from source_id_value
    ) then
      raise exception 'YouTube connector authority conflict for %', collection->>'slug';
    end if;

    insert into private.source_connectors (
      official_source_id, connector_key, source_policy_key, provider_kind,
      provider_external_id, canonical_url, official_evidence_url, adapter_key,
      authority_state, monitoring_enabled
    ) values (
      source_id_value,
      'youtube:' || (collection->>'channelId'),
      collection->>'policyKey',
      'youtube_channel',
      collection->>'channelId',
      'https://www.youtube.com/channel/' || (collection->>'channelId'),
      collection->>'authorityUrl',
      'youtube-data-api-v3',
      'approved',
      false
    )
    on conflict (provider_kind, provider_external_id) do update set
      official_source_id = excluded.official_source_id,
      connector_key = excluded.connector_key,
      source_policy_key = excluded.source_policy_key,
      canonical_url = excluded.canonical_url,
      official_evidence_url = excluded.official_evidence_url,
      adapter_key = excluded.adapter_key,
      authority_state = excluded.authority_state,
      monitoring_enabled = false,
      updated_at = now();

    if exists (
      select 1 from public.learning_objects
      where slug = collection->>'slug'
        and (
          university_id is distinct from university_id_value
          or official_source_id is distinct from source_id_value
        )
    ) then
      raise exception 'learning object authority conflict for %', collection->>'slug';
    end if;

    insert into public.learning_objects (
      university_id, official_source_id, slug, canonical_title, summary,
      catalog_format, normalized_level, official_stage, curriculum_role,
      completeness_status, canonical_authority_url, artwork_path,
      thumbnail_kind, thumbnail_url, thumbnail_source_id, thumbnail_provider,
      thumbnail_attribution, thumbnail_width, thumbnail_height,
      thumbnail_fetched_at, thumbnail_refresh_due_at, catalog_published_at,
      last_verified_at, status
    ) values (
      university_id_value,
      source_id_value,
      collection->>'slug',
      collection->>'title',
      collection->>'summary',
      collection->>'format',
      collection->>'level',
      collection->>'stage',
      collection->>'role',
      'complete',
      collection->>'authorityUrl',
      'https://i.ytimg.com/vi/' || (collection->>'thumbnailVideoId') || '/maxresdefault.jpg',
      'youtube_original',
      'https://i.ytimg.com/vi/' || (collection->>'thumbnailVideoId') || '/hqdefault.jpg',
      collection->>'thumbnailVideoId',
      'youtube',
      collection->>'sourceName',
      480,
      360,
      '2026-08-28T00:00:00Z'::timestamptz,
      '2026-09-27T00:00:00Z'::timestamptz,
      '2026-08-28T00:00:00Z'::timestamptz,
      '2026-08-28T00:00:00Z'::timestamptz,
      'published'
    )
    on conflict (slug) do update set
      canonical_title = excluded.canonical_title,
      summary = excluded.summary,
      catalog_format = excluded.catalog_format,
      normalized_level = excluded.normalized_level,
      official_stage = excluded.official_stage,
      curriculum_role = excluded.curriculum_role,
      completeness_status = excluded.completeness_status,
      canonical_authority_url = excluded.canonical_authority_url,
      artwork_path = excluded.artwork_path,
      thumbnail_kind = excluded.thumbnail_kind,
      thumbnail_url = excluded.thumbnail_url,
      thumbnail_source_id = excluded.thumbnail_source_id,
      thumbnail_provider = excluded.thumbnail_provider,
      thumbnail_attribution = excluded.thumbnail_attribution,
      thumbnail_width = excluded.thumbnail_width,
      thumbnail_height = excluded.thumbnail_height,
      thumbnail_fetched_at = excluded.thumbnail_fetched_at,
      thumbnail_refresh_due_at = excluded.thumbnail_refresh_due_at,
      catalog_published_at = excluded.catalog_published_at,
      last_verified_at = excluded.last_verified_at,
      status = excluded.status;

    select id into object_id_value
    from public.learning_objects
    where slug = collection->>'slug';

    insert into public.courses (
      id, university_id, canonical_course_key, primary_official_course_code, status
    ) values (
      object_id_value,
      university_id_value,
      collection->>'courseKey',
      collection->>'courseCode',
      'published'
    )
    on conflict (id) do update set
      university_id = excluded.university_id,
      canonical_course_key = excluded.canonical_course_key,
      primary_official_course_code = excluded.primary_official_course_code,
      status = excluded.status;

    insert into public.course_editions (
      course_id, slug, edition_label, year, academic_level,
      instructor_summary, completeness_status, lecture_count,
      official_course_url, recommended, last_verified_at, status
    ) values (
      object_id_value,
      collection->>'editionSlug',
      collection->>'editionLabel',
      (collection->>'year')::integer,
      collection->>'stage',
      collection->>'instructors',
      'complete',
      jsonb_array_length(collection->'items'),
      collection->>'authorityUrl',
      true,
      '2026-08-28T00:00:00Z'::timestamptz,
      'published'
    )
    on conflict (course_id, slug) do update set
      edition_label = excluded.edition_label,
      year = excluded.year,
      academic_level = excluded.academic_level,
      instructor_summary = excluded.instructor_summary,
      completeness_status = excluded.completeness_status,
      lecture_count = excluded.lecture_count,
      official_course_url = excluded.official_course_url,
      recommended = excluded.recommended,
      last_verified_at = excluded.last_verified_at,
      status = excluded.status;

    select id into edition_id_value
    from public.course_editions
    where course_id = object_id_value and slug = collection->>'editionSlug';

    update public.learning_object_subjects
    set is_primary = false
    where learning_object_id = object_id_value
      and subject_id <> (select id from public.subjects where slug = collection->>'subjectSlug');

    insert into public.learning_object_subjects (learning_object_id, subject_id, is_primary)
    select object_id_value, id, true
    from public.subjects
    where slug = collection->>'subjectSlug' and status = 'published'
    on conflict (learning_object_id, subject_id) do update set is_primary = true;

    insert into public.course_revisions (
      course_edition_id, revision_number, status, change_type,
      change_summary, published_at, structure_hash
    ) values (
      edition_id_value,
      1,
      'published',
      'initial',
      'Initial verified academic-event publication',
      '2026-08-28T00:00:00Z'::timestamptz,
      collection->>'structureHash'
    )
    on conflict (course_edition_id, revision_number) do nothing;

    select id into revision_id_value
    from public.course_revisions
    where course_edition_id = edition_id_value
      and revision_number = 1
      and status = 'published'
      and structure_hash = collection->>'structureHash';

    if revision_id_value is null then
      raise exception 'reviewed structure conflicts for %', collection->>'slug';
    end if;

    update public.course_editions
    set published_revision_id = revision_id_value
    where id = edition_id_value
      and published_revision_id is distinct from revision_id_value;

    delete from public.revision_lectures
    where course_revision_id = revision_id_value;

    for item in select value from jsonb_array_elements(collection->'items')
    loop
      insert into public.lectures (
        course_edition_id, slug, lecture_number, source_label, title,
        section_label, duration_seconds, source_url, availability_status, status
      ) values (
        edition_id_value,
        'session-' || (item->>0),
        (item->>0)::integer,
        item->>1,
        item->>2,
        collection->>'editionLabel',
        extract(epoch from (item->>4)::interval)::integer,
        'https://www.youtube.com/watch?v=' || (item->>3),
        'official_source',
        'published'
      )
      on conflict (course_edition_id, slug) do update set
        lecture_number = excluded.lecture_number,
        source_label = excluded.source_label,
        title = excluded.title,
        section_label = excluded.section_label,
        duration_seconds = excluded.duration_seconds,
        source_url = excluded.source_url,
        availability_status = excluded.availability_status,
        status = excluded.status;

      select id into lecture_id_value
      from public.lectures
      where course_edition_id = edition_id_value
        and slug = 'session-' || (item->>0);

      insert into public.revision_lectures (
        course_revision_id, lecture_id, position, required
      ) values (
        revision_id_value,
        lecture_id_value,
        (item->>0)::integer,
        true
      );
    end loop;

    for resource in select value from jsonb_array_elements(collection->'resources')
    loop
      insert into public.catalog_resources (
        learning_object_id, course_edition_id, lecture_id, resource_type,
        title, official_url, sort_order, status
      )
      select
        object_id_value,
        edition_id_value,
        null,
        resource->>2,
        resource->>0,
        resource->>1,
        resource_values.ordinality * 10,
        'published'
      from jsonb_array_elements(collection->'resources') with ordinality as resource_values(value, ordinality)
      where resource_values.value = resource
        and not exists (
          select 1 from public.catalog_resources existing
          where existing.learning_object_id = object_id_value
            and existing.course_edition_id = edition_id_value
            and existing.lecture_id is null
            and existing.official_url = resource->>1
        );
    end loop;

    insert into public.catalog_change_events (
      learning_object_id, course_edition_id, event_type, title, summary,
      learner_impact, occurred_at, source_published_at, verified_at,
      dedupe_key, status
    ) values (
      object_id_value,
      edition_id_value,
      'new_to_openbound',
      collection->>'title',
      (collection->>'sourceName') || '의 공식 프로그램이 Openbound 카탈로그에 검증되어 추가되었습니다.',
      jsonb_array_length(collection->'items') || '개 회차를 Openbound 안에서 순서대로 시청하고 학습 기록을 남길 수 있습니다.',
      '2026-08-28T00:00:00Z'::timestamptz,
      null,
      '2026-08-28T00:00:00Z'::timestamptz,
      'new_to_openbound:' || (collection->>'slug'),
      'published'
    )
    on conflict (dedupe_key) do nothing;

    select count(*) into item_count
    from public.revision_lectures binding
    join public.lectures lecture on lecture.id = binding.lecture_id
    where binding.course_revision_id = revision_id_value
      and lecture.course_edition_id = edition_id_value
      and lecture.status = 'published';

    if item_count <> jsonb_array_length(collection->'items') then
      raise exception 'publication chain item count mismatch for %', collection->>'slug';
    end if;

    if not exists (
      select 1
      from private.source_connectors connector
      where connector.official_source_id = source_id_value
        and connector.connector_key = 'youtube:' || (collection->>'channelId')
        and connector.source_policy_key = collection->>'policyKey'
        and connector.authority_state = 'approved'
        and connector.monitoring_enabled = false
    ) then
      raise exception 'fail-closed official connector is missing for %', collection->>'slug';
    end if;
  end loop;
end
$migration$;
