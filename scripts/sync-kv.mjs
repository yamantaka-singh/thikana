#!/usr/bin/env node
// The nightly sync, run by .github/workflows/sync.yml (and by hand):
//
//   SITE_URL=https://thikana.yamantakasingh.workers.dev npm run sync:kv
//
// Imports the feed (fixtures/ until M3), compares it with what SITE_URL serves now
// (read-only GETs; skipped on a 503 "never synced" or an unreachable site), validates
// it, and writes kv-bulk.json for `wrangler kv bulk put`. It never talks to KV itself.
// On any failure it prints one short, secret-free line, writes nothing and exits 1.
//
// Why Vite: the importer is TypeScript with extensionless imports, which Node's own
// type stripping cannot resolve; `runnerImport` loads it the way Vite loads vite.config.ts.

import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";

const OUT_FILE = fileURLToPath(new URL("../kv-bulk.json", import.meta.url));
const FIXTURES_DIR = fileURLToPath(new URL("../fixtures", import.meta.url));
const IO_MODULE = fileURLToPath(new URL("../shared/importer-io.ts", import.meta.url));

async function main() {
  const siteUrl = process.env.SITE_URL;
  if (!siteUrl) {
    process.stderr.write("sync:kv failed: SITE_URL is not set\n");
    process.exit(1);
  }
  const { module: io } = await runnerImport(IO_MODULE);
  try {
    const summary = await io.syncToFile({ siteUrl, fixturesDir: FIXTURES_DIR, outFile: OUT_FILE });
    const check = summary.regressionChecked ? "regression check passed" : "no regression check";
    process.stdout.write(
      `sync:kv ok: ${summary.keys} keys, ${summary.bytes} bytes → kv-bulk.json (${check})\n`,
    );
  } catch (error) {
    process.stderr.write(`sync:kv failed: ${io.safeError(error)}\n`);
    process.exit(1);
  }
}

main().catch(() => {
  process.stderr.write("sync:kv failed: could not load the importer\n");
  process.exit(1);
});
