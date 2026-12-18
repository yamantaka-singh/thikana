import { z } from "zod";
import {
  BlockFileSchema,
  BlockIndexSchema,
  MAX_BLOCKS,
  MAX_BUSY_PER_BLOCK,
  MAX_ERROR_LENGTH,
  MAX_EXAM_WEEKS,
  MAX_ROOMS_PER_BLOCK,
} from "./schema";
import type { BlockFile, BlockIndex } from "./types";

// Importer core, pure: feed → parse → keep lecture rooms → copy only the
// public §6.3 fields → validate → compare with the stored data → KV entries.
// No Void imports and no I/O: shared/importer-io.ts feeds it, scripts/sync-kv.mjs
// runs it (by hand, on a feed from scripts/pdf-to-feed.py), and scripts/serve-seeded.mjs
// uses it to seed local KV. On any failure it throws a SyncFailure and nothing is written.

/** The raw feed: the block index plus one file per block. Untrusted. */
export type RawFeed = { index: unknown; files: unknown[] };

/** Stored under `sync` after a successful import. Failures are not stored (see the ADR). */
export type SyncStatus = { ok: true; at: string };

export type ImportResult = { index: BlockIndex; files: BlockFile[]; status: SyncStatus };

/**
 * What the regression guards compare against: the data the site serves now. `blockIds`
 * also names the stored blocks a new feed drops (their `block:<id>` keys go stale).
 */
export type Previous = { blockIds: readonly string[]; busyByBlock: ReadonlyMap<string, number> };

/** One `wrangler kv bulk put` / KV bulk API item. `value` is the JSON text Void's `kv.get` decodes. */
export type KvEntry = { key: string; value: string };

/** Only rooms of this kind are public. Labs, restricted rooms and anything unknown are dropped. */
const PUBLIC_ROOM_KIND = "lecture";
/** Reject a sync whose total classes fall below this share of the stored total. */
const MIN_BUSY_KEPT_RATIO = 0.5;
const MAX_RAW_TEXT = 200;
const SAFE_ERROR_CHARS = /[^A-Za-z0-9_.@:-]/g;
/** Built-in error class names (TypeError, SyntaxError, AbortError, …). */
const STANDARD_ERROR_NAME = /^([A-Z][A-Za-z]{0,40})?Error$/;

// Raw feed schema: the sample fixtures and scripts/pdf-to-feed.py both write it.
// It only checks types and bounds sizes; formats are checked on the output.
const rawText = z.string().max(MAX_RAW_TEXT);

const RawIndexSchema = z.object({
  blocks: z.array(z.object({ id: rawText, name: rawText })).max(MAX_BLOCKS),
  examWeeks: z
    .array(z.object({ from: rawText, to: rawText }))
    .max(MAX_EXAM_WEEKS)
    .optional(),
});

const RawFileSchema = z.object({
  block: rawText,
  rooms: z
    .array(z.object({ id: rawText, floor: z.number(), kind: rawText }))
    .max(MAX_ROOMS_PER_BLOCK),
  busy: z
    .array(
      z.object({
        room: rawText,
        day: z.number(),
        start: rawText,
        end: rawText,
        // Private. Parsed only to bound their size; never copied.
        section: rawText.optional(),
        subject: rawText.optional(),
        faculty: rawText.optional(),
      }),
    )
    .max(MAX_BUSY_PER_BLOCK),
});

const RawFeedSchema = z.object({
  index: RawIndexSchema,
  files: z.array(RawFileSchema).max(MAX_BLOCKS),
});

const OutputSchema = z.object({
  index: BlockIndexSchema,
  files: z.array(BlockFileSchema).max(MAX_BLOCKS),
});

type RawFile = z.infer<typeof RawFileSchema>;
type Output = z.infer<typeof OutputSchema>;

/**
 * The importer's only failure type. `code` is log-safe: a fixed identifier such
 * as `block_emptied`, or Zod issues as `code@path` (never input values).
 */
export class SyncFailure extends Error {
  constructor(readonly code: string) {
    super(code);
    this.name = "SyncFailure";
  }
}

/**
 * A log-safe description of a failure: Zod issues as `code@path`, otherwise the
 * error's name. Never the message, input values, URLs or tokens.
 */
export function safeError(e: unknown): string {
  return describe(e).replace(SAFE_ERROR_CHARS, "").slice(0, MAX_ERROR_LENGTH) || "UnknownError";
}

function describe(e: unknown): string {
  if (e instanceof z.ZodError) {
    return e.issues.map((issue) => `${issue.code}@${issue.path.map(String).join(".")}`).join(":");
  }
  if (e instanceof SyncFailure) return `SyncFailure:${e.code}`;
  if (e instanceof Error) return STANDARD_ERROR_NAME.test(e.name) ? e.name : "Error";
  return "UnknownError";
}

/** Keep lecture rooms and their classes, copying only the §6.3 fields. */
function toBlockFile(file: RawFile, at: string): unknown {
  const allRooms = new Set(file.rooms.map((room) => room.id));
  if (file.busy.some((entry) => !allRooms.has(entry.room))) throw new SyncFailure("unknown_room");

  const rooms = file.rooms.filter((room) => room.kind === PUBLIC_ROOM_KIND);
  const publicRooms = new Set(rooms.map((room) => room.id));
  return {
    block: file.block,
    updatedAt: at,
    rooms: rooms.map(({ id, floor }) => ({ id, floor })),
    busy: file.busy
      .filter((entry) => publicRooms.has(entry.room))
      .map(({ room, day, start, end }) => ({ room, day, start, end })),
  };
}

function normalise(raw: RawFeed, at: string): Output {
  const feed = RawFeedSchema.parse(raw);
  const listed = new Set(feed.index.blocks.map((block) => block.id));
  const fileByBlock = new Map<string, RawFile>();
  for (const file of feed.files) {
    if (!listed.has(file.block)) throw new SyncFailure("unlisted_block_file");
    if (fileByBlock.has(file.block)) throw new SyncFailure("duplicate_block_file");
    fileByBlock.set(file.block, file);
  }

  const files = feed.index.blocks.map(({ id }) => {
    const file = fileByBlock.get(id);
    if (!file) throw new SyncFailure("missing_block_file");
    return toBlockFile(file, at);
  });
  const { examWeeks } = feed.index;
  const index = {
    updatedAt: at,
    blocks: feed.index.blocks.map(({ id, name }) => ({ id, name })),
    ...(examWeeks ? { examWeeks: examWeeks.map(({ from, to }) => ({ from, to })) } : {}),
  };
  return OutputSchema.parse({ index, files });
}

/**
 * The regression baseline from stored values: the `blocks` index and the block
 * files by id. An invalid index means "no previous data" (guards skipped); an
 * invalid or missing block file is skipped for that block only.
 */
export function toPrevious(index: unknown, files: ReadonlyMap<string, unknown>): Previous | null {
  const parsed = BlockIndexSchema.safeParse(index);
  if (!parsed.success) return null;

  const counts = parsed.data.blocks.flatMap(({ id }) => {
    const file = BlockFileSchema.safeParse(files.get(id));
    return file.success ? [[id, file.data.busy.length] as const] : [];
  });
  return { blockIds: parsed.data.blocks.map(({ id }) => id), busyByBlock: new Map(counts) };
}

/**
 * Refuse feeds that shrink suspiciously: fewer blocks, a block whose classes
 * vanish, or less than half the classes overall.
 *
 * If a drop is legitimate (blocks removed, a new real timetable replaces the sample),
 * run the sync once with ALLOW_SHRINK=1 (scripts/sync-kv.mjs), which passes no
 * baseline here; validation still runs in full.
 */
function checkRegression(previous: Previous, files: BlockFile[]): void {
  if (files.length < previous.blockIds.length) throw new SyncFailure("block_count_dropped");
  for (const file of files) {
    const before = previous.busyByBlock.get(file.block) ?? 0;
    if (before > 0 && file.busy.length === 0) throw new SyncFailure("block_emptied");
  }
  const total = (counts: Iterable<number>) => [...counts].reduce((sum, n) => sum + n, 0);
  const before = total(previous.busyByBlock.values());
  const after = total(files.map((file) => file.busy.length));
  if (after < before * MIN_BUSY_KEPT_RATIO) throw new SyncFailure("busy_dropped");
}

/**
 * Import `raw` as of `at` (ISO 8601). `previous` null skips the regression
 * guards (first run). Throws only SyncFailure; Zod errors arrive as their
 * `code@path` description.
 */
export function importFeed(raw: RawFeed, previous: Previous | null, at: string): ImportResult {
  try {
    const { index, files } = normalise(raw, at);
    if (previous) checkRegression(previous, files);
    return { index, files, status: { ok: true, at } };
  } catch (e) {
    if (e instanceof SyncFailure) throw e;
    throw new SyncFailure(safeError(e));
  }
}

/** Every `block:<id>`, then `blocks`, then `sync`, as JSON text. */
export function toKvEntries({ index, files, status }: ImportResult): KvEntry[] {
  return [
    ...files.map((file) => ({ key: `block:${file.block}`, value: JSON.stringify(file) })),
    { key: "blocks", value: JSON.stringify(index) },
    { key: "sync", value: JSON.stringify(status) },
  ];
}
