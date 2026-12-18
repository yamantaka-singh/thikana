import { readdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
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

// I/O around the pure importer (shared/importer.ts), for Node only: the sync run by
// hand (scripts/sync-kv.mjs) and local seeding (scripts/serve-seeded.mjs).
// Never imported by the Worker or the app.

// Re-exported so a script that loads only this module describes failures with the
// same SyncFailure class the importer throws.
export { safeError };

/** Each GET to the live site is aborted after this long. */
export const PREVIOUS_TIMEOUT_MS = 10_000;
/** A stored value larger than this is treated as unreadable (the real files are ~100 kB). */
export const MAX_PREVIOUS_CHARS = 5_000_000;
/** A feed file larger than this is refused (a converted PDF is ~150 kB). */
export const MAX_FEED_BYTES = 20_000_000;
const INDEX_FILE = "blocks.json";

export type Fetch = (url: string, init: RequestInit) => Promise<Response>;
export type Log = (line: string) => void;

export type SyncToFileOptions = {
  siteUrl: string;
  /** The raw feed, `{ index, files }` (scripts/pdf-to-feed.py writes one). */
  feedFile: string;
  outFile: string;
  /** Written with the `block:<id>` keys the live site has and the new feed drops. */
  deleteFile: string;
  /** Skip the shrink guards (block count, emptied block, class total). Validation still runs. */
  allowShrink?: boolean;
  now?: Date;
  fetch?: Fetch;
  log?: Log;
};

export type SyncSummary = {
  keys: number;
  bytes: number;
  regressionChecked: boolean;
  /** Stale keys written to deleteFile; null when the live site gave no index to compare. */
  staleKeys: number | null;
};

/**
 * The sample feed: `<dir>/blocks.json` plus every other `<dir>/*.json`, by name.
 */
export async function loadFixtures(dir: string): Promise<RawFeed> {
  const names = (await readdir(dir))
    .filter((name) => name.endsWith(".json") && name !== INDEX_FILE)
    .sort();
  const read = async (name: string): Promise<unknown> =>
    JSON.parse(await readFile(join(dir, name), "utf8"));
  return { index: await read(INDEX_FILE), files: await Promise.all(names.map(read)) };
}

/**
 * One raw feed file, `{ index, files }`, as scripts/pdf-to-feed.py writes it.
 * Size-capped; the importer validates everything inside.
 */
export async function loadFeedFile(path: string): Promise<RawFeed> {
  const info = await stat(path).catch(() => null);
  if (!info?.isFile()) throw new SyncFailure("feed_file_missing");
  if (info.size > MAX_FEED_BYTES) throw new SyncFailure("feed_file_too_large");
  let feed: unknown;
  try {
    feed = JSON.parse(await readFile(path, "utf8"));
  } catch {
    throw new SyncFailure("feed_file_invalid");
  }
  if (typeof feed !== "object" || feed === null || !("index" in feed) || !("files" in feed)) {
    throw new SyncFailure("feed_file_invalid");
  }
  if (!Array.isArray(feed.files)) throw new SyncFailure("feed_file_invalid");
  return { index: feed.index, files: feed.files };
}

/** `block:<id>` for every block the live site lists that the new index does not. */
export function staleBlockKeys(previous: Previous, kept: readonly string[]): string[] {
  const keep = new Set(kept);
  return previous.blockIds.filter((id) => !keep.has(id)).map((id) => `block:${id}`);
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

/** Write `text` to `file` via a `.partial` file, owner-only; no partial file is left on failure. */
async function writeAtomic(file: string, text: string): Promise<void> {
  const partial = `${file}.partial`;
  try {
    await writeFile(partial, text, { encoding: "utf8", mode: 0o600 });
    await rename(partial, file);
  } catch (e) {
    await rm(partial, { force: true });
    throw e;
  }
}

/**
 * The sync, minus the KV write: import the feed, check it against the live site,
 * and write `outFile` as a `wrangler kv bulk put` file plus `deleteFile` as a
 * `wrangler kv bulk delete` file (stale block keys). Old output files are
 * removed first; on failure nothing is written and the error is rethrown
 * (describe it with `safeError`).
 */
export async function syncToFile(options: SyncToFileOptions): Promise<SyncSummary> {
  const { siteUrl, feedFile, outFile, deleteFile, allowShrink = false, now = new Date() } = options;
  const log = options.log ?? console.warn;
  await rm(outFile, { force: true });
  await rm(deleteFile, { force: true });
  const raw = await loadFeedFile(feedFile);
  const previous = await fetchPrevious(siteUrl, options.fetch ?? fetch, log);
  if (allowShrink) {
    log("sync: ALLOW_SHRINK=1, shrink guards SKIPPED (block count, emptied blocks, class total)");
  }
  const result = importFeed(raw, allowShrink ? null : previous, now.toISOString());
  const entries = toKvEntries(result);
  const stale = previous
    ? staleBlockKeys(
        previous,
        result.index.blocks.map(({ id }) => id),
      )
    : [];
  if (!previous) log("sync: no live index to compare; kv-delete list is empty");

  const text = JSON.stringify(entries);
  await writeAtomic(outFile, text);
  try {
    await writeAtomic(deleteFile, JSON.stringify(stale));
  } catch (e) {
    await rm(outFile, { force: true });
    throw e;
  }
  return {
    keys: entries.length,
    bytes: Buffer.byteLength(text),
    regressionChecked: previous !== null && !allowShrink,
    staleKeys: previous ? stale.length : null,
  };
}
