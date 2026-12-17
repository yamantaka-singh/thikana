import { mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { importFeed, type KvEntry, SyncFailure, safeError, toKvEntries } from "../shared/importer";
import {
  type Fetch,
  fetchPrevious,
  loadFixtures,
  MAX_PREVIOUS_CHARS,
  PREVIOUS_TIMEOUT_MS,
  seedEntries,
  siteOrigin,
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
let outFile: string;
const log = vi.fn<(line: string) => void>();

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "thikana-importer-"));
  feedDir = join(dir, "feed");
  outFile = join(dir, "kv-bulk.json");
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

    expect(previous?.blockCount).toBe(2);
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

    expect(previous?.blockCount).toBe(2);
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

describe("syncToFile", () => {
  async function readBulk(): Promise<KvEntry[]> {
    return JSON.parse(await readFile(outFile, "utf8")) as KvEntry[];
  }

  it("writes the wrangler bulk file: block keys, blocks, sync, JSON text values, owner-only", async () => {
    await writeFeed(feedDir, smallFeed(4));
    const fetchMock = fetchFrom(siteServing(smallFeed(4)));

    const summary = await syncToFile({
      siteUrl: SITE,
      fixturesDir: feedDir,
      outFile,
      now: LATER,
      fetch: fetchMock,
      log,
    });

    const bulk = await readBulk();
    expect(bulk.map((e) => e.key)).toEqual(["block:A1", "block:B3", "blocks", "sync"]);
    expect(Object.keys(bulk[0] ?? {})).toEqual(["key", "value"]);
    expect(JSON.parse(bulk[3]?.value ?? "")).toEqual({ ok: true, at: LATER.toISOString() });
    expect(JSON.parse(bulk[2]?.value ?? "").updatedAt).toBe(LATER.toISOString());
    expect(JSON.stringify(bulk)).not.toContain("PRIVATE-");
    expect(summary).toEqual({
      keys: 4,
      bytes: (await stat(outFile)).size,
      regressionChecked: true,
    });
    expect((await stat(outFile)).mode & 0o077).toBe(0);
    expect(await readdir(dir)).toEqual(["feed", "kv-bulk.json"]);
  });

  it("on a first run (503) writes the file without the regression check", async () => {
    await writeFeed(feedDir, smallFeed(1));
    const fetchMock = fetchFrom(new Map([["/api/blocks", [503, "{}"]]]));

    const summary = await syncToFile({
      siteUrl: SITE,
      fixturesDir: feedDir,
      outFile,
      fetch: fetchMock,
      log,
    });

    expect(summary.regressionChecked).toBe(false);
    expect(await readBulk()).toHaveLength(4);
  });

  it("a regression writes nothing and removes a stale bulk file", async () => {
    await writeFile(outFile, "stale");
    await writeFeed(feedDir, smallFeed(1));
    const fetchMock = fetchFrom(siteServing(smallFeed(4)));

    const run = syncToFile({ siteUrl: SITE, fixturesDir: feedDir, outFile, fetch: fetchMock, log });

    await expect(run).rejects.toThrow(new SyncFailure("busy_dropped"));
    expect(await readdir(dir)).toEqual(["feed"]);
  });

  it("an invalid feed writes nothing and fails with a log-safe code", async () => {
    const feed = smallFeed(1);
    const [first] = feed.files;
    if (first?.busy[0]) first.busy[0].start = "PRIVATE-25:00";
    await writeFeed(feedDir, feed);
    const fetchMock = fetchFrom(new Map([["/api/blocks", [503, "{}"]]]));

    const error = await syncToFile({
      siteUrl: SITE,
      fixturesDir: feedDir,
      outFile,
      fetch: fetchMock,
      log,
    }).catch((e: unknown) => e);

    expect(safeError(error)).toMatch(/^SyncFailure:invalid_format@files\.0\.busy\.0\.start/);
    expect(safeError(error)).not.toContain("PRIVATE");
    expect(await readdir(dir)).toEqual(["feed"]);
  });

  it("a failed write leaves no partial file behind", async () => {
    await writeFeed(feedDir, smallFeed(1));
    const fetchMock = fetchFrom(new Map([["/api/blocks", [503, "{}"]]]));
    failRename.on = true;

    const run = syncToFile({ siteUrl: SITE, fixturesDir: feedDir, outFile, fetch: fetchMock, log });

    await expect(run).rejects.toThrow();
    expect(await readdir(dir)).toEqual(["feed"]);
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
