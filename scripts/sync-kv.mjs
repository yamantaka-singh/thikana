#!/usr/bin/env node
// The sync, run by hand (the nightly job is off: it would put sample data back):
//
//   FEED_FILE=/path/outside/the/repo/feed.json SITE_URL=https://thikana.yamantakasingh.workers.dev npm run sync:kv
//
// Imports the feed (FEED_FILE, as written by scripts/pdf-to-feed.py; required, so a run
// can never put the sample fixtures back over real data), compares it with what SITE_URL serves now (read-only GETs; skipped
// on a 503 "never synced" or an unreachable site), validates it, and writes
//   kv-bulk.json   for `wrangler kv bulk put`
//   kv-delete.json for `wrangler kv bulk delete`: the block:<id> keys SITE_URL lists
//                  that the new feed drops
// It never talks to KV itself. ALLOW_SHRINK=1 skips the shrink guards (fewer blocks,
// an emptied block, under half the classes) for one deliberate run, such as replacing
// the sample data with a real timetable; full validation still runs.
// On any failure it prints one short, secret-free line, writes nothing and exits 1.
//
// Why Vite: the importer is TypeScript with extensionless imports, which Node's own
// type stripping cannot resolve; `runnerImport` loads it the way Vite loads vite.config.ts.

import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";

const OUT_FILE = fileURLToPath(new URL("../kv-bulk.json", import.meta.url));
const DELETE_FILE = fileURLToPath(new URL("../kv-delete.json", import.meta.url));
const IO_MODULE = fileURLToPath(new URL("../shared/importer-io.ts", import.meta.url));

function fail(reason) {
  process.stderr.write(`sync:kv failed: ${reason}\n`);
  process.exit(1);
}

/** The run's settings from the environment; exits on a bad value. */
function settings(env) {
  if (!env.SITE_URL) fail("SITE_URL is not set");
  const shrink = env.ALLOW_SHRINK ?? "";
  if (shrink !== "" && shrink !== "1") fail("ALLOW_SHRINK must be 1 or unset");
  if (!env.FEED_FILE) fail("FEED_FILE is not set (the feed from scripts/pdf-to-feed.py)");
  return { siteUrl: env.SITE_URL, allowShrink: shrink === "1", feedFile: resolve(env.FEED_FILE) };
}

async function main() {
  const { siteUrl, allowShrink, feedFile } = settings(process.env);
  const { module: io } = await runnerImport(IO_MODULE);
  try {
    const summary = await io.syncToFile({
      feedFile,
      siteUrl,
      allowShrink,
      outFile: OUT_FILE,
      deleteFile: DELETE_FILE,
    });
    const check = allowShrink
      ? "ALLOW_SHRINK=1: shrink guards skipped"
      : summary.regressionChecked
        ? "regression check passed"
        : "no regression check";
    const stale = summary.staleKeys === null ? "unknown" : summary.staleKeys;
    process.stdout.write(
      `sync:kv ok: ${summary.keys} keys, ${summary.bytes} bytes → kv-bulk.json; ` +
        `${stale} stale keys → kv-delete.json (${check})\n`,
    );
  } catch (error) {
    fail(io.safeError(error));
  }
}

main().catch(() => fail("could not load the importer"));
