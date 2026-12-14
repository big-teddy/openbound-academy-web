import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { cp, mkdir, mkdtemp, rm, symlink } from "node:fs/promises";
import { createRequire } from "node:module";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { setTimeout as delay } from "node:timers/promises";
import { runLearningContinuity } from "./learning-continuity.mjs";

const appRoot = fileURLToPath(new URL("../", import.meta.url));
const repoRoot = resolve(appRoot, "../..");
const next = createRequire(import.meta.url).resolve("next/dist/bin/next");
const sandbox = await mkdtemp(join(tmpdir(), "openbound-learning-e2e-"));
let server;
let passed = false;

// Copy only build inputs. Neither .env files, current .next, nor credentials in
// the calling shell may reach this fixture server or the browser application.
const env = {
  PATH: process.env.PATH,
  ...(process.env.SystemRoot ? { SystemRoot: process.env.SystemRoot } : {}),
  TMPDIR: sandbox,
  TEMP: sandbox,
  TMP: sandbox,
  NEXT_TELEMETRY_DISABLED: "1",
  OPENBOUND_LOCAL_CATALOG_PILOT: "1",
  OPENBOUND_LOCAL_ROLLING_SNAPSHOT: "current",
};

async function availablePort() {
  const socket = createServer();
  socket.listen(0, "127.0.0.1");
  await once(socket, "listening");
  const { port } = socket.address();
  socket.close();
  await once(socket, "close");
  return port;
}

try {
  const cwd = join(sandbox, "apps/web");
  await mkdir(cwd, { recursive: true });
  await Promise.all([
    ...["src", "public", "package.json", "next.config.ts", "tsconfig.json"].map((name) => (
      cp(join(appRoot, name), join(cwd, name), { recursive: true })
    )),
    ...["package.json", "pnpm-lock.yaml", "pnpm-workspace.yaml"].map((name) => (
      cp(join(repoRoot, name), join(sandbox, name))
    )),
    symlink(join(appRoot, "node_modules"), join(cwd, "node_modules"), "junction"),
    symlink(join(repoRoot, "node_modules"), join(sandbox, "node_modules"), "junction"),
  ]);
  const port = await availablePort();
  const origin = `http://127.0.0.1:${port}`;
  // Use the application's real development-only QA alias. A production build
  // must never expose this catalog when the database is absent.
  server = spawn(process.execPath, [next, "dev", "--webpack", "--hostname", "127.0.0.1", "--port", String(port)],
    { cwd, env, stdio: ["ignore", "pipe", "pipe"] });
  let serverOutput = "";
  for (const stream of [server.stdout, server.stderr]) {
    stream.on("data", (chunk) => { serverOutput = (serverOutput + String(chunk)).slice(-12000); });
  }
  const serverClosed = once(server, "close");
  // Register immediately, while preserving any spawn failure for the wait below.
  serverClosed.catch(() => {});
  const deadline = Date.now() + 90000;
  let readiness;
  while (!readiness && server.exitCode === null && !server.signalCode && Date.now() < deadline) {
    readiness = await Promise.race([
      fetch(`${origin}/api/ready`, { signal: AbortSignal.timeout(8000) }).catch(() => undefined),
      serverClosed.then(() => undefined),
    ]);
    if (!readiness) await delay(150);
  }
  assert.ok(readiness, serverOutput || "Local fixture server did not start");
  assert.equal(readiness.status, 503, `Fixture must not be release-ready.\n${serverOutput}`);
  const { checks } = await readiness.json();
  assert.equal(checks?.supabaseConfiguration, false, "Fixture server must not have a database connection");
  assert.equal(checks?.publishedCatalog, false, "Fixture server must not load published data");
  // Compile both routes before opening multiple tabs. A first compilation
  // during the race can trigger a refresh unrelated to the storage protocol.
  for (const path of ["/my-learning", "/learn/yale-devn-1150-fall-2026/lecture-18"]) {
    const warm = await fetch(origin + path, { redirect: "error", signal: AbortSignal.timeout(45000) });
    assert.equal(warm.status, 200, path);
    await warm.arrayBuffer();
  }
  console.log(`Isolated development server: ${origin} (no database; catalog fixture only)`);
  try {
    await runLearningContinuity(origin, sandbox);
  } catch (error) {
    console.error(serverOutput);
    throw error;
  }
  passed = true;
} finally {
  if (server && server.exitCode === null && !server.signalCode) {
    const done = once(server, "close").catch(() => {});
    server.kill("SIGTERM");
    const stopper = setTimeout(() => server.kill("SIGKILL"), 5000);
    stopper.unref();
    await done;
    clearTimeout(stopper);
  }
  if (passed) {
    await rm(sandbox, { recursive: true, force: true, maxRetries: 2 });
  } else {
    console.error(`Fixture and any failure screenshots retained at ${sandbox}`);
  }
}
