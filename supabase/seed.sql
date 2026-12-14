-- Verified presentation fixtures only. This seed never enables ingestion or auto-publication.

insert into public.universities
  (slug, official_name, short_name, country_code, official_domain, non_affiliation_copy, status)
values
  ('mit', 'Massachusetts Institute of Technology', 'MIT', 'US', 'mit.edu', 'Openbound Academy is not affiliated with MIT.', 'published'),
  ('yale', 'Yale University', 'Yale', 'US', 'yale.edu', 'Openbound Academy is not affiliated with Yale University.', 'published'),
  ('stanford', 'Stanford University', 'Stanford', 'US', 'stanford.edu', 'Openbound Academy is not affiliated with Stanford University.', 'published'),
  ('oxford', 'University of Oxford', 'Oxford', 'GB', 'ox.ac.uk', 'Openbound Academy is not affiliated with the University of Oxford.', 'published')
on conflict (slug) do update set
  official_name = excluded.official_name,
  short_name = excluded.short_name,
  official_domain = excluded.official_domain,
  non_affiliation_copy = excluded.non_affiliation_copy,
  status = excluded.status;

insert into public.subjects (slug, name, description, sort_order, status)
values
  ('computer-science', '컴퓨터과학', '계산, 소프트웨어, 알고리즘과 지능 시스템', 10, 'published'),
  ('mathematics', '수학', '대수, 해석, 확률과 수학적 구조', 20, 'published'),
  ('physics', '물리학', '운동, 에너지, 물질과 우주의 원리', 30, 'published'),
  ('psychology', '심리학', '마음, 인지, 발달과 행동', 40, 'published'),
  ('philosophy', '철학', '지식, 존재, 가치와 논증', 50, 'published'),
  ('economics', '경제학', '시장, 제도, 선택과 금융', 60, 'published')
on conflict (slug) do update set
  name = excluded.name,
  description = excluded.description,
  sort_order = excluded.sort_order,
  status = excluded.status;

insert into public.official_sources
  (university_id, provider_kind, external_source_id, display_name, canonical_url,
   official_evidence_url, trust_tier, content_scope, adapter_profile_key,
   global_policy_binding, source_state)
values
  ((select id from public.universities where slug = 'mit'), 'official_site', 'mit-ocw', 'MIT OpenCourseWare', 'https://ocw.mit.edu/', 'https://ocw.mit.edu/', 'official_program', 'open-course materials', 'official-site-course-v1', 'global-source-policy-v1', 'approved'),
  ((select id from public.universities where slug = 'yale'), 'official_site', 'open-yale-courses', 'Open Yale Courses', 'https://oyc.yale.edu/', 'https://oyc.yale.edu/', 'official_program', 'complete Yale course archives', 'official-site-course-v1', 'global-source-policy-v1', 'approved'),
  ((select id from public.universities where slug = 'stanford'), 'official_site', 'stanford-see', 'Stanford Engineering Everywhere', 'https://see.stanford.edu/', 'https://see.stanford.edu/', 'official_program', 'engineering course archives', 'official-site-course-v1', 'global-source-policy-v1', 'approved'),
  ((select id from public.universities where slug = 'oxford'), 'podcast', 'oxford-podcasts', 'University of Oxford Podcasts', 'https://podcasts.ox.ac.uk/', 'https://podcasts.ox.ac.uk/', 'official_university', 'official lectures and series', 'official-podcast-series-v1', 'global-source-policy-v1', 'approved')
on conflict (provider_kind, external_source_id) do update set
  display_name = excluded.display_name,
  canonical_url = excluded.canonical_url,
  official_evidence_url = excluded.official_evidence_url,
  source_state = excluded.source_state,
  ingestion_enabled = false,
  auto_publish = false;

with course_seed(slug, university_slug, source_key, title, summary, format, level, stage, role,
  completeness, authority_url, artwork_path, course_key, course_code, edition_slug,
  edition_label, edition_year, instructors, lecture_count, subject_slug) as (
  values
    ('mit-8-01sc', 'mit', 'mit-ocw', 'Classical Mechanics', 'MIT OpenCourseWare가 공식 공개한 고전역학 강의입니다. 원본의 주차 구조와 수업 자료를 함께 보존합니다.', 'course', 'introductory', 'undergraduate', 'foundational', 'complete', 'https://ocw.mit.edu/courses/8-01sc-classical-mechanics-fall-2016/', '/images/mechanics-spotlight.png', '8-01sc-classical-mechanics', '8.01SC', 'fall-2016', 'Fall 2016', 2016, 'MIT Physics teaching team', 38, 'physics'),
    ('mit-6-006', 'mit', 'mit-ocw', 'Introduction to Algorithms', '알고리즘 설계와 분석의 핵심을 다루는 MIT 공식 공개강의입니다. 강의와 과제, 시험 자료를 함께 제공합니다.', 'course', 'intermediate', 'undergraduate', 'core', 'complete', 'https://ocw.mit.edu/courses/6-006-introduction-to-algorithms-fall-2011/', '/images/algorithms-course.png', '6-006-introduction-to-algorithms', '6.006', 'fall-2011', 'Fall 2011', 2011, 'Erik Demaine · Srini Devadas', 24, 'computer-science'),
    ('mit-18-06', 'mit', 'mit-ocw', 'Linear Algebra', 'Gilbert Strang 교수의 대표적인 선형대수학 전체 강의입니다. 공식 강의 페이지의 자료와 순서를 따릅니다.', 'course', 'introductory', 'undergraduate', 'foundational', 'complete', 'https://ocw.mit.edu/courses/18-06-linear-algebra-spring-2010/', '/images/algorithms-course.png', '18-06-linear-algebra', '18.06', 'spring-2010', 'Spring 2010 · video recorded Fall 1999', 2010, 'Gilbert Strang', 35, 'mathematics'),
    ('yale-psyc-110', 'yale', 'open-yale-courses', 'Introduction to Psychology', 'Yale이 공식 공개한 심리학 개론의 전체 학기 강의입니다. 인간의 마음을 주요 이론과 실험을 통해 살펴봅니다.', 'course', 'introductory', 'undergraduate', 'foundational', 'partial', 'https://oyc.yale.edu/introduction-psychology/psyc-110', '/images/psychology-course.png', 'psyc-110-introduction-to-psychology', 'PSYC 110', 'spring-2007', 'Spring 2007', 2007, 'Paul Bloom', 20, 'psychology'),
    ('yale-econ-252', 'yale', 'open-yale-courses', 'Financial Markets', '금융 제도와 위험 관리의 원리를 탐구하는 Yale 공식 공개강의입니다.', 'course', 'intermediate', 'undergraduate', 'core', 'complete', 'https://oyc.yale.edu/economics/econ-252', '/images/philosophy-course.png', 'econ-252-financial-markets', 'ECON 252', 'spring-2011', 'Spring 2011', 2011, 'Robert J. Shiller', 23, 'economics'),
    ('yale-phys-200', 'yale', 'open-yale-courses', 'Fundamentals of Physics I', '역학과 상대론을 연결해 배우는 Yale 공식 물리학 기초 강의입니다. 원본의 강의 번호를 그대로 보존합니다.', 'course', 'introductory', 'undergraduate', 'foundational', 'partial', 'https://oyc.yale.edu/physics/phys-200', '/images/mechanics-spotlight.png', 'phys-200-fundamentals-of-physics-i', 'PHYS 200', 'fall-2006', 'Fall 2006', 2006, 'Ramamurti Shankar', 24, 'physics'),
    ('stanford-cs229', 'stanford', 'stanford-see', 'Machine Learning', '머신러닝의 수학적 기초와 주요 모델을 다루는 Stanford Engineering Everywhere 공식 강의입니다.', 'course', 'advanced', 'graduate', 'advanced', 'complete', 'https://see.stanford.edu/Course/CS229', '/images/psychology-course.png', 'cs229-machine-learning', 'CS229', 'legacy-edition', 'Edition date not listed', null, 'Andrew Ng', 20, 'computer-science'),
    ('mit-14-310x', 'mit', 'mit-ocw', 'Data Analysis for Social Scientists', '확률과 통계에서 회귀, 인과추론, 실험 설계와 데이터 시각화까지 실제 사회과학 문제로 배우는 MIT 공식 대학원 공개강의입니다.', 'course', 'advanced', 'graduate', 'advanced', 'complete', 'https://ocw.mit.edu/courses/14-310x-data-analysis-for-social-scientists-spring-2023/', 'https://i.ytimg.com/vi/YzdxbWqtiYg/maxresdefault.jpg', '14-310x-data-analysis-for-social-scientists', '14.310x', 'spring-2023', 'Spring 2023', 2023, 'Esther Duflo · Sara Ellison', 23, 'economics'),
    ('mit-6-s897', 'mit', 'mit-ocw', 'Machine Learning for Healthcare', '임상 데이터, 위험 예측, 정밀의료, 공정성, 데이터셋 변화와 해석 가능성을 다루는 MIT 공식 대학원 공개강의입니다.', 'course', 'advanced', 'graduate', 'advanced', 'complete', 'https://ocw.mit.edu/courses/6-s897-machine-learning-for-healthcare-spring-2019/', 'https://i.ytimg.com/vi/vof7x8r_ZUA/maxresdefault.jpg', '6-s897-machine-learning-for-healthcare', '6.S897', 'spring-2019', 'Spring 2019', 2019, 'Peter Szolovits · David Sontag', 25, 'computer-science'),
    ('mit-8-701', 'mit', 'mit-ocw', 'Introduction to Nuclear and Particle Physics', '입자와 장, 대칭성, QED·QCD, 약한 상호작용, 힉스·중성미자·핵물리와 검출기를 연결하는 MIT 공식 대학원 공개강의입니다.', 'course', 'advanced', 'graduate', 'advanced', 'complete', 'https://ocw.mit.edu/courses/8-701-introduction-to-nuclear-and-particle-physics-fall-2020/', 'https://i.ytimg.com/vi/B53W30-GJ10/maxresdefault.jpg', '8-701-introduction-to-nuclear-and-particle-physics', '8.701', 'fall-2020', 'Fall 2020', 2020, 'Markus Klute', 67, 'physics'),
    ('oxford-general-philosophy', 'oxford', 'oxford-podcasts', 'General Philosophy', 'Oxford가 공식 공개한 8부작 철학 입문 강의입니다. 원본의 강의 자료 두 건도 함께 안내합니다.', 'lecture_series', 'introductory', 'undergraduate', 'foundational', 'complete', 'https://podcasts.ox.ac.uk/index.php/series/general-philosophy-2018', '/images/philosophy-course.png', 'general-philosophy-2018', 'General Philosophy 2018', 'michaelmas-2018', 'Michaelmas 2018', 2018, 'Peter Millican', 8, 'philosophy')
), inserted_objects as (
  insert into public.learning_objects
    (university_id, official_source_id, slug, canonical_title, summary,
     catalog_format, normalized_level, official_stage, curriculum_role, completeness_status,
     canonical_authority_url, artwork_path, thumbnail_url, last_verified_at, status)
  select
    u.id, os.id, cs.slug, cs.title, cs.summary, cs.format, cs.level, cs.stage, cs.role,
    cs.completeness, cs.authority_url, cs.artwork_path, cs.artwork_path,
    '2026-07-31T00:00:00Z'::timestamptz, 'published'
  from course_seed cs
  join public.universities u on u.slug = cs.university_slug
  join public.official_sources os on os.external_source_id = cs.source_key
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
    -- The provider URL must change together with its attribution and video ID below.
    last_verified_at = excluded.last_verified_at,
    status = excluded.status
  returning id, slug, university_id
)
insert into public.courses (id, university_id, canonical_course_key, primary_official_course_code, status)
select lo.id, lo.university_id, cs.course_key, cs.course_code, 'published'
from course_seed cs
-- The INSERT shares this statement’s snapshot; consume RETURNING even on the first seed.
join inserted_objects lo on lo.slug = cs.slug
on conflict (id) do update set
  canonical_course_key = excluded.canonical_course_key,
  primary_official_course_code = excluded.primary_official_course_code,
  status = excluded.status;

update public.learning_objects
set last_verified_at = '2026-08-22T00:00:00Z'::timestamptz
where slug in ('mit-14-310x', 'mit-6-s897', 'mit-8-701');

update public.learning_objects lo
set
  thumbnail_kind = 'youtube_original',
  thumbnail_url = thumbnail.thumbnail_url,
  thumbnail_source_id = thumbnail.video_id,
  thumbnail_provider = 'youtube',
  thumbnail_attribution = thumbnail.attribution,
  thumbnail_width = 480,
  thumbnail_height = 360,
  thumbnail_fetched_at = '2026-08-11T00:00:00Z'::timestamptz,
  thumbnail_refresh_due_at = '2026-09-10T00:00:00Z'::timestamptz
from (values
  ('mit-8-01sc', 'i4u7SZjoAs4', 'https://i.ytimg.com/vi/i4u7SZjoAs4/hqdefault.jpg', 'MIT OpenCourseWare'),
  ('mit-6-006', 'HtSuA80QTyo', 'https://i.ytimg.com/vi/HtSuA80QTyo/hqdefault.jpg', 'MIT OpenCourseWare'),
  ('mit-18-06', 'J7DzL2_Na80', 'https://i.ytimg.com/vi/J7DzL2_Na80/hqdefault.jpg', 'MIT OpenCourseWare'),
  ('yale-psyc-110', 'P3FKHH2RzjI', 'https://i.ytimg.com/vi/P3FKHH2RzjI/hqdefault.jpg', 'YaleCourses'),
  ('yale-econ-252', 'WQui_3Hpmmc', 'https://i.ytimg.com/vi/WQui_3Hpmmc/hqdefault.jpg', 'YaleCourses'),
  ('yale-phys-200', 'KOKnWaLiL8w', 'https://i.ytimg.com/vi/KOKnWaLiL8w/hqdefault.jpg', 'YaleCourses'),
  ('stanford-cs229', 'UzxYlbK2c7E', 'https://i.ytimg.com/vi/UzxYlbK2c7E/hqdefault.jpg', 'Stanford'),
  ('mit-14-310x', 'YzdxbWqtiYg', 'https://i.ytimg.com/vi/YzdxbWqtiYg/hqdefault.jpg', 'MIT OpenCourseWare'),
  ('mit-6-s897', 'vof7x8r_ZUA', 'https://i.ytimg.com/vi/vof7x8r_ZUA/hqdefault.jpg', 'MIT OpenCourseWare'),
  ('mit-8-701', 'B53W30-GJ10', 'https://i.ytimg.com/vi/B53W30-GJ10/hqdefault.jpg', 'MIT OpenCourseWare')
) as thumbnail(slug, video_id, thumbnail_url, attribution)
where lo.slug = thumbnail.slug;

update public.learning_objects
set
  thumbnail_kind = 'editorial',
  thumbnail_attribution = 'Openbound editorial artwork',
  thumbnail_provider = 'openbound'
where slug = 'oxford-general-philosophy';

with course_seed(slug, edition_slug, edition_label, edition_year, instructors, lecture_count, subject_slug) as (
  values
    ('mit-8-01sc', 'fall-2016', 'Fall 2016', 2016, 'MIT Physics teaching team', 38, 'physics'),
    ('mit-6-006', 'fall-2011', 'Fall 2011', 2011, 'Erik Demaine · Srini Devadas', 24, 'computer-science'),
    ('mit-18-06', 'spring-2010', 'Spring 2010 · video recorded Fall 1999', 2010, 'Gilbert Strang', 35, 'mathematics'),
    ('yale-psyc-110', 'spring-2007', 'Spring 2007', 2007, 'Paul Bloom', 20, 'psychology'),
    ('yale-econ-252', 'spring-2011', 'Spring 2011', 2011, 'Robert J. Shiller', 23, 'economics'),
    ('yale-phys-200', 'fall-2006', 'Fall 2006', 2006, 'Ramamurti Shankar', 24, 'physics'),
    ('stanford-cs229', 'legacy-edition', 'Edition date not listed', null, 'Andrew Ng', 20, 'computer-science'),
    ('mit-14-310x', 'spring-2023', 'Spring 2023', 2023, 'Esther Duflo · Sara Ellison', 23, 'economics'),
    ('mit-6-s897', 'spring-2019', 'Spring 2019', 2019, 'Peter Szolovits · David Sontag', 25, 'computer-science'),
    ('mit-8-701', 'fall-2020', 'Fall 2020', 2020, 'Markus Klute', 67, 'physics'),
    ('oxford-general-philosophy', 'michaelmas-2018', 'Michaelmas 2018', 2018, 'Peter Millican', 8, 'philosophy')
)
insert into public.course_editions
  (course_id, slug, edition_label, year, academic_level, instructor_summary,
   completeness_status, lecture_count, official_course_url, recommended,
   last_verified_at, status)
select
  c.id, cs.edition_slug, cs.edition_label, cs.edition_year,
  lo.official_stage, cs.instructors, lo.completeness_status, cs.lecture_count,
  lo.canonical_authority_url, true, lo.last_verified_at, 'published'
from course_seed cs
join public.learning_objects lo on lo.slug = cs.slug
join public.courses c on c.id = lo.id
on conflict (course_id, slug) do update set
  edition_label = excluded.edition_label,
  year = excluded.year,
  instructor_summary = excluded.instructor_summary,
  completeness_status = excluded.completeness_status,
  lecture_count = excluded.lecture_count,
  official_course_url = excluded.official_course_url,
  last_verified_at = excluded.last_verified_at,
  status = excluded.status;

insert into public.learning_object_subjects (learning_object_id, subject_id, is_primary)
select lo.id, s.id, true
from public.learning_objects lo
join (values
  ('mit-8-01sc', 'physics'),
  ('mit-6-006', 'computer-science'),
  ('mit-18-06', 'mathematics'),
  ('yale-psyc-110', 'psychology'),
  ('yale-econ-252', 'economics'),
  ('yale-phys-200', 'physics'),
  ('stanford-cs229', 'computer-science'),
  ('mit-14-310x', 'economics'),
  ('mit-6-s897', 'computer-science'),
  ('mit-8-701', 'physics'),
  ('oxford-general-philosophy', 'philosophy')
) as mapping(object_slug, subject_slug) on mapping.object_slug = lo.slug
join public.subjects s on s.slug = mapping.subject_slug
on conflict (learning_object_id, subject_id) do update set is_primary = true;

insert into public.course_revisions
  (course_edition_id, revision_number, status, change_type, change_summary,
   published_at, structure_hash)
select ce.id, 1, 'published', 'initial', 'Initial verified presentation fixture',
       '2026-07-31T00:00:00Z'::timestamptz, 'fixture:' || lo.slug || ':v1'
from public.course_editions ce
join public.learning_objects lo on lo.id = ce.course_id
on conflict (course_edition_id, revision_number) do update set
  change_summary = excluded.change_summary,
  structure_hash = excluded.structure_hash;

update public.course_editions ce
set published_revision_id = cr.id
from public.course_revisions cr
where cr.course_edition_id = ce.id
  and cr.revision_number = 1
  and ce.published_revision_id is distinct from cr.id;

with lecture_seed(course_slug, lecture_slug, lecture_number, source_label, title) as (
  values
    ('mit-8-01sc', 'week-1', 1, 'Week 1', 'Kinematics'),
    ('mit-8-01sc', 'week-2', 2, 'Week 2', 'Newton''s Laws'),
    ('mit-8-01sc', 'week-3', 3, 'Week 3', 'Circular Motion'),
    ('mit-8-01sc', 'week-4', 4, 'Week 4', 'Momentum'),
    ('mit-8-01sc', 'week-5', 5, 'Week 5', 'Work and Energy'),
    ('mit-8-01sc', 'week-6', 6, 'Week 6', 'Rotational Motion'),
    ('mit-6-006', 'lecture-1', 1, 'Lecture 1', 'Algorithmic Thinking, Peak Finding'),
    ('mit-6-006', 'lecture-2', 2, 'Lecture 2', 'Models of Computation, Document Distance'),
    ('mit-6-006', 'lecture-3', 3, 'Lecture 3', 'Insertion Sort, Merge Sort'),
    ('mit-6-006', 'lecture-4', 4, 'Lecture 4', 'Heaps and Heap Sort'),
    ('mit-6-006', 'lecture-5', 5, 'Lecture 5', 'Binary Search Trees, BST Sort'),
    ('mit-6-006', 'lecture-6', 6, 'Lecture 6', 'AVL Trees, AVL Sort'),
    ('mit-18-06', 'lecture-1', 1, 'Lecture 1', 'The Geometry of Linear Equations'),
    ('mit-18-06', 'lecture-2', 2, 'Lecture 2', 'Elimination with Matrices'),
    ('mit-18-06', 'lecture-3', 3, 'Lecture 3', 'Multiplication and Inverse Matrices'),
    ('mit-18-06', 'lecture-4', 4, 'Lecture 4', 'Factorization into A = LU'),
    ('mit-18-06', 'lecture-5', 5, 'Lecture 5', 'Transposes, Permutations, Spaces Rⁿ'),
    ('mit-18-06', 'lecture-6', 6, 'Lecture 6', 'Column Space and Nullspace'),
    ('yale-psyc-110', 'lecture-1', 1, 'Lecture 1', 'Introduction'),
    ('yale-psyc-110', 'lecture-2', 2, 'Lecture 2', 'Foundations: This Is Your Brain'),
    ('yale-psyc-110', 'lecture-3', 3, 'Lecture 3', 'Foundations: Freud'),
    ('yale-psyc-110', 'lecture-4', 4, 'Lecture 4', 'Foundations: Skinner'),
    ('yale-psyc-110', 'lecture-5', 5, 'Lecture 5', 'What Is It Like to Be a Baby?'),
    ('yale-psyc-110', 'lecture-6', 6, 'Lecture 6', 'How Do We Communicate?'),
    ('yale-econ-252', 'lecture-1', 1, 'Lecture 1', 'Finance and Insurance as Powerful Forces in Our Economy'),
    ('yale-econ-252', 'lecture-2', 2, 'Lecture 2', 'Technology and the Subprime Crisis'),
    ('yale-econ-252', 'lecture-3', 3, 'Lecture 3', 'Technology and the Housing Boom'),
    ('yale-econ-252', 'lecture-4', 4, 'Lecture 4', 'Portfolio Diversification'),
    ('yale-econ-252', 'lecture-5', 5, 'Lecture 5', 'Insurance and Risk Management'),
    ('yale-econ-252', 'lecture-6', 6, 'Lecture 6', 'Efficient Markets and Excess Volatility'),
    ('yale-phys-200', 'lecture-1', 1, 'Lecture 1', 'Course Introduction and Newtonian Mechanics'),
    ('yale-phys-200', 'lecture-2', 2, 'Lecture 2', 'Motion at Constant Acceleration'),
    ('yale-phys-200', 'lecture-3', 3, 'Lecture 3', 'Newton''s Laws of Motion'),
    ('yale-phys-200', 'lecture-4', 4, 'Lecture 4', 'Drag Forces and Circular Motion'),
    ('yale-phys-200', 'lecture-5', 5, 'Lecture 5', 'Work-Energy Theorem and Conservation of Energy'),
    ('yale-phys-200', 'lecture-6', 6, 'Lecture 6', 'Conservation of Energy in Higher Dimensions'),
    ('stanford-cs229', 'lecture-1', 1, 'Lecture 1', 'Introduction and Course Overview'),
    ('stanford-cs229', 'lecture-2', 2, 'Lecture 2', 'Linear Regression and Gradient Descent'),
    ('stanford-cs229', 'lecture-3', 3, 'Lecture 3', 'Locally Weighted and Logistic Regression'),
    ('stanford-cs229', 'lecture-4', 4, 'Lecture 4', 'Perceptron and Exponential Family'),
    ('stanford-cs229', 'lecture-5', 5, 'Lecture 5', 'Generative Learning Algorithms'),
    ('stanford-cs229', 'lecture-6', 6, 'Lecture 6', 'Support Vector Machines'),
    ('mit-14-310x', 'lecture-1', 1, 'Lecture 1', 'Introduction to 14.310x Data Analysis for Social Scientists'),
    ('mit-14-310x', 'lecture-2', 2, 'Lecture 2', 'Fundamentals of Probability'),
    ('mit-14-310x', 'lecture-3', 3, 'Lecture 3', 'Random Variables, Distributions, and Joint Distributions'),
    ('mit-14-310x', 'lecture-4', 4, 'Lecture 4', 'Gathering and Collecting Data'),
    ('mit-14-310x', 'lecture-5', 5, 'Lecture 5', 'Summarizing and Describing Data'),
    ('mit-14-310x', 'lecture-6', 6, 'Lecture 6', 'Joint, Marginal, and Conditional Distributions'),
    ('mit-6-s897', 'lecture-1', 1, 'Lecture 1', 'What Makes Healthcare Unique?'),
    ('mit-6-s897', 'lecture-2', 2, 'Lecture 2', 'Overview of Clinical Care'),
    ('mit-6-s897', 'lecture-3', 3, 'Lecture 3', 'Deep Dive Into Clinical Data'),
    ('mit-6-s897', 'lecture-4', 4, 'Lecture 4', 'Risk Stratification, Part 1'),
    ('mit-6-s897', 'lecture-5', 5, 'Lecture 5', 'Risk Stratification, Part 2'),
    ('mit-6-s897', 'lecture-6', 6, 'Lecture 6', 'Physiological Time-Series'),
    ('mit-8-701', 'lecture-0-5', 1, 'Lecture 0.5', 'Early History and People in Nuclear and Particle Physics'),
    ('mit-8-701', 'lecture-0-6', 2, 'Lecture 0.6', 'Particles'),
    ('mit-8-701', 'lecture-1-1', 3, 'Lecture 1.1', 'Quantum Field and Matter'),
    ('mit-8-701', 'lecture-1-2', 4, 'Lecture 1.2', 'Feynman Diagram'),
    ('mit-8-701', 'lecture-1-4', 5, 'Lecture 1.4', 'Decays'),
    ('mit-8-701', 'lecture-2-1', 6, 'Lecture 2.1', 'Symmetries and Noether''s Theorem'),
    ('oxford-general-philosophy', 'lecture-1', 1, 'Lecture 1', 'Induction and Probability'),
    ('oxford-general-philosophy', 'lecture-2', 2, 'Lecture 2', 'Scepticism and Knowledge'),
    ('oxford-general-philosophy', 'lecture-3', 3, 'Lecture 3', 'Perception and the External World'),
    ('oxford-general-philosophy', 'lecture-4', 4, 'Lecture 4', 'Mind and Body'),
    ('oxford-general-philosophy', 'lecture-5', 5, 'Lecture 5', 'Personal Identity'),
    ('oxford-general-philosophy', 'lecture-6', 6, 'Lecture 6', 'Free Will')
)
insert into public.lectures
  (course_edition_id, slug, lecture_number, source_label, title, section_label,
   source_url, availability_status, status)
select
  ce.id, ls.lecture_slug, ls.lecture_number, ls.source_label, ls.title,
  'verified representative sequence', lo.canonical_authority_url,
  'official_source', 'published'
from lecture_seed ls
join public.learning_objects lo on lo.slug = ls.course_slug
join public.course_editions ce on ce.course_id = lo.id
on conflict (course_edition_id, slug) do update set
  lecture_number = excluded.lecture_number,
  source_label = excluded.source_label,
  title = excluded.title,
  section_label = excluded.section_label,
  source_url = excluded.source_url,
  availability_status = excluded.availability_status,
  status = excluded.status;

insert into public.revision_lectures
  (course_revision_id, lecture_id, position, required)
select cr.id, l.id, l.lecture_number, true
from public.course_revisions cr
join public.course_editions ce on ce.id = cr.course_edition_id
join public.lectures l on l.course_edition_id = ce.id
where cr.revision_number = 1
  and cr.status = 'published'
on conflict (course_revision_id, lecture_id) do update set
  position = excluded.position,
  required = excluded.required;

insert into public.catalog_resources
  (learning_object_id, course_edition_id, lecture_id, resource_type, title,
   official_url, sort_order, status)
select lo.id, ce.id, null, fixture.resource_type, fixture.title,
       fixture.official_url, fixture.sort_order, 'published'
from (values
  ('lecture_notes', '강의 노트', 'https://ocw.mit.edu/courses/6-006-introduction-to-algorithms-fall-2011/pages/lecture-notes/', 10),
  ('readings', '읽기 자료', 'https://ocw.mit.edu/courses/6-006-introduction-to-algorithms-fall-2011/pages/readings/', 20),
  ('assignments', '과제와 풀이', 'https://ocw.mit.edu/courses/6-006-introduction-to-algorithms-fall-2011/pages/assignments/', 30),
  ('exams', '시험과 해설', 'https://ocw.mit.edu/courses/6-006-introduction-to-algorithms-fall-2011/pages/exams/', 40)
) as fixture(resource_type, title, official_url, sort_order)
join public.learning_objects lo on lo.slug = 'mit-6-006'
join public.course_editions ce on ce.course_id = lo.id
where not exists (
  select 1
  from public.catalog_resources existing
  where existing.learning_object_id = lo.id
    and existing.course_edition_id = ce.id
    and existing.lecture_id is null
    and existing.official_url = fixture.official_url
);

-- Course-level resources reviewed against each university's official course
-- page. The browser still opens the original provider URL; Openbound stores
-- only the discovery metadata required to present a useful study workspace.
insert into public.catalog_resources
  (learning_object_id, course_edition_id, lecture_id, resource_type, title,
   official_url, sort_order, status)
select lo.id, ce.id, null, fixture.resource_type, fixture.title,
       fixture.official_url, fixture.sort_order, 'published'
from (values
  ('mit-8-01sc', 'online_textbook', '온라인 교재', 'https://ocw.mit.edu/courses/8-01sc-classical-mechanics-fall-2016/pages/online-textbook/', 10),
  ('mit-8-01sc', 'readings', '주차별 읽기 자료', 'https://ocw.mit.edu/courses/8-01sc-classical-mechanics-fall-2016/pages/readings/', 20),
  ('mit-8-01sc', 'assignments', '문제 세트와 풀이', 'https://ocw.mit.edu/courses/8-01sc-classical-mechanics-fall-2016/pages/assignments/', 30),
  ('yale-psyc-110', 'exams', '중간시험', 'https://oyc.yale.edu/psychology/psyc-110/exam-1', 10),
  ('yale-psyc-110', 'exams', '기말시험', 'https://oyc.yale.edu/psychology/psyc-110/exam-2', 20),
  ('oxford-general-philosophy', 'lecture_notes', '강의 핸드아웃', 'https://podcasts.ox.ac.uk/general-philosophy-2018-handouts', 10),
  ('oxford-general-philosophy', 'slides', '강의 슬라이드', 'https://podcasts.ox.ac.uk/general-philosophy-2018-slides', 20),
  ('mit-18-06', 'readings', '읽기 자료', 'https://ocw.mit.edu/courses/18-06-linear-algebra-spring-2010/pages/readings/', 10),
  ('mit-18-06', 'assignments', '문제 세트와 풀이', 'https://ocw.mit.edu/courses/18-06-linear-algebra-spring-2010/pages/assignments/', 20),
  ('mit-18-06', 'exams', '시험과 해설', 'https://ocw.mit.edu/courses/18-06-linear-algebra-spring-2010/pages/exams/', 30),
  ('mit-18-06', 'study_materials', '학습 보조 자료', 'https://ocw.mit.edu/courses/18-06-linear-algebra-spring-2010/pages/study-materials/', 40),
  ('yale-econ-252', 'exams', '중간시험 1', 'https://oyc.yale.edu/economics/econ-252-11/exam-1', 10),
  ('yale-econ-252', 'exams', '중간시험 2', 'https://oyc.yale.edu/economics/econ-252-11/exam-2', 20),
  ('yale-econ-252', 'exams', '기말시험', 'https://oyc.yale.edu/economics/econ-252-11/exam-3', 30),
  ('stanford-cs229', 'lecture_notes', '강의 노트 1 · 지도학습', 'https://see.stanford.edu/materials/aimlcs229/cs229-notes1.pdf', 10),
  ('stanford-cs229', 'assignments', '문제 세트 1', 'https://see.stanford.edu/materials/aimlcs229/problemset1.pdf', 20),
  ('mit-14-310x', 'lecture_videos', '전체 강의 영상', 'https://ocw.mit.edu/courses/14-310x-data-analysis-for-social-scientists-spring-2023/video_galleries/lecture-videos/', 10),
  ('mit-14-310x', 'course_materials', '주차별 강의 노트와 문제', 'https://ocw.mit.edu/courses/14-310x-data-analysis-for-social-scientists-spring-2023/pages/week-1/', 20),
  ('mit-14-310x', 'review', '종합 복습 문제', 'https://ocw.mit.edu/courses/14-310x-data-analysis-for-social-scientists-spring-2023/pages/comprehensive-review/', 30),
  ('mit-6-s897', 'lecture_videos', '전체 강의 영상', 'https://ocw.mit.edu/courses/6-s897-machine-learning-for-healthcare-spring-2019/resources/lecture-videos/', 10),
  ('mit-6-s897', 'lecture_notes', '강의 노트', 'https://ocw.mit.edu/courses/6-s897-machine-learning-for-healthcare-spring-2019/pages/lecture-notes/', 20),
  ('mit-6-s897', 'readings', '필수·선택 읽기 자료', 'https://ocw.mit.edu/courses/6-s897-machine-learning-for-healthcare-spring-2019/pages/readings/', 30),
  ('mit-6-s897', 'projects', '프로젝트 안내', 'https://ocw.mit.edu/courses/6-s897-machine-learning-for-healthcare-spring-2019/pages/projects/', 40),
  ('mit-8-701', 'lecture_videos', '전체 강의 영상', 'https://ocw.mit.edu/courses/8-701-introduction-to-nuclear-and-particle-physics-fall-2020/resources/lecture-videos/', 10),
  ('mit-8-701', 'slides', '장별 강의 슬라이드', 'https://ocw.mit.edu/courses/8-701-introduction-to-nuclear-and-particle-physics-fall-2020/pages/lecture-slides/', 20),
  ('mit-8-701', 'assignments', '문제 세트와 풀이', 'https://ocw.mit.edu/courses/8-701-introduction-to-nuclear-and-particle-physics-fall-2020/pages/assignments/', 30),
  ('yale-phys-200', 'exams', '중간시험', 'https://oyc.yale.edu/physics/phys-200/exam-1', 10),
  ('yale-phys-200', 'exams', '기말시험', 'https://oyc.yale.edu/physics/phys-200/exam-2', 20)
) as fixture(course_slug, resource_type, title, official_url, sort_order)
join public.learning_objects lo on lo.slug = fixture.course_slug
join public.course_editions ce on ce.course_id = lo.id
where not exists (
  select 1
  from public.catalog_resources existing
  where existing.learning_object_id = lo.id
    and existing.course_edition_id = ce.id
    and existing.lecture_id is null
    and existing.official_url = fixture.official_url
);

insert into public.spotlight_items
  (learning_object_id, eyebrow, headline, short_description, feature_reason, sort_order, status)
select lo.id, fixture.eyebrow, fixture.headline, fixture.short_description,
       'editorially_selected_official_course', fixture.sort_order, 'active'
from (values
  ('mit-8-01sc', '기초를 단단하게 만드는 공개강의', 'Classical Mechanics', '힘과 운동의 원리를 시연, 문제 풀이, 강의 노트와 함께 차근차근 이해합니다.', 10),
  ('mit-6-006', '논리적으로 생각하는 법', 'Introduction to Algorithms', '자료구조부터 그래프 알고리즘까지, 컴퓨터과학의 핵심 사고법을 체계적으로 익힙니다.', 20),
  ('yale-psyc-110', '인간을 이해하는 첫 강의', 'Introduction to Psychology', '지각, 기억, 감정, 사회적 행동을 연결하며 현대 심리학의 큰 지도를 그립니다.', 30),
  ('oxford-general-philosophy', '오래된 질문을 새롭게 보는 법', 'General Philosophy', '지식, 마음, 자유의지에 관한 핵심 논점을 명료한 강의 시리즈로 살펴봅니다.', 40)
) as fixture(slug, eyebrow, headline, short_description, sort_order)
join public.learning_objects lo on lo.slug = fixture.slug
where not exists (
  select 1 from public.spotlight_items si
  where si.learning_object_id = lo.id and si.status = 'active'
);
