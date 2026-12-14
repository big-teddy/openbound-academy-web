import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { hashSourcePayload } from "./source-sync/reconcile-source-items.mjs";

const migrationsDirectoryUrl = new URL(
  "../supabase/migrations/",
  import.meta.url,
);
const supabaseConfigUrl = new URL("../supabase/config.toml", import.meta.url);
const databaseTestUrl = new URL(
  "../supabase/tests/database/product_schema.test.sql",
  import.meta.url,
);

const migrationUrl = new URL(
  "../supabase/migrations/20260806153548_product_schema_baseline.sql",
  import.meta.url,
);
const seedUrl = new URL("../supabase/seed.sql", import.meta.url);
const themeMigrationUrl = new URL(
  "../supabase/migrations/20260810060604_add_profile_theme_preference.sql",
  import.meta.url,
);
const sourceObservationMigrationUrl = new URL(
  "../supabase/migrations/20260810162938_youtube_source_observations.sql",
  import.meta.url,
);
const sourceSnapshotMigrationUrl = new URL(
  "../supabase/migrations/20260810164411_atomic_source_collection_snapshots.sql",
  import.meta.url,
);
const privateAccountRlsMigrationUrl = new URL(
  "../supabase/migrations/20260810182855_harden_private_account_request_rls.sql",
  import.meta.url,
);
const sourceForeignKeyIndexMigrationUrl = new URL(
  "../supabase/migrations/20260810183244_index_source_sync_foreign_keys.sql",
  import.meta.url,
);
const sourceConnectorMigrationUrl = new URL(
  "../supabase/migrations/20260810183707_source_connectors_and_persistence_rpc.sql",
  import.meta.url,
);
const sourceConnectorIndexMigrationUrl = new URL(
  "../supabase/migrations/20260810184234_index_source_connector_foreign_keys.sql",
  import.meta.url,
);
const learnerProgressRpcMigrationUrl = new URL(
  "../supabase/migrations/20260813122429_atomic_learner_progress_rpc.sql",
  import.meta.url,
);
const graduateCatalogMigrationUrl = new URL(
  "../supabase/migrations/20260822082121_add_verified_mit_graduate_courses.sql",
  import.meta.url,
);
const catalogPublicationRlsMigrationUrl = new URL(
  "../supabase/migrations/20260822140500_harden_public_catalog_publication_rls.sql",
  import.meta.url,
);
const learnerRpcAncestryMigrationUrl = new URL(
  "../supabase/migrations/20260822150000_align_learner_rpc_publication_ancestry.sql",
  import.meta.url,
);
const reviewedCatalogChangeMigrationUrl = new URL(
  "../supabase/migrations/20260827190627_publish_reviewed_catalog_changes.sql",
  import.meta.url,
);
const catalogReviewerAuthorizationMigrationUrl = new URL(
  "../supabase/migrations/20260828090000_authorize_catalog_reviewers.sql",
  import.meta.url,
);
const sourceCandidateTargetAuthorityMigrationUrl = new URL(
  "../supabase/migrations/20260828103000_enforce_source_candidate_target_authority.sql",
  import.meta.url,
);
const academicEventWaveMigrationUrl = new URL(
  "../supabase/migrations/20260827202554_add_verified_academic_event_wave_three.sql",
  import.meta.url,
);
const accountLifecycleMigrationUrl = new URL(
  "../supabase/migrations/20260901151702_harden_account_lifecycle_requests.sql",
  import.meta.url,
);

const [
  migration,
  themeMigration,
  sourceObservationMigration,
  sourceSnapshotMigration,
  privateAccountRlsMigration,
  sourceForeignKeyIndexMigration,
  sourceConnectorMigration,
  sourceConnectorIndexMigration,
  learnerProgressRpcMigration,
  graduateCatalogMigration,
  catalogPublicationRlsMigration,
  learnerRpcAncestryMigration,
  reviewedCatalogChangeMigration,
  catalogReviewerAuthorizationMigration,
  sourceCandidateTargetAuthorityMigration,
  academicEventWaveMigration,
  accountLifecycleMigration,
  databaseTest,
  supabaseConfig,
  seed,
] = await Promise.all([
  readFile(migrationUrl, "utf8"),
  readFile(themeMigrationUrl, "utf8"),
  readFile(sourceObservationMigrationUrl, "utf8"),
  readFile(sourceSnapshotMigrationUrl, "utf8"),
  readFile(privateAccountRlsMigrationUrl, "utf8"),
  readFile(sourceForeignKeyIndexMigrationUrl, "utf8"),
  readFile(sourceConnectorMigrationUrl, "utf8"),
  readFile(sourceConnectorIndexMigrationUrl, "utf8"),
  readFile(learnerProgressRpcMigrationUrl, "utf8"),
  readFile(graduateCatalogMigrationUrl, "utf8"),
  readFile(catalogPublicationRlsMigrationUrl, "utf8"),
  readFile(learnerRpcAncestryMigrationUrl, "utf8"),
  readFile(reviewedCatalogChangeMigrationUrl, "utf8"),
  readFile(catalogReviewerAuthorizationMigrationUrl, "utf8"),
  readFile(sourceCandidateTargetAuthorityMigrationUrl, "utf8"),
  readFile(academicEventWaveMigrationUrl, "utf8"),
  readFile(accountLifecycleMigrationUrl, "utf8"),
  readFile(databaseTestUrl, "utf8"),
  readFile(supabaseConfigUrl, "utf8"),
  readFile(seedUrl, "utf8"),
]);

const migrationFileNames = (await readdir(migrationsDirectoryUrl))
  .filter((fileName) => fileName.endsWith(".sql"))
  .sort();
const migrationFiles = await Promise.all(
  migrationFileNames.map(async (fileName) => ({
    fileName: `supabase/migrations/${fileName}`,
    sql: await readFile(new URL(fileName, migrationsDirectoryUrl), "utf8"),
  })),
);
const approvalTest = await readFile(new URL("./catalog_approval_source.test.sql", databaseTestUrl), "utf8");
const approvalReadiness = await readFile(new URL("./check-admin-approval-readiness.sql", import.meta.url), "utf8");
const allSqlFiles = [
  ...migrationFiles,
  { fileName: "supabase/seed.sql", sql: seed },
  { fileName: "supabase/tests/database/product_schema.test.sql", sql: databaseTest },
  { fileName: "supabase/tests/database/catalog_approval_source.test.sql", sql: approvalTest },
  { fileName: "scripts/check-admin-approval-readiness.sql", sql: approvalReadiness },
];

const pgTapAssertionNames = [
  "has_schema",
  "has_table",
  "col_is_pk",
  "has_column",
  "col_is_fk",
  "is",
  "policies_are",
  "has_index",
  "has_trigger",
  "results_eq",
  "throws_ok",
];
const pgTapAssertionCount = pgTapAssertionNames.reduce(
  (count, assertionName) =>
    count +
    (databaseTest.match(
      new RegExp(`select\\s+${assertionName}\\s*\\(`, "g"),
    )?.length ?? 0),
  0,
);
const pgTapPlan = Number(databaseTest.match(/select\s+plan\((\d+)\)/)?.[1]);
const sourceReviewFixtureMatch = databaseTest.match(/values \(\$json\$([^]*?)\$json\$::jsonb\);/);
const sourceReviewFixtureCandidate = sourceReviewFixtureMatch
  ? JSON.parse(sourceReviewFixtureMatch[1]).candidates?.[0]
  : null;

/**
 * The local test environment does not always have a PostgreSQL server. This
 * lexer is intentionally not presented as a database parser; it catches the
 * high-impact truncation/copy errors that substring assertions cannot see:
 * unterminated SQL/identifier/dollar strings, nested comments, unbalanced
 * parentheses and a missing final statement delimiter.
 */
function findSqlLexicalErrors(sql) {
  const errors = [];
  const parentheses = [];
  let state = "normal";
  let blockCommentDepth = 0;
  let dollarTag = "";
  let index = 0;
  let lastSignificantCharacter = "";

  while (index < sql.length) {
    const character = sql[index];
    const nextCharacter = sql[index + 1];

    if (state === "line-comment") {
      if (character === "\n") state = "normal";
      index += 1;
      continue;
    }

    if (state === "block-comment") {
      if (character === "/" && nextCharacter === "*") {
        blockCommentDepth += 1;
        index += 2;
      } else if (character === "*" && nextCharacter === "/") {
        blockCommentDepth -= 1;
        index += 2;
        if (blockCommentDepth === 0) state = "normal";
      } else {
        index += 1;
      }
      continue;
    }

    if (state === "single-quote") {
      if (character === "'" && nextCharacter === "'") {
        index += 2;
      } else if (character === "\\" && nextCharacter !== undefined) {
        index += 2;
      } else if (character === "'") {
        state = "normal";
        index += 1;
      } else {
        index += 1;
      }
      continue;
    }

    if (state === "double-quote") {
      if (character === '"' && nextCharacter === '"') {
        index += 2;
      } else if (character === '"') {
        state = "normal";
        index += 1;
      } else {
        index += 1;
      }
      continue;
    }

    if (state === "dollar-quote") {
      if (sql.startsWith(dollarTag, index)) {
        state = "normal";
        index += dollarTag.length;
      } else {
        index += 1;
      }
      continue;
    }

    if (character === "-" && nextCharacter === "-") {
      state = "line-comment";
      index += 2;
      continue;
    }
    if (character === "/" && nextCharacter === "*") {
      state = "block-comment";
      blockCommentDepth = 1;
      index += 2;
      continue;
    }
    if (character === "'") {
      state = "single-quote";
      lastSignificantCharacter = character;
      index += 1;
      continue;
    }
    if (character === '"') {
      state = "double-quote";
      lastSignificantCharacter = character;
      index += 1;
      continue;
    }
    if (character === "$") {
      const tag = sql
        .slice(index)
        .match(/^\$(?:[A-Za-z_][A-Za-z0-9_]*)?\$/)?.[0];
      if (tag) {
        state = "dollar-quote";
        dollarTag = tag;
        lastSignificantCharacter = "$";
        index += tag.length;
        continue;
      }
    }
    if (character === "(") parentheses.push(index);
    if (character === ")") {
      if (parentheses.length === 0) {
        errors.push(`unexpected closing parenthesis at byte ${index}`);
      } else {
        parentheses.pop();
      }
    }
    if (!/\s/.test(character)) lastSignificantCharacter = character;
    index += 1;
  }

  if (state !== "normal" && state !== "line-comment") {
    errors.push(`unterminated ${state}`);
  }
  if (parentheses.length) {
    errors.push(`${parentheses.length} unclosed parenthesis token(s)`);
  }
  if (lastSignificantCharacter !== ";") {
    errors.push("last SQL statement is not terminated by a semicolon");
  }
  return errors;
}

const sqlLexicalErrors = allSqlFiles.flatMap(({ fileName, sql }) =>
  findSqlLexicalErrors(sql).map((error) => `${fileName}: ${error}`),
);
const allMigrationSql = migrationFiles.map(({ sql }) => sql).join("\n");
const migrationExposureErrors = migrationFiles
  .flatMap(({ fileName, sql }) => {
    const errors = [];
    const createdPublicTables = [
      ...sql.matchAll(/create table public\.([a-z_]+)/g),
    ].map(([, table]) => table);
    const hasSchemaWideTableReset = sql.includes(
      "revoke all on all tables in schema public from anon, authenticated;",
    );
    for (const table of createdPublicTables) {
      if (
        !hasSchemaWideTableReset &&
        !new RegExp(
          `revoke all on table public\\.${table} from (?:public, )?anon, authenticated(?:, service_role)?;`,
        ).test(sql)
      ) {
        errors.push(`${fileName}: public.${table} has no explicit browser revoke`);
      }
    }

    const createdPublicFunctions = [
      ...sql.matchAll(/create(?: or replace)? function public\.([a-z_]+)/g),
    ].map(([, functionName]) => functionName);
    for (const functionName of createdPublicFunctions) {
      if (
        !new RegExp(
          `revoke (?:all|execute) on function public\\.${functionName}\\(`,
        ).test(sql)
      ) {
        errors.push(
          `${fileName}: public.${functionName} has no explicit execute revoke`,
        );
      }
    }
    return errors;
  });
const definedPublicTables = new Set(
  [...allMigrationSql.matchAll(/create table public\.([a-z_]+)/g)].map(
    ([, table]) => table,
  ),
);
const definedPublicFunctions = new Set(
  [
    ...allMigrationSql.matchAll(
      /create(?: or replace)? function public\.([a-z_]+)/g,
    ),
  ].map(([, functionName]) => functionName),
);
const sqlLexicalGuardSelfTest =
  findSqlLexicalErrors(
    "/* outer /* nested */ done */ do $body$ begin perform '(safe)'; end; $body$;",
  ).length === 0 &&
  [
    "select (1;",
    "select 'unterminated;",
    "do $$ begin null; end;",
    "select 1",
    "/* unterminated",
    "select 1);",
  ].every((invalidSql) => findSqlLexicalErrors(invalidSql).length > 0);

function extractSqlObject(sql, marker) {
  const start = sql.indexOf(marker);
  if (start === -1) return "";
  const functionEnd = sql.indexOf("\n$$;", start);
  const policyEnd = sql.indexOf("\n);", start);
  const ends = [functionEnd === -1 ? Infinity : functionEnd + 4,
    policyEnd === -1 ? Infinity : policyEnd + 3];
  const end = Math.min(...ends);
  return end === Infinity ? "" : sql.slice(start, end);
}

function extractGrantedColumns(sql, privilege, table) {
  const match = sql.match(
    new RegExp(
      `grant ${privilege} \\(([\\s\\S]*?)\\) on table public\\.${table} to authenticated;`,
    ),
  );
  return new Set(
    (match?.[1] ?? "")
      .split(",")
      .map((column) => column.trim())
      .filter(Boolean),
  );
}

function setsEqual(left, right) {
  return left.size === right.size && [...left].every((value) => right.has(value));
}

function extractGrantedTables(sql, privilege, roles) {
  const matches = sql.matchAll(
    new RegExp(
      `grant ${privilege} on table([^;]*?)to ${roles.replaceAll(",", "\\,")};`,
      "g",
    ),
  );
  return new Set(
    [...matches].flatMap((match) =>
      [...match[1].matchAll(/public\.([a-z_]+)/g)].map(([, table]) => table),
    ),
  );
}

const recordActivityFunction = extractSqlObject(
  learnerProgressRpcMigration,
  "create or replace function public.record_course_activity",
);
const setCompletionFunction = extractSqlObject(
  learnerProgressRpcMigration,
  "create or replace function public.set_lecture_completion",
);
const syncVersionFunction = extractSqlObject(
  learnerProgressRpcMigration,
  "create or replace function private.enforce_lecture_progress_sync_version",
);
const lectureProgressInsertColumns = extractGrantedColumns(
  learnerProgressRpcMigration,
  "insert",
  "lecture_progress",
);
const lectureProgressUpdateColumns = extractGrantedColumns(
  learnerProgressRpcMigration,
  "update",
  "lecture_progress",
);
const catalogPublicationHelpers = [
  "catalog_object_is_published",
  "catalog_edition_is_published",
  "catalog_revision_is_published",
  "catalog_lecture_is_published",
  "catalog_revision_lecture_is_published",
  "catalog_scope_is_published",
];

const publicTables = [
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
  "catalog_change_events",
  "spotlight_items",
  "catalog_presentations",
  "profiles",
  "saved_learning_objects",
  "course_enrollments",
  "lecture_progress",
  "notes",
  "bookmarks",
];

const publicCatalogTables = publicTables.slice(0, 16);
const anonSelectTables = extractGrantedTables(
  allMigrationSql,
  "select",
  "anon, authenticated",
);

const learnerTables = [
  "profiles",
  "saved_learning_objects",
  "course_enrollments",
  "lecture_progress",
  "notes",
  "bookmarks",
];

// A static warning for stale operator instructions, not a substitute for the
// isolated PostgreSQL run. Derive both reviewed versions from the actual SQL.
const previousWorkflow = "supabase/migrations/20261027112809_admin_catalog_metadata_workflow.sql";
const protectedWorkflow = "supabase/migrations/20261213061100_bind_catalog_approval_to_review_source.sql";
function workflowSignaturesMatch() {
  const definitions = new Map();
  const pins = Array.from(approvalReadiness.matchAll(
    /\('((?:private|public)\.[a-z_]+)\([^']*\)', '[a-z]+', (?:true|false), '[a-z]', (?:true|false),\s*(null|'[0-9a-f]{64}'),\s*'([0-9a-f]{64})'\)/g,
  ));
  if (pins.length !== 8 || new Set(pins.map((pin) => pin[1])).size !== pins.length) return false;
  let prior;
  for (const { fileName, sql } of migrationFiles) {
    if (fileName < previousWorkflow) continue;
    if (fileName === protectedWorkflow) prior = new Map(definitions);
    for (const [, name, body] of sql.matchAll(
      /^create (?:or replace )?function ((?:private|public)\.[a-z_]+)\([^)]*\)[^;]*?as \$\$([\s\S]*?)\$\$;/gim,
    )) {
      definitions.set(name, createHash("sha256").update(body).digest("hex"));
    }
  }
  return prior && pins.every(([, name, oldPin, newPin]) =>
    prior.get(name) === (oldPin === "null" ? undefined : oldPin.slice(1, -1)) &&
    definitions.get(name) === newPin);
}

const assertions = [
  {
    name: "all reviewed SQL files pass the SQL lexical integrity guard",
    ok: sqlLexicalErrors.length === 0,
    details: sqlLexicalErrors,
  },
  {
    name: "inventory regressions cover retries, stale snapshots, missing items and approval reuse",
    ok: ["source_observation_ambiguous", "source_observation_stale", "source_snapshot_mismatch",
      "source_inventory_mismatch", "catalog_change_review_observation_changed",
      "exactly one active snapshot"].every((marker) => databaseTest.includes(marker)),
  },
  {
    name: "database pgTAP plan matches its asserted contracts",
    ok: pgTapPlan === pgTapAssertionCount && pgTapPlan === 104,
  },
  {
    name: "approval pgTAP suite is self-contained, counted and rolled back",
    ok: /^begin;$/m.test(approvalTest) &&
      /select \* from finish\(\);\s+rollback;\s*$/.test(approvalTest) &&
      !/^commit\b/im.test(approvalTest) &&
      Number(approvalTest.match(/^select plan\((\d+)\);$/m)?.[1]) === 28 &&
      approvalTest.match(/^select (?:ok|matches|is|throws_ok|lives_ok)\(/gm)?.length === 28,
  },
  {
    name: "approval preflight fingerprints match both reviewed SQL generations",
    ok: workflowSignaturesMatch(),
  },
  {
    name: "SQL lexical guard rejects representative truncation errors",
    ok: sqlLexicalGuardSelfTest,
  },
  {
    name: "every Data API table enables and forces RLS",
    ok: publicTables.every(
      (table) =>
        allMigrationSql.includes(`alter table public.${table} enable row level security;`) &&
        allMigrationSql.includes(`alter table public.${table} force row level security;`),
    ),
  },
  {
    name: "Data API exposure is reset and the anonymous surface is explicitly granted",
    ok:
      migration.includes(
        "revoke all on all tables in schema public from anon, authenticated;",
      ) &&
      migration.includes(
        "revoke all on all sequences in schema public from anon, authenticated;",
      ) &&
      setsEqual(anonSelectTables, new Set(publicCatalogTables)) &&
      setsEqual(definedPublicTables, new Set(publicTables)) &&
      supabaseConfig.includes('schemas = ["public", "graphql_public"]') &&
      !supabaseConfig.match(/^schemas\s*=.*private/m),
  },
  {
    name: "postgres defaults and every new public object fail closed",
    ok:
      migrationExposureErrors.length === 0 &&
      allMigrationSql.includes(
        "alter default privileges for role postgres in schema public\n  revoke all on tables\n  from public, anon, authenticated, service_role;",
      ) &&
      allMigrationSql.includes(
        "alter default privileges for role postgres in schema public\n  revoke all on sequences\n  from public, anon, authenticated, service_role;",
      ) &&
      allMigrationSql.includes(
        "alter default privileges for role postgres in schema public\n  revoke all on functions\n  from public, anon, authenticated, service_role;",
      ) &&
      allMigrationSql.includes(
        "alter default privileges for role postgres in schema public\n  revoke all on types\n  from public, anon, authenticated, service_role;",
      ) &&
      allMigrationSql.includes(
        "alter default privileges for role postgres in schema private\n  revoke all on tables\n  from public, anon, authenticated, service_role;",
      ) &&
      allMigrationSql.includes(
        "alter default privileges for role postgres in schema private\n  revoke all on sequences\n  from public, anon, authenticated, service_role;",
      ) &&
      allMigrationSql.includes(
        "alter default privileges for role postgres in schema private\n  revoke all on functions\n  from public, anon, authenticated, service_role;",
      ) &&
      allMigrationSql.includes(
        "alter default privileges for role postgres in schema private\n  revoke all on types\n  from public, anon, authenticated, service_role;",
      ),
    details: migrationExposureErrors,
  },
  {
    name: "every public RPC has an explicit non-default execution boundary",
    ok:
      setsEqual(
        definedPublicFunctions,
        new Set([
          "persist_source_collection_inventory",
          "publish_reviewed_catalog_change",
          "read_admin_catalog_metadata",
          "command_admin_catalog_metadata",
          "read_admin_operational_overview",
          "record_course_activity",
          "set_lecture_completion",
          "create_learning_note",
          "advance_account_deletion",
          "begin_account_deletion",
          "begin_account_export",
          "finish_account_deletion",
          "finish_account_export",
        ]),
      ) &&
      allMigrationSql.includes("revoke all on function public.create_learning_note(uuid,uuid,bigint,bigint,bigint,bigint,text,text,integer) from public, anon;") &&
      allMigrationSql.includes("grant execute on function public.create_learning_note(uuid,uuid,bigint,bigint,bigint,bigint,text,text,integer) to authenticated;") &&
      allMigrationSql.includes("revoke all on function public.read_admin_operational_overview(uuid) from public, anon, authenticated, service_role;") &&
      allMigrationSql.includes("grant execute on function public.read_admin_operational_overview(uuid) to service_role;") &&
      allMigrationSql.includes("grant execute on function public.read_admin_operational_overview(uuid) to authenticated;") &&
      allMigrationSql.includes("requested_actor is distinct from auth.uid()") &&
      sourceConnectorMigration.includes(
        "revoke execute on function public.persist_source_collection_inventory(jsonb)\n  from public, anon, authenticated;",
      ) &&
      sourceConnectorMigration.includes(
        "grant execute on function public.persist_source_collection_inventory(jsonb)\n  to service_role;",
      ) &&
      reviewedCatalogChangeMigration.includes(
        "revoke all on function public.publish_reviewed_catalog_change(jsonb)\nfrom public, anon, authenticated, service_role;",
      ) &&
      reviewedCatalogChangeMigration.includes(
        "grant execute on function public.publish_reviewed_catalog_change(jsonb)\nto service_role;",
      ) &&
      learnerProgressRpcMigration.includes(
        "revoke all on function public.record_course_activity(uuid, bigint, bigint, bigint, bigint)\nfrom public, anon;",
      ) &&
      learnerProgressRpcMigration.includes(
        "revoke all on function public.set_lecture_completion(uuid, bigint, bigint, bigint, bigint, text, boolean, bigint)\nfrom public, anon;",
      ) &&
      [
        "begin_account_export(uuid, uuid)",
        "finish_account_export(uuid, boolean, text)",
        "begin_account_deletion(uuid, uuid, timestamptz, text)",
        "advance_account_deletion(uuid, text)",
        "finish_account_deletion(uuid, boolean, text)",
      ].every(
        (signature) =>
          accountLifecycleMigration.includes(
            `revoke all on function public.${signature}\nfrom public, anon, authenticated;`,
          ) &&
          accountLifecycleMigration.includes(
            `grant execute on function public.${signature} to service_role;`,
          ),
      ),
  },
  {
    name: "every learner table has an owner policy",
    ok: learnerTables.every((table) =>
      migration.includes(`create policy ${table === "profiles" ? "profiles_owner" : `${table}_owner`}`),
    ),
  },
  {
    name: "RLS policies cache auth.uid calls",
    ok:
      migration.includes("(select auth.uid())") &&
      !/(?<!select )auth\.uid\(\)/.test(migration),
  },
  {
    name: "profile lifecycle field has no client update grant",
    ok:
      migration.includes("grant update (\n  display_name") &&
      !/grant update \([\s\S]*?account_status[\s\S]*?\) on public\.profiles/.test(
        migration,
      ),
  },
  {
    name: "theme preference is constrained and granted by column",
    ok:
      themeMigration.includes("check (theme_preference in ('light', 'dark'))") &&
      themeMigration.includes(
        "grant update (theme_preference) on public.profiles to authenticated;",
      ) &&
      !themeMigration.includes("grant update on public.profiles"),
  },
  {
    name: "private account tables have no browser grants",
    ok:
      migration.includes(
        "revoke all on table private.account_export_requests from public, anon, authenticated;",
      ) &&
      migration.includes(
        "revoke all on table private.account_deletion_requests from public, anon, authenticated;",
      ),
  },
  {
    name: "private account queues enable and force RLS without client policies",
    ok:
      ["account_export_requests", "account_deletion_requests"].every(
        (table) =>
          privateAccountRlsMigration.includes(
            `alter table private.${table} enable row level security;`,
          ) &&
          privateAccountRlsMigration.includes(
            `alter table private.${table} force row level security;`,
          ) &&
          privateAccountRlsMigration.includes(
            `revoke all on table private.${table} from public, anon, authenticated;`,
          ),
      ) && !privateAccountRlsMigration.includes("create policy"),
  },
  {
    name: "security definer functions fix search path and verify identity",
    ok:
      migration.includes("security definer\nset search_path = ''") &&
      migration.includes("requested_user_id = (select auth.uid())"),
  },
  {
    name: "source activation defaults fail closed",
    ok:
      migration.includes("ingestion_enabled boolean not null default false") &&
      migration.includes("auto_publish boolean not null default false") &&
      seed.includes("ingestion_enabled = false") &&
      seed.includes("auto_publish = false"),
  },
  {
    name: "first seed creates courses from the learning objects returned by this statement",
    ok:
      seed.includes("returning id, slug, university_id") &&
      seed.includes("join inserted_objects lo on lo.slug = cs.slug") &&
      !seed.includes("thumbnail_url = excluded.thumbnail_url"),
  },
  {
    name: "seed excludes out-of-scope products",
    ok: !/CS50|OpenLearn|edX/i.test(seed),
  },
  {
    name: "seed contains all eleven approved presentation fixtures",
    ok: [
      "mit-8-01sc",
      "mit-6-006",
      "mit-18-06",
      "yale-psyc-110",
      "yale-econ-252",
      "yale-phys-200",
      "stanford-cs229",
      "mit-14-310x",
      "mit-6-s897",
      "mit-8-701",
      "oxford-general-philosophy",
    ].every((slug) => seed.includes(`'${slug}'`)),
  },
  {
    name: "seed preserves reviewed official study resources for every course",
    ok: [
      "8-01sc-classical-mechanics-fall-2016/pages/assignments/",
      "6-006-introduction-to-algorithms-fall-2011/pages/exams/",
      "yale.edu/psychology/psyc-110/exam-1",
      "podcasts.ox.ac.uk/general-philosophy-2018-handouts",
      "18-06-linear-algebra-spring-2010/pages/study-materials/",
      "yale.edu/economics/econ-252-11/exam-3",
      "see.stanford.edu/materials/aimlcs229/cs229-notes1.pdf",
      "14-310x-data-analysis-for-social-scientists-spring-2023/video_galleries/lecture-videos/",
      "6-s897-machine-learning-for-healthcare-spring-2019/pages/lecture-notes/",
      "8-701-introduction-to-nuclear-and-particle-physics-fall-2020/pages/assignments/",
      "yale.edu/physics/phys-200/exam-2",
    ].every((resourceUrl) => seed.includes(resourceUrl)),
  },
  {
    name: "existing environments receive the verified graduate catalog idempotently",
    ok:
      ["mit-14-310x", "mit-6-s897", "mit-8-701"].every((slug) =>
        graduateCatalogMigration.includes(`'${slug}'`),
      ) &&
      graduateCatalogMigration.includes(
        "approved MIT OpenCourseWare source is required",
      ) &&
      graduateCatalogMigration.includes("on conflict (slug) do update set") &&
      graduateCatalogMigration.includes(
        "on conflict (course_id, slug) do update set",
      ) &&
      graduateCatalogMigration.includes(
        "on conflict (course_edition_id, revision_number) do update set",
      ) &&
      graduateCatalogMigration.includes(
        "on conflict (course_edition_id, slug) do update set",
      ) &&
      graduateCatalogMigration.includes(
        "on conflict (course_revision_id, lecture_id) do update set",
      ) &&
      graduateCatalogMigration.includes("where not exists (") &&
      graduateCatalogMigration.includes(
        "'2026-09-21T00:00:00Z'::timestamptz",
      ) &&
      graduateCatalogMigration.includes("returning id, slug, university_id") &&
      graduateCatalogMigration.includes(
        "join upserted_objects object on object.slug = seed.slug",
      ) &&
      graduateCatalogMigration.match(
        /and edition\.slug = target\.edition_slug/g,
      )?.length >= 5 &&
      graduateCatalogMigration.includes(
        "where public.course_revisions.status = 'draft'",
      ) &&
      graduateCatalogMigration.includes(
        "existing graduate-course publication will not be rewound to revision 1",
      ) &&
      graduateCatalogMigration.includes(
        "existing learner data is attached to a different graduate-course revision",
      ) &&
      graduateCatalogMigration.includes(
        "update public.learning_object_subjects binding\nset is_primary = false",
      ) &&
      graduateCatalogMigration.indexOf(
        "update public.learning_object_subjects binding",
      ) < graduateCatalogMigration.indexOf(
        "insert into public.learning_object_subjects",
      ) &&
      graduateCatalogMigration.includes(
        "graduate course must have exactly one verified primary subject",
      ) &&
      graduateCatalogMigration.includes(
        "select count(*)\n      from public.learning_object_subjects binding",
      ) &&
      graduateCatalogMigration.includes(
        "graduate-course publication chain is incomplete",
      ) &&
      graduateCatalogMigration.includes(
        "graduate-course revision must contain exactly six verified bindings",
      ) &&
      graduateCatalogMigration.includes(
        "graduate-course verified binding postcondition failed",
      ) &&
      graduateCatalogMigration.includes(
        "graduate-course verified resource postcondition failed",
      ),
  },
  {
    name: "anonymous catalog children require a current published parent chain",
    ok:
      catalogPublicationHelpers.every((name) => {
        const block = extractSqlObject(
          catalogPublicationRlsMigration,
          `create or replace function private.${name}`,
        );
        return block.includes("returns boolean") &&
          block.includes("stable") &&
          block.includes("security definer") &&
          block.includes("set search_path = ''");
      }) &&
      catalogPublicationHelpers.every((name) =>
        catalogPublicationRlsMigration.includes(
          `revoke all on function private.${name}`,
        ) && catalogPublicationRlsMigration.includes(
          `grant execute on function private.${name}`,
        )
      ) &&
      [
        ["learning_objects_published_read", "catalog_object_is_published"],
        ["courses_published_read", "catalog_object_is_published"],
        ["course_editions_published_read", "catalog_edition_is_published"],
        ["course_revisions_published_read", "catalog_revision_is_published"],
        ["lectures_published_read", "catalog_lecture_is_published"],
        ["revision_lectures_published_read", "catalog_revision_lecture_is_published"],
        ["detail_blocks_published_read", "catalog_scope_is_published"],
        ["learning_object_people_published_read", "catalog_scope_is_published"],
        ["catalog_resources_published_read", "catalog_scope_is_published"],
        ["spotlight_active_read", "catalog_object_is_published"],
      ].every(([policy, helper]) => {
        const block = extractSqlObject(
          catalogPublicationRlsMigration,
          `create policy ${policy}`,
        );
        return block.includes(`private.${helper}`) &&
          block.includes("for select to anon, authenticated");
      }) &&
      catalogPublicationRlsMigration.includes(
        "edition.published_revision_id = revision.id",
      ) &&
      catalogPublicationRlsMigration.includes(
        "binding.course_revision_id = revision.id",
      ) &&
      catalogPublicationRlsMigration.includes(
        "source.university_id = university.id",
      ),
  },
  {
    name: "YouTube thumbnails retain source metadata and expire within 30 days",
    ok:
      sourceObservationMigration.includes("thumbnail_kind <> 'youtube_original'") &&
      sourceObservationMigration.includes("thumbnail_provider = 'youtube'") &&
      sourceObservationMigration.includes(
        "thumbnail_refresh_due_at <= thumbnail_fetched_at + interval '30 days'",
      ) &&
      [
        "i4u7SZjoAs4",
        "HtSuA80QTyo",
        "J7DzL2_Na80",
        "P3FKHH2RzjI",
        "WQui_3Hpmmc",
        "KOKnWaLiL8w",
        "UzxYlbK2c7E",
        "YzdxbWqtiYg",
        "vof7x8r_ZUA",
        "B53W30-GJ10",
      ].every((videoId) =>
        seed.includes(
          `'${videoId}', 'https://i.ytimg.com/vi/${videoId}/hqdefault.jpg'`,
        )
      ) &&
      (seed.match(/https:\/\/i\.ytimg\.com\/vi\/[^']+\/hqdefault\.jpg/g) ?? [])
        .length === 10,
  },
  {
    name: "source observations stay private and force review before publication",
    ok:
      sourceObservationMigration.includes(
        "review_state text not null default 'pending'",
      ) &&
      sourceObservationMigration.includes(
        "alter table private.source_candidates force row level security;",
      ) &&
      sourceObservationMigration.includes(
        "revoke all on table private.source_candidates from public, anon, authenticated;",
      ) &&
      !sourceObservationMigration.includes("auto_publish"),
  },
  {
    name: "normalized provider metadata has a bounded retention deadline",
    ok:
      sourceObservationMigration.includes("normalized_payload jsonb") &&
      !sourceObservationMigration.includes("source_payload jsonb") &&
      sourceObservationMigration.includes(
        "payload_refresh_due_at <= payload_observed_at + interval '30 days'",
      ) &&
      sourceObservationMigration.includes(
        "Raw provider responses and credentials are never stored here.",
      ),
  },
  {
    name: "collection snapshots commit only through a private compare-and-swap boundary",
    ok:
      sourceSnapshotMigration.includes(
        "create or replace function private.commit_source_collection_snapshot",
      ) &&
      sourceSnapshotMigration.includes("for update;") &&
      sourceSnapshotMigration.includes("source_snapshot_stale_compare_and_swap") &&
      sourceSnapshotMigration.includes(
        "where state = 'committed';",
      ) &&
      sourceSnapshotMigration.includes(
        "revoke execute on function private.commit_source_collection_snapshot(bigint, text)",
      ) &&
      sourceSnapshotMigration.includes("to service_role;"),
  },
  {
    name: "source-sync nullable foreign keys have covering indexes",
    ok: [
      "source_candidates_last_sync_run_idx",
      "source_candidates_reviewed_by_idx",
      "source_collection_snapshots_prior_snapshot_idx",
    ].every((index) =>
      sourceForeignKeyIndexMigration.includes(`create index ${index}`),
    ),
  },
  {
    name: "reviewed source connectors bind runs to exact provider authority",
    ok:
      sourceConnectorMigration.includes(
        "create table private.source_connectors",
      ) &&
      sourceConnectorMigration.includes(
        "add column source_connector_id bigint not null;",
      ) &&
      sourceConnectorMigration.includes(
        "source_sync_runs_connector_source_fkey",
      ) &&
      sourceConnectorMigration.includes(
        "monitoring_enabled boolean not null default false",
      ) &&
      [
        "UCEBb1b_L6zDS3xTUrIALZOw",
        "UC4EY_qnSeAP1xGsh61eOoJA",
        "UCBa5G_ESCn8Yd4vw5U-gIcg",
      ].every((channelId) => sourceConnectorMigration.includes(channelId)),
  },
  {
    name: "persistence RPC is service-role-only and fail closed",
    ok:
      sourceConnectorMigration.includes(
        "create or replace function public.persist_source_collection_inventory",
      ) &&
      sourceConnectorMigration.includes("security invoker") &&
      !sourceConnectorMigration.includes("security definer") &&
      sourceConnectorMigration.includes(
        "source_persistence_fail_closed_flags_required",
      ) &&
      sourceConnectorMigration.includes(
        "revoke execute on function public.persist_source_collection_inventory(jsonb)",
      ) &&
      sourceConnectorMigration.includes("to service_role;") &&
      sourceConnectorMigration.includes("'activationChanged', false") &&
      sourceConnectorMigration.includes("'publicationChanged', false") &&
      sourceConnectorMigration.includes("'homeChanged', false"),
  },
  {
    name: "rollback fixture hashes match production canonical evidence (not DB execution)",
    ok: sourceReviewFixtureCandidate &&
      hashSourcePayload(sourceReviewFixtureCandidate) === sourceReviewFixtureCandidate.payloadHash &&
      hashSourcePayload({
        ...sourceReviewFixtureCandidate,
        officialAuthority: { ...sourceReviewFixtureCandidate.officialAuthority, url: "https://example.edu/course-b" },
      }) === "1e7d887efbba2fec7d791778537ae31745ad0e2815998db5c86dda5d2f6e650d",
  },
  {
    name: "candidate hash changes clear review metadata and reject stale publication versions (static contract)",
    ok:
      ["review_state", "reviewed_at", "reviewed_by"].every((field) =>
        new RegExp(`${field} = case\\s+when source_candidates\\.payload_hash = excluded\\.payload_hash\\s+then source_candidates\\.${field}\\s+else ${field === "review_state" ? "'pending'" : "null"}\\s+end`).test(sourceConnectorMigration)
      ) &&
      reviewedCatalogChangeMigration.includes("if candidate.payload_hash is distinct from requested_payload_hash then") &&
      reviewedCatalogChangeMigration.includes("raise exception 'catalog_change_review_candidate_version_changed'") &&
      [
        "unchanged candidate hash preserves approval and reviewer attribution",
        "authority-only changed hash clears approval and both reviewer fields",
        "authority-only invalidation still reuses identical membership snapshot",
        "old hash publication is rejected after authority-only candidate refresh",
        "existing stale snapshot CAS rejection remains enforced",
      ].every((assertion) => databaseTest.includes(assertion)) &&
      databaseTest.startsWith("begin;") && databaseTest.trimEnd().endsWith("rollback;"),
  },
  {
    name: "reviewed source changes publish through one audited fail-closed boundary",
    ok:
      reviewedCatalogChangeMigration.includes(
        "create table private.source_candidate_publications",
      ) &&
      reviewedCatalogChangeMigration.includes(
        "unique (source_candidate_id, source_payload_hash)",
      ) &&
      reviewedCatalogChangeMigration.includes(
        "reviewer_id uuid references auth.users(id) on delete set null",
      ) &&
      reviewedCatalogChangeMigration.includes(
        "alter table private.source_candidate_publications force row level security;",
      ) &&
      reviewedCatalogChangeMigration.includes(
        "create or replace function private.enforce_catalog_change_event_scope()",
      ) &&
      reviewedCatalogChangeMigration.includes(
        "create trigger catalog_change_events_scope_guard",
      ) &&
      reviewedCatalogChangeMigration.includes(
        "before insert or update on public.catalog_change_events",
      ) &&
      reviewedCatalogChangeMigration.includes(
        "revoke all on function private.enforce_catalog_change_event_scope()",
      ) &&
      reviewedCatalogChangeMigration.includes(
        "revoke all on table private.source_candidate_publications\nfrom public, anon, authenticated, service_role;",
      ) &&
      reviewedCatalogChangeMigration.includes(
        "create or replace function public.publish_reviewed_catalog_change",
      ) &&
      reviewedCatalogChangeMigration.includes("security definer") &&
      reviewedCatalogChangeMigration.includes(
        "revoke insert, update, delete on table public.catalog_change_events",
      ) &&
      reviewedCatalogChangeMigration.includes(
        "revoke usage on sequence public.catalog_change_events_id_seq",
      ) &&
      reviewedCatalogChangeMigration.includes(
        "catalog_change_review_explicit_approval_required",
      ) &&
      reviewedCatalogChangeMigration.includes(
        "catalog_change_review_candidate_version_changed",
      ) &&
      reviewedCatalogChangeMigration.includes(
        "catalog_change_review_source_authority_mismatch",
      ) &&
      reviewedCatalogChangeMigration.includes(
        "catalog_change_review_session_edition_not_current",
      ) &&
      reviewedCatalogChangeMigration.includes(
        "catalog_change_event_session_edition_not_current",
      ) &&
      reviewedCatalogChangeMigration.includes(
        "catalog_change_review_idempotency_conflict",
      ) &&
      reviewedCatalogChangeMigration.includes(
        "join public.course_revisions revision",
      ) &&
      reviewedCatalogChangeMigration.includes(
        "join public.revision_lectures binding",
      ) &&
      reviewedCatalogChangeMigration.includes(
        "review_state = 'approved'",
      ) &&
      reviewedCatalogChangeMigration.includes(
        "'createdNewEvent', false",
      ) &&
      reviewedCatalogChangeMigration.includes(
        "'createdNewEvent', true",
      ) &&
      reviewedCatalogChangeMigration.includes(
        "'catalogFeedChanged', true",
      ) &&
      reviewedCatalogChangeMigration.includes("'homeChanged', false"),
  },
  {
    name: "review publication audit foreign keys have covering indexes",
    ok: [
      "source_candidate_publications_learning_object_idx",
      "source_candidate_publications_course_edition_idx",
      "source_candidate_publications_lecture_idx",
      "source_candidate_publications_reviewer_idx",
    ].every((index) =>
      reviewedCatalogChangeMigration.includes(`create index ${index}`),
    ),
  },
  {
    name: "catalog review authority is private, explicit and fail closed",
    ok:
      catalogReviewerAuthorizationMigration.includes(
        "create table private.catalog_reviewers",
      ) &&
      catalogReviewerAuthorizationMigration.includes(
        "alter table private.catalog_reviewers force row level security;",
      ) &&
      catalogReviewerAuthorizationMigration.includes(
        "revoke all on table private.catalog_reviewers\nfrom public, anon, authenticated, service_role;",
      ) &&
      catalogReviewerAuthorizationMigration.includes(
        "create or replace function private.enforce_active_catalog_reviewer()",
      ) &&
      catalogReviewerAuthorizationMigration.includes(
        "create trigger source_candidate_publications_reviewer_guard",
      ) &&
      catalogReviewerAuthorizationMigration.includes(
        "catalog_change_review_reviewer_not_authorized",
      ) &&
      catalogReviewerAuthorizationMigration.includes(
        "catalog_change_existing_reviewer_not_authorized",
      ) &&
      reviewedCatalogChangeMigration.includes(
        "revoke all on table private.source_candidate_publications\nfrom public, anon, authenticated, service_role;",
      ) &&
      !reviewedCatalogChangeMigration.includes(
        "grant all on table private.source_candidate_publications to service_role",
      ),
  },
  {
    name: "reviewed source candidates require an exact official catalog authority match",
    ok:
      sourceCandidateTargetAuthorityMigration.includes(
        "create or replace function private.enforce_source_candidate_catalog_authority()",
      ) &&
      sourceCandidateTargetAuthorityMigration.includes(
        "candidate.normalized_payload #>> '{officialAuthority,url}'",
      ) &&
      sourceCandidateTargetAuthorityMigration.includes(
        "parent.normalized_payload #>> '{officialAuthority,url}'",
      ) &&
      sourceCandidateTargetAuthorityMigration.includes(
        "source_candidate_publications_target_authority_guard",
      ) &&
      sourceCandidateTargetAuthorityMigration.includes(
        "catalog_change_review_target_authority_mismatch",
      ) &&
      sourceCandidateTargetAuthorityMigration.includes(
        "catalog_change_existing_target_authority_mismatch",
      ),
  },
  {
    name: "academic-event wave preserves exact reviewed inventory and fail-closed sources",
    ok:
      [
        "cambridge-sfx-symposium-2025",
        "harvard-gsd-public-programs-spring-2026",
        "berkeley-cultural-analytics-workshop-week-2026",
      ].every((slug) => academicEventWaveMigration.includes(slug)) &&
      academicEventWaveMigration.includes(
        "channel-wide ingestion, monitoring and automatic publication stay disabled",
      ) &&
      academicEventWaveMigration.includes("ingestion_enabled = false") &&
      academicEventWaveMigration.includes("auto_publish = false") &&
      academicEventWaveMigration.includes("monitoring_enabled = false") &&
      academicEventWaveMigration.includes(
        "if item_count <> jsonb_array_length(collection->'items')",
      ) &&
      academicEventWaveMigration.includes(
        "raise exception 'official source authority conflict for %'",
      ) &&
      academicEventWaveMigration.includes(
        "raise exception 'YouTube connector authority conflict for %'",
      ) &&
      academicEventWaveMigration.includes(
        "raise exception 'learning object authority conflict for %'",
      ) &&
      academicEventWaveMigration.includes(
        "raise exception 'reviewed structure conflicts for %'",
      ),
  },
  {
    name: "source connector foreign keys have covering indexes",
    ok: [
      "source_connectors_official_source_idx",
      "source_sync_runs_connector_source_idx",
    ].every((index) =>
      sourceConnectorIndexMigration.includes(`create index ${index}`),
    ),
  },
  {
    name: "learner activity transitions are atomic and authenticated-only",
    ok:
      recordActivityFunction.includes("security definer") &&
      setCompletionFunction.includes("security definer") &&
      syncVersionFunction.includes("security invoker") &&
      learnerProgressRpcMigration.match(/^security definer$/gm)?.length === 2 &&
      learnerProgressRpcMigration.match(/^security invoker$/gm)?.length === 1 &&
      learnerProgressRpcMigration.match(/set search_path = ''/g)?.length === 3 &&
      recordActivityFunction.match(
        /requested_user_id is distinct from current_user_id/g,
      )?.length === 1 &&
      setCompletionFunction.match(
        /requested_user_id is distinct from current_user_id/g,
      )?.length === 1 &&
      recordActivityFunction.includes(
        "not (select private.account_is_active(current_user_id))",
      ) &&
      setCompletionFunction.includes(
        "not (select private.account_is_active(current_user_id))",
      ) &&
      learnerProgressRpcMigration.match(
        /edition\.published_revision_id = revision\.id/g,
      )?.length === 2 &&
      learnerProgressRpcMigration.match(/revision\.status = 'published'/g)?.length === 2 &&
      learnerProgressRpcMigration.match(/lecture\.status = 'published'/g)?.length === 2 &&
      learnerProgressRpcMigration.includes("message = 'invalid_completion_state'") &&
      learnerProgressRpcMigration.includes("char_length(btrim(requested_source_item_id)) = 0") &&
      learnerProgressRpcMigration.match(
        /source_item_id_at_last_progress = btrim\(requested_source_item_id\)/g,
      )?.length === 1 &&
      learnerProgressRpcMigration.includes("btrim(requested_source_item_id),") &&
      learnerProgressRpcMigration.match(/pg_catalog\.pg_advisory_xact_lock/g)?.length === 2 &&
      learnerProgressRpcMigration.includes("for update;") &&
      learnerProgressRpcMigration.includes("errcode = '40001'") &&
      learnerProgressRpcMigration.includes(
        "count(*) filter (where progress.completion_status = 'completed') = count(*)",
      ) &&
      learnerProgressRpcMigration.includes(
        "when excluded.status = 'completed'",
      ) &&
      learnerProgressRpcMigration.includes(
        "and enrollment.course_revision_id = excluded.course_revision_id",
      ) &&
      learnerProgressRpcMigration.includes("then excluded.completed_at") &&
      learnerProgressRpcMigration.includes(
        "when enrollment.course_revision_id is distinct from excluded.course_revision_id",
      ) &&
      learnerProgressRpcMigration.includes("else enrollment.status") &&
      learnerProgressRpcMigration.includes("else enrollment.completed_at") &&
      learnerProgressRpcMigration.match(/insert into public\.course_enrollments/g)?.length === 2 &&
      learnerProgressRpcMigration.match(/delete from public\.saved_learning_objects/g)?.length === 2 &&
      learnerProgressRpcMigration.match(/from public, anon;/g)?.length === 2 &&
      learnerProgressRpcMigration.includes(
        "grant execute on function public.record_course_activity(uuid, bigint, bigint, bigint, bigint)\nto authenticated;",
      ) &&
      learnerProgressRpcMigration.includes(
        "grant execute on function public.set_lecture_completion(uuid, bigint, bigint, bigint, bigint, text, boolean, bigint)\nto authenticated;",
      ),
  },
  {
    name: "learner RPC authorization follows complete publication ancestry",
    ok:
      learnerRpcAncestryMigration.match(/^security definer$/gm)?.length === 2 &&
      learnerRpcAncestryMigration.match(/set search_path = ''/g)?.length === 2 &&
      learnerRpcAncestryMigration.match(
        /private\.catalog_scope_is_published\(/g,
      )?.length === 2 &&
      learnerRpcAncestryMigration.match(
        /private\.catalog_revision_lecture_is_published\(/g,
      )?.length === 2 &&
      learnerRpcAncestryMigration.includes(
        "or char_length(btrim(requested_source_item_id)) > 512",
      ) &&
      learnerRpcAncestryMigration.match(/pg_catalog\.pg_advisory_xact_lock/g)
        ?.length === 2 &&
      learnerRpcAncestryMigration.includes("for update;") &&
      learnerRpcAncestryMigration.includes("errcode = '40001'") &&
      learnerRpcAncestryMigration.match(/from public, anon;/g)?.length === 2 &&
      learnerRpcAncestryMigration.includes(
        "grant execute on function public.record_course_activity(uuid, bigint, bigint, bigint, bigint)\nto authenticated;",
      ) &&
      learnerRpcAncestryMigration.includes(
        "grant execute on function public.set_lecture_completion(uuid, bigint, bigint, bigint, bigint, text, boolean, bigint)\nto authenticated;",
      ),
  },
  {
    name: "direct learner writes preserve catalog identity and compare-and-swap ordering",
    ok:
      learnerProgressRpcMigration.includes(
        "revoke insert, update, delete on table public.course_enrollments\nfrom authenticated;",
      ) &&
      learnerProgressRpcMigration.includes(
        "revoke insert, update, delete on table public.lecture_progress\nfrom authenticated;",
      ) &&
      setsEqual(
        lectureProgressInsertColumns,
        new Set([
          "user_id",
          "course_edition_id",
          "course_revision_id",
          "lecture_id",
          "position_seconds",
          "completion_status",
          "source_item_id_at_last_progress",
        ]),
      ) &&
      setsEqual(
        lectureProgressUpdateColumns,
        new Set([
          "position_seconds",
          "source_item_id_at_last_progress",
          "sync_version",
          "last_played_at",
        ]),
      ) &&
      !learnerProgressRpcMigration.match(
        /grant (insert|update) \([\s\S]*?\) on table public\.course_enrollments to authenticated;/,
      ) &&
      learnerProgressRpcMigration.match(/ce\.published_revision_id = cr\.id/g)?.length === 4 &&
      learnerProgressRpcMigration.match(/l\.status = 'published'/g)?.length === 4 &&
      learnerProgressRpcMigration.includes("and sync_version = 1") &&
      learnerProgressRpcMigration.includes("and position_seconds <= 1209600") &&
      learnerProgressRpcMigration.includes(
        "and completion_status = case\n    when position_seconds > 0 then 'in_progress'\n    else 'not_started'\n  end",
      ) &&
      learnerProgressRpcMigration.includes("and duration_seconds is null") &&
      learnerProgressRpcMigration.includes("and completion_reason is null") &&
      learnerProgressRpcMigration.includes("and completed_at is null") &&
      learnerProgressRpcMigration.match(
        /char_length\(btrim\(source_item_id_at_last_progress\)\) > 0/g,
      )?.length === 2 &&
      learnerProgressRpcMigration.includes(
        "create or replace function private.enforce_lecture_progress_sync_version()",
      ) &&
      learnerProgressRpcMigration.includes(
        "new.sync_version is distinct from old.sync_version + 1",
      ) &&
      learnerProgressRpcMigration.includes(
        "revoke all on function private.enforce_lecture_progress_sync_version()\nfrom public, anon, authenticated;",
      ) &&
      learnerProgressRpcMigration.includes(
        "create trigger lecture_progress_enforce_sync_version\nbefore update on public.lecture_progress",
      ),
  },
  {
    name: "all learner foreign keys and RLS access paths are indexed",
    ok: [
      "saved_learning_objects_object_idx",
      "course_enrollments_user_status_idx",
      "lecture_progress_user_revision_lecture_idx",
      "notes_active_target_idx",
      "bookmarks_target_idx",
      "account_export_requests_user_requested_idx",
      "account_deletion_requests_user_requested_idx",
    ].every((index) => migration.includes(`create index ${index}`)),
  },
];

const failed = assertions.filter((assertion) => !assertion.ok);

for (const assertion of assertions) {
  console.log(`${assertion.ok ? "PASS" : "FAIL"} ${assertion.name}`);
  if (!assertion.ok && assertion.details?.length) {
    for (const detail of assertion.details) console.error(`  ${detail}`);
  }
}

if (failed.length) {
  process.exitCode = 1;
  throw new Error(`${failed.length} Supabase schema contract assertion(s) failed.`);
}

console.log(`PASS ${assertions.length}/${assertions.length} schema contract assertions`);
