import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import { readPublicCanonicalOrigin } from "../apps/web/src/lib/public-canonical-origin.mjs";

const webRequire = createRequire(new URL("../apps/web/package.json", import.meta.url));

const readinessFields = [
  "publicIdentity", "publicUrl", "supabaseConfiguration", "catalogDatabase",
  "publishedCatalog", "authAbuseProtection", "accountWorker",
];

export function checkLaunchConfiguration(env) {
  const required = [
    ["NEXT_PUBLIC_SITE_URL", env.NEXT_PUBLIC_SITE_URL],
    ["NEXT_PUBLIC_OPENBOUND_OPERATOR_NAME", env.NEXT_PUBLIC_OPENBOUND_OPERATOR_NAME],
    ["NEXT_PUBLIC_OPENBOUND_CONTACT_EMAIL", env.NEXT_PUBLIC_OPENBOUND_CONTACT_EMAIL],
    ["NEXT_PUBLIC_SUPABASE_URL", env.NEXT_PUBLIC_SUPABASE_URL],
    ["NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY],
    ["SUPABASE_SECRET_KEY", env.SUPABASE_SECRET_KEY || env.SUPABASE_SERVICE_ROLE_KEY],
    ["NEXT_PUBLIC_TURNSTILE_SITE_KEY", env.NEXT_PUBLIC_TURNSTILE_SITE_KEY],
  ];
  return [
    ...required.map(([key, value]) => ({ name: `${key} is configured`, ok: Boolean(value?.trim()) })),
    { name: "the public site URL is a non-local HTTPS origin", ok: Boolean(readPublicCanonicalOrigin(env.NEXT_PUBLIC_SITE_URL)) },
    { name: "the public contact address has an email shape", ok: /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(env.NEXT_PUBLIC_OPENBOUND_CONTACT_EMAIL ?? "") },
  ];
}

async function readProbeJson(response, allowReadinessFailure = false) {
  if (!response || (response.status !== 200 && !(allowReadinessFailure && response.status === 503)) ||
      !/^application\/json(?:;|$)/i.test(response.headers.get("content-type") ?? "") ||
      !/\bno-store\b/i.test(response.headers.get("cache-control") ?? "")) return null;
  try {
    return await response.json();
  } catch {
    return null;
  }
}

async function readRenderedMain(response, fingerprint) {
  if (response?.status !== 200 ||
      response.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "text/html") return null;
  try {
    // Use the HTML parser already shipped with the app's pinned Next version.
    // Check rendered SSR elements; a course serialized in Flight is not a card.
    const { parse } = webRequire("next/dist/compiled/node-html-parser");
    const document = parse(await response.text());
    for (const node of document.querySelectorAll(
      "head,script,style,template,noscript,textarea,title,iframe,xmp,pre,code,svg,math,[hidden],[inert],[aria-hidden=true]",
    )) node.remove();
    const bodies = document.querySelectorAll("html > body");
    if (bodies.length !== 1) return null;
    const mains = bodies[0].querySelectorAll("main#main-content");
    return mains.length === 1 && mains[0].getAttribute("data-openbound-deployment") === fingerprint
      ? mains[0] : null;
  } catch {
    // Includes a body transfer interrupted after the headers arrived.
    return null;
  }
}

// A public probe must never follow an arbitrary URL, pass through query
// parameters or load a learner session. Only reconstruct known slug routes.
const routeSlug = /^[A-Za-z0-9][A-Za-z0-9_-]*$/;

function featuredCourse(main) {
  if (main?.getAttribute("data-openbound-home") !== "published") return null;
  const slides = main.querySelectorAll("[data-openbound-featured-course]");
  if (slides.length !== 1 || !slides[0].querySelector("h1")?.textContent.trim()) return null;
  const id = slides[0].getAttribute("data-openbound-featured-course");
  const revision = slides[0].getAttribute("data-openbound-revision");
  if (!routeSlug.test(id ?? "") || !/^[1-9]\d*$/.test(revision ?? "")) return null;
  const links = slides[0].querySelectorAll("a[data-course-return-focus]");
  const path = `/courses/${id}`;
  if (links.length !== 1 || !links[0].textContent.trim() ||
      links[0].getAttribute("href")?.split(/[?#]/, 1)[0] !== path) return null;
  return { id, revision, path };
}

function hasCourseEntry(main, course, expectedLessonId) {
  if (main?.getAttribute("data-openbound-published-course") !== course.id ||
      main.getAttribute("data-openbound-revision") !== course.revision ||
      !main.querySelector("h1")?.textContent.trim()) return false;
  const rows = main.querySelectorAll("#syllabus a[data-outline-lesson][data-openbound-entry-lesson]");
  if (rows.length !== 1 || !rows[0].textContent.trim()) return false;
  const lesson = rows[0].getAttribute("data-openbound-entry-lesson");
  return lesson === expectedLessonId && routeSlug.test(lesson ?? "") &&
    rows[0].getAttribute("href")?.split(/[?#]/, 1)[0] === `/learn/${course.id}/${lesson}`;
}

// Check the production invariants of our own header set, not just the
// presence of a header name. This is not a general CSP validator.
function hasLaunchHeaders(response) {
  if (response?.status !== 200 || response.headers.get("x-content-type-options") !== "nosniff") return false;
  const hsts = response.headers.get("strict-transport-security") ?? "";
  const ages = hsts.split(";").map(s => s.trim()).filter(s => /^max-age\b/i.test(s));
  if (ages.length !== 1 || !/^max-age=[1-9]\d*$/i.test(ages[0])) return false;
  if (response.headers.get("referrer-policy") !== "strict-origin-when-cross-origin") return false;
  // Test the device denials common to both policy variants. A second value
  // for a permission must not be able to undo an earlier denial.
  const permissions = (response.headers.get("permissions-policy") ?? "")
    .split(",").map(rule => rule.trim());
  for (const name of ["camera", "microphone", "geolocation", "payment", "usb"]) {
    const values = permissions.filter(rule => rule.split(/[=\s]/, 1)[0] === name);
    if (values.length !== 1 || values[0] !== name + "=()") return false;
  }
  const csp = response.headers.get("content-security-policy") ?? "";
  const directives = csp.toLowerCase().split(";").map(s => s.trim().replace(/\s+/g, " "));
  const first = name => directives.find(d => d.split(" ", 1)[0] === name);
  return first("default-src") === "default-src 'self'" &&
    first("object-src") === "object-src 'none'" &&
    first("frame-ancestors") === "frame-ancestors 'none'" &&
    first("upgrade-insecure-requests") === "upgrade-insecure-requests" &&
    Boolean(first("script-src")?.split(" ").includes("'self'")) &&
    !csp.toLowerCase().includes("'unsafe-eval'");
}

export async function checkLaunchReadiness({ env = process.env, fetchImpl = fetch } = {}) {
  const canonical = readPublicCanonicalOrigin(env.NEXT_PUBLIC_SITE_URL);
  const target = readPublicCanonicalOrigin(env.OPENBOUND_LAUNCH_CHECK_URL);
  const expectedId = env.OPENBOUND_LAUNCH_CHECK_DEPLOYMENT_ID?.trim() ?? "";
  const validId = /^dpl_[A-Za-z0-9]{8,128}$/.test(expectedId);
  const checks = [
    { name: "the approved canonical HTTPS origin is configured", ok: Boolean(canonical) },
    { name: "the probe URL is the exact canonical origin", ok: Boolean(target && target === canonical) },
    { name: "the verified Production deployment ID is configured", ok: validId },
  ];
  if (!checks.every(({ ok }) => ok)) return checks;

  const fingerprint = createHash("sha256").update(expectedId).digest("hex");
  async function probe(path, method = "GET") {
    try {
      const response = await fetchImpl(`${target}${path}`, {
        method, redirect: "error", cache: "no-store",
        signal: AbortSignal.timeout(10_000),
      });
      return response.redirected ? null : response;
    } catch {
      return null;
    }
  }

  const [health, readyResponse, home] = await Promise.all([
    probe("/api/health").then(readProbeJson),
    probe("/api/ready"),
    probe("/"),
  ]);
  // A valid not-ready response can still identify its deployment and origin.
  // Keep that evidence separate from the HTTP requirement to declare READY.
  const ready = await readProbeJson(readyResponse, true);
  const course = featuredCourse(await readRenderedMain(home, fingerprint));
  checks.push(
    { name: "the liveness endpoint identifies an Openbound Production deployment", ok: health?.status === "ok" && health?.service === "openbound-web" && health?.productionTarget === true },
    { name: "both API responses came from the expected deployment", ok: health?.deploymentFingerprint === fingerprint && ready?.deploymentFingerprint === fingerprint },
    { name: "the deployment is configured for the approved canonical origin", ok: ready?.canonicalOrigin === canonical },
    { name: "all readiness checks including the published catalog passed", ok: readyResponse?.status === 200 && ready?.status === "ready" && readinessFields.every(key => ready.checks?.[key] === true) && Object.values(ready.checks).every(value => value === true) },
    {
      name: "the canonical home response includes the launch security headers",
      ok: hasLaunchHeaders(home),
    },
    { name: "the canonical home displays a published recommendation from the expected deployment linking to its course", ok: Boolean(course) },
  );
  if (course && checks.every(check => check.ok)) {
    const current = ready?.featuredCourse;
    const matches = current?.id === course.id && Number.isSafeInteger(current.revision) &&
      String(current.revision) === course.revision &&
      typeof current.entryLessonId === "string" && routeSlug.test(current.entryLessonId);
    checks.push({ name: "Home matches the uncached published recommendation and revision with an identified first recording", ok: matches });
    if (!matches) return checks;
    // Liveness can remain healthy without satisfying the first-launch promise.
    // Older endpoints and truthy strings do not supply release evidence.
    const starter = ready.firstLaunchStarter === true;
    checks.push({
      name: "the confirmed catalog has a complete introductory undergraduate course with no prerequisites",
      ok: starter,
    });
    if (!starter) return checks;
    const detailResponse = await probe(course.path);
    checks.push({
      name: "the featured course response keeps the launch security headers",
      ok: hasLaunchHeaders(detailResponse),
    });
    const detail = await readRenderedMain(detailResponse, fingerprint);
    checks.push({
      name: "the featured course renders the same published revision and links its first required recording in-platform",
      ok: hasCourseEntry(detail, course, current.entryLessonId),
    });
  }
  return checks;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  const configOnly = args.length === 1 && args[0] === "--config-only";
  if (args.length && !configOnly) {
    console.error("BLOCKED unknown launch check options.");
    process.exitCode = 1;
  } else {
    const checks = configOnly ? checkLaunchConfiguration(process.env) : await checkLaunchReadiness();
    for (const { name, ok } of checks) console.log(`${ok ? "PASS" : "FAIL"} ${name}`);
    const failures = checks.filter(({ ok }) => !ok).length;
    if (failures) {
      console.error(`BLOCKED ${failures} ${configOnly ? "configuration" : "production readiness"} check(s) require attention.`);
      process.exitCode = 1;
    } else {
      console.log(configOnly
        ? "CONFIG OK — runtime was not checked."
        : `READY ${checks.length}/${checks.length} production readiness checks passed.`);
    }
  }
}
