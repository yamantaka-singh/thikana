#!/usr/bin/env node
// Turns a feed from scripts/pdf-to-feed.py into the site's timetable files:
//
//   node scripts/import-feed.mjs <feed.json> <out-dir>
//
// Compared with public/data, so a feed that loses blocks or most classes is refused;
// ALLOW_SHRINK=1 skips that for one deliberate run (full validation still runs).
// Prints what it found. On failure it prints one line, writes nothing and exits 1.
// scripts/load-timetable.sh runs this and then publishes.
//
// Why Vite: the importer is TypeScript with extensionless imports, which Node's own
// type stripping cannot resolve; `runnerImport` loads it the way Vite loads vite.config.ts.

import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";

const here = (path) => fileURLToPath(new URL(path, import.meta.url));

function fail(reason) {
  process.stderr.write(`import failed: ${reason}\n`);
  process.exit(1);
}

const [feedFile, outDir] = process.argv.slice(2);
if (!feedFile || !outDir) fail("usage: import-feed.mjs <feed.json> <out-dir>");
const shrink = process.env.ALLOW_SHRINK ?? "";
if (shrink !== "" && shrink !== "1") fail("ALLOW_SHRINK must be 1 or unset");

const { module: io } = await runnerImport(here("../shared/importer-io.ts"));
try {
  const { blocks, removed } = await io.importFeedFile({
    feedFile,
    outDir,
    dataDir: here("../public/data"),
    allowShrink: shrink === "1",
  });
  for (const { id, halls, classes } of blocks) {
    process.stdout.write(`${id}: ${halls} halls, ${classes} classes a week\n`);
  }
  if (removed.length > 0) {
    process.stdout.write(`These blocks will be REMOVED from the site: ${removed.join(" ")}\n`);
  }
} catch (error) {
  fail(io.safeError(error));
}
