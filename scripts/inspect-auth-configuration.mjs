import { execFile } from "node:child_process";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const MANAGEMENT_ORIGIN = "https://api.supabase.com";
const TOKEN_PATTERN = /^sbp_(oauth_)?[a-f0-9]{40}$/;
const KEYCHAIN_TIMEOUT_MS = 15_000;
const REQUEST_TIMEOUT_MS = 20_000;

const HELP = `Inspect Openbound's Supabase Auth configuration (read-only).

Usage: node scripts/inspect-auth-configuration.mjs [--project-ref <ref>]
       node --env-file-if-exists=apps/web/.env.local scripts/inspect-auth-configuration.mjs

Set OPENBOUND_DEVELOPMENT_PROJECT_REF and the matching NEXT_PUBLIC_SUPABASE_URL
(https://<ref>.supabase.co, with an optional trailing slash). There is no
default project. --project-ref is an additional check, not a replacement
for the configured development project. No env files are read automatically.

Credentials: SUPABASE_ACCESS_TOKEN, otherwise the existing macOS keychain item
service "Supabase CLI", account "supabase" (may prompt; 15-second timeout).
Accepts the CLI's sbp_ / sbp_oauth_ token formats and known go-keyring encodings.
No login, token creation, credential writes, or legacy token-file fallback occurs.

Makes one GET to ${MANAGEMENT_ORIGIN}/v1/projects/<ref>/config/auth
with a 20-second timeout and no redirects. Requires auth_config_read permission
(OAuth scope auth:read). Outputs only typed booleans, OTP settings, and status.
Never prints credentials, SMTP details, template bodies, or redirect lists.
No Auth config changes, account creation, or email sending are performed.
`;

class InspectionError extends Error {
  constructor(code, httpStatus) {
    super(code);
    this.code = code;
    this.httpStatus = httpStatus;
  }
}

export function resolveInspectionTarget(env = {}, explicitRef) {
  const projectRef = env.OPENBOUND_DEVELOPMENT_PROJECT_REF;
  if (typeof projectRef !== "string" || !/^[a-z]{20}$/.test(projectRef)) {
    throw new InspectionError("development_project_ref_required");
  }
  if (explicitRef !== undefined && explicitRef !== projectRef) {
    throw new InspectionError("project_ref_mismatch");
  }
  // Do not infer a target from an arbitrary URL or from a CLI argument.
  const origin = `https://${projectRef}.supabase.co`;
  const value = env.NEXT_PUBLIC_SUPABASE_URL;
  if (value !== origin && value !== `${origin}/`) {
    throw new InspectionError("public_supabase_url_mismatch");
  }
  return {
    projectRef,
    endpoint: `${MANAGEMENT_ORIGIN}/v1/projects/${projectRef}/config/auth`,
  };
}

function validateAccessToken(value) {
  if (typeof value !== "string" || !TOKEN_PATTERN.test(value) || /[\r\n]/.test(value)) {
    throw new InspectionError("invalid_management_token_format");
  }
  return value;
}

export function decodeCliCredential(value) {
  if (typeof value !== "string" || value.length > 512) {
    throw new InspectionError("invalid_management_token_format");
  }
  let decoded = value.replace(/\r?\n$/, "");
  if (decoded.startsWith("go-keyring-encoded:")) {
    const encoded = decoded.slice("go-keyring-encoded:".length);
    if (!/^(?:[a-fA-F0-9]{2})+$/.test(encoded)) {
      throw new InspectionError("invalid_management_token_format");
    }
    decoded = Buffer.from(encoded, "hex").toString("utf8");
  } else if (decoded.startsWith("go-keyring-base64:")) {
    const encoded = decoded.slice("go-keyring-base64:".length);
    const bytes = Buffer.from(encoded, "base64");
    if (!encoded || bytes.toString("base64") !== encoded) {
      throw new InspectionError("invalid_management_token_format");
    }
    decoded = bytes.toString("utf8");
  }
  return validateAccessToken(decoded);
}

export async function loadManagementToken({
  env = process.env,
  platform = process.platform,
  execFileImpl = execFile,
} = {}) {
  if (env.SUPABASE_ACCESS_TOKEN !== undefined) {
    return validateAccessToken(env.SUPABASE_ACCESS_TOKEN);
  }
  if (platform !== "darwin") {
    throw new InspectionError("management_credentials_unavailable");
  }
  return new Promise((resolveToken, reject) => {
    execFileImpl(
      "/usr/bin/security",
      ["find-generic-password", "-s", "Supabase CLI", "-wa", "supabase"],
      {
        encoding: "utf8",
        timeout: KEYCHAIN_TIMEOUT_MS,
        killSignal: "SIGKILL",
        maxBuffer: 16_384,
      },
      (error, stdout) => {
        if (error) {
          reject(new InspectionError(error.killed ? "keychain_timeout" : "keychain_unavailable"));
          return;
        }
        try {
          resolveToken(decodeCliCredential(stdout));
        } catch {
          reject(new InspectionError("invalid_management_token_format"));
        }
      },
    );
  });
}

const asBoolean = (value) => typeof value === "boolean" ? value : null;
const asInteger = (value, min, max) =>
  Number.isSafeInteger(value) && value >= min && value <= max ? value : null;
const isConfigured = (value) => typeof value === "string" ? value.trim().length > 0 : null;
const templateSummary = (value) => ({
  otp_token_present: typeof value === "string" ? /{{\s*\.Token\s*}}/.test(value) : null,
  confirmation_url_present: typeof value === "string" ? /{{\s*\.ConfirmationURL\s*}}/.test(value) : null,
  token_hash_present: typeof value === "string" ? /{{\s*\.TokenHash\s*}}/.test(value) : null,
});

export function sanitizeAuthConfiguration(config) {
  if (!config || typeof config !== "object" || Array.isArray(config) ||
      !["external_email_enabled", "external_google_enabled", "mailer_otp_length"].some(
        (key) => Object.hasOwn(config, key),
      )) {
    throw new InspectionError("invalid_auth_configuration");
  }
  const disabledSignup = asBoolean(config.disable_signup);
  return {
    email_enabled: asBoolean(config.external_email_enabled),
    signup_enabled: disabledSignup === null ? null : !disabledSignup,
    email_autoconfirm: asBoolean(config.mailer_autoconfirm),
    google_enabled: asBoolean(config.external_google_enabled),
    google_client_id_configured: isConfigured(config.external_google_client_id),
    google_secret_configured: isConfigured(config.external_google_secret),
    custom_smtp_host_configured: isConfigured(config.smtp_host),
    send_email_hook_enabled: asBoolean(config.hook_send_email_enabled),
    send_email_hook_uri_configured: isConfigured(config.hook_send_email_uri),
    email_otp_length: asInteger(config.mailer_otp_length, 6, 10),
    email_otp_expiry_seconds: asInteger(config.mailer_otp_exp, 1, 2_147_483_647),
    email_send_frequency_seconds: asInteger(config.smtp_max_frequency, 0, 2_147_483_647),
    email_rate_limit_per_hour: asInteger(config.rate_limit_email_sent, 0, 2_147_483_647),
    templates: {
      confirmation: templateSummary(config.mailer_templates_confirmation_content),
      magic_link: templateSummary(config.mailer_templates_magic_link_content),
    },
  };
}

export async function inspectAuthConfiguration({
  env = process.env,
  projectRef,
  credentialLoader = () => loadManagementToken({ env }),
  fetchImpl = globalThis.fetch,
  setTimer = setTimeout,
  clearTimer = clearTimeout,
} = {}) {
  const target = resolveInspectionTarget(env, projectRef);
  // The configured API origin is fixed and is never supplied by env or CLI.
  if (new URL(target.endpoint).origin !== MANAGEMENT_ORIGIN) {
    throw new InspectionError("invalid_management_origin");
  }
  const token = validateAccessToken(await credentialLoader());
  const controller = new AbortController();
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimer(() => {
      controller.abort();
      reject(new InspectionError("management_request_timeout"));
    }, REQUEST_TIMEOUT_MS);
  });
  try {
    const request = (async () => {
      const response = await fetchImpl(target.endpoint, {
        method: "GET",
        headers: { Authorization: `Bearer ${token}`, Accept: "application/json" },
        redirect: "error",
        credentials: "omit",
        cache: "no-store",
        signal: controller.signal,
      });
      const httpStatus = asInteger(response.status, 100, 599);
      if (httpStatus !== 200 || response.redirected === true) {
        throw new InspectionError("management_http_error", httpStatus);
      }
      const config = sanitizeAuthConfiguration(await response.json());
      return { status: "ok", read_only: true, project_ref: target.projectRef, http_status: httpStatus, config };
    })();
    return await Promise.race([request, timeout]);
  } catch (error) {
    if (error instanceof InspectionError) throw error;
    throw new InspectionError("management_request_failed");
  } finally {
    // Also stop an unconsumed non-200 body; clearing the timer alone would let
    // a slow error response keep the underlying transfer alive.
    controller.abort();
    clearTimer(timer);
  }
}

export async function runCli(argv = process.argv.slice(2), {
  write = console.log,
  writeError = console.error,
  ...dependencies
} = {}) {
  if (argv.length === 1 && (argv[0] === "--help" || argv[0] === "-h")) {
    write(HELP);
    return 0;
  }
  try {
    if (argv.length !== 0 && !(argv.length === 2 && argv[0] === "--project-ref")) {
      throw new InspectionError("invalid_arguments_use_help");
    }
    const report = await inspectAuthConfiguration({ ...dependencies, projectRef: argv[1] });
    write(JSON.stringify(report, null, 2));
    return 0;
  } catch (error) {
    const report = {
      status: "error",
      read_only: true,
      code: error instanceof InspectionError ? error.code : "inspection_failed",
    };
    if (error instanceof InspectionError && error.httpStatus !== undefined) {
      report.http_status = error.httpStatus;
    }
    writeError(JSON.stringify(report, null, 2));
    return 1;
  }
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  process.exitCode = await runCli();
}
