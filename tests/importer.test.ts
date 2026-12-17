import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import {
  type ImportResult,
  importFeed,
  type Previous,
  type RawFeed,
  SyncFailure,
  safeError,
  toKvEntries,
  toPrevious,
} from "../shared/importer";
import { loadFixtures } from "../shared/importer-io";
import { BlockFileSchema, BlockIndexSchema, MAX_ERROR_LENGTH } from "../shared/schema";
import { BLOCK_ID, type BlockFile, type BlockIndex, ROOM_ID } from "../shared/types";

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
  "C1",
  "C2",
  "C3",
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
const ENTRY_KEYS = [...BLOCK_IDS.map((id) => `block:${id}`), "blocks", "sync"];
const FIXTURES_DIR = fileURLToPath(new URL("../fixtures", import.meta.url));
const SECRET_WEBHOOK = "https://discord.com/api/webhooks/1/SECRETTOKEN";
const NOW = new Date("2026-12-17T20:30:00.000Z");
const LATER = new Date("2026-12-18T20:30:00.000Z");
const SAFE_ERROR = /^[A-Za-z0-9_.@:-]{1,500}$/;
const CAMPUS_CLOSE_MIN = 18 * 60;
const MIN_FREE_MIN = 15;
const THURSDAY = 4;
const AT_11_52 = 11 * 60 + 52;

const FEED = (await loadFixtures(FIXTURES_DIR)) as Raw;

/** A fresh, deep copy of the real fixtures, safe to change in one test. */
function fixtures(): Raw {
  return structuredClone(FEED);
}

function fileOf(raw: Raw, id: string): RawFile {
  const file = raw.files.find((f) => f.block === id);
  if (!file) throw new Error(`fixture for ${id} missing`);
  return file;
}

function run(raw: unknown, previous: Previous | null = null, now = NOW): ImportResult {
  return importFeed(raw as RawFeed, previous, now.toISOString());
}

/** The KV entries as a key → JSON text map. */
function entriesOf(result: ImportResult): Map<string, string> {
  return new Map(toKvEntries(result).map(({ key, value }) => [key, value]));
}

/** The baseline the live site would give after `result` was stored: KV text → JSON → toPrevious. */
function storedAfter(result: ImportResult): Previous {
  const entries = entriesOf(result);
  const files = new Map(
    result.index.blocks.map(({ id }) => [id, JSON.parse(entries.get(`block:${id}`) ?? "null")]),
  );
  const previous = toPrevious(JSON.parse(entries.get("blocks") ?? "null"), files);
  if (!previous) throw new Error("stored index must parse");
  return previous;
}

/** The previous data of a good night's import of the real fixtures. */
function goodPrevious(): Previous {
  return storedAfter(run(fixtures()));
}

/** Runs an import expected to fail; returns its log-safe description. */
function failureOf(raw: unknown, previous: Previous | null = null): string {
  try {
    run(raw, previous, LATER);
  } catch (e) {
    expect(e).toBeInstanceOf(SyncFailure);
    const error = safeError(e);
    expect(error).toMatch(SAFE_ERROR);
    return error;
  }
  throw new Error("import should have failed");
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

describe("fixtures", () => {
  const raw = fixtures();
  const rooms = raw.files.flatMap((f) => f.rooms);
  const busy = raw.files.flatMap((f) => f.busy);

  it("lists exactly the 27 lecture blocks in order (main campus with C1-C3, without D6, the library, with DD1 and DD2, then Adesh E1-E7), one file each", () => {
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

describe("importFeed: happy path", () => {
  it("(a) writes only lecture rooms and §6.3 fields, no private data", () => {
    const raw = fixtures();
    const hiddenRooms = raw.files
      .flatMap((f) => f.rooms)
      .filter((r) => r.kind !== "lecture")
      .map((r) => r.id);
    expect(hiddenRooms.length).toBeGreaterThan(0);

    const result = run(raw);

    expect(result.status).toEqual({ ok: true, at: NOW.toISOString() });
    const written = [...entriesOf(result).values()].join("\n");
    for (const id of hiddenRooms) expect(written).not.toContain(`"${id}"`);
    for (const word of ["section", "subject", "faculty", "PRIVATE-", "kind", "lab", "restricted"]) {
      expect(written).not.toContain(word);
    }
  });

  it("(a) keeps every lecture-room class, exactly the §6.3 fields", () => {
    const raw = fixtures();

    const entries = entriesOf(run(raw));

    for (const rawFile of raw.files) {
      const lecture = new Set(rawFile.rooms.filter((r) => r.kind === "lecture").map((r) => r.id));
      const stored: unknown = JSON.parse(entries.get(`block:${rawFile.block}`) ?? "null");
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

  it("(f) emits the 27 block keys, then blocks, then sync, as JSON text; no D6", () => {
    const entries = toKvEntries(run(fixtures()));

    expect(entries.map((e) => e.key)).toEqual(ENTRY_KEYS);
    for (const { value } of entries) expect(typeof value).toBe("string");
    const byKey = new Map(entries.map(({ key, value }) => [key, JSON.parse(value) as unknown]));
    const index = byKey.get("blocks") as BlockIndex;
    expect(index.blocks.map((b) => b.id)).toEqual(BLOCK_IDS);
    expect(index.updatedAt).toBe(NOW.toISOString());
    expect(BlockIndexSchema.safeParse(index).success).toBe(true);
    expect(byKey.get("sync")).toEqual({ ok: true, at: NOW.toISOString() });
    expect(byKey.has("block:D6")).toBe(false);
  });

  it("leaves B3 with at least 3 free lecture rooms on Thursday 11:52, distinct free-until", () => {
    const b3 = run(fixtures()).files.find((f) => f.block === "B3");
    if (!b3) throw new Error("B3 not imported");

    const free = freeUntil(b3, THURSDAY, AT_11_52);

    expect(free.length).toBeGreaterThanOrEqual(3);
    expect(new Set(free.map((r) => r.until)).size).toBeGreaterThanOrEqual(3);
  });

  it("allows a small drop in classes", () => {
    const previous = goodPrevious();
    const raw = fixtures();
    fileOf(raw, "B3").busy.pop();

    const result = run(raw, previous, LATER);

    expect(result.status.ok).toBe(true);
    expect(result.index.updatedAt).toBe(LATER.toISOString());
  });

  it("copies optional exam weeks into the index", () => {
    const raw = fixtures();
    const examWeeks = [{ from: "2027-04-19", to: "2027-04-30" }];

    const result = run({ ...raw, index: { ...raw.index, examWeeks } as RawIndex });

    expect(result.index.examWeeks).toEqual(examWeeks);
  });
});

describe("importFeed: every failure is a SyncFailure with a log-safe code", () => {
  it('(b) a "25:00" time fails with the Zod issue code and path', () => {
    const raw = fixtures();
    const lectureRoom = fileOf(raw, "B3").rooms.find((r) => r.kind === "lecture");
    const entry = fileOf(raw, "B3").busy.find((b) => b.room === lectureRoom?.id);
    if (!entry) throw new Error("B3 has no lecture class");
    entry.start = "25:00";

    const error = failureOf(raw, goodPrevious());

    expect(error).toMatch(/^SyncFailure:invalid_format@files\.5\.busy\.\d+\.start/); // B3 is 6th
  });

  it("(b) an end before its start fails", () => {
    const raw = fixtures();
    const entry = fileOf(raw, "A1").busy.find((b) =>
      fileOf(raw, "A1").rooms.some((r) => r.id === b.room && r.kind === "lecture"),
    );
    if (!entry) throw new Error("A1 has no lecture class");
    entry.end = entry.start;

    expect(failureOf(raw)).toContain("custom@");
  });

  it("(g) a listed block without a file fails", () => {
    const raw = fixtures();

    expect(failureOf({ ...raw, files: raw.files.filter((f) => f.block !== "D8") })).toBe(
      "SyncFailure:missing_block_file",
    );
  });

  it("(g) a file for an unlisted block fails", () => {
    const raw = fixtures();
    const index = { blocks: raw.index.blocks.filter((b) => b.id !== "D8") };

    expect(failureOf({ index, files: raw.files })).toBe("SyncFailure:unlisted_block_file");
  });

  it("(g) a class in a room the file does not list fails", () => {
    const raw = fixtures();
    const entry = fileOf(raw, "D1").busy[0];
    if (!entry) throw new Error("D1 has no classes");
    entry.room = "D1-999";

    expect(failureOf(raw)).toBe("SyncFailure:unknown_room");
  });

  it("(g) two files for one block fail", () => {
    const raw = fixtures();

    expect(failureOf({ ...raw, files: [...raw.files, fileOf(raw, "A1")] })).toBe(
      "SyncFailure:duplicate_block_file",
    );
  });

  it("(h) an empty index fails", () => {
    expect(failureOf({ index: { blocks: [] }, files: [] })).toContain("too_small@");
  });

  it("(h) a block left with no lecture rooms fails", () => {
    const raw = fixtures();
    for (const room of fileOf(raw, "A2").rooms) room.kind = "lab";

    expect(failureOf(raw)).toContain("too_small@");
  });

  it("(i) a block whose classes drop to zero fails", () => {
    const raw = fixtures();
    fileOf(raw, "B3").busy = [];

    expect(failureOf(raw, goodPrevious())).toBe("SyncFailure:block_emptied");
  });

  it("(i) a drop of more than half of all classes fails", () => {
    const raw = fixtures();
    for (const file of raw.files) file.busy = file.busy.slice(0, Math.floor(file.busy.length / 3));

    expect(failureOf(raw, goodPrevious())).toBe("SyncFailure:busy_dropped");
  });

  it("(i) fewer blocks than last time fails", () => {
    const raw = fixtures();
    const index = { blocks: raw.index.blocks.filter((b) => b.id !== "D8") };
    const files = raw.files.filter((f) => f.block !== "D8");

    expect(failureOf({ index, files }, goodPrevious())).toBe("SyncFailure:block_count_dropped");
  });

  it("(i) the same drops pass on a first run, with no previous data", () => {
    const raw = fixtures();
    fileOf(raw, "B3").busy = [];

    expect(run(raw, null).status.ok).toBe(true);
  });

  it("rejects a malformed raw feed shape", () => {
    expect(failureOf({ index: null, files: "nope" })).toMatch(/^SyncFailure:invalid_type@index/);
  });

  it("(j) a failing file holding PRIVATE-FACULTY never echoes it", () => {
    const raw = fixtures();
    const lecture = fileOf(raw, "B3").rooms.find((r) => r.kind === "lecture");
    const entry = fileOf(raw, "B3").busy.find((b) => b.room === lecture?.id);
    if (!entry) throw new Error("B3 has no lecture class");
    entry.faculty = "PRIVATE-FACULTY";
    entry.start = "PRIVATE-FACULTY";

    const error = failureOf(raw);

    expect(error).toContain("invalid_format@");
    expect(error).not.toContain("PRIVATE-");
  });
});

describe("toPrevious: corrupt stored data counts as no previous data", () => {
  function bigDrop(): Raw {
    const raw = fixtures();
    for (const file of raw.files) file.busy = file.busy.slice(0, 1);
    return raw;
  }

  it("counts blocks and classes per block from the stored values", () => {
    const result = run(fixtures());

    const previous = storedAfter(result);

    expect(previous.blockCount).toBe(BLOCK_IDS.length);
    for (const file of result.files) {
      expect(previous.busyByBlock.get(file.block)).toBe(file.busy.length);
    }
  });

  it("an invalid stored index is no previous data, so the guards are skipped", () => {
    expect(toPrevious("{not an index", new Map())).toBeNull();
    expect(toPrevious(null, new Map())).toBeNull();

    expect(run(bigDrop(), toPrevious("{not an index", new Map()), LATER).status.ok).toBe(true);
  });

  it("an invalid or missing stored block file skips that block's guard only", () => {
    const stored = run(fixtures());
    const entries = entriesOf(stored);
    const files = new Map<string, unknown>(
      stored.index.blocks.map(({ id }) => [id, JSON.parse(entries.get(`block:${id}`) ?? "null")]),
    );
    files.set("B3", { block: "B3", junk: true });
    files.delete("D1");
    const previous = toPrevious(JSON.parse(entries.get("blocks") ?? "null"), files);
    if (!previous) throw new Error("index must parse");

    expect(previous.busyByBlock.has("B3")).toBe(false);
    expect(previous.busyByBlock.has("D1")).toBe(false);
    const raw = fixtures();
    fileOf(raw, "B3").busy = [];
    fileOf(raw, "D1").busy = [];
    expect(run(raw, previous, LATER).status.ok).toBe(true);

    const raw2 = fixtures();
    fileOf(raw2, "A1").busy = [];
    expect(failureOf(raw2, previous)).toBe("SyncFailure:block_emptied");
  });
});

describe("(j) no URL or token leaks through safeError", () => {
  const SENTINELS = ["SECRETTOKEN", "discord.com", "Bearer", "TOKEN"];

  it("an error message carrying a webhook URL and bearer token", () => {
    const error = safeError(
      new Error(`write failed ${SECRET_WEBHOOK} Authorization: Bearer TOKEN`),
    );

    expect(error).toBe("Error");
  });

  it("an error whose name itself carries the secret", () => {
    const error = new Error("boom");
    error.name = `${SECRET_WEBHOOK} Bearer TOKEN`;

    const described = safeError(error);

    expect(described).toBe("Error");
    for (const sentinel of SENTINELS) expect(described).not.toContain(sentinel);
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
