#!/usr/bin/env node
// Serve the production build locally with seeded KV, for Playwright and visual checks.
//
//   1. `vite build` (skip with SKIP_BUILD=1)
//   2. `vite preview` on 127.0.0.1 only — the built Worker runs in workerd with local KV
//   3. run the Worker's cron once through Miniflare's local explorer API
//   4. confirm GET /api/blocks is 200, print `ready`, keep serving until stopped
//
// The production build has no dev-trigger token: its /__void/scheduled needs CRON_SECRET,
// which is unset locally (401). The local explorer route exists only in local preview.
// Child output is piped through a redactor so no trigger credential is ever printed.

import { spawn, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const HOST = "127.0.0.1";
const DEFAULT_PORT = 4173;
const STARTUP_TIMEOUT_MS = 60_000;
const POLL_INTERVAL_MS = 250;
// Backstop for a transient non-2xx or network error on the first cron trigger. The known
// 502 ("owner of Worker is unavailable") is avoided at the source: each run gets its own
// throwaway dev registry (see main), so a stale entry from an earlier, killed run cannot be hit.
const CRON_ATTEMPTS = 5;
const CRON_BACKOFF_MS = 500;

const root = fileURLToPath(new URL("..", import.meta.url));
// `vite/bin/vite.js` is not in vite's package exports; locate it from package.json.
const vitePackageJson = createRequire(import.meta.url).resolve("vite/package.json");
const viteBin = join(dirname(vitePackageJson), JSON.parse(readFileSync(vitePackageJson)).bin.vite);

function parsePort(raw) {
  if (raw === undefined || raw === "") return DEFAULT_PORT;
  const port = Number(raw);
  if (!Number.isInteger(port) || port < 1024 || port > 65535) {
    throw new Error("PORT must be an integer between 1024 and 65535");
  }
  return port;
}

function redact(text) {
  return text
    .replace(/(x-void-(?:dev-trigger|internal):\s*)\S+/gi, "$1<redacted>")
    .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, "<redacted>");
}

function fail(message) {
  process.stderr.write(`serve-seeded: ${message}\n`);
  process.exit(1);
}

function readWorkerConfig() {
  const config = JSON.parse(readFileSync(new URL("../dist/ssr/wrangler.json", import.meta.url)));
  const cron = config.triggers?.crons?.[0];
  if (typeof config.name !== "string" || typeof cron !== "string") {
    throw new Error("dist/ssr/wrangler.json has no worker name or cron trigger");
  }
  return { name: config.name, cron };
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function waitForServer(base) {
  const deadline = Date.now() + STARTUP_TIMEOUT_MS;
  while (Date.now() < deadline) {
    try {
      await fetch(`${base}/api/blocks`);
      return;
    } catch {
      await sleep(POLL_INTERVAL_MS);
    }
  }
  throw new Error(`server did not start within ${STARTUP_TIMEOUT_MS} ms`);
}

async function triggerCron(base, worker) {
  const url = `${base}/cdn-cgi/local/explorer/api/local/scheduled?worker=${encodeURIComponent(worker.name)}`;
  const res = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ cron: worker.cron }),
  });
  const body = await res.json().catch(() => null);
  if (!res.ok || body?.success !== true || body?.result?.outcome !== "ok") {
    throw new Error(`cron trigger failed (HTTP ${res.status})`);
  }
  const check = await fetch(`${base}/api/blocks`);
  if (check.status !== 200) throw new Error(`/api/blocks is ${check.status} after seeding`);
}

// Retry on any failure (non-2xx, network error). Only the status or error class is
// ever reported: no response body, URL or header is logged.
async function runCron(base, worker) {
  let lastMessage = "cron trigger failed";
  for (let attempt = 1; attempt <= CRON_ATTEMPTS; attempt += 1) {
    try {
      await triggerCron(base, worker);
      return;
    } catch (error) {
      lastMessage = error instanceof Error ? error.message : lastMessage;
      if (attempt < CRON_ATTEMPTS) await sleep(CRON_BACKOFF_MS * attempt);
    }
  }
  throw new Error(`${lastMessage} after ${CRON_ATTEMPTS} attempts`);
}

async function main() {
  const port = parsePort(process.env.PORT);
  const base = `http://${HOST}:${port}`;

  if (process.env.SKIP_BUILD !== "1") {
    const build = spawnSync(process.execPath, [viteBin, "build"], {
      cwd: root,
      stdio: ["ignore", "ignore", "inherit"],
    });
    if (build.status !== 0) fail("vite build failed");
  }
  const worker = readWorkerConfig();

  const registryDir = mkdtempSync(join(tmpdir(), "thikana-dev-registry-"));
  process.on("exit", () => rmSync(registryDir, { recursive: true, force: true }));

  const server = spawn(
    process.execPath,
    [viteBin, "preview", "--host", HOST, "--port", String(port), "--strictPort"],
    {
      cwd: root,
      env: { ...process.env, X_LOCAL_EXPLORER: "true", CLOUDFLARE_DEV_REGISTRY_PATH: registryDir },
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  for (const stream of [server.stdout, server.stderr]) {
    stream.setEncoding("utf8");
    stream.on("data", (chunk) => process.stderr.write(redact(chunk)));
  }
  server.on("exit", (code) => process.exit(code ?? 1));
  for (const signal of ["SIGINT", "SIGTERM"]) {
    process.on(signal, () => server.kill(signal));
  }

  try {
    await waitForServer(base);
    await runCron(base, worker);
  } catch (error) {
    server.kill("SIGTERM");
    fail(error instanceof Error ? error.message : "startup failed");
  }
  process.stdout.write(`ready ${base}\n`);
}

main().catch((error) => fail(error instanceof Error ? error.message : "startup failed"));
