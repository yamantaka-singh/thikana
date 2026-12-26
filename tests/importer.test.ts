import { describe, expect, it } from "vitest";
import { z } from "zod";
import {
  type ImportResult,
  importFeed,
  type Previous,
  type RawFeed,
  SyncFailure,
  safeError,
  toPrevious,
} from "../shared/importer";
import { BlockFileSchema, BlockIndexSchema, MAX_ERROR_LENGTH } from "../shared/schema";
import type { BlockFile, BlockIndex } from "../shared/types";

// Raw feed shape as scripts/pdf-to-feed.py writes it, plus the private fields it must never carry.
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

const BLOCK_IDS = ["A1", "A2", "B3", "D1", "D8"];
const SECRET_WEBHOOK = "https://discord.com/api/webhooks/1/SECRETTOKEN";
const NOW = new Date("2026-12-17T20:30:00.000Z");
const LATER = new Date("2026-12-18T20:30:00.000Z");
const SAFE_ERROR = /^[A-Za-z0-9_.@:-]{1,500}$/;

/**
 * A made-up feed: per block two lecture rooms, a lab and a restricted room, each with a class
 * on every day, Monday to Saturday, and private fields that must never come out.
 */
function sampleFeed(): Raw {
  const kinds = ["lecture", "lecture", "lab", "restricted"];
  return {
    index: { blocks: BLOCK_IDS.map((id) => ({ id, name: `Block ${id}` })) },
    files: BLOCK_IDS.map((block) => {
      const rooms = kinds.map((kind, i) => ({ id: `${block}-10${i + 1}`, floor: 1, kind }));
      return {
        block,
        rooms,
        busy: [1, 2, 3, 4, 5, 6].flatMap((day) =>
          rooms.map(({ id }) => ({
            room: id,
            day,
            start: "09:30",
            end: "10:20",
            section: "PRIVATE-S",
            subject: "PRIVATE-C",
            faculty: "PRIVATE-F",
          })),
        ),
      };
    }),
  };
}

function fileOf(raw: Raw, id: string): RawFile {
  const file = raw.files.find((f) => f.block === id);
  if (!file) throw new Error(`no ${id} in the feed`);
  return file;
}

function run(raw: unknown, previous: Previous | null = null, now = NOW): ImportResult {
  return importFeed(raw as RawFeed, previous, now.toISOString());
}

/** The baseline `result` gives once it is the site's data. */
function currentAfter(result: ImportResult): Previous {
  const files = new Map(result.files.map((file) => [file.block, file]));
  const previous = toPrevious(result.index, files);
  if (!previous) throw new Error("the index must parse");
  return previous;
}

const goodPrevious = (): Previous => currentAfter(run(sampleFeed()));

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

describe("importFeed: happy path", () => {
  it("(a) writes only lecture rooms and §6.3 fields, no private data", () => {
    const raw = sampleFeed();
    const hiddenRooms = raw.files
      .flatMap((f) => f.rooms)
      .filter((r) => r.kind !== "lecture")
      .map((r) => r.id);
    expect(hiddenRooms.length).toBeGreaterThan(0);

    const result = run(raw);

    const written = JSON.stringify(result);
    for (const id of hiddenRooms) expect(written).not.toContain(`"${id}"`);
    for (const word of ["section", "subject", "faculty", "PRIVATE-", "kind", "lab", "restricted"]) {
      expect(written).not.toContain(word);
    }
  });

  it("(a) keeps every lecture-room class, exactly the §6.3 fields", () => {
    const raw = sampleFeed();

    const { files } = run(raw);

    for (const rawFile of raw.files) {
      const lecture = new Set(rawFile.rooms.filter((r) => r.kind === "lecture").map((r) => r.id));
      const stored = files.find((f) => f.block === rawFile.block);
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

  it("(f) lists every block in feed order in a valid index, stamped with the import time", () => {
    const { index, files } = run(sampleFeed());

    expect(index.blocks.map((b) => b.id)).toEqual(BLOCK_IDS);
    expect(files.map((f) => f.block)).toEqual(BLOCK_IDS);
    expect(index.updatedAt).toBe(NOW.toISOString());
    expect(BlockIndexSchema.safeParse(index).success).toBe(true);
  });

  it("allows a small drop in classes", () => {
    const previous = goodPrevious();
    const raw = sampleFeed();
    fileOf(raw, "B3").busy.pop();

    const result = run(raw, previous, LATER);

    expect(result.index.updatedAt).toBe(LATER.toISOString());
  });

  it("copies optional exam weeks into the index", () => {
    const raw = sampleFeed();
    const examWeeks = [{ from: "2027-04-19", to: "2027-04-30" }];

    const result = run({ ...raw, index: { ...raw.index, examWeeks } as RawIndex });

    expect(result.index.examWeeks).toEqual(examWeeks);
  });
});

describe("importFeed: every failure is a SyncFailure with a log-safe code", () => {
  it('(b) a "25:00" time fails with the Zod issue code and path', () => {
    const raw = sampleFeed();
    const lectureRoom = fileOf(raw, "B3").rooms.find((r) => r.kind === "lecture");
    const entry = fileOf(raw, "B3").busy.find((b) => b.room === lectureRoom?.id);
    if (!entry) throw new Error("B3 has no lecture class");
    entry.start = "25:00";

    const error = failureOf(raw, goodPrevious());

    expect(error).toMatch(/^SyncFailure:invalid_format@files\.2\.busy\.\d+\.start/); // B3 is 3rd
  });

  it("(b) an end before its start fails", () => {
    const raw = sampleFeed();
    const entry = fileOf(raw, "A1").busy.find((b) =>
      fileOf(raw, "A1").rooms.some((r) => r.id === b.room && r.kind === "lecture"),
    );
    if (!entry) throw new Error("A1 has no lecture class");
    entry.end = entry.start;

    expect(failureOf(raw)).toContain("custom@");
  });

  it("(g) a listed block without a file fails", () => {
    const raw = sampleFeed();

    expect(failureOf({ ...raw, files: raw.files.filter((f) => f.block !== "D8") })).toBe(
      "SyncFailure:missing_block_file",
    );
  });

  it("(g) a file for an unlisted block fails", () => {
    const raw = sampleFeed();
    const index = { blocks: raw.index.blocks.filter((b) => b.id !== "D8") };

    expect(failureOf({ index, files: raw.files })).toBe("SyncFailure:unlisted_block_file");
  });

  it("(g) a class in a room the file does not list fails", () => {
    const raw = sampleFeed();
    const entry = fileOf(raw, "D1").busy[0];
    if (!entry) throw new Error("D1 has no classes");
    entry.room = "D1-999";

    expect(failureOf(raw)).toBe("SyncFailure:unknown_room");
  });

  it("(g) two files for one block fail", () => {
    const raw = sampleFeed();

    expect(failureOf({ ...raw, files: [...raw.files, fileOf(raw, "A1")] })).toBe(
      "SyncFailure:duplicate_block_file",
    );
  });

  it("(h) an empty index fails", () => {
    expect(failureOf({ index: { blocks: [] }, files: [] })).toContain("too_small@");
  });

  it("(h) a block left with no lecture rooms fails", () => {
    const raw = sampleFeed();
    for (const room of fileOf(raw, "A2").rooms) room.kind = "lab";

    expect(failureOf(raw)).toContain("too_small@");
  });

  it("(i) a block whose classes drop to zero fails", () => {
    const raw = sampleFeed();
    fileOf(raw, "B3").busy = [];

    expect(failureOf(raw, goodPrevious())).toBe("SyncFailure:block_emptied");
  });

  it("(i) a drop of more than half of all classes fails", () => {
    const raw = sampleFeed();
    for (const file of raw.files) file.busy = file.busy.slice(0, Math.floor(file.busy.length / 3));

    expect(failureOf(raw, goodPrevious())).toBe("SyncFailure:busy_dropped");
  });

  it("(i) fewer blocks than last time fails", () => {
    const raw = sampleFeed();
    const index = { blocks: raw.index.blocks.filter((b) => b.id !== "D8") };
    const files = raw.files.filter((f) => f.block !== "D8");

    expect(failureOf({ index, files }, goodPrevious())).toBe("SyncFailure:block_removed@D8");
  });

  it("(i) swapping one block for another fails too, though the count is the same", () => {
    const raw = sampleFeed();
    const text = JSON.stringify(raw).replaceAll("D8", "D7");

    expect(failureOf(JSON.parse(text), goodPrevious())).toBe("SyncFailure:block_removed@D8");
  });

  it("(i) the same drops pass on a first run, with no previous data", () => {
    const raw = sampleFeed();
    fileOf(raw, "B3").busy = [];

    expect(run(raw, null).files).toHaveLength(BLOCK_IDS.length);
  });

  it("rejects a malformed raw feed shape", () => {
    expect(failureOf({ index: null, files: "nope" })).toMatch(/^SyncFailure:invalid_type@index/);
  });

  it("(j) a failing file holding PRIVATE-FACULTY never echoes it", () => {
    const raw = sampleFeed();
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
    const raw = sampleFeed();
    for (const file of raw.files) file.busy = file.busy.slice(0, 1);
    return raw;
  }

  it("counts blocks and classes per block from the stored values", () => {
    const result = run(sampleFeed());

    const previous = currentAfter(result);

    expect(previous.blockIds).toEqual(BLOCK_IDS);
    for (const file of result.files) {
      expect(previous.busyByBlock.get(file.block)).toBe(file.busy.length);
    }
  });

  it("an invalid stored index is no previous data, so the guards are skipped", () => {
    expect(toPrevious("{not an index", new Map())).toBeNull();
    expect(toPrevious(null, new Map())).toBeNull();

    expect(() => run(bigDrop(), toPrevious("{not an index", new Map()), LATER)).not.toThrow();
  });

  it("an invalid or missing stored block file skips that block's guard only", () => {
    const stored = run(sampleFeed());
    const files = new Map<string, unknown>(stored.files.map((file) => [file.block, file]));
    files.set("B3", { block: "B3", junk: true });
    files.delete("D1");
    const previous = toPrevious(stored.index, files);
    if (!previous) throw new Error("index must parse");

    expect(previous.busyByBlock.has("B3")).toBe(false);
    expect(previous.busyByBlock.has("D1")).toBe(false);
    const raw = sampleFeed();
    fileOf(raw, "B3").busy = [];
    fileOf(raw, "D1").busy = [];
    expect(() => run(raw, previous, LATER)).not.toThrow();

    const raw2 = sampleFeed();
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
