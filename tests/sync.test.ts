import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import scheduled, { ALERT_TIMEOUT_MS, cron, loadFixtures, safeError, sync } from "../crons/sync";
import { BlockFileSchema, BlockIndexSchema, MAX_ERROR_LENGTH } from "../shared/schema";
import { BLOCK_ID, type BlockFile, type BlockIndex, ROOM_ID } from "../shared/types";
import { kv, rawKv, resetKv } from "./stubs/kv";

const testEnv = vi.hoisted(() => ({ ALERT_WEBHOOK_URL: undefined as string | undefined }));

vi.mock("void/kv", () => import("./stubs/kv"));
vi.mock("void/env", () => ({ env: testEnv }));

// Raw feed shape as the fixtures carry it (typed view for the tests only).
type RawRoom = { id: string; floor: number; kind: string };
type RawBusy = {
  room: string;
  day: number;
  start: string;
  end: string;
  section: string;
  subject: string;
  faculty: string;
};
type RawFile = { block: string; rooms: RawRoom[]; busy: RawBusy[] };
type RawIndex = { blocks: { id: string; name: string }[] };
type Raw = { index: RawIndex; files: RawFile[] };

const BLOCK_IDS = [
  "A1",
  "A2",
  "A3",
  "B1",
  "B2",
  "B3",
  "B4",
  "B5",
  "D1",
  "D2",
  "D3",
  "D4",
  "D5",
  "D7",
  "D8",
  "DD1",
  "DD2",
  "E1",
  "E2",
  "E3",
  "E4",
  "E5",
  "E6",
  "E7",
];
const KNOWN_KEYS = ["blocks", "sync", ...BLOCK_IDS.map((id) => `block:${id}`)];
const WEBHOOK = "https://alerts.example.test/hook";
const SECRET_WEBHOOK = "https://discord.com/api/webhooks/1/SECRETTOKEN";
const NOW = new Date("2026-12-17T20:30:00.000Z");
const LATER = new Date("2026-12-18T20:30:00.000Z");
const SAFE_ERROR = /^[A-Za-z0-9_.@:-]{1,500}$/;
const CAMPUS_CLOSE_MIN = 18 * 60;
const MIN_FREE_MIN = 15;
const THURSDAY = 4;
const AT_11_52 = 11 * 60 + 52;

const fetchMock = vi.fn<typeof fetch>();

/** A fresh, deep copy of the real fixtures, safe to change in one test. */
function fixtures(): Raw {
  return structuredClone(loadFixtures()) as Raw;
}

function fileOf(raw: Raw, id: string): RawFile {
  const file = raw.files.find((f) => f.block === id);
  if (!file) throw new Error(`fixture for ${id} missing`);
  return file;
}

function snapshot(): Record<string, string | undefined> {
  return Object.fromEntries(KNOWN_KEYS.map((key) => [key, rawKv(key)]));
}

function dataKeys(snap: Record<string, string | undefined>): Record<string, string | undefined> {
  const { sync: _sync, ...rest } = snap;
  return rest;
}

async function readSync(): Promise<{ ok: boolean; at: string; error?: string }> {
  const value = await kv.get<{ ok: boolean; at: string; error?: string }>("sync");
  if (value === null) throw new Error("sync key not written");
  return value;
}

function webhookBodies(): { content: string; allowed_mentions: unknown }[] {
  return fetchMock.mock.calls.map(([, init]) => JSON.parse(String(init?.body)));
}

function toMin(hhmm: string): number {
  const [h, m] = hhmm.split(":").map(Number);
  return (h ?? 0) * 60 + (m ?? 0);
}

/** Minimal PRD §6.4 check, used to pin the fixture the e2e relies on. */
function freeUntil(file: BlockFile, day: number, t: number): { id: string; until: number }[] {
  return file.rooms
    .map((room) => {
      const today = file.busy.filter((b) => b.room === room.id && b.day === day);
      const busyNow = today.some((b) => toMin(b.start) <= t && t < toMin(b.end));
      const starts = today.map((b) => toMin(b.start)).filter((s) => s > t);
      const until = starts.length > 0 ? Math.min(...starts) : CAMPUS_CLOSE_MIN;
      return { id: room.id, until, busyNow };
    })
    .filter((r) => !r.busyNow && r.until - t >= MIN_FREE_MIN)
    .map(({ id, until }) => ({ id, until }));
}

async function seedGoodData(): Promise<void> {
  const result = await sync(fixtures(), NOW);
  expect(result.ok).toBe(true);
}

beforeEach(() => {
  resetKv();
  testEnv.ALERT_WEBHOOK_URL = WEBHOOK;
  fetchMock.mockReset();
  fetchMock.mockResolvedValue(new Response(null, { status: 204 }));
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("fixtures", () => {
  const raw = fixtures();
  const rooms = raw.files.flatMap((f) => f.rooms);
  const busy = raw.files.flatMap((f) => f.busy);

  it("lists exactly the 24 lecture blocks in order (main campus without D6, the library, with DD1 and DD2, then Adesh E1-E7), one file each", () => {
    expect(raw.index.blocks.map((b) => b.id)).toEqual(BLOCK_IDS);
    expect(raw.files.map((f) => f.block).sort()).toEqual([...BLOCK_IDS].sort());
    for (const block of raw.index.blocks) expect(block.name).toBe(`Block ${block.id}`);
  });

  it("uses only valid ids, 7 levels of 15 rooms per block and days 1-6", () => {
    for (const file of raw.files) {
      expect(file.block).toMatch(BLOCK_ID);
      expect(file.rooms).toHaveLength(105);
      for (const floor of [0, 1, 2, 3, 4, 5, 6]) {
        expect(file.rooms.filter((r) => r.floor === floor)).toHaveLength(15);
      }
      for (const room of file.rooms) expect(room.id).toMatch(new RegExp(`^${file.block}-\\d{3}$`));
    }
    for (const room of rooms) expect(room.id).toMatch(ROOM_ID);
    for (const entry of busy) {
      expect(entry.day).toBeGreaterThanOrEqual(1);
      expect(entry.day).toBeLessThanOrEqual(6);
    }
  });

  it("has labs, restricted rooms and PRIVATE- private fields to strip", () => {
    expect(rooms.some((r) => r.kind === "lab")).toBe(true);
    expect(rooms.some((r) => r.kind === "restricted")).toBe(true);
    for (const entry of busy) {
      expect(entry.section).toMatch(/^PRIVATE-/);
      expect(entry.subject).toMatch(/^PRIVATE-/);
      expect(entry.faculty).toMatch(/^PRIVATE-/);
    }
  });

  it("has a back-to-back pair and a lecture room with no Thursday classes", () => {
    const backToBack = busy.some((a) =>
      busy.some((b) => a.room === b.room && a.day === b.day && a.end === b.start),
    );
    const lectureRooms = rooms.filter((r) => r.kind === "lecture");
    const freeThursday = lectureRooms.some(
      (r) => !busy.some((b) => b.room === r.id && b.day === THURSDAY),
    );
    expect(backToBack).toBe(true);
    expect(freeThursday).toBe(true);
  });
});

describe("sync: happy path", () => {
  it("(a) writes only lecture rooms and §6.3 fields, no private data", async () => {
    const raw = fixtures();
    const hiddenRooms = raw.files
      .flatMap((f) => f.rooms)
      .filter((r) => r.kind !== "lecture")
      .map((r) => r.id);
    expect(hiddenRooms.length).toBeGreaterThan(0);

    const result = await sync(raw, NOW);

    expect(result).toEqual({ ok: true, at: NOW.toISOString() });
    const written = KNOWN_KEYS.map((key) => rawKv(key) ?? "").join("\n");
    for (const id of hiddenRooms) expect(written).not.toContain(`"${id}"`);
    for (const word of ["section", "subject", "faculty", "PRIVATE-", "kind", "lab", "restricted"]) {
      expect(written).not.toContain(word);
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("(a) keeps every lecture-room class, exactly the §6.3 fields", async () => {
    const raw = fixtures();

    await sync(raw, NOW);

    for (const rawFile of raw.files) {
      const lecture = new Set(rawFile.rooms.filter((r) => r.kind === "lecture").map((r) => r.id));
      const stored = await kv.get<BlockFile>(`block:${rawFile.block}`);
      expect(stored).toEqual({
        block: rawFile.block,
        updatedAt: NOW.toISOString(),
        rooms: rawFile.rooms
          .filter((r) => lecture.has(r.id))
          .map(({ id, floor }) => ({ id, floor })),
        busy: rawFile.busy
          .filter((b) => lecture.has(b.room))
          .map(({ room, day, start, end }) => ({ room, day, start, end })),
      });
      expect(BlockFileSchema.safeParse(stored).success).toBe(true);
    }
  });

  it("writes the 24 block keys, then blocks, then sync", async () => {
    const put = vi.spyOn(kv, "put");

    await sync(fixtures(), NOW);

    expect(put.mock.calls.map(([key]) => key)).toEqual([
      ...BLOCK_IDS.map((id) => `block:${id}`),
      "blocks",
      "sync",
    ]);
    expect(await readSync()).toEqual({ ok: true, at: NOW.toISOString() });
  });

  it("leaves B3 with at least 3 free lecture rooms on Thursday 11:52, distinct free-until", async () => {
    await sync(fixtures(), NOW);
    const b3 = await kv.get<BlockFile>("block:B3");
    if (b3 === null) throw new Error("block:B3 not written");

    const free = freeUntil(b3, THURSDAY, AT_11_52);

    expect(free.length).toBeGreaterThanOrEqual(3);
    expect(new Set(free.map((r) => r.until)).size).toBeGreaterThanOrEqual(3);
  });

  it("(f) the cron handler imports the real fixtures: 24 ids in order, 24 block keys, no D6", async () => {
    await scheduled({ cron, scheduledTime: NOW.getTime(), noRetry() {} }, {} as never, {} as never);

    const index = await kv.get<BlockIndex>("blocks");
    expect(cron).toBe("30 20 * * *");
    expect(index?.blocks.map((b) => b.id)).toEqual(BLOCK_IDS);
    expect(index?.updatedAt).toBe(NOW.toISOString());
    expect(BlockIndexSchema.safeParse(index).success).toBe(true);
    const blockKeys = BLOCK_IDS.filter((id) => rawKv(`block:${id}`) !== undefined);
    expect(blockKeys).toEqual(BLOCK_IDS);
    expect(rawKv("block:D6")).toBeUndefined();
  });

  it("allows a small drop in classes", async () => {
    await seedGoodData();
    const raw = fixtures();
    fileOf(raw, "B3").busy.pop();

    const result = await sync(raw, LATER);

    expect(result.ok).toBe(true);
    expect((await kv.get<BlockIndex>("blocks"))?.updatedAt).toBe(LATER.toISOString());
  });

  it("copies optional exam weeks into the index", async () => {
    const raw = fixtures();
    const examWeeks = [{ from: "2027-04-19", to: "2027-04-30" }];

    await sync({ ...raw, index: { ...raw.index, examWeeks } as RawIndex }, NOW);

    expect((await kv.get<BlockIndex>("blocks"))?.examWeeks).toEqual(examWeeks);
  });
});

describe("sync: failure keeps the old data", () => {
  async function expectFailureKeptOldData(raw: unknown): Promise<string> {
    await seedGoodData();
    const before = dataKeys(snapshot());

    const result = await sync(raw as Raw, LATER);

    expect(result.ok).toBe(false);
    expect(dataKeys(snapshot())).toEqual(before);
    const status = await readSync();
    expect(status.ok).toBe(false);
    expect(status.at).toBe(LATER.toISOString());
    expect(status.error).toMatch(SAFE_ERROR);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    return status.error ?? "";
  }

  it('(b) a "25:00" time keeps old keys, records the failure and alerts once', async () => {
    const raw = fixtures();
    const lectureRoom = fileOf(raw, "B3").rooms.find((r) => r.kind === "lecture");
    const entry = fileOf(raw, "B3").busy.find((b) => b.room === lectureRoom?.id);
    if (!entry) throw new Error("B3 has no lecture class");
    entry.start = "25:00";

    const error = await expectFailureKeptOldData(raw);

    expect(error).toContain("invalid_format@");
    const [url, init] = fetchMock.mock.calls[0] ?? [];
    expect(url).toBe(WEBHOOK);
    expect(init?.method).toBe("POST");
    expect(init?.redirect).toBe("error");
    expect(init?.signal).toBeInstanceOf(AbortSignal);
    const [body] = webhookBodies();
    expect(body?.content).toContain(error);
    expect(body?.allowed_mentions).toEqual({ parse: [] });
  });

  it("(b) an end before its start fails", async () => {
    const raw = fixtures();
    const entry = fileOf(raw, "A1").busy.find((b) =>
      fileOf(raw, "A1").rooms.some((r) => r.id === b.room && r.kind === "lecture"),
    );
    if (!entry) throw new Error("A1 has no lecture class");
    entry.end = entry.start;

    expect(await expectFailureKeptOldData(raw)).toContain("custom@");
  });

  it("(g) a listed block without a file fails and writes no block keys", async () => {
    const raw = fixtures();

    const result = await sync({ ...raw, files: raw.files.filter((f) => f.block !== "D8") }, NOW);

    expect(result.ok).toBe(false);
    expect(dataKeys(snapshot())).toEqual(
      Object.fromEntries(KNOWN_KEYS.filter((k) => k !== "sync").map((k) => [k, undefined])),
    );
    expect((await readSync()).error).toContain("missing_block_file");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("(g) a file for an unlisted block fails", async () => {
    const raw = fixtures();
    const index = { blocks: raw.index.blocks.filter((b) => b.id !== "D8") };

    const result = await sync({ index, files: raw.files }, NOW);

    expect(result.ok).toBe(false);
    expect((await readSync()).error).toContain("unlisted_block_file");
    expect(rawKv("blocks")).toBeUndefined();
  });

  it("(g) a class in a room the file does not list fails", async () => {
    const raw = fixtures();
    const entry = fileOf(raw, "D1").busy[0];
    if (!entry) throw new Error("D1 has no classes");
    entry.room = "D1-999";

    const result = await sync(raw, NOW);

    expect(result.ok).toBe(false);
    expect((await readSync()).error).toContain("unknown_room");
  });

  it("(g) two files for one block fail", async () => {
    const raw = fixtures();

    const result = await sync({ ...raw, files: [...raw.files, fileOf(raw, "A1")] }, NOW);

    expect(result.ok).toBe(false);
    expect((await readSync()).error).toContain("duplicate_block_file");
  });

  it("(h) an empty index fails", async () => {
    const error = await expectFailureKeptOldData({ index: { blocks: [] }, files: [] });

    expect(error).toContain("too_small@");
  });

  it("(h) a block left with no lecture rooms fails", async () => {
    const raw = fixtures();
    for (const room of fileOf(raw, "A2").rooms) room.kind = "lab";

    expect(await expectFailureKeptOldData(raw)).toContain("too_small@");
  });

  it("(i) a block whose classes drop to zero fails", async () => {
    const raw = fixtures();
    fileOf(raw, "B3").busy = [];

    expect(await expectFailureKeptOldData(raw)).toContain("block_emptied");
  });

  it("(i) a drop of more than half of all classes fails", async () => {
    const raw = fixtures();
    for (const file of raw.files) file.busy = file.busy.slice(0, Math.floor(file.busy.length / 3));

    expect(await expectFailureKeptOldData(raw)).toContain("busy_dropped");
  });

  it("(i) fewer blocks than last time fails", async () => {
    const raw = fixtures();
    const index = { blocks: raw.index.blocks.filter((b) => b.id !== "D8") };
    const files = raw.files.filter((f) => f.block !== "D8");

    expect(await expectFailureKeptOldData({ index, files })).toContain("block_count_dropped");
  });

  it("rejects a malformed raw feed shape", async () => {
    expect(await expectFailureKeptOldData({ index: null, files: "nope" })).toContain("@");
  });

  it("(d) with no webhook set: no fetch, no throw, failure recorded", async () => {
    testEnv.ALERT_WEBHOOK_URL = undefined;

    const result = await sync({ index: { blocks: [] }, files: [] }, NOW);

    expect(result.ok).toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
    expect((await readSync()).ok).toBe(false);
  });

  it("(e) a rejecting webhook still leaves the sync record, logs no URL", async () => {
    testEnv.ALERT_WEBHOOK_URL = SECRET_WEBHOOK;
    fetchMock.mockRejectedValue(new TypeError(`fetch failed: ${SECRET_WEBHOOK}`));
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});

    const result = await sync({ index: { blocks: [] }, files: [] }, NOW);

    expect(result.ok).toBe(false);
    expect((await readSync()).ok).toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const output = JSON.stringify(logged.mock.calls);
    expect(output).toContain("TypeError");
    expect(output).not.toContain("discord.com");
    expect(output).not.toContain("SECRETTOKEN");
  });

  it("(e) a hanging webhook is aborted after ALERT_TIMEOUT_MS; sync still resolves", async () => {
    vi.useFakeTimers();
    // Node's AbortSignal.timeout ignores fake timers, so drive an equivalent
    // signal from a faked setTimeout with the delay the code asks for.
    const timeout = vi.spyOn(AbortSignal, "timeout").mockImplementation((ms) => {
      const controller = new AbortController();
      setTimeout(() => controller.abort(new DOMException("timed out", "TimeoutError")), ms);
      return controller.signal;
    });
    let fetchStarted: () => void = () => {};
    const started = new Promise<void>((resolve) => {
      fetchStarted = resolve;
    });
    fetchMock.mockImplementation((_url, init) => {
      fetchStarted();
      return new Promise((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => reject(init.signal?.reason));
      });
    });
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});

    const pending = sync({ index: { blocks: [] }, files: [] }, NOW);
    await started;
    const init = fetchMock.mock.calls[0]?.[1];
    const signal = init?.signal;

    expect(timeout).toHaveBeenCalledWith(ALERT_TIMEOUT_MS);
    expect(init?.redirect).toBe("error");
    expect(signal).toBeInstanceOf(AbortSignal);
    await vi.advanceTimersByTimeAsync(ALERT_TIMEOUT_MS - 1);
    expect(signal?.aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(signal?.aborted).toBe(true);
    const result = await pending;
    expect(result.ok).toBe(false);
    expect((await readSync()).ok).toBe(false);
    expect(JSON.stringify(logged.mock.calls)).toContain("TimeoutError");
  });

  it("(e) a webhook error status is logged by status only", async () => {
    testEnv.ALERT_WEBHOOK_URL = SECRET_WEBHOOK;
    fetchMock.mockResolvedValue(new Response("nope", { status: 500 }));
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});

    await sync({ index: { blocks: [] }, files: [] }, NOW);

    const output = JSON.stringify(logged.mock.calls);
    expect(output).toContain("500");
    expect(output).not.toContain("SECRETTOKEN");
  });

  it("never throws when KV writes fail; still alerts", async () => {
    vi.spyOn(kv, "put").mockRejectedValue(new Error("kv down"));
    vi.spyOn(console, "error").mockImplementation(() => {});

    const result = await sync(fixtures(), NOW);

    expect(result).toEqual({ ok: false, at: NOW.toISOString(), error: "Error" });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe("sync: corrupt previous data counts as no previous data", () => {
  function bigDrop(): Raw {
    const raw = fixtures();
    for (const file of raw.files) file.busy = file.busy.slice(0, 1);
    return raw;
  }

  it("an unparseable stored index skips the regression guards", async () => {
    await seedGoodData();
    await kv.put("blocks", "{not an index");

    const result = await sync(bigDrop(), LATER);

    expect(result.ok).toBe(true);
    expect((await kv.get<BlockIndex>("blocks"))?.updatedAt).toBe(LATER.toISOString());
  });

  it("a stored index that cannot be read skips the regression guards", async () => {
    await seedGoodData();
    const get = kv.get.bind(kv);
    vi.spyOn(kv, "get").mockImplementation(async (key: string) => {
      if (key === "blocks") throw new SyntaxError("Unexpected token");
      return get(key);
    });

    expect((await sync(bigDrop(), LATER)).ok).toBe(true);
  });

  it("an unparseable stored block file skips that block's guard only", async () => {
    await seedGoodData();
    await kv.put("block:B3", { block: "B3", junk: true });
    const raw = fixtures();
    fileOf(raw, "B3").busy = [];

    expect((await sync(raw, LATER)).ok).toBe(true);

    const raw2 = fixtures();
    fileOf(raw2, "A1").busy = [];
    expect((await sync(raw2, LATER)).ok).toBe(false);
  });
});

describe("(j) no private data, URL or token leaks on failure", () => {
  const SENTINELS = ["PRIVATE-", "SECRETTOKEN", "discord.com", "Bearer", "TOKEN"];

  function consoleSpies() {
    return (["error", "warn", "log", "info", "debug"] as const).map((level) =>
      vi.spyOn(console, level).mockImplementation(() => {}),
    );
  }

  function expectNoSentinels(spies: ReturnType<typeof consoleSpies>): void {
    const surfaces = [
      rawKv("sync") ?? "",
      JSON.stringify(webhookBodies()),
      JSON.stringify(spies.map((s) => s.mock.calls)),
    ];
    for (const surface of surfaces) {
      for (const sentinel of SENTINELS) expect(surface).not.toContain(sentinel);
    }
  }

  beforeEach(() => {
    testEnv.ALERT_WEBHOOK_URL = SECRET_WEBHOOK;
  });

  it("a failing file holding PRIVATE-FACULTY", async () => {
    const spies = consoleSpies();
    const raw = fixtures();
    const lecture = fileOf(raw, "B3").rooms.find((r) => r.kind === "lecture");
    const entry = fileOf(raw, "B3").busy.find((b) => b.room === lecture?.id);
    if (!entry) throw new Error("B3 has no lecture class");
    entry.faculty = "PRIVATE-FACULTY";
    entry.start = "PRIVATE-FACULTY";

    const result = await sync(raw, NOW);

    expect(result.ok).toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expectNoSentinels(spies);
  });

  it("a thrown error carrying a webhook URL and bearer token", async () => {
    const spies = consoleSpies();
    vi.spyOn(kv, "put").mockImplementationOnce(async () => {
      throw new Error(`write failed ${SECRET_WEBHOOK} Authorization: Bearer TOKEN`);
    });

    const result = await sync(fixtures(), NOW);

    expect(result.ok).toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expectNoSentinels(spies);
  });

  it("an error whose name itself carries the secret", async () => {
    const spies = consoleSpies();
    const error = new Error("boom");
    error.name = `${SECRET_WEBHOOK} Bearer TOKEN`;
    vi.spyOn(kv, "put").mockRejectedValueOnce(error);
    fetchMock.mockRejectedValue(error);

    const result = await sync(fixtures(), NOW);

    expect(result).toEqual({ ok: false, at: NOW.toISOString(), error: "Error" });
    expectNoSentinels(spies);
  });
});

describe("safeError", () => {
  it("reports Zod issues as code@path only", () => {
    const parsed = BlockFileSchema.safeParse({
      block: "B3",
      updatedAt: NOW.toISOString(),
      rooms: [{ id: "B3-101", floor: 1 }],
      busy: [{ room: "B3-101", day: 4, start: "PRIVATE-X", end: "PRIVATE-Y" }],
    });

    expect(parsed.success).toBe(false);
    expect(safeError(parsed.error)).toBe("invalid_format@busy.0.start:invalid_format@busy.0.end");
  });

  it("caps long issue lists and keeps the safe alphabet", () => {
    const busy = Array.from({ length: 200 }, () => ({
      room: "B3-101",
      day: 9,
      start: "x",
      end: "y",
    }));
    const parsed = BlockFileSchema.safeParse({
      block: "B3",
      updatedAt: NOW.toISOString(),
      rooms: [{ id: "B3-101", floor: 1 }],
      busy,
    });

    const error = safeError(parsed.error);

    expect(error.length).toBeLessThanOrEqual(MAX_ERROR_LENGTH);
    expect(error).toMatch(SAFE_ERROR);
  });

  it("names standard errors and hides everything else", () => {
    expect(safeError(new RangeError("https://x.test/?token=1"))).toBe("RangeError");
    expect(safeError("a string with a secret")).toBe("UnknownError");
    expect(safeError(null)).toBe("UnknownError");
    expect(safeError(new z.ZodError([]))).toBe("UnknownError");
    const odd = new Error("x");
    odd.name = "Not/A Normal Name";
    expect(safeError(odd)).toBe("Error");
  });
});

describe("schema", () => {
  const goodFile: BlockFile = {
    block: "B3",
    updatedAt: NOW.toISOString(),
    rooms: [{ id: "B3-101", floor: 1 }],
    busy: [{ room: "B3-101", day: 4, start: "09:00", end: "09:50" }],
  };
  const goodIndex: BlockIndex = {
    updatedAt: NOW.toISOString(),
    blocks: [{ id: "B3", name: "Block B3" }],
    examWeeks: [{ from: "2027-04-19", to: "2027-04-30" }],
  };

  function issueCodes(result: { success: boolean; error?: { issues: { code: string }[] } }) {
    return result.success ? [] : (result.error?.issues.map((i) => i.code) ?? []);
  }

  it("accepts valid files and indexes", () => {
    expect(BlockFileSchema.safeParse(goodFile).success).toBe(true);
    expect(BlockIndexSchema.safeParse(goodIndex).success).toBe(true);
  });

  it("(c) rejects any extra output field (strict objects)", () => {
    const busyEntry = goodFile.busy[0];
    const extraTop = { ...goodFile, section: "PRIVATE-S" };
    const extraBusy = { ...goodFile, busy: [{ ...busyEntry, faculty: "PRIVATE-F" }] };
    const extraRoom = { ...goodFile, rooms: [{ id: "B3-101", floor: 1, kind: "lab" }] };
    const extraIndex = { ...goodIndex, note: "x" };

    for (const value of [extraTop, extraBusy, extraRoom]) {
      expect(issueCodes(BlockFileSchema.safeParse(value))).toContain("unrecognized_keys");
    }
    expect(issueCodes(BlockIndexSchema.safeParse(extraIndex))).toContain("unrecognized_keys");
  });

  it("enforces times, days, floors and room references", () => {
    const busy = (patch: object) => ({ ...goodFile, busy: [{ ...goodFile.busy[0], ...patch }] });
    const bad = [
      busy({ start: "24:00" }),
      busy({ start: "9:00" }),
      busy({ end: "08:00" }),
      busy({ day: 0 }),
      busy({ day: 8 }),
      busy({ room: "B3-999" }),
      { ...goodFile, rooms: [] },
      { ...goodFile, rooms: [{ id: "B3-101", floor: 100 }] },
      { ...goodFile, rooms: [{ id: "B3-101", floor: 1.5 }] },
      { ...goodFile, rooms: [goodFile.rooms[0], goodFile.rooms[0]] },
      { ...goodFile, block: "b3" },
    ];
    for (const value of bad) expect(BlockFileSchema.safeParse(value).success).toBe(false);
  });

  it("enforces index names, unique ids and exam week order", () => {
    const bad = [
      { ...goodIndex, blocks: [] },
      { ...goodIndex, blocks: [{ id: "B3", name: "x".repeat(41) }] },
      { ...goodIndex, blocks: [{ id: "B3", name: "Block\u0000B3" }] },
      { ...goodIndex, blocks: [goodIndex.blocks[0], goodIndex.blocks[0]] },
      { ...goodIndex, examWeeks: [{ from: "2027-05-01", to: "2027-04-30" }] },
      { ...goodIndex, examWeeks: [{ from: "2027-13-01", to: "2027-13-02" }] },
      { ...goodIndex, examWeeks: Array.from({ length: 21 }, () => goodIndex.examWeeks?.[0]) },
      { ...goodIndex, updatedAt: "yesterday" },
    ];
    for (const value of bad) expect(BlockIndexSchema.safeParse(value).success).toBe(false);
  });
});
