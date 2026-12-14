import assert from "node:assert/strict";
import test from "node:test";
import {
  decodeCliCredential,
  inspectAuthConfiguration,
  loadManagementToken,
  resolveInspectionTarget,
  runCli,
  sanitizeAuthConfiguration,
} from "./inspect-auth-configuration.mjs";

const token = `sbp_${"a".repeat(40)}`;
const oauthToken = `sbp_oauth_${"b".repeat(40)}`;
const PROJECT_REF = "s".repeat(20);
const publicOrigin = `https://${PROJECT_REF}.supabase.co`;
const endpoint = `https://api.supabase.com/v1/projects/${PROJECT_REF}/config/auth`;
const targetEnv = { OPENBOUND_DEVELOPMENT_PROJECT_REF: PROJECT_REF, NEXT_PUBLIC_SUPABASE_URL: publicOrigin };
const fixture = {
  external_email_enabled: true,
  disable_signup: false,
  mailer_autoconfirm: false,
  external_google_enabled: false,
  external_google_client_id: "SECRET-client-id",
  external_google_secret: "SECRET-google-secret",
  smtp_host: "SECRET-smtp-host",
  smtp_pass: "SECRET-smtp-password",
  hook_send_email_enabled: false,
  hook_send_email_uri: "https://secret-hook.example/?token=SECRET",
  hook_send_email_secrets: "SECRET-hook",
  mailer_otp_length: 8,
  mailer_otp_exp: 3600,
  smtp_max_frequency: 60,
  rate_limit_email_sent: 2,
  uri_allow_list: "https://secret.example/?token=SECRET",
  mailer_templates_confirmation_content: "SECRET-body {{ .Token }} {{ .ConfirmationURL }}",
  mailer_templates_magic_link_content: "SECRET-body {{.TokenHash}} {{ .ConfirmationURL }}",
};

const mockResponse = (config = fixture) => ({ status: 200, redirected: false, json: async () => config });

test("explicit development target refuses noncanonical/different public URLs and refs", () => {
  assert.deepEqual(resolveInspectionTarget(targetEnv), { projectRef: PROJECT_REF, endpoint });
  assert.equal(resolveInspectionTarget({ ...targetEnv, NEXT_PUBLIC_SUPABASE_URL: `${publicOrigin}/` }, PROJECT_REF).endpoint, endpoint);
  for (const value of [
    "", ` ${publicOrigin}`, `${publicOrigin}:443`, `${publicOrigin}/auth`,
    `${publicOrigin}?token=SECRET`, `${publicOrigin}#SECRET`,
    `${publicOrigin}.evil.example`, publicOrigin.replace("https:", "http:"),
    publicOrigin.replace("https://", "https://user:SECRET@"),
    "https://abcdefghijklmnopqrst.supabase.co", `${publicOrigin}/../`,
  ]) {
    assert.throws(() => resolveInspectionTarget({ ...targetEnv, NEXT_PUBLIC_SUPABASE_URL: value }), /public_supabase_url_mismatch/);
  }
  assert.throws(() => resolveInspectionTarget(targetEnv, "abcdefghijklmnopqrst"), /project_ref_mismatch/);
});

test("a public checkout has no implicit target, credentials or network calls", async () => {
  for (const env of [
    {}, { NEXT_PUBLIC_SUPABASE_URL: publicOrigin },
    { ...targetEnv, OPENBOUND_DEVELOPMENT_PROJECT_REF: "bad/path" },
    { OPENBOUND_DEVELOPMENT_PROJECT_REF: PROJECT_REF },
  ]) {
    await assert.rejects(inspectAuthConfiguration({
      env, projectRef: PROJECT_REF,
      credentialLoader: () => assert.fail("target must be checked first"),
      fetchImpl: () => assert.fail("no network"),
    }), /development_project_ref_required|public_supabase_url_mismatch/);
  }
});

test("keychain decoder accepts only known canonical encodings and CLI token patterns", () => {
  for (const value of [token, `${token}\n`, oauthToken, `go-keyring-encoded:${Buffer.from(token).toString("hex")}`, `go-keyring-base64:${Buffer.from(oauthToken).toString("base64")}`]) {
    assert.ok([token, oauthToken].includes(decodeCliCredential(value)));
  }
  for (const value of ["sb_secret_SECRET", "eyJSECRET", ` ${token}`, `${token}\nSECRET`, `${token}\n\n`, `go-keyring-encoded:123`, "go-keyring-base64:!!!", `go-keyring-base64:${Buffer.from(token).toString("base64")}!`, `unknown:${token}`, `sbp_${"A".repeat(40)}`]) {
    assert.throws(() => decodeCliCredential(value), /invalid_management_token_format/);
  }
});

test("environment token has precedence and invalid values never fall back to keychain", async () => {
  const execFileImpl = () => assert.fail("keychain must not be read");
  assert.equal(await loadManagementToken({ env: { SUPABASE_ACCESS_TOKEN: oauthToken }, execFileImpl }), oauthToken);
  await assert.rejects(loadManagementToken({ env: { SUPABASE_ACCESS_TOKEN: "SECRET-invalid" }, execFileImpl }), /invalid_management_token_format/);
  await assert.rejects(loadManagementToken({ env: { SUPABASE_ACCESS_TOKEN: `${token}\n` }, execFileImpl }), /invalid_management_token_format/);
  await assert.rejects(loadManagementToken({ env: {}, platform: "linux", execFileImpl }), /management_credentials_unavailable/);
});

test("existing keychain uses absolute security path, exact argv and bounded timeout/output", async () => {
  const actual = await loadManagementToken({
    env: {}, platform: "darwin",
    execFileImpl: (file, args, options, callback) => {
      assert.equal(file, "/usr/bin/security");
      assert.deepEqual(args, ["find-generic-password", "-s", "Supabase CLI", "-wa", "supabase"]);
      assert.equal(options.timeout, 15_000);
      assert.equal(options.killSignal, "SIGKILL");
      assert.equal(options.maxBuffer, 16_384);
      assert.equal(options.shell, undefined);
      callback(null, `go-keyring-base64:${Buffer.from(token).toString("base64")}\n`, "SECRET-stderr");
    },
  });
  assert.equal(actual, token);
  for (const killed of [true, false]) {
    await assert.rejects(loadManagementToken({ env: {}, platform: "darwin", execFileImpl: (_file, _args, _options, callback) => callback(Object.assign(new Error("SECRET-error"), { killed, stdout: token, stderr: token })) }), killed ? /keychain_timeout/ : /keychain_unavailable/);
  }
});

test("sanitizer keeps typed settings and template booleans, never arbitrary values", () => {
  const summary = sanitizeAuthConfiguration(fixture);
  assert.equal(summary.email_otp_length, 8);
  assert.equal(summary.email_otp_expiry_seconds, 3600);
  assert.equal(summary.email_send_frequency_seconds, 60);
  assert.equal(summary.google_enabled, false);
  assert.equal(summary.signup_enabled, true);
  assert.equal(summary.templates.confirmation.otp_token_present, true);
  assert.equal(summary.templates.magic_link.token_hash_present, true);
  assert.ok(!JSON.stringify(summary).includes("SECRET"));
  const malformed = sanitizeAuthConfiguration({ external_email_enabled: "SECRET", mailer_autoconfirm: "SECRET", external_google_enabled: 1, mailer_otp_length: "8", smtp_max_frequency: "https://secret.example", mailer_otp_exp: Infinity });
  assert.equal(malformed.email_enabled, null);
  assert.equal(malformed.email_autoconfirm, null);
  assert.equal(malformed.google_enabled, null);
  assert.equal(malformed.email_otp_length, null);
  assert.equal(malformed.email_send_frequency_seconds, null);
  assert.ok(!JSON.stringify(malformed).includes("SECRET"));
  for (const config of [null, [], {}, "SECRET"]) assert.throws(() => sanitizeAuthConfiguration(config), /invalid_auth_configuration/);
  for (const length of [5, 11, 6.5]) assert.equal(sanitizeAuthConfiguration({ mailer_otp_length: length }).email_otp_length, null);
});

test("inspection validates target before credential read and never follows redirects", async () => {
  await assert.rejects(inspectAuthConfiguration({ env: { ...targetEnv, NEXT_PUBLIC_SUPABASE_URL: "https://evil.example" }, credentialLoader: () => assert.fail("credentials read before target validation"), fetchImpl: () => assert.fail("network before target validation") }), /public_supabase_url_mismatch/);
  let calls = 0;
  const report = await inspectAuthConfiguration({
    env: { ...targetEnv, NEXT_PUBLIC_SUPABASE_URL: publicOrigin }, credentialLoader: async () => token,
    fetchImpl: async (url, options) => {
      calls += 1;
      assert.equal(url, endpoint);
      assert.equal(options.method, "GET");
      assert.equal(options.redirect, "error");
      assert.equal(options.credentials, "omit");
      assert.equal(options.headers.Authorization, `Bearer ${token}`);
      assert.equal(options.body, undefined);
      assert.equal(options.signal.aborted, false);
      return mockResponse();
    },
  });
  assert.equal(calls, 1);
  assert.equal(report.status, "ok");
  assert.equal(report.read_only, true);
  assert.ok(!JSON.stringify(report).includes("SECRET"));
  await assert.rejects(inspectAuthConfiguration({ env: targetEnv, credentialLoader: async () => token, fetchImpl: async () => ({ ...mockResponse(), redirected: true, json: () => assert.fail("redirect response must not be parsed") }) }), /management_http_error/);
  let errorSignal;
  await assert.rejects(inspectAuthConfiguration({ env: targetEnv, credentialLoader: async () => token, fetchImpl: async (_url, options) => {
    errorSignal = options.signal;
    return { status: 403, json: () => assert.fail("error body must not be read") };
  } }), /management_http_error/);
  assert.equal(errorSignal.aborted, true);
});

test("20-second deadline covers both hung fetch and hung JSON and aborts the request", async () => {
  for (const phase of ["fetch", "json"]) {
    let fireTimer;
    let signal;
    let cleared = false;
    const inspection = inspectAuthConfiguration({
      env: targetEnv, credentialLoader: async () => token,
      setTimer: (callback, delay) => { assert.equal(delay, 20_000); fireTimer = callback; return 17; },
      clearTimer: (timer) => { assert.equal(timer, 17); cleared = true; },
      fetchImpl: async (_url, options) => {
        signal = options.signal;
        if (phase === "fetch") return new Promise(() => {});
        return { ...mockResponse(), json: () => new Promise(() => {}) };
      },
    });
    await Promise.resolve();
    fireTimer();
    await assert.rejects(inspection, /management_request_timeout/);
    assert.equal(signal.aborted, true);
    assert.equal(cleared, true);
  }
});

test("CLI help and unknown flags never load credentials or call a network", async () => {
  const output = [];
  const dependencies = { env: targetEnv, write: (value) => output.push(value), writeError: (value) => output.push(value), credentialLoader: () => assert.fail("unexpected credentials"), fetchImpl: () => assert.fail("unexpected network") };
  assert.equal(await runCli(["--help"], dependencies), 0);
  assert.match(output.pop(), /read-only/);
  assert.equal(await runCli(["--write", "SECRET"], dependencies), 1);
  assert.ok(!output.pop().includes("SECRET"));
  assert.equal(await runCli(["--project-ref", "abcdefghijklmnopqrst"], dependencies), 1);
  assert.match(output.pop(), /project_ref_mismatch/);
});

test("CLI errors suppress server bodies, thrown secret messages and malformed JSON", async () => {
  for (const fetchImpl of [
    async () => ({ status: 403, text: () => assert.fail("error body must not be read"), json: () => assert.fail("error body must not be read") }),
    async () => { throw new Error(`SECRET Authorization: Bearer ${token}`); },
    async () => ({ ...mockResponse(), json: async () => { throw new Error("SECRET JSON parser"); } }),
  ]) {
    const output = [];
    assert.equal(await runCli([], { env: targetEnv, credentialLoader: async () => token, fetchImpl, write: () => assert.fail("error should not print success"), writeError: (value) => output.push(value) }), 1);
    assert.equal(output.length, 1);
    assert.ok(!output[0].includes("SECRET"));
    assert.ok(!output[0].includes(token));
    assert.equal(JSON.parse(output[0]).read_only, true);
  }
  const errors = [];
  assert.equal(await runCli([], { env: targetEnv, credentialLoader: async () => { throw new Error(`SECRET ${token}`); }, writeError: (value) => errors.push(value) }), 1);
  assert.equal(JSON.parse(errors[0]).code, "inspection_failed");
  assert.ok(!errors[0].includes(token));
});
