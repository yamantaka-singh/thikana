#!/usr/bin/env node
// Serve the production build locally with seeded KV, for Playwright, Lighthouse and visual checks.
//
//   1. `vite build` (skip with SKIP_BUILD=1)
//   2. `vite preview` on an internal 127.0.0.1 port — the built Worker runs in workerd with local KV
//   3. a compressing reverse proxy on the public port (PORT, default 4173), 127.0.0.1 only
//   4. import the sample feed with the nightly importer (shared/importer.ts, the same code
//      the GitHub Actions sync runs) and write it to local KV through Miniflare's local
//      explorer KV bulk API, via the proxy: the same [{key, value}] body as
//      `wrangler kv bulk put` and the Cloudflare API
//   5. confirm GET /api/blocks is 200, print `ready`, keep serving until stopped
//
// Why the proxy: in production Cloudflare's edge gzip/brotli-compresses text responses
// (the entry chunk ships at ~97 kB, not 305 kB); `vite preview` sends them uncompressed.
// Compressing here, the way the edge does, makes Lighthouse measure what production ships.
//
// The Worker has no cron (the nightly sync runs in GitHub Actions; docs/decisions/0001),
// so local KV is written directly. The local explorer route exists only in local preview.
// Child output is piped through a redactor so no credential is ever printed.

import { spawn, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer, request as forward } from "node:http";
import { createRequire } from "node:module";
import { createServer as createNetServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { pipeline } from "node:stream";
import { fileURLToPath } from "node:url";
import { createBrotliCompress, createGzip, constants as zlib } from "node:zlib";
import { runnerImport } from "vite";

const HOST = "127.0.0.1";
const DEFAULT_PORT = 4173;
// Media types the edge compresses (Cloudflare's list, trimmed to what this app serves).
const COMPRESSIBLE =
  /^(?:text\/[a-z0-9.+-]+|application\/(?:javascript|json|manifest\+json)|image\/svg\+xml)$/;
// Statuses that never carry a body; they pass through untouched.
const BODYLESS_STATUS = new Set([204, 304]);
// Connection-level headers: Node frames the client connection itself.
const HOP_BY_HOP = ["connection", "keep-alive", "transfer-encoding"];
// On-the-fly brotli: quality 5 compresses the 305 kB entry chunk to ~92 kB in ~5 ms; the
// default (11) gains ~8 kB but takes ~300 ms, stalling the chunk's first byte.
const BROTLI_QUALITY = 5;
const STARTUP_TIMEOUT_MS = 60_000;
const POLL_INTERVAL_MS = 250;
// Backstop for a transient non-2xx or network error on the first KV write. The known
// 502 ("owner of Worker is unavailable") is avoided at the source: each run gets its own
// throwaway dev registry (see main), so a stale entry from an earlier, killed run cannot be hit.
const SEED_ATTEMPTS = 5;
const SEED_BACKOFF_MS = 500;
const KV_BINDING = "KV";

const root = fileURLToPath(new URL("..", import.meta.url));
const fixturesDir = fileURLToPath(new URL("../fixtures", import.meta.url));
const importerModule = fileURLToPath(new URL("../shared/importer-io.ts", import.meta.url));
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

/** The id of the Worker's KV namespace, which the local explorer also uses locally. */
function readKvNamespaceId() {
  const config = JSON.parse(readFileSync(new URL("../dist/ssr/wrangler.json", import.meta.url)));
  const namespace = config.kv_namespaces?.find((ns) => ns.binding === KV_BINDING);
  if (typeof namespace?.id !== "string" || !/^[A-Za-z0-9_-]+$/.test(namespace.id)) {
    throw new Error(`dist/ssr/wrangler.json has no ${KV_BINDING} namespace`);
  }
  return namespace.id;
}

/** The sample feed as KV entries, through the nightly importer. */
async function importFixtures() {
  const { module: io } = await runnerImport(importerModule).catch(() => {
    throw new Error("could not load the importer");
  });
  try {
    return await io.seedEntries(fixturesDir);
  } catch (error) {
    throw new Error(`importer rejected the sample feed (${io.safeError(error)})`);
  }
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// ---------------------------------------------------------------------------
// Compressing reverse proxy (stands in for Cloudflare's edge compression)
// ---------------------------------------------------------------------------

/** `br` if the client accepts it, else `gzip`, else null. A `;q=0` entry refuses that coding. */
function pickEncoding(acceptEncoding) {
  if (typeof acceptEncoding !== "string") return null;
  const accepted = new Set();
  for (const entry of acceptEncoding.split(",")) {
    const [coding = "", ...params] = entry.split(";").map((part) => part.trim().toLowerCase());
    const q = params.find((param) => param.startsWith("q="));
    if (q === undefined || Number(q.slice(2)) > 0) accepted.add(coding);
  }
  if (accepted.has("br")) return "br";
  return accepted.has("gzip") ? "gzip" : null;
}

/** Whether the edge would compress this response: a full text body nobody encoded yet. */
function isCompressible(status, headers) {
  if (status < 200 || BODYLESS_STATUS.has(status) || headers["content-range"] !== undefined) {
    return false;
  }
  if (headers["content-encoding"] !== undefined || headers["content-length"] === "0") return false;
  if (/(?:^|,)\s*no-transform\s*(?:,|$)/i.test(headers["cache-control"] ?? "")) return false;
  const mediaType = (headers["content-type"] ?? "").split(";")[0].trim().toLowerCase();
  return COMPRESSIBLE.test(mediaType);
}

function varyWithAcceptEncoding(vary) {
  if (vary === undefined || vary.trim() === "") return "accept-encoding";
  return /(?:^|,)\s*(?:accept-encoding|\*)\s*(?:,|$)/i.test(vary)
    ? vary
    : `${vary}, accept-encoding`;
}

/** Upstream headers minus connection-level ones; when encoding, minus the stale length. */
function responseHeaders(upstream, encoding) {
  const dropped = encoding === null ? HOP_BY_HOP : [...HOP_BY_HOP, "content-length"];
  const kept = Object.fromEntries(
    Object.entries(upstream).filter(([name]) => !dropped.includes(name)),
  );
  if (encoding === null) return kept;
  return { ...kept, "content-encoding": encoding, vary: varyWithAcceptEncoding(kept.vary) };
}

function compressor(encoding) {
  return encoding === "br"
    ? createBrotliCompress({ params: { [zlib.BROTLI_PARAM_QUALITY]: BROTLI_QUALITY } })
    : createGzip();
}

/**
 * Forwards the request unchanged (method, path, headers, body) to `vite preview`. Text
 * responses go back compressed when the client accepts it; everything else is passed
 * through. HEAD gets the headers GET would get (RFC 9110 §9.3.2), with no body.
 */
function proxyRequest(targetPort, req, res) {
  const upstreamReq = forward(
    { host: HOST, port: targetPort, method: req.method, path: req.url, headers: req.headers },
    (upstream) => {
      const status = upstream.statusCode ?? 502;
      const encoding = isCompressible(status, upstream.headers)
        ? pickEncoding(req.headers["accept-encoding"])
        : null;
      res.writeHead(status, responseHeaders(upstream.headers, encoding));
      const transforms = encoding === null || req.method === "HEAD" ? [] : [compressor(encoding)];
      // pipeline destroys every stream on failure; the client sees a cut-off response.
      pipeline(upstream, ...transforms, res, (error) => {
        if (error) res.destroy();
      });
    },
  );
  // Only a generic 502 reaches the client: no internal error detail.
  upstreamReq.on("error", () => {
    if (res.headersSent) {
      res.destroy();
      return;
    }
    res.writeHead(502, { "content-type": "text/plain; charset=utf-8" });
    res.end("Bad gateway\n");
  });
  res.on("close", () => {
    if (!res.writableFinished) upstreamReq.destroy();
  });
  // A failed request body surfaces through upstreamReq's error handler above.
  pipeline(req, upstreamReq, () => {});
}

/** A port the OS reports free on HOST; `--strictPort` turns a lost race into a loud failure. */
function freePort() {
  return new Promise((resolve, reject) => {
    const probe = createNetServer();
    probe.once("error", reject);
    probe.listen(0, HOST, () => {
      const { port } = probe.address();
      probe.close(() => resolve(port));
    });
  });
}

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

async function writeKv(base, namespaceId, entries) {
  const url = `${base}/cdn-cgi/local/explorer/api/storage/kv/namespaces/${namespaceId}/bulk`;
  const res = await fetch(url, {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(entries),
  });
  const body = await res.json().catch(() => null);
  const failed = body?.result?.unsuccessful_keys ?? [];
  if (!res.ok || body?.success !== true || failed.length > 0) {
    throw new Error(`local KV write failed (HTTP ${res.status})`);
  }
  const check = await fetch(`${base}/api/blocks`);
  if (check.status !== 200) throw new Error(`/api/blocks is ${check.status} after seeding`);
}

// Retry on any failure (non-2xx, network error). Only the status or error class is
// ever reported: no response body, URL or header is logged.
async function seedKv(base, namespaceId, entries) {
  let lastMessage = "local KV write failed";
  for (let attempt = 1; attempt <= SEED_ATTEMPTS; attempt += 1) {
    try {
      await writeKv(base, namespaceId, entries);
      return;
    } catch (error) {
      lastMessage = error instanceof Error ? error.message : lastMessage;
      if (attempt < SEED_ATTEMPTS) await sleep(SEED_BACKOFF_MS * attempt);
    }
  }
  throw new Error(`${lastMessage} after ${SEED_ATTEMPTS} attempts`);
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
  let namespaceId;
  let entries;
  try {
    namespaceId = readKvNamespaceId();
    entries = await importFixtures();
  } catch (error) {
    fail(error instanceof Error ? error.message : "seed preparation failed");
  }
  const internalPort = await freePort();

  const registryDir = mkdtempSync(join(tmpdir(), "thikana-dev-registry-"));
  process.on("exit", () => rmSync(registryDir, { recursive: true, force: true }));

  const server = spawn(
    process.execPath,
    [viteBin, "preview", "--host", HOST, "--port", String(internalPort), "--strictPort"],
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
  // The proxy lives in this process and closes with it; the preview server is stopped
  // on every way out (its own exit, a signal, a startup failure).
  server.on("exit", (code) => process.exit(code ?? 1));
  process.on("exit", () => {
    if (server.exitCode === null && server.signalCode === null) server.kill("SIGTERM");
  });
  for (const signal of ["SIGINT", "SIGTERM"]) {
    process.on(signal, () => server.kill(signal));
  }

  const proxy = createServer((req, res) => proxyRequest(internalPort, req, res));
  proxy.on("error", (error) => fail(`proxy on port ${port} failed (${error.code ?? "error"})`));
  await new Promise((resolve) => proxy.listen(port, HOST, resolve));

  try {
    await waitForServer(`http://${HOST}:${internalPort}`);
    // Through the proxy: seeding also proves it forwards PUT bodies and serves /api/blocks.
    await seedKv(base, namespaceId, entries);
  } catch (error) {
    fail(error instanceof Error ? error.message : "startup failed");
  }
  process.stdout.write(`ready ${base}\n`);
}

main().catch((error) => fail(error instanceof Error ? error.message : "startup failed"));
