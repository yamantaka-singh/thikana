import { mkdir, mkdtemp, readdir, readFile, rm, stat, truncate, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { importFeed, type KvEntry, SyncFailure, safeError, toKvEntries } from "../shared/importer";
import {
  type Fetch,
  fetchPrevious,
  loadFeedFile,
  loadFixtures,
  MAX_FEED_BYTES,
  MAX_PREVIOUS_CHARS,
  PREVIOUS_TIMEOUT_MS,
  seedEntries,
  siteOrigin,
  staleBlockKeys,
  syncToFile,
} from "../shared/importer-io";

const failRename = vi.hoisted(() => ({ on: false }));

// Real fs, except that `rename` can be made to fail, to test the partial-file cleanup.
vi.mock("node:fs/promises", async (importOriginal) => {
  const fs = await importOriginal<typeof import("node:fs/promises")>();
  return {
    ...fs,
    rename: async (from: string, to: string) => {
      if (failRename.on) throw new Error("EXDEV");
      return fs.rename(from, to);
    },
  };
});

const SITE = "https://thikana.example.test";
const NOW = new Date("2026-12-17T20:30:00.000Z");
const LATER = new Date("2026-12-18T20:30:00.000Z");
const FIXTURES_DIR = fileURLToPath(new URL("../fixtures", import.meta.url));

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

async function writeFeed(dir: string, feed: ReturnType<typeof smallFeed>): Promise<void> {
  await writeFile(join(dir, "blocks.json"), JSON.stringify(feed.index));
  for (const file of feed.files) {
    await writeFile(join(dir, `${file.block}.json`), JSON.stringify(file));
  }
}

async function writeFeedFile(feed: unknown): Promise<void> {
  await writeFile(feedFile, JSON.stringify(feed));
}

/** What the live site serves after `feed` was stored: path → [status, body text]. */
function siteServing(feed: ReturnType<typeof smallFeed>): Map<string, [number, string]> {
  const entries = toKvEntries(importFeed(feed, null, NOW.toISOString()));
  const routes = new Map<string, [number, string]>();
  for (const { key, value } of entries) {
    if (key === "blocks") routes.set("/api/blocks", [200, value]);
    if (key.startsWith("block:")) routes.set(`/api/blocks/${key.slice(6)}`, [200, value]);
  }
  return routes;
}

function fetchFrom(routes: Map<string, [number, string]>) {
  return vi.fn<Fetch>(async (url) => {
    const { origin, pathname } = new URL(url);
    if (origin !== SITE) throw new Error(`unexpected origin ${origin}`);
    const [status, body] = routes.get(pathname) ?? [404, '{"error":"unknown block"}'];
    return new Response(body, { status, headers: { "content-type": "application/json" } });
  });
}

let dir: string;
let feedDir: string;
let feedFile: string;
let outFile: string;
let deleteFile: string;
const log = vi.fn<(line: string) => void>();

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "thikana-importer-"));
  feedDir = join(dir, "feed");
  feedFile = join(feedDir, "feed.json");
  outFile = join(dir, "kv-bulk.json");
  deleteFile = join(dir, "kv-delete.json");
  await mkdir(feedDir);
  log.mockReset();
  failRename.on = false;
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe("loadFixtures", () => {
  it("reads blocks.json as the index and every other .json file, sorted by name", async () => {
    const feed = smallFeed();
    await writeFeed(feedDir, { ...feed, files: [...feed.files].reverse() });
    await writeFile(join(feedDir, "notes.txt"), "not json");

    const raw = await loadFixtures(feedDir);

    expect(raw.index).toEqual(feed.index);
    expect(raw.files).toEqual(feed.files);
  });

  it("rejects when the index is missing", async () => {
    await expect(loadFixtures(feedDir)).rejects.toThrow();
  });

  it("reads the generated sample feed: the index plus one file per listed block", async () => {
    const raw = await loadFixtures(FIXTURES_DIR);
    const index = raw.index as { blocks: { id: string }[] };

    expect(raw.files).toHaveLength(index.blocks.length);
  });
});

describe("siteOrigin", () => {
  it("keeps only the https origin", () => {
    expect(siteOrigin(`${SITE}/some/path?q=1`)).toBe(SITE);
  });

  it.each([
    "http://thikana.example.test",
    "https://user:pass@thikana.example.test",
    "not a url",
    "",
    "file:///etc/passwd",
  ])("refuses %j without echoing it", (value) => {
    expect(() => siteOrigin(value)).toThrow(SyncFailure);
    try {
      siteOrigin(value);
    } catch (e) {
      expect(safeError(e)).toBe("SyncFailure:site_url_invalid");
    }
  });
});

describe("fetchPrevious", () => {
  it("reads the index and every block file with GET, no redirects, a timeout", async () => {
    const fetchMock = fetchFrom(siteServing(smallFeed(4)));
    const timeout = vi.spyOn(AbortSignal, "timeout");

    const previous = await fetchPrevious(SITE, fetchMock, log);

    expect(previous?.blockIds).toEqual(["A1", "B3"]);
    expect([...(previous?.busyByBlock ?? [])]).toEqual([
      ["A1", 4],
      ["B3", 4],
    ]);
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([
      `${SITE}/api/blocks`,
      `${SITE}/api/blocks/A1`,
      `${SITE}/api/blocks/B3`,
    ]);
    for (const [, init] of fetchMock.mock.calls) {
      expect(init.redirect).toBe("error");
      expect(init.method ?? "GET").toBe("GET");
      expect(init.signal).toBeInstanceOf(AbortSignal);
    }
    expect(timeout).toHaveBeenCalledWith(PREVIOUS_TIMEOUT_MS);
    expect(log).not.toHaveBeenCalled();
  });

  it("a never-synced site (503) means no previous data, with a log line", async () => {
    const fetchMock = fetchFrom(new Map([["/api/blocks", [503, '{"error":"not synced"}']]]));

    expect(await fetchPrevious(SITE, fetchMock, log)).toBeNull();
    expect(log).toHaveBeenCalledWith(expect.stringContaining("HTTP 503"));
    expect(log).toHaveBeenCalledWith(expect.stringContaining("regression check skipped"));
  });

  it("an unreachable site means no previous data; the log names only the error class", async () => {
    const fetchMock = vi.fn<Fetch>().mockRejectedValue(new TypeError("fetch failed: SECRET"));

    expect(await fetchPrevious(SITE, fetchMock, log)).toBeNull();
    const line = String(log.mock.calls[0]?.[0]);
    expect(line).toContain("TypeError");
    expect(line).toContain("regression check skipped");
    expect(line).not.toContain("SECRET");
  });

  it("an invalid, unparseable or oversized index means no previous data", async () => {
    for (const body of ['{"blocks":"nope"}', "{not json", "x".repeat(MAX_PREVIOUS_CHARS + 1)]) {
      const fetchMock = fetchFrom(new Map([["/api/blocks", [200, body]]]));

      expect(await fetchPrevious(SITE, fetchMock, log)).toBeNull();
    }
    expect(log).toHaveBeenCalledTimes(3);
  });

  it.each([500, 403])(
    "fails on HTTP %i for the index: an outage must not skip the guards",
    async (status) => {
      const fetchMock = fetchFrom(new Map([["/api/blocks", [status, "{}"]]]));

      await expect(fetchPrevious(SITE, fetchMock, log)).rejects.toThrow(
        new SyncFailure(`previous_http_${status}`),
      );
    },
  );

  it("a missing (404) or invalid block file is skipped for that block only", async () => {
    const routes = siteServing(smallFeed(4));
    routes.delete("/api/blocks/A1");
    routes.set("/api/blocks/B3", [200, '{"block":"B3","junk":true}']);

    const previous = await fetchPrevious(SITE, fetchFrom(routes), log);

    expect(previous?.blockIds).toEqual(["A1", "B3"]);
    expect(previous?.busyByBlock.size).toBe(0);
  });

  it("fails when a block file answers 5xx", async () => {
    const routes = siteServing(smallFeed(4));
    routes.set("/api/blocks/B3", [500, '{"error":"unavailable"}']);

    await expect(fetchPrevious(SITE, fetchFrom(routes), log)).rejects.toThrow(
      new SyncFailure("previous_http_500"),
    );
  });

  it("fails when a block file cannot be fetched", async () => {
    const routes = siteServing(smallFeed(4));
    const fetchMock = vi.fn<Fetch>(async (url, init) => {
      if (url.endsWith("/B3")) throw new TypeError("fetch failed");
      return fetchFrom(routes)(url, init);
    });

    await expect(fetchPrevious(SITE, fetchMock, log)).rejects.toThrow(TypeError);
  });

  it("refuses a non-https site before any request", async () => {
    const fetchMock = vi.fn<Fetch>();

    await expect(fetchPrevious("http://x.test", fetchMock, log)).rejects.toThrow(SyncFailure);
    expect(fetchMock).not.toHaveBeenCalled();
  });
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

describe("syncToFile", () => {
  async function readJson<T>(file: string): Promise<T> {
    return JSON.parse(await readFile(file, "utf8")) as T;
  }

  function sync(fetchMock: Fetch, extra: { allowShrink?: boolean; now?: Date } = {}) {
    return syncToFile({
      siteUrl: SITE,
      feedFile,
      outFile,
      deleteFile,
      fetch: fetchMock,
      log,
      ...extra,
    });
  }

  /** smallFeed with only its first block. */
  function oneBlockFeed(): ReturnType<typeof smallFeed> {
    const feed = smallFeed(4);
    return { index: { blocks: feed.index.blocks.slice(0, 1) }, files: feed.files.slice(0, 1) };
  }

  it("writes the wrangler bulk file: block keys, blocks, sync, JSON text values, owner-only", async () => {
    await writeFeedFile(smallFeed(4));

    const summary = await sync(fetchFrom(siteServing(smallFeed(4))), { now: LATER });

    const bulk = await readJson<KvEntry[]>(outFile);
    expect(bulk.map((e) => e.key)).toEqual(["block:A1", "block:B3", "blocks", "sync"]);
    expect(Object.keys(bulk[0] ?? {})).toEqual(["key", "value"]);
    expect(JSON.parse(bulk[3]?.value ?? "")).toEqual({ ok: true, at: LATER.toISOString() });
    expect(JSON.parse(bulk[2]?.value ?? "").updatedAt).toBe(LATER.toISOString());
    expect(JSON.stringify(bulk)).not.toContain("PRIVATE-");
    expect(await readJson(deleteFile)).toEqual([]);
    expect(summary).toEqual({
      keys: 4,
      bytes: (await stat(outFile)).size,
      regressionChecked: true,
      staleKeys: 0,
    });
    expect((await stat(outFile)).mode & 0o077).toBe(0);
    expect((await stat(deleteFile)).mode & 0o077).toBe(0);
    expect(await readdir(dir)).toEqual(["feed", "kv-bulk.json", "kv-delete.json"]);
  });

  it("on a first run (503) writes the files without the regression check or stale keys", async () => {
    await writeFeedFile(smallFeed(1));

    const summary = await sync(fetchFrom(new Map([["/api/blocks", [503, "{}"]]])));

    expect(summary.regressionChecked).toBe(false);
    expect(summary.staleKeys).toBeNull();
    expect(await readJson(outFile)).toHaveLength(4);
    expect(await readJson(deleteFile)).toEqual([]);
    expect(log).toHaveBeenCalledWith("sync: no live index to compare; kv-delete list is empty");
  });

  it("a regression writes nothing and removes stale output files", async () => {
    await writeFile(outFile, "stale");
    await writeFile(deleteFile, "stale");
    await writeFeedFile(smallFeed(1));

    const run = sync(fetchFrom(siteServing(smallFeed(4))));

    await expect(run).rejects.toThrow(new SyncFailure("busy_dropped"));
    expect(await readdir(dir)).toEqual(["feed"]);
  });

  it("refuses a feed with fewer blocks than the live site unless allowShrink is set", async () => {
    await writeFeedFile(oneBlockFeed());

    await expect(sync(fetchFrom(siteServing(smallFeed(4))))).rejects.toThrow(
      new SyncFailure("block_count_dropped"),
    );
    expect(await readdir(dir)).toEqual(["feed"]);
  });

  it("allowShrink skips the shrink guards, logs it, and lists the dropped blocks for deletion", async () => {
    await writeFeedFile(oneBlockFeed());

    const summary = await sync(fetchFrom(siteServing(smallFeed(4))), { allowShrink: true });

    expect((await readJson<KvEntry[]>(outFile)).map((e) => e.key)).toEqual([
      "block:A1",
      "blocks",
      "sync",
    ]);
    expect(await readJson(deleteFile)).toEqual(["block:B3"]);
    expect(summary).toMatchObject({ regressionChecked: false, staleKeys: 1 });
    expect(log).toHaveBeenCalledWith(expect.stringMatching(/ALLOW_SHRINK=1.*SKIPPED/));
  });

  it("allowShrink still validates the feed", async () => {
    const feed = oneBlockFeed();
    const [first] = feed.files;
    if (first?.busy[0]) first.busy[0].end = "09:00";
    await writeFeedFile(feed);

    const error = await sync(fetchFrom(siteServing(smallFeed(4))), { allowShrink: true }).catch(
      (e: unknown) => e,
    );

    expect(safeError(error)).toMatch(/^SyncFailure:custom@files\.0\.busy\.0\.end/);
    expect(await readdir(dir)).toEqual(["feed"]);
  });

  it("an invalid feed writes nothing and fails with a log-safe code", async () => {
    const feed = smallFeed(1);
    const [first] = feed.files;
    if (first?.busy[0]) first.busy[0].start = "PRIVATE-25:00";
    await writeFeedFile(feed);

    const error = await sync(fetchFrom(new Map([["/api/blocks", [503, "{}"]]]))).catch(
      (e: unknown) => e,
    );

    expect(safeError(error)).toMatch(/^SyncFailure:invalid_format@files\.0\.busy\.0\.start/);
    expect(safeError(error)).not.toContain("PRIVATE");
    expect(await readdir(dir)).toEqual(["feed"]);
  });

  it("a failed write leaves no partial file behind", async () => {
    await writeFeedFile(smallFeed(1));
    failRename.on = true;

    await expect(sync(fetchFrom(new Map([["/api/blocks", [503, "{}"]]])))).rejects.toThrow();
    expect(await readdir(dir)).toEqual(["feed"]);
  });
});

describe("staleBlockKeys", () => {
  it("lists the live blocks the new index drops, in the live order", () => {
    const previous = { blockIds: ["A1", "B3", "C2"], busyByBlock: new Map<string, number>() };
    expect(staleBlockKeys(previous, ["B3"])).toEqual(["block:A1", "block:C2"]);
    expect(staleBlockKeys(previous, ["A1", "B3", "C2", "D9"])).toEqual([]);
  });
});

describe("seedEntries", () => {
  it("imports the feed with no regression baseline, stamped with the given time", async () => {
    await writeFeed(feedDir, smallFeed(2));

    const entries = await seedEntries(feedDir, NOW);

    expect(entries.map((e) => e.key)).toEqual(["block:A1", "block:B3", "blocks", "sync"]);
    expect(JSON.parse(entries[3]?.value ?? "")).toEqual({ ok: true, at: NOW.toISOString() });
  });
});
