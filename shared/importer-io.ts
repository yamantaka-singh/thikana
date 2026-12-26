import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  importFeed,
  type Previous,
  type RawFeed,
  SyncFailure,
  safeError,
  toPrevious,
} from "./importer";
import type { BlockIndex } from "./types";

// Files around the pure importer (shared/importer.ts), for Node only: run by
// scripts/import-feed.mjs, never by the app.

// Re-exported so a script that loads only this module describes failures with the
// same SyncFailure class the importer throws.
export { safeError };

/** A feed file larger than this is refused (a converted PDF is ~150 kB). */
export const MAX_FEED_BYTES = 20_000_000;
const INDEX_FILE = "blocks.json";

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

/** The timetable in `dataDir` now. Fails when it cannot be read: the shrink guards need it. */
async function readCurrent(dataDir: string): Promise<Previous> {
  const read = async (name: string): Promise<unknown> =>
    JSON.parse(await readFile(join(dataDir, name), "utf8"));
  let current: Previous | null = null;
  try {
    const index = (await read(INDEX_FILE)) as BlockIndex;
    const files = await Promise.all(
      index.blocks.map(async ({ id }) => [id, await read(`${id}.json`)] as const),
    );
    current = toPrevious(index, new Map(files));
  } catch {
    // Missing or not JSON: reported below like any other unreadable data.
  }
  if (!current || current.busyByBlock.size < current.blockIds.length) {
    throw new SyncFailure("current_data_unreadable");
  }
  return current;
}

export type ImportOptions = {
  feedFile: string;
  /** The data the site has now (public/data); only read. */
  dataDir: string;
  /** Where the new files go: `blocks.json` and one `<block>.json` each. */
  outDir: string;
  /** Skip the shrink guards (missing block, emptied block, class total). Validation still runs. */
  allowShrink?: boolean;
  now?: Date;
};

export type ImportSummary = {
  blocks: { id: string; halls: number; classes: number }[];
  /** Blocks the site has now that the new feed drops. */
  removed: string[];
};

/** Indented, so a new timetable reads as a normal git diff. */
const toText = (value: unknown): string => `${JSON.stringify(value, null, 2)}\n`;

/** Imports the feed, checked against `dataDir`, into `outDir`. An invalid feed writes nothing. */
export async function importFeedFile(options: ImportOptions): Promise<ImportSummary> {
  const { feedFile, dataDir, outDir, allowShrink = false, now = new Date() } = options;
  const raw = await loadFeedFile(feedFile);
  const current = await readCurrent(dataDir);
  const { index, files } = importFeed(raw, allowShrink ? null : current, now.toISOString());

  await mkdir(outDir, { recursive: true });
  await Promise.all([
    writeFile(join(outDir, INDEX_FILE), toText(index)),
    ...files.map((file) => writeFile(join(outDir, `${file.block}.json`), toText(file))),
  ]);
  const kept = new Set(files.map((file) => file.block));
  return {
    blocks: files.map((f) => ({ id: f.block, halls: f.rooms.length, classes: f.busy.length })),
    removed: current.blockIds.filter((id) => !kept.has(id)),
  };
}
