const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL?.replace(/\/$/, "");
const publishableKey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
const expectPendingApplied = process.argv.includes("--expect-pending-applied");

if (!supabaseUrl || !publishableKey) {
  console.error(
    "FAIL Supabase public runtime configuration is unavailable; no remote request was made.",
  );
  process.exit(1);
}

const catalogTables = [
  "universities",
  "subjects",
  "official_sources",
  "learning_objects",
  "courses",
  "learning_object_subjects",
  "course_editions",
  "course_revisions",
  "lectures",
  "revision_lectures",
  "learning_object_detail_blocks",
  "learning_object_people",
  "catalog_resources",
  "spotlight_items",
  "catalog_change_events",
];

const catalogSelects = new Map([
  ["universities", "id,short_name,official_name,status"],
  ["subjects", "id,name,status"],
  ["official_sources", "id,university_id,display_name,source_state"],
  [
    "learning_objects",
    "id,university_id,official_source_id,slug,canonical_title,summary,catalog_format,normalized_level,official_stage,completeness_status,canonical_authority_url,artwork_path,thumbnail_kind,thumbnail_url,thumbnail_source_id,thumbnail_provider,thumbnail_attribution,thumbnail_width,thumbnail_height,thumbnail_fetched_at,thumbnail_refresh_due_at,source_published_at,catalog_published_at,last_verified_at,status",
  ],
  ["courses", "id,university_id,canonical_course_key,status"],
  [
    "learning_object_subjects",
    "learning_object_id,subject_id,is_primary",
  ],
  [
    "course_editions",
    "id,course_id,published_revision_id,edition_label,lecture_count,recommended,year,status",
  ],
  ["course_revisions", "id,course_edition_id,status,structure_hash"],
  [
    "lectures",
    "id,course_edition_id,slug,source_label,title,duration_seconds,source_url,availability_status,status",
  ],
  [
    "revision_lectures",
    "course_revision_id,lecture_id,position,required",
  ],
  [
    "learning_object_detail_blocks",
    "id,learning_object_id,course_edition_id,status",
  ],
  [
    "learning_object_people",
    "id,learning_object_id,course_edition_id,role",
  ],
  [
    "catalog_resources",
    "id,learning_object_id,course_edition_id,lecture_id,resource_type,title,official_url,sort_order,status",
  ],
  [
    "spotlight_items",
    "id,learning_object_id,eyebrow,headline,short_description,sort_order,starts_at,ends_at,status",
  ],
  [
    "catalog_change_events",
    "id,learning_object_id,course_edition_id,lecture_id,event_type,title,summary,learner_impact,occurred_at,source_published_at,verified_at,status",
  ],
]);

// These are deployment baselines, not immutable catalog totals. The catalog is
// expected to grow as reviewed university channels publish new courses.
const graduateCatalogMinimumCounts = new Map([
  ["universities", 4],
  ["subjects", 6],
  ["official_sources", 5],
  ["learning_objects", 11],
  ["courses", 11],
  ["learning_object_subjects", 11],
  ["course_editions", 11],
  ["course_revisions", 11],
  ["lectures", 66],
  ["revision_lectures", 66],
  ["learning_object_detail_blocks", 0],
  ["learning_object_people", 0],
  ["catalog_resources", 14],
  ["spotlight_items", 4],
  ["catalog_change_events", 11],
]);

const graduateCatalogTargets = [
  {
    objectSlug: "mit-14-310x",
    editionSlug: "spring-2023",
    lectures: [
      "lecture-1",
      "lecture-2",
      "lecture-3",
      "lecture-4",
      "lecture-5",
      "lecture-6",
    ],
    resources: [
      "https://ocw.mit.edu/courses/14-310x-data-analysis-for-social-scientists-spring-2023/video_galleries/lecture-videos/",
      "https://ocw.mit.edu/courses/14-310x-data-analysis-for-social-scientists-spring-2023/pages/week-1/",
      "https://ocw.mit.edu/courses/14-310x-data-analysis-for-social-scientists-spring-2023/pages/comprehensive-review/",
    ],
  },
  {
    objectSlug: "mit-6-s897",
    editionSlug: "spring-2019",
    lectures: [
      "lecture-1",
      "lecture-2",
      "lecture-3",
      "lecture-4",
      "lecture-5",
      "lecture-6",
    ],
    resources: [
      "https://ocw.mit.edu/courses/6-s897-machine-learning-for-healthcare-spring-2019/resources/lecture-videos/",
      "https://ocw.mit.edu/courses/6-s897-machine-learning-for-healthcare-spring-2019/pages/lecture-notes/",
      "https://ocw.mit.edu/courses/6-s897-machine-learning-for-healthcare-spring-2019/pages/readings/",
      "https://ocw.mit.edu/courses/6-s897-machine-learning-for-healthcare-spring-2019/pages/projects/",
    ],
  },
  {
    objectSlug: "mit-8-701",
    editionSlug: "fall-2020",
    lectures: [
      "lecture-0-5",
      "lecture-0-6",
      "lecture-1-1",
      "lecture-1-2",
      "lecture-1-4",
      "lecture-2-1",
    ],
    resources: [
      "https://ocw.mit.edu/courses/8-701-introduction-to-nuclear-and-particle-physics-fall-2020/resources/lecture-videos/",
      "https://ocw.mit.edu/courses/8-701-introduction-to-nuclear-and-particle-physics-fall-2020/pages/lecture-slides/",
      "https://ocw.mit.edu/courses/8-701-introduction-to-nuclear-and-particle-physics-fall-2020/pages/assignments/",
    ],
  },
];

const learnerTables = [
  "profiles",
  "saved_learning_objects",
  "course_enrollments",
  "lecture_progress",
  "notes",
  "bookmarks",
];

const publicationBoundaries = [
  ["universities", "status", "published"],
  ["subjects", "status", "published"],
  ["official_sources", "source_state", "approved"],
  ["learning_objects", "status", "published"],
  ["courses", "status", "published"],
  ["course_editions", "status", "published"],
  ["course_revisions", "status", "published"],
  ["lectures", "status", "published"],
  ["learning_object_detail_blocks", "status", "published"],
  ["catalog_resources", "status", "published"],
  ["spotlight_items", "status", "active"],
  ["catalog_change_events", "status", "published"],
];

const baseHeaders = { apikey: publishableKey };
if (!publishableKey.startsWith("sb_publishable_")) {
  baseHeaders.Authorization = `Bearer ${publishableKey}`;
}

function parseTotal(contentRange) {
  const total = contentRange?.match(/\/(\d+)$/)?.[1];
  return total === undefined ? null : Number(total);
}

async function requestTable(
  table,
  { query = "select=*&limit=1", schema = "public", count = false } = {},
) {
  const response = await fetch(
    `${supabaseUrl}/rest/v1/${encodeURIComponent(table)}?${query}`,
    {
      method: "GET",
      headers: {
        ...baseHeaders,
        Accept: "application/json",
        "Accept-Profile": schema,
        ...(count ? { Prefer: "count=exact" } : {}),
      },
      signal: AbortSignal.timeout(12_000),
    },
  );
  const body = await response.text();
  return {
    status: response.status,
    ok: response.ok,
    total: parseTotal(response.headers.get("content-range")),
    isEmptyArray: body.trim() === "[]",
  };
}

async function requestJson(path, headers = {}) {
  const response = await fetch(`${supabaseUrl}${path}`, {
    method: "GET",
    headers: { ...baseHeaders, Accept: "application/json", ...headers },
    signal: AbortSignal.timeout(12_000),
  });
  const body = await response.text();
  let json = null;
  try {
    json = body ? JSON.parse(body) : null;
  } catch {
    // The probe records the status without printing the remote response body.
  }
  return { status: response.status, ok: response.ok, json };
}

async function requestHead(path, query) {
  const response = await fetch(
    `${supabaseUrl}/rest/v1/${path}?${new URLSearchParams(query)}`,
    {
      method: "HEAD",
      headers: { ...baseHeaders, Accept: "application/json" },
      signal: AbortSignal.timeout(12_000),
    },
  );
  return { status: response.status, ok: response.ok };
}

const results = [];

try {
  const response = await requestJson("/auth/v1/health");
  results.push({
    name: "Supabase Auth reports a healthy read-only endpoint",
    ok: response.ok,
    status: response.status,
  });
} catch (error) {
  results.push({
    name: "Supabase Auth reports a healthy read-only endpoint",
    ok: false,
    status: "network_error",
    detail: error instanceof Error ? error.name : "unknown_error",
  });
}

try {
  const response = await requestJson("/auth/v1/settings");
  results.push({
    name: "email authentication is enabled for the magic-link journey",
    ok: response.ok && response.json?.external?.email === true,
    status: response.status,
  });
} catch (error) {
  results.push({
    name: "email authentication is enabled for the magic-link journey",
    ok: false,
    status: "network_error",
    detail: error instanceof Error ? error.name : "unknown_error",
  });
}

try {
  const response = await requestJson("/rest/v1/");
  results.push({
    name: "publishable keys cannot download the Data API OpenAPI schema",
    ok: response.status === 401 || response.status === 403,
    status: response.status,
  });
} catch (error) {
  results.push({
    name: "publishable keys cannot download the Data API OpenAPI schema",
    ok: false,
    status: "network_error",
    detail: error instanceof Error ? error.name : "unknown_error",
  });
}

if (expectPendingApplied) {
  try {
    const requiredGraduateSlugs = graduateCatalogTargets.map(
      (target) => target.objectSlug,
    );
    const query = new URLSearchParams({
      select: "id,slug",
      slug: `in.(${requiredGraduateSlugs.join(",")})`,
      limit: String(requiredGraduateSlugs.length),
    }).toString();
    const response = await requestJson(`/rest/v1/learning_objects?${query}`, {
      "Accept-Profile": "public",
    });
    const objectRows = Array.isArray(response.json) ? response.json : [];
    const objectBySlug = new Map(objectRows.map((row) => [row?.slug, row]));
    results.push({
      name: "the deployed catalog includes all three reviewed MIT graduate courses",
      ok:
        response.ok &&
        objectRows.length === graduateCatalogTargets.length &&
        requiredGraduateSlugs.every((slug) => objectBySlug.get(slug)?.id),
      status: response.status,
    });

    const objectIds = graduateCatalogTargets
      .map((target) => objectBySlug.get(target.objectSlug)?.id)
      .filter(Boolean);
    const editionsQuery = new URLSearchParams({
      select: "id,course_id,slug,published_revision_id,status",
      course_id: `in.(${objectIds.join(",") || "-1"})`,
      limit: "100",
    }).toString();
    const editionsResponse = await requestJson(
      `/rest/v1/course_editions?${editionsQuery}`,
      { "Accept-Profile": "public" },
    );
    const editionRows = Array.isArray(editionsResponse.json)
      ? editionsResponse.json
      : [];
    const editionByTarget = new Map(
      editionRows.map((row) => [`${row?.course_id}:${row?.slug}`, row]),
    );
    const targetEditions = graduateCatalogTargets.map((target) =>
      editionByTarget.get(
        `${objectBySlug.get(target.objectSlug)?.id}:${target.editionSlug}`,
      ),
    );

    const publishedRevisionIds = targetEditions
      .map((edition) => edition?.published_revision_id)
      .filter(Boolean);
    const revisionsQuery = new URLSearchParams({
      select: "id,course_edition_id,revision_number,status",
      id: `in.(${publishedRevisionIds.join(",") || "-1"})`,
      limit: String(graduateCatalogTargets.length),
    }).toString();
    const revisionsResponse = await requestJson(
      `/rest/v1/course_revisions?${revisionsQuery}`,
      { "Accept-Profile": "public" },
    );
    const revisionRows = Array.isArray(revisionsResponse.json)
      ? revisionsResponse.json
      : [];
    const revisionById = new Map(revisionRows.map((row) => [row?.id, row]));
    const editionsAreCurrent = targetEditions.every((edition) => {
      const revision = revisionById.get(edition?.published_revision_id);
      return (
        edition?.status === "published" &&
        revision?.course_edition_id === edition?.id &&
        revision?.revision_number === 1 &&
        revision?.status === "published"
      );
    });
    results.push({
      name: "the three MIT editions expose their reviewed current revision",
      ok:
        editionsResponse.ok &&
        revisionsResponse.ok &&
        targetEditions.every(Boolean) &&
        revisionRows.length === graduateCatalogTargets.length &&
        editionsAreCurrent,
      status:
        editionsResponse.ok && revisionsResponse.ok
          ? revisionsResponse.status
          : `${editionsResponse.status}/${revisionsResponse.status}`,
    });

    const editionIds = targetEditions
      .map((edition) => edition?.id)
      .filter(Boolean);
    const lecturesQuery = new URLSearchParams({
      select: "id,course_edition_id,slug,status",
      course_edition_id: `in.(${editionIds.join(",") || "-1"})`,
      limit: "100",
    }).toString();
    const lecturesResponse = await requestJson(
      `/rest/v1/lectures?${lecturesQuery}`,
      { "Accept-Profile": "public" },
    );
    const lectureRows = Array.isArray(lecturesResponse.json)
      ? lecturesResponse.json
      : [];
    const lectureByTarget = new Map(
      lectureRows.map((row) => [`${row?.course_edition_id}:${row?.slug}`, row]),
    );
    const expectedLectureBindings = graduateCatalogTargets.flatMap(
      (target, targetIndex) => {
        const edition = targetEditions[targetIndex];
        const revision = revisionById.get(edition?.published_revision_id);
        return target.lectures.map((lectureSlug, lectureIndex) => ({
          revisionId: revision?.id,
          lecture: lectureByTarget.get(`${edition?.id}:${lectureSlug}`),
          position: lectureIndex + 1,
        }));
      },
    );
    const revisionIds = [
      ...new Set(
        expectedLectureBindings
          .map((binding) => binding.revisionId)
          .filter(Boolean),
      ),
    ];
    const bindingsQuery = new URLSearchParams({
      select: "course_revision_id,lecture_id,position,required",
      course_revision_id: `in.(${revisionIds.join(",") || "-1"})`,
      limit: "100",
    }).toString();
    const bindingsResponse = await requestJson(
      `/rest/v1/revision_lectures?${bindingsQuery}`,
      { "Accept-Profile": "public" },
    );
    const bindingRows = Array.isArray(bindingsResponse.json)
      ? bindingsResponse.json
      : [];
    const bindingByTarget = new Map(
      bindingRows.map((row) => [
        `${row?.course_revision_id}:${row?.lecture_id}`,
        row,
      ]),
    );
    const bindingsAreExact = expectedLectureBindings.every((expected) => {
      const binding = bindingByTarget.get(
        `${expected.revisionId}:${expected.lecture?.id}`,
      );
      return (
        expected.lecture?.status === "published" &&
        binding?.position === expected.position &&
        binding?.required === true
      );
    });
    results.push({
      name: "all 18 reviewed MIT lectures are visible in their exact revision order",
      ok:
        lecturesResponse.ok &&
        bindingsResponse.ok &&
        expectedLectureBindings.length === 18 &&
        bindingRows.length === 18 &&
        bindingsAreExact,
      status:
        lecturesResponse.ok && bindingsResponse.ok
          ? bindingsResponse.status
          : `${lecturesResponse.status}/${bindingsResponse.status}`,
    });

    const resourcesQuery = new URLSearchParams({
      select:
        "learning_object_id,course_edition_id,lecture_id,official_url,status",
      learning_object_id: `in.(${objectIds.join(",") || "-1"})`,
      limit: "100",
    }).toString();
    const resourcesResponse = await requestJson(
      `/rest/v1/catalog_resources?${resourcesQuery}`,
      { "Accept-Profile": "public" },
    );
    const resourceRows = Array.isArray(resourcesResponse.json)
      ? resourcesResponse.json
      : [];
    const resourceByTarget = new Map(
      resourceRows.map((row) => [
        `${row?.learning_object_id}:${row?.course_edition_id}:${row?.official_url}`,
        row,
      ]),
    );
    const expectedResources = graduateCatalogTargets.flatMap(
      (target, targetIndex) => {
        const object = objectBySlug.get(target.objectSlug);
        const edition = targetEditions[targetIndex];
        return target.resources.map((officialUrl) => ({
          key: `${object?.id}:${edition?.id}:${officialUrl}`,
        }));
      },
    );
    results.push({
      name: "all 10 reviewed MIT course resources are publicly visible",
      ok:
        resourcesResponse.ok &&
        expectedResources.length === 10 &&
        expectedResources.every(({ key }) => {
          const resource = resourceByTarget.get(key);
          return (
            resource?.lecture_id === null && resource?.status === "published"
          );
        }),
      status: resourcesResponse.status,
    });
  } catch (error) {
    results.push({
      name: "the reviewed MIT publication chain can be checked safely",
      ok: false,
      status: "network_error",
      detail: error instanceof Error ? error.name : "unknown_error",
    });
  }
}

for (const table of catalogTables) {
  try {
    const response = await requestTable(table, {
      query: new URLSearchParams({
        select: catalogSelects.get(table),
        limit: "1",
      }).toString(),
      count: true,
    });
    results.push({
      name: `anon can read the published catalog surface: ${table}`,
      ok:
        response.ok &&
        (!expectPendingApplied ||
          (Number.isInteger(response.total) &&
            response.total >= graduateCatalogMinimumCounts.get(table))),
      status: response.status,
      total: response.total,
      expectedMinimum: expectPendingApplied
        ? graduateCatalogMinimumCounts.get(table)
        : undefined,
    });
  } catch (error) {
    results.push({
      name: `anon can read the published catalog surface: ${table}`,
      ok: false,
      status: "network_error",
      detail: error instanceof Error ? error.name : "unknown_error",
    });
  }
}

for (const table of learnerTables) {
  try {
    const response = await requestTable(table, { query: "select=*&limit=1" });
    results.push({
      name: `anon has no table grant for learner data: ${table}`,
      ok: response.status === 401 || response.status === 403,
      status: response.status,
    });
  } catch (error) {
    results.push({
      name: `anon has no table grant for learner data: ${table}`,
      ok: false,
      status: "network_error",
      detail: error instanceof Error ? error.name : "unknown_error",
    });
  }
}

for (const [table, column, publicValue] of publicationBoundaries) {
  try {
    const query = new URLSearchParams({
      select: "*",
      [column]: `neq.${publicValue}`,
      limit: "1",
    }).toString();
    const response = await requestTable(table, { query });
    results.push({
      name: `anon cannot observe non-public rows: ${table}.${column}`,
      ok: response.ok && response.isEmptyArray,
      status: response.status,
    });
  } catch (error) {
    results.push({
      name: `anon cannot observe non-public rows: ${table}.${column}`,
      ok: false,
      status: "network_error",
      detail: error instanceof Error ? error.name : "unknown_error",
    });
  }
}

for (const table of [
  "account_export_requests",
  "account_deletion_requests",
  "source_sync_runs",
  "source_candidates",
  "source_collection_snapshots",
  "source_collection_memberships",
  "source_connectors",
  "source_candidate_publications",
  "catalog_reviewers",
]) {
  try {
    const response = await requestTable(table, {
      query: "select=*&limit=1",
      schema: "private",
    });
    results.push({
      name: `private schema is not exposed through the Data API: ${table}`,
      ok: !response.ok,
      status: response.status,
    });
  } catch (error) {
    results.push({
      name: `private schema is not exposed through the Data API: ${table}`,
      ok: false,
      status: "network_error",
      detail: error instanceof Error ? error.name : "unknown_error",
    });
  }
}

for (const [rpc, query] of [
  [
    "record_course_activity",
    {
      requested_user_id: "00000000-0000-0000-0000-000000000000",
      requested_course_edition_id: "0",
      requested_course_revision_id: "0",
      requested_learning_object_id: "0",
      requested_lecture_id: "0",
    },
  ],
  [
    "set_lecture_completion",
    {
      requested_user_id: "00000000-0000-0000-0000-000000000000",
      requested_course_edition_id: "0",
      requested_course_revision_id: "0",
      requested_learning_object_id: "0",
      requested_lecture_id: "0",
      requested_source_item_id: "read-only-probe",
      requested_completed: "false",
    },
  ],
  ["persist_source_collection_inventory", { request_payload: "{}" }],
  ["publish_reviewed_catalog_change", { request_payload: "{}" }],
]) {
  try {
    const response = await requestHead(`rpc/${rpc}`, query);
    results.push({
      name: expectPendingApplied
        ? `mutation RPC exists but rejects anon: ${rpc}`
        : `anon cannot call mutation RPC: ${rpc}`,
      // A missing function is also returned as a failed request. Requiring an
      // authorization status prevents an undeployed RPC (HTTP 404) from being
      // misreported as a healthy anonymous boundary.
      ok: expectPendingApplied
        ? response.status === 401 || response.status === 403
        : !response.ok,
      status: response.status,
    });
  } catch (error) {
    results.push({
      name: `mutation RPC exists but rejects anon: ${rpc}`,
      ok: false,
      status: "network_error",
      detail: error instanceof Error ? error.name : "unknown_error",
    });
  }
}

try {
  // HEAD can omit evaluation of a STABLE scalar result. GET must exercise the
  // actual read function and its execution privileges; it cannot mutate data.
  const response = await requestJson("/rest/v1/rpc/read_admin_operational_overview?actor_id=00000000-0000-4000-8000-000000000000");
  results.push({ name: "operational read RPC exists but rejects anon", ok: response.status === 401 || response.status === 403, status: response.status });
} catch (error) {
  results.push({ name: "operational read RPC exists but rejects anon", ok: false, status: "network_error", detail: error instanceof Error ? error.name : "unknown_error" });
}

for (const result of results) {
  const count = result.total === null || result.total === undefined
    ? ""
    : `, rows visible=${result.total}`;
  const detail = result.detail ? `, ${result.detail}` : "";
  const expected = result.expectedMinimum === undefined
    ? ""
    : `, minimum=${result.expectedMinimum}`;
  console.log(
    `${result.ok ? "PASS" : "FAIL"} ${result.name} (HTTP ${result.status}${count}${expected}${detail})`,
  );
}

const failed = results.filter((result) => !result.ok);
if (failed.length) {
  console.error(`FAIL ${failed.length}/${results.length} read-only runtime probes`);
  process.exit(1);
}

console.log(`PASS ${results.length}/${results.length} read-only runtime probes`);
