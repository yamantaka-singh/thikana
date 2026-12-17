import { defineScheduled } from "void";
import { env } from "void/env";
import { kv } from "void/kv";
import { z } from "zod";
import {
  BlockFileSchema,
  BlockIndexSchema,
  MAX_BLOCKS,
  MAX_BUSY_PER_BLOCK,
  MAX_ERROR_LENGTH,
  MAX_EXAM_WEEKS,
  MAX_ROOMS_PER_BLOCK,
} from "../shared/schema";
import type { BlockFile } from "../shared/types";

// Nightly at 02:00 IST (20:30 UTC).
export const cron = "30 20 * * *";

// Nightly importer: feed → parse → keep lecture rooms → copy only the public
// §6.3 fields → validate → write KV. On any failure the previous data stays,
// `sync` records a redacted error and the alert webhook is called.
//
// Until the real IT feed (M3), the feed is the fake timetable in fixtures/.

/** The raw feed: the block index plus one file per block. Untrusted. */
export type RawFeed = { index: unknown; files: unknown[] };

export type SyncStatus = { ok: true; at: string } | { ok: false; at: string; error: string };

/** Only rooms of this kind are public. Labs, restricted rooms and anything unknown are dropped. */
const PUBLIC_ROOM_KIND = "lecture";
/** Reject a sync whose total classes fall below this share of the stored total. */
const MIN_BUSY_KEPT_RATIO = 0.5;
/** The alert webhook call is aborted after this long. */
export const ALERT_TIMEOUT_MS = 10_000;
const MAX_RAW_TEXT = 200;
const SAFE_ERROR_CHARS = /[^A-Za-z0-9_.@:-]/g;
/** Built-in error class names (TypeError, SyntaxError, AbortError, …). */
const STANDARD_ERROR_NAME = /^([A-Z][A-Za-z]{0,40})?Error$/;

// Raw feed schema (fixture format; replaced with the real feed's in M3).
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

/** A failure the importer detects itself. `code` is a fixed identifier. */
class SyncFailure extends Error {
  constructor(readonly code: string) {
    super(code);
    this.name = "SyncFailure";
  }
}

/**
 * A log- and alert-safe description of a failure: Zod issues as `code@path`,
 * otherwise the error's name. Never the message, input values, URLs or tokens.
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

type Previous = { blockCount: number; busyByBlock: Map<string, number> };

/**
 * The stored data the regression guards compare against. A missing,
 * unreadable or invalid `blocks` value means "no previous data" (guards
 * skipped); so does an unreadable or invalid block file, for that block.
 */
async function readPrevious(): Promise<Previous | null> {
  const index = BlockIndexSchema.safeParse(await readKv("blocks"));
  if (!index.success) return null;

  const counts = await Promise.all(
    index.data.blocks.map(async ({ id }) => {
      const file = BlockFileSchema.safeParse(await readKv(`block:${id}`));
      return file.success ? ([id, file.data.busy.length] as const) : null;
    }),
  );
  return {
    blockCount: index.data.blocks.length,
    busyByBlock: new Map(counts.filter((entry) => entry !== null)),
  };
}

async function readKv(key: string): Promise<unknown> {
  try {
    return await kv.get(key);
  } catch (e) {
    console.warn(`sync: stored ${key} unreadable (${safeError(e)}); treated as no previous data`);
    return null;
  }
}

/**
 * Refuse feeds that shrink suspiciously: fewer blocks, a block whose classes
 * vanish, or less than half the classes overall.
 *
 * If a drop is legitimate (blocks removed, a term ends), fix it by hand:
 * delete the `blocks` key in KV, then re-run the sync.
 */
function checkRegression(previous: Previous, files: BlockFile[]): void {
  if (files.length < previous.blockCount) throw new SyncFailure("block_count_dropped");
  for (const file of files) {
    const before = previous.busyByBlock.get(file.block) ?? 0;
    if (before > 0 && file.busy.length === 0) throw new SyncFailure("block_emptied");
  }
  const total = (counts: Iterable<number>) => [...counts].reduce((sum, n) => sum + n, 0);
  const before = total(previous.busyByBlock.values());
  const after = total(files.map((file) => file.busy.length));
  if (after < before * MIN_BUSY_KEPT_RATIO) throw new SyncFailure("busy_dropped");
}

async function sendAlert(error: string, at: string): Promise<void> {
  const url = env.ALERT_WEBHOOK_URL;
  if (!url) return;
  const content = `Thikana sync failed at ${at}: ${error}. Feed status: null. Previous data kept.`;
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ content, allowed_mentions: { parse: [] } }),
      redirect: "error",
      signal: AbortSignal.timeout(ALERT_TIMEOUT_MS),
    });
    if (!res.ok) console.error(`sync: alert webhook returned status ${res.status}`);
  } catch (e) {
    console.error(`sync: alert webhook failed (${safeError(e)})`);
  }
}

async function recordFailure(e: unknown, at: string): Promise<SyncStatus> {
  const status: SyncStatus = { ok: false, at, error: safeError(e) };
  console.error(`sync failed: ${status.error}`);
  try {
    await kv.put("sync", status);
  } catch (writeError) {
    console.error(`sync: could not record the failure (${safeError(writeError)})`);
  }
  await sendAlert(status.error, at);
  return status;
}

/** Import `raw` into KV. Never throws: failures are recorded in `sync` and alerted. */
export async function sync(raw: RawFeed, now = new Date()): Promise<SyncStatus> {
  const at = now.toISOString();
  try {
    const { index, files } = normalise(raw, at);
    const previous = await readPrevious();
    if (previous) checkRegression(previous, files);

    for (const file of files) await kv.put(`block:${file.block}`, file);
    await kv.put("blocks", index);
    const status: SyncStatus = { ok: true, at };
    await kv.put("sync", status);
    return status;
  } catch (e) {
    return recordFailure(e, at);
  }
}

const INDEX_FIXTURE = "../fixtures/blocks.json";
const fixtureModules = import.meta.glob<unknown>("../fixtures/*.json", {
  eager: true,
  import: "default",
});

/** The fake feed: fixtures/blocks.json plus every fixtures/<block>.json. */
export function loadFixtures(): RawFeed {
  const files = Object.entries(fixtureModules)
    .filter(([path]) => path !== INDEX_FIXTURE)
    .map(([, data]) => data);
  return { index: fixtureModules[INDEX_FIXTURE], files };
}

export default defineScheduled(async (controller) => {
  await sync(loadFixtures(), new Date(controller.scheduledTime));
});
