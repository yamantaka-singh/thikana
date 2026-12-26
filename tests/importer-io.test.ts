import { mkdir, mkdtemp, readdir, readFile, rm, truncate, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { SyncFailure } from "../shared/importer";
import { importFeedFile, loadFeedFile, MAX_FEED_BYTES } from "../shared/importer-io";
import { BlockFileSchema, BlockIndexSchema } from "../shared/schema";

const NOW = new Date("2026-12-17T20:30:00.000Z");
const LATER = new Date("2026-12-18T20:30:00.000Z");

type Room = { id: string; floor: number; kind: string };
type Busy = { room: string; day: number; start: string; end: string; faculty: string };
type RawFile = { block: string; rooms: Room[]; busy: Busy[] };

/** A small valid feed: two blocks, one lecture room and one lab each, `classes` classes per block. */
function smallFeed(classes = 4): {
  index: { blocks: { id: string; name: string }[] };
  files: RawFile[];
} {
  const ids = ["A1", "B3"];
  return {
    index: { blocks: ids.map((id) => ({ id, name: `Block ${id}` })) },
    files: ids.map((block) => ({
      block,
      rooms: [
        { id: `${block}-101`, floor: 1, kind: "lecture" },
        { id: `${block}-102`, floor: 1, kind: "lab" },
      ],
      busy: Array.from({ length: classes }, (_, i) => ({
        room: `${block}-101`,
        day: i + 1,
        start: "09:30",
        end: "10:20",
        faculty: "PRIVATE-F",
      })),
    })),
  };
}

let dir: string;
let feedDir: string;
let feedFile: string;
let dataDir: string;
let outDir: string;

async function writeFeedFile(feed: unknown): Promise<void> {
  await writeFile(feedFile, JSON.stringify(feed));
}

const readJson = async (path: string): Promise<unknown> => JSON.parse(await readFile(path, "utf8"));

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "thikana-importer-"));
  feedDir = join(dir, "feed");
  feedFile = join(feedDir, "feed.json");
  dataDir = join(dir, "data");
  outDir = join(dir, "out");
  await mkdir(feedDir);
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe("loadFeedFile", () => {
  it("reads one { index, files } feed file", async () => {
    await writeFeedFile(smallFeed(1));

    const feed = await loadFeedFile(feedFile);

    expect(feed.index).toEqual(smallFeed(1).index);
    expect(feed.files).toHaveLength(2);
  });

  it("refuses a missing, oversized or malformed feed file with a fixed code", async () => {
    await expect(loadFeedFile(join(dir, "none.json"))).rejects.toThrow(
      new SyncFailure("feed_file_missing"),
    );
    await expect(loadFeedFile(feedDir)).rejects.toThrow(new SyncFailure("feed_file_missing"));

    await writeFile(feedFile, "");
    await truncate(feedFile, MAX_FEED_BYTES + 1);
    await expect(loadFeedFile(feedFile)).rejects.toThrow(new SyncFailure("feed_file_too_large"));

    for (const text of ["{not json", "null", "[]", '{"index":{}}', '{"index":{},"files":{}}']) {
      await writeFile(feedFile, text);
      await expect(loadFeedFile(feedFile)).rejects.toThrow(new SyncFailure("feed_file_invalid"));
    }
  });
});

describe("importFeedFile", () => {
  /** Puts `feed` in place as the site's current data. */
  async function publish(feed: ReturnType<typeof smallFeed>): Promise<void> {
    await mkdir(dataDir);
    await writeFile(
      join(dataDir, "blocks.json"),
      JSON.stringify({ updatedAt: NOW.toISOString(), blocks: feed.index.blocks }),
    );
    for (const { block, busy } of feed.files) {
      const file = {
        block,
        updatedAt: NOW.toISOString(),
        rooms: [{ id: `${block}-101`, floor: 1 }],
        busy: busy.map(({ room, day, start, end }) => ({ room, day, start, end })),
      };
      await writeFile(join(dataDir, `${block}.json`), JSON.stringify(file));
    }
  }

  const run = (extra: { allowShrink?: boolean } = {}) =>
    importFeedFile({ feedFile, dataDir, outDir, now: LATER, ...extra });

  function oneBlockFeed(): ReturnType<typeof smallFeed> {
    const feed = smallFeed();
    return { index: { blocks: feed.index.blocks.slice(0, 1) }, files: feed.files.slice(0, 1) };
  }

  it("writes blocks.json and one file per block, without private fields, and says what it wrote", async () => {
    await publish(smallFeed());
    await writeFeedFile(smallFeed());

    const summary = await run();

    expect((await readdir(outDir)).sort()).toEqual(["A1.json", "B3.json", "blocks.json"]);
    expect(BlockIndexSchema.parse(await readJson(join(outDir, "blocks.json"))).updatedAt).toBe(
      LATER.toISOString(),
    );
    const text = await readFile(join(outDir, "B3.json"), "utf8");
    expect(BlockFileSchema.parse(JSON.parse(text)).busy).toHaveLength(4);
    expect(text).not.toContain("PRIVATE-");
    expect(summary).toEqual({
      blocks: [
        { id: "A1", halls: 1, classes: 4 },
        { id: "B3", halls: 1, classes: 4 },
      ],
      removed: [],
    });
  });

  it("refuses a feed that drops a block and writes nothing; allowShrink lets it through and names it", async () => {
    await publish(smallFeed());
    await writeFeedFile(oneBlockFeed());

    await expect(run()).rejects.toThrow("block_count_dropped");
    await expect(readdir(outDir)).rejects.toThrow();

    expect((await run({ allowShrink: true })).removed).toEqual(["B3"]);
    expect((await readdir(outDir)).sort()).toEqual(["A1.json", "blocks.json"]);
  });

  it("allowShrink still validates the feed", async () => {
    await publish(smallFeed());
    const feed = smallFeed();
    for (const file of feed.files) for (const entry of file.busy) entry.start = "25:00";
    await writeFeedFile(feed);

    await expect(run({ allowShrink: true })).rejects.toThrow("invalid_format@");
    await expect(readdir(outDir)).rejects.toThrow();
  });

  it.each([
    ["missing", async () => {}],
    [
      "not JSON",
      async () => publish(smallFeed()).then(() => writeFile(join(dataDir, "B3.json"), "{")),
    ],
    [
      "invalid",
      async () => publish(smallFeed()).then(() => writeFile(join(dataDir, "B3.json"), "{}")),
    ],
  ])(
    "fails when the current data is %s: the shrink guards must not switch off",
    async (_n, arrange) => {
      await arrange();
      await writeFeedFile(smallFeed());

      await expect(run()).rejects.toThrow("current_data_unreadable");
      await expect(readdir(outDir)).rejects.toThrow();
    },
  );
});

describe("public/data, the timetable the site ships", () => {
  const DATA = fileURLToPath(new URL("../public/data", import.meta.url));

  it("is a valid index and exactly one valid file per listed block", async () => {
    const index = BlockIndexSchema.parse(await readJson(join(DATA, "blocks.json")));
    const ids = index.blocks.map((b) => b.id);

    expect((await readdir(DATA)).sort()).toEqual(
      [...ids.map((id) => `${id}.json`), "blocks.json"].sort(),
    );
    for (const id of ids) {
      // Strict schema: a staff name, section or subject field would fail here.
      expect(BlockFileSchema.parse(await readJson(join(DATA, `${id}.json`))).block).toBe(id);
    }
  });
});
