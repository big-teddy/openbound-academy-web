import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { checkLaunchReadiness } from "./check-launch-readiness.mjs";

const canonical = "https://openbound-qa.example";
const deploymentId = "dpl_ReviewedArtifactQA";
const otherId = "dpl_DifferentArtifactQA";
const fingerprint = (id) => createHash("sha256").update(id).digest("hex");
const env = {
  NEXT_PUBLIC_SITE_URL: canonical,
  OPENBOUND_LAUNCH_CHECK_URL: canonical,
  OPENBOUND_LAUNCH_CHECK_DEPLOYMENT_ID: deploymentId,
};
const json = (body, status = 200) => Response.json(body, {
  status, headers: { "cache-control": "no-store, max-age=0" },
});

const slide = '<section data-openbound-featured-course="oxford-philosophy" data-openbound-revision="73"><h1>철학 개론</h1><a data-course-return-focus="true" href="/courses/oxford-philosophy?from=home&amp;context=featured">강의 살펴보기</a></section>';
const mainTag = `<main id="main-content" data-openbound-home="published" data-openbound-deployment="${fingerprint(deploymentId)}">`;
const publishedMain = `${mainTag}${slide}</main>`;
const coursePath = "/courses/oxford-philosophy";
const entry = '<a data-outline-lesson data-openbound-entry-lesson="lecture-1" href="/learn/oxford-philosophy/lecture-1?from=home">첫 본강의</a>';
const detail = `<main id="main-content" data-openbound-published-course="oxford-philosophy" data-openbound-revision="73" data-openbound-deployment="${fingerprint(deploymentId)}"><h1>철학 개론</h1><section id="syllabus">${entry}</section></main>`;
const page = (body) => `<!doctype html><html lang="ko"><head><title>Openbound Academy</title></head><body>${body}</body></html>`;
const homeHeaders = {
  "content-type": "text/html; charset=utf-8",
  "content-security-policy": "default-src 'self'; script-src 'self'; object-src 'none'; frame-ancestors 'none'; upgrade-insecure-requests",
  "permissions-policy": "camera=(), microphone=(), geolocation=(), payment=(), usb=()",
  "referrer-policy": "strict-origin-when-cross-origin",
  "x-content-type-options": "nosniff",
  "strict-transport-security": "max-age=31536000",
};
const homeResponse = (body = page(publishedMain), headers = homeHeaders) => new Response(body, { headers });
const publicationCheck = (checks) => checks.find((check) => check.name.includes("published recommendation"));

function runtime(overrides = {}) {
  const calls = [];
  const health = { service: "openbound-web", status: "ok", productionTarget: true, deploymentFingerprint: fingerprint(deploymentId) };
  const ready = {
    status: "ready", canonicalOrigin: canonical, deploymentFingerprint: fingerprint(deploymentId),
    firstLaunchStarter: true,
    featuredCourse: { id: "oxford-philosophy", revision: 73, entryLessonId: "lecture-1" },
    checks: {
      publicIdentity: true, publicUrl: true, supabaseConfiguration: true,
      catalogDatabase: true, publishedCatalog: true, authAbuseProtection: true, accountWorker: true,
    },
  };
  const fetchImpl = async (address, options) => {
    const url = new URL(address);
    assert.equal(url.origin, canonical);
    assert.equal(options.redirect, "error");
    assert.equal(options.cache, "no-store");
    assert.ok(options.signal instanceof AbortSignal);
    calls.push([url.pathname, options.method, Object.hasOwn(options, "headers")]);
    if (Object.hasOwn(overrides, url.pathname)) return overrides[url.pathname]({ health, ready });
    if (url.pathname === "/api/health") return json(health);
    if (url.pathname === "/api/ready") return json(ready);
    if (url.pathname === coursePath) {
      assert.equal(url.search, "");
      return homeResponse(page(detail));
    }
    return homeResponse();
  };
  return { calls, fetchImpl };
}

test("a valid recommendation whose detail route fails must block launch", async () => {
  const { fetchImpl } = runtime({ "/courses/oxford-philosophy": () => new Response("Missing", { status: 404 }) });
  const results = await checkLaunchReadiness({ env, fetchImpl });
  assert.equal(publicationCheck(results).ok, true);
  assert.ok(results.some(check => !check.ok), "a dead course link must never pass");
});

test("a disabled HSTS policy, missing frame protection or development script policy blocks launch", async () => {
  for (const [name, value] of [
    ["strict-transport-security", "max-age=0; includeSubDomains"],
    ["strict-transport-security", "max-age=bogus"],
    ["content-security-policy", "default-src 'self'"],
    ["content-security-policy", "frame-ancestors *; " + homeHeaders["content-security-policy"]],
    ["content-security-policy", homeHeaders["content-security-policy"].replace("script-src", "script-src 'unsafe-eval'")],
  ]) {
    const { fetchImpl } = runtime({ "/": () => homeResponse(page(publishedMain), { ...homeHeaders, [name]: value }) });
    const checks = await checkLaunchReadiness({ env, fetchImpl });
    assert.equal(checks.find(item => item.name.includes("security headers")).ok, false, value);
  }
});

test("both rendered routes keep HTTPS upgrades, referrer privacy and device denials", async () => {
  const csp = homeHeaders["content-security-policy"];
  const policy = homeHeaders["permissions-policy"];
  for (const [name, value] of [
    ["content-security-policy", csp.replace("; upgrade-insecure-requests", "")],
    ["content-security-policy", csp + " invalid"],
    ["referrer-policy", "unsafe-url"],
    ["permissions-policy", ""],
    ["permissions-policy", policy.replace("microphone=()", "microphone=*")],
    ["permissions-policy", policy + ", camera=(self)"],
    ["permissions-policy", policy.replace("usb=()", "us b=()")],
  ]) {
    for (const [route, body, surface] of [
      ["/", publishedMain, "canonical home"],
      [coursePath, detail, "featured course"],
    ]) {
      const probe = runtime({ [route]: () => homeResponse(page(body), { ...homeHeaders, [name]: value }) });
      const checks = await checkLaunchReadiness({ env, fetchImpl: probe.fetchImpl });
      assert.equal(checks.find(item => item.name.includes(surface) && item.name.includes("security headers"))?.ok, false, route + " " + name);
      if (route === "/") assert.equal(probe.calls.length, 3);
    }
  }
  const { fetchImpl } = runtime({
    "/": () => homeResponse(page(publishedMain), { ...homeHeaders, "permissions-policy": policy + ", browsing-topics=()" }),
  });
  assert.ok((await checkLaunchReadiness({ env, fetchImpl })).every(check => check.ok));
});

test("the exact canonical Production deployment passes without local account credentials", async () => {
  const probe = runtime();
  const checks = await checkLaunchReadiness({ env: { ...env, OPENBOUND_LAUNCH_CHECK_URL: canonical + "/" }, fetchImpl: probe.fetchImpl });
  assert.equal(checks.length, 13);
  assert.ok(checks.every(item => item.ok));
  assert.deepEqual(probe.calls, [["/api/health", "GET", false], ["/api/ready", "GET", false], ["/", "GET", false], [coursePath, "GET", false]]);
});

test("a readable catalog without a confirmed introductory course cannot pass first launch", async () => {
  for (const value of [undefined, null, false, "true", 1, {}]) {
    const probe = runtime({ "/api/ready": ({ ready }) => json({ ...ready, firstLaunchStarter: value }) });
    const checks = await checkLaunchReadiness({ env, fetchImpl: probe.fetchImpl });
    const failed = checks.filter(check => !check.ok);
    assert.equal(failed.length, 1);
    assert.match(failed[0].name, /prerequisites/);
    assert.equal(probe.calls.length, 3, "do not probe more when launch evidence is insufficient");
  }
});

test("matching stale pages do not certify a changed or unconfirmed publication", async () => {
  const lead = { id: "oxford-philosophy", revision: 73, entryLessonId: "lecture-1" };
  for (const featuredCourse of [undefined, null, { ...lead, revision: 74 },
    { ...lead, id: "replacement" }, { ...lead, revision: "73" }]) {
    const probe = runtime({ "/api/ready": ({ ready }) => json({ ...ready, featuredCourse }) });
    const checks = await checkLaunchReadiness({ env, fetchImpl: probe.fetchImpl });
    assert.equal(checks.at(-1).ok, false);
    assert.match(checks.at(-1).name, /uncached/);
    assert.equal(probe.calls.length, 3);
  }
});

test("no outline can certify an absent, unreviewed or malformed first recording", async () => {
  for (const entryLessonId of [undefined, null, "", 1, "../other", "foo/bar"]) {
    const probe = runtime({ "/api/ready": ({ ready }) => json({
      ...ready, featuredCourse: { ...ready.featuredCourse, entryLessonId },
    }) });
    const checks = await checkLaunchReadiness({ env, fetchImpl: probe.fetchImpl });
    assert.equal(checks.at(-1).ok, false);
    assert.equal(probe.calls.length, 3);
  }
});

test("only the expected rendered revision with a usable in-platform first lecture qualifies", async () => {
  for (const [reason, body] of [
    ["no article", ""],
    ["fallback", detail.replace("data-openbound-published-course", "data-unpublished")],
    ["wrong course", detail.replace('course="oxford-philosophy"', 'course="another"')],
    ["different revision", detail.replace('revision="73"', 'revision="72"')],
    ["different deployment", detail.replace(fingerprint(deploymentId), fingerprint(otherId))],
    ["no heading", detail.replace("철학 개론", "")],
    ["missing entry", detail.replace(entry, "")],
    ["external or introduction only", detail.replace('data-openbound-entry-lesson="lecture-1"', "")],
    ["no link label", detail.replace("첫 본강의", "")],
    ["wrong lesson", detail.replace("/lecture-1?", "/lecture-2?")],
    ["self-consistent link to the wrong first lesson", detail.replaceAll("lecture-1", "lecture-2")],
    ["wrong course link", detail.replace("/learn/oxford-philosophy", "/learn/another")],
    ["not on our platform", detail.replace('href="/learn/', 'href="https://other.example/learn/')],
    ["unrelated link", detail.replace('id="syllabus"', 'id="related"')],
    ["two entries", detail.replace(entry, entry + entry)],
    ["hidden", detail.replace("<section ", "<section hidden ")],
    ["only in payload", `<script>${JSON.stringify(detail)}</script>`],
  ]) {
    const { fetchImpl } = runtime({ [coursePath]: () => homeResponse(page(body)) });
    const checks = await checkLaunchReadiness({ env, fetchImpl });
    assert.deepEqual(checks.filter(check => !check.ok).map(check => check.name), [
      "the featured course renders the same published revision and links its first required recording in-platform",
    ], reason);
  }
});

test("no extra request for a failed prerequisite, missing revision or untrusted Home path", async () => {
  for (const overrides of [
    { "/api/ready": () => new Response(null, { status: 503 }) },
    { "/": () => homeResponse(page(publishedMain.replace('data-openbound-revision="73"', ""))) },
    ...["..", "%2fother", "../admin", "broken\\url"].map(id =>
      ({ "/": () => homeResponse(page(publishedMain.replaceAll("oxford-philosophy", id))) })),
  ]) {
    const probe = runtime(overrides);
    assert.ok((await checkLaunchReadiness({ env, fetchImpl: probe.fetchImpl })).some(item => !item.ok));
    assert.equal(probe.calls.length, 3);
  }
});

test("readiness requires the published current slide, heading and same-course link in the Home body", async () => {
  for (const [reason, body] of [
    ["empty 200", ""],
    ["generic shell", '<main id="main-content">추천 강의를 준비하고 있습니다</main>'],
    ["review list with actual recommendations", `<main id="main-content">${slide}</main>`],
    ["marked empty main with unrelated course outside", `${mainTag}</main>${slide}`],
    ["published marker only", `${mainTag}<h1>홈</h1></main>`],
    ["published Home from an older build with healthy APIs", publishedMain.replace(fingerprint(deploymentId), fingerprint(otherId))],
    ["published Home without deployment evidence", publishedMain.replace(/ data-openbound-deployment="[^"]*"/, "")],
    ["deployment fingerprint outside missing-evidence Home", `<div data-openbound-deployment="${fingerprint(deploymentId)}"></div>${publishedMain.replace(/ data-openbound-deployment="[^"]*"/, "")}`],
    ["missing course heading", publishedMain.replace("철학 개론", " ")],
    ["empty course action", publishedMain.replace("강의 살펴보기", "")],
    ["other course", publishedMain.replace("/courses/oxford-philosophy?", "/courses/other?")],
    ["other origin", publishedMain.replace('href="/courses/', 'href="https://other.example/courses/')],
    ["script/Flight strings", `<script>self.__next_f.push([1, ${JSON.stringify(publishedMain)}]);</script>`],
    ["template contents", `<template>${publishedMain}</template>`],
    ["comment contents", `<!--${publishedMain}-->`],
    ["hidden suspense content", `<div hidden id="S:0">${publishedMain}</div>`],
    ["inert carousel slide", publishedMain.replace("<section ", "<section inert ")],
    ["aria-hidden slide", publishedMain.replace("<section ", '<section aria-hidden="true" ')],
    ["quoted tag in metadata", `<div title='${publishedMain}'>홈</div>`],
    ["ambiguous main", publishedMain + publishedMain],
  ]) {
    const { fetchImpl } = runtime({ "/": () => homeResponse(page(body)) });
    const checks = await checkLaunchReadiness({ env, fetchImpl });
    assert.equal(publicationCheck(checks).ok, false, reason);
    assert.equal(checks.filter(({ ok }) => !ok).length, 1, reason);
  }
});

test("an actual published Home may coexist with Next scripts, hidden placeholders, and inactive recommendations", async () => {
  const inactive = slide.replace("<section ", '<section aria-hidden="true" inert ');
  const body = `<!--$-->${publishedMain.replace("</main>", `${inactive}</main>`)}<!--/$--><script>self.__next_f.push([1,"검토된 기본 강의"])</script>`;
  const { fetchImpl } = runtime({ "/": () => homeResponse(page(body), { ...homeHeaders, "content-type": "Text/HTML; charset=UTF-8" }) });
  const checks = await checkLaunchReadiness({ env, fetchImpl });
  assert.ok(checks.every((check) => check.ok));
});

test("the Home evidence fails closed on content type, redirects, transport timeout and body interruption", async () => {
  for (const [reason, result] of [
    ["missing content type", () => homeResponse(page(publishedMain), { ...homeHeaders, "content-type": "" })],
    ["HTML body mislabeled plain text", () => homeResponse(page(publishedMain), { ...homeHeaders, "content-type": "text/plain" })],
    ["redirect status", () => Response.redirect(canonical + "/elsewhere")],
    ["followed redirect", () => Object.defineProperty(homeResponse(), "redirected", { value: true })],
    ["timeout before headers", () => { throw new DOMException("timeout", "TimeoutError"); }],
    ["timeout after headers", () => homeResponse(new ReadableStream({ start(c) { c.error(new DOMException("timeout", "TimeoutError")); } }))],
  ]) {
    const { fetchImpl } = runtime({ "/": result });
    const checks = await checkLaunchReadiness({ env, fetchImpl });
    assert.equal(publicationCheck(checks).ok, false, reason);
  }
});

test("missing or mismatched evidence and unsafe origins make no network request", async () => {
  let requests = 0;
  for (const patch of [
    { OPENBOUND_LAUNCH_CHECK_URL: undefined },
    { OPENBOUND_LAUNCH_CHECK_URL: "https://old-preview.vercel.app" },
    { OPENBOUND_LAUNCH_CHECK_DEPLOYMENT_ID: undefined },
    { OPENBOUND_LAUNCH_CHECK_DEPLOYMENT_ID: "commitnotdeployment" },
    ...[
      "http://openbound-qa.example", "https://openbound-qa.example/course",
      canonical + "?secret=hidden", canonical + "#fragment",
      "https://someone:secret@openbound-qa.example", "https://openbound-qa.example:8443",
      "https://127.0.0.10", "https://[::1]", "https://test.localhost", "https://test.local",
    ].map(value => ({ NEXT_PUBLIC_SITE_URL: value, OPENBOUND_LAUNCH_CHECK_URL: value })),
  ]) {
    const checks = await checkLaunchReadiness({
      env: { ...env, ...patch },
      fetchImpl: async () => { requests++; throw new Error("unexpected network access"); },
    });
    assert.ok(checks.some(item => !item.ok));
  }
  assert.equal(requests, 0);
});

for (const [name, overrides] of [
  ["old artifact with healthy endpoints", {
    "/api/health": ({ health }) => json({ ...health, deploymentFingerprint: fingerprint(otherId) }),
    "/api/ready": ({ ready }) => json({ ...ready, deploymentFingerprint: fingerprint(otherId) }),
  }],
  ["health and readiness disagree on deployed artifact", {
    "/api/ready": ({ ready }) => json({ ...ready, deploymentFingerprint: fingerprint(otherId) }),
  }],
  ["Preview or a local production build", {
    "/api/health": ({ health }) => json({ ...health, environment: "production", productionTarget: false }),
  }],
  ["another service", {
    "/api/health": ({ health }) => json({ ...health, service: "other-service" }),
  }],
  ["runtime serves a different canonical configuration", {
    "/api/ready": ({ ready }) => json({ ...ready, canonicalOrigin: "https://elsewhere.example" }),
  }],
  ["empty or fallback catalog", {
    "/api/ready": ({ ready }) => json({ ...ready, status: "not_ready", checks: { ...ready.checks, publishedCatalog: false } }, 503),
  }],
  ["old readiness response missing its publication check", {
    "/api/ready": ({ ready }) => { delete ready.checks.publishedCatalog; return json(ready); },
  }],
  ["generic 200 HTML", { "/api/health": () => new Response("<html>not an API</html>") }],
  ["204 from readiness", { "/api/ready": () => new Response(null, { status: 204 }) }],
  ["cacheable liveness response", { "/api/health": ({ health }) => Response.json(health) }],
  ["missing security headers on Home", { "/": () => new Response(null) }],
  ["redirect", { "/api/health": () => Response.redirect("https://elsewhere.example/") }],
  ["transport failure", { "/api/ready": () => { throw new Error("private upstream details"); } }],
]) {
  test(`release fails closed for ${name}`, async () => {
    const { fetchImpl } = runtime(overrides);
    const checks = await checkLaunchReadiness({ env, fetchImpl });
    assert.ok(checks.some(item => !item.ok));
    assert.doesNotMatch(JSON.stringify(checks), /private upstream|elsewhere\.example|dpl_/);
  });
}

test("503 preserves matching deployment evidence but can never be reported ready, even with a positive JSON body", async () => {
  for (const truthful of [true, false]) {
    const { fetchImpl } = runtime({
      "/api/ready": ({ ready }) => json(truthful
        ? { ...ready, status: "not_ready", checks: { ...ready.checks, publishedCatalog: false } } : ready, 503),
    });
    const checks = await checkLaunchReadiness({ env, fetchImpl });
    assert.deepEqual(checks.filter(check => !check.ok).map(check => check.name),
      ["all readiness checks including the published catalog passed"]);
  }
});

test("the CLI never labels a config-only pass as READY", () => {
  const script = fileURLToPath(new URL("./check-launch-readiness.mjs", import.meta.url));
  const declaredEnv = {
    NEXT_PUBLIC_SITE_URL: canonical,
    NEXT_PUBLIC_OPENBOUND_OPERATOR_NAME: "Synthetic operator",
    NEXT_PUBLIC_OPENBOUND_CONTACT_EMAIL: "test@openbound-qa.example",
    NEXT_PUBLIC_SUPABASE_URL: "https://mock.example",
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "fixture-public",
    SUPABASE_SECRET_KEY: "fixture-secret",
    NEXT_PUBLIC_TURNSTILE_SITE_KEY: "fixture-turnstile",
  };
  const config = spawnSync(process.execPath, [script, "--config-only"], { env: declaredEnv, encoding: "utf8" });
  const launch = spawnSync(process.execPath, [script], { env: declaredEnv, encoding: "utf8" });
  assert.equal(config.status, 0);
  assert.match(config.stdout, /^CONFIG OK — runtime was not checked\.$/m);
  assert.equal(launch.status, 1);
  assert.match(launch.stderr, /^BLOCKED /m);
  assert.doesNotMatch(config.stdout + config.stderr + launch.stdout + launch.stderr, /\bREADY\b|fixture-secret|mock\.example/);
});
