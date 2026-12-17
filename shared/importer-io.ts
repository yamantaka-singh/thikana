import { readdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  importFeed,
  type KvEntry,
  type Previous,
  type RawFeed,
  SyncFailure,
  safeError,
  toKvEntries,
  toPrevious,
} from "./importer";
import { BlockIndexSchema } from "./schema";

// I/O around the pure importer (shared/importer.ts), for Node only: the nightly
// GitHub Actions job (scripts/sync-kv.mjs) and local seeding (scripts/serve-seeded.mjs).
// Never imported by the Worker or the app.

// Re-exported so a script that loads only this module describes failures with the
// same SyncFailure class the importer throws.
export { safeError };

/** Each GET to the live site is aborted after this long. */
export const PREVIOUS_TIMEOUT_MS = 10_000;
/** A stored value larger than this is treated as unreadable (the real files are ~100 kB). */
export const MAX_PREVIOUS_CHARS = 5_000_000;
const INDEX_FILE = "blocks.json";

export type Fetch = (url: string, init: RequestInit) => Promise<Response>;
export type Log = (line: string) => void;

export type SyncToFileOptions = {
  siteUrl: string;
  fixturesDir: string;
  outFile: string;
  now?: Date;
  fetch?: Fetch;
  log?: Log;
};

export type SyncSummary = { keys: number; bytes: number; regressionChecked: boolean };

/**
 * The fake feed: `<dir>/blocks.json` plus every other `<dir>/*.json`, by name.
 *
 * ponytail: M3 swaps this for the IT feed fetch (IT_FEED_URL / IT_FEED_TOKEN as
 * workflow secrets, with a response-size cap); the RawFeed shape stays.
 */
export async function loadFixtures(dir: string): Promise<RawFeed> {
  const names = (await readdir(dir))
    .filter((name) => name.endsWith(".json") && name !== INDEX_FILE)
    .sort();
  const read = async (name: string): Promise<unknown> =>
    JSON.parse(await readFile(join(dir, name), "utf8"));
  return { index: await read(INDEX_FILE), files: await Promise.all(names.map(read)) };
}

/** `https://host` with no path, query or credentials; anything else is refused. */
export function siteOrigin(siteUrl: string): string {
  let url: URL;
  try {
    url = new URL(siteUrl);
  } catch {
    throw new SyncFailure("site_url_invalid");
  }
  if (url.protocol !== "https:" || url.username !== "" || url.password !== "") {
    throw new SyncFailure("site_url_invalid");
  }
  return url.origin;
}

type Fetched = { status: number; body: unknown };

async function getJson(fetchImpl: Fetch, url: string): Promise<Fetched> {
  const res = await fetchImpl(url, {
    headers: { accept: "application/json" },
    redirect: "error",
    signal: AbortSignal.timeout(PREVIOUS_TIMEOUT_MS),
  });
  if (res.status !== 200) {
    await res.body?.cancel();
    return { status: res.status, body: null };
  }
  const text = await res.text();
  if (text.length > MAX_PREVIOUS_CHARS) return { status: res.status, body: null };
  try {
    return { status: res.status, body: JSON.parse(text) };
  } catch {
    return { status: res.status, body: null };
  }
}

/**
 * The data the live site serves now, read through its public API (read-only GETs).
 * Returns null, and the regression guards are skipped, when the site was never
 * synced (503), is unreachable, or serves an invalid index. A block file that is
 * missing (404) or invalid is skipped for that block. Any other status fails:
 * an API outage must not switch the guards off.
 */
export async function fetchPrevious(
  siteUrl: string,
  fetchImpl: Fetch = fetch,
  log: Log = console.warn,
): Promise<Previous | null> {
  const origin = siteOrigin(siteUrl);
  let index: Fetched;
  try {
    index = await getJson(fetchImpl, `${origin}/api/blocks`);
  } catch (e) {
    log(`sync: ${origin} unreachable (${safeError(e)}); regression check skipped`);
    return null;
  }
  if (index.status === 503) {
    log(`sync: ${origin} has no data yet (HTTP 503); regression check skipped`);
    return null;
  }
  if (index.status !== 200) throw new SyncFailure(`previous_http_${index.status}`);
  const parsed = BlockIndexSchema.safeParse(index.body);
  if (!parsed.success) {
    log(`sync: ${origin} serves an invalid index; regression check skipped`);
    return null;
  }

  const files = await Promise.all(
    parsed.data.blocks.map(async ({ id }) => {
      const file = await getJson(fetchImpl, `${origin}/api/blocks/${encodeURIComponent(id)}`);
      if (file.status !== 200 && file.status !== 404) {
        throw new SyncFailure(`previous_http_${file.status}`);
      }
      return [id, file.body] as const;
    }),
  );
  return toPrevious(index.body, new Map(files));
}

/** The KV entries for a fresh local KV: the fixtures, no regression baseline. */
export async function seedEntries(fixturesDir: string, now = new Date()): Promise<KvEntry[]> {
  return toKvEntries(importFeed(await loadFixtures(fixturesDir), null, now.toISOString()));
}

/**
 * The nightly sync, minus the KV write: import the feed, check it against the
 * live site, and write `outFile` as a `wrangler kv bulk put` file. Any old
 * `outFile` is removed first; on failure nothing is written and the error is
 * rethrown (describe it with `safeError`).
 */
export async function syncToFile(options: SyncToFileOptions): Promise<SyncSummary> {
  const { siteUrl, fixturesDir, outFile, now = new Date(), log = console.warn } = options;
  await rm(outFile, { force: true });
  const raw = await loadFixtures(fixturesDir);
  const previous = await fetchPrevious(siteUrl, options.fetch ?? fetch, log);
  const entries = toKvEntries(importFeed(raw, previous, now.toISOString()));

  const text = JSON.stringify(entries);
  const partial = `${outFile}.partial`;
  try {
    await writeFile(partial, text, { encoding: "utf8", mode: 0o600 });
    await rename(partial, outFile);
  } catch (e) {
    await rm(partial, { force: true });
    throw e;
  }
  return {
    keys: entries.length,
    bytes: Buffer.byteLength(text),
    regressionChecked: previous !== null,
  };
}
