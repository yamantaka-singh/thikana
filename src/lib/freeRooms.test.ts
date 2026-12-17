import { describe, expect, it } from "vitest";
import type { BlockFile } from "../../shared/types";
import { CONFIG } from "../config";
import { campusNow, freeRooms, nextFreeAt, toHHMM, toMinutes } from "./freeRooms";

type Busy = BlockFile["busy"][number];

const THU = 4;
const CLOSE = 1080; // CONFIG.campusClose = "18:00"

function block(roomIds: string[], busy: Busy[]): BlockFile {
  return {
    block: "B3",
    updatedAt: "2026-12-17T00:00:00Z",
    rooms: roomIds.map((id, i) => ({ id, floor: i + 1 })),
    busy,
  };
}

function thu(room: string, start: string, end: string): Busy {
  return { room, day: THU, start, end };
}

const ids = (rows: { id: string }[]) => rows.map((r) => r.id);

describe("CONFIG", () => {
  it("has the agreed defaults", () => {
    expect(CONFIG.campusClose).toBe("18:00");
    expect(CONFIG.minFreeMinutes).toBe(15);
    expect(CONFIG.staleDays).toBe(7);
    expect(CONFIG.examWeeks).toEqual([]);
  });
});

describe("toMinutes / toHHMM", () => {
  it("converts HH:MM to minutes since midnight", () => {
    expect(toMinutes("00:00")).toBe(0);
    expect(toMinutes("11:52")).toBe(712);
    expect(toMinutes("18:00")).toBe(1080);
    expect(toMinutes("23:59")).toBe(1439);
  });

  it("converts minutes back to zero-padded HH:MM", () => {
    expect(toHHMM(0)).toBe("00:00");
    expect(toHHMM(5)).toBe("00:05");
    expect(toHHMM(712)).toBe("11:52");
    expect(toHHMM(1439)).toBe("23:59");
  });

  it("round-trips every minute of the day", () => {
    for (let m = 0; m < 1440; m++) expect(toMinutes(toHHMM(m))).toBe(m);
  });

  it.each(["", "9:00", "24:00", "12:60", "ab:cd", "12:5", "12:00:00", " 12:00"])(
    "rejects malformed time %j",
    (bad) => {
      expect(() => toMinutes(bad)).toThrow(RangeError);
    },
  );

  it.each([-1, 1440, 1.5, Number.NaN])("toHHMM rejects %j", (bad) => {
    expect(() => toHHMM(bad)).toThrow(RangeError);
  });
});

describe("campusNow", () => {
  it("maps 06:22Z to Thursday 11:52 IST", () => {
    expect(campusNow(new Date("2026-12-17T06:22:00Z"))).toEqual({
      day: 4,
      minutes: 712,
      isoDate: "2026-12-17",
    });
  });

  it("rolls over to the next IST day: 19:00Z is Friday 00:30 IST", () => {
    expect(campusNow(new Date("2026-12-17T19:00:00Z"))).toEqual({
      day: 5,
      minutes: 30,
      isoDate: "2026-12-18",
    });
  });

  it("handles the IST midnight boundary (hour 00, not 24)", () => {
    expect(campusNow(new Date("2026-12-17T18:30:00Z"))).toEqual({
      day: 5,
      minutes: 0,
      isoDate: "2026-12-18",
    });
    expect(campusNow(new Date("2026-12-17T18:29:00Z"))).toEqual({
      day: 4,
      minutes: 1439,
      isoDate: "2026-12-17",
    });
  });

  it("numbers Monday as 1 and Sunday as 7", () => {
    expect(campusNow(new Date("2026-12-14T06:22:00Z")).day).toBe(1);
    expect(campusNow(new Date("2026-12-20T06:22:00Z")).day).toBe(7);
  });

  it("rejects an invalid date", () => {
    expect(() => campusNow(new Date("nope"))).toThrow(RangeError);
  });
});

describe("freeRooms", () => {
  it("treats a room as busy at start and free at end", () => {
    const file = block(["B3-101"], [thu("B3-101", "10:00", "11:00")]);
    expect(freeRooms(file, THU, toMinutes("10:00"))).toEqual([]);
    expect(freeRooms(file, THU, toMinutes("10:59"))).toEqual([]);
    expect(freeRooms(file, THU, toMinutes("11:00"))).toEqual([
      { id: "B3-101", floor: 1, freeUntil: "18:00", restOfDay: true },
    ]);
  });

  it("keeps a back-to-back room busy at 10:59 and 11:00, free at 12:00", () => {
    const file = block(
      ["B3-101"],
      [thu("B3-101", "10:00", "11:00"), thu("B3-101", "11:00", "12:00")],
    );
    expect(freeRooms(file, THU, 659)).toEqual([]);
    expect(freeRooms(file, THU, 660)).toEqual([]);
    expect(freeRooms(file, THU, 719)).toEqual([]);
    expect(freeRooms(file, THU, 720)).toEqual([
      { id: "B3-101", floor: 1, freeUntil: "18:00", restOfDay: true },
    ]);
  });

  it("reports a room with no classes as free for the rest of the day", () => {
    const file = block(["B3-204"], []);
    expect(freeRooms(file, THU, 712)).toEqual([
      { id: "B3-204", floor: 1, freeUntil: "18:00", restOfDay: true },
    ]);
  });

  it("uses the next class start as free-until and clears restOfDay", () => {
    const file = block(["B3-101"], [thu("B3-101", "14:40", "15:40")]);
    expect(freeRooms(file, THU, 712)).toEqual([
      { id: "B3-101", floor: 1, freeUntil: "14:40", restOfDay: false },
    ]);
  });

  it("takes the smallest start after t when several classes follow", () => {
    const file = block(
      ["B3-101"],
      [thu("B3-101", "16:00", "17:00"), thu("B3-101", "13:00", "14:00")],
    );
    expect(freeRooms(file, THU, 712)[0]?.freeUntil).toBe("13:00");
  });

  it("hides a room free for 14 minutes and shows it at 15", () => {
    const file = block(["B3-101"], [thu("B3-101", "12:00", "13:00")]);
    expect(freeRooms(file, THU, toMinutes("11:46"))).toEqual([]);
    expect(freeRooms(file, THU, toMinutes("11:45"))).toEqual([
      { id: "B3-101", floor: 1, freeUntil: "12:00", restOfDay: false },
    ]);
  });

  it("caps free-until at campus close when a class starts exactly at close", () => {
    const file = block(["B3-101"], [thu("B3-101", "18:00", "19:00")]);
    expect(freeRooms(file, THU, 712)).toEqual([
      { id: "B3-101", floor: 1, freeUntil: "18:00", restOfDay: true },
    ]);
  });

  it("caps free-until at campus close when the next class starts after close", () => {
    const file = block(["B3-101"], [thu("B3-101", "19:00", "20:00")]);
    expect(freeRooms(file, THU, 712)).toEqual([
      { id: "B3-101", floor: 1, freeUntil: "18:00", restOfDay: true },
    ]);
  });

  it("still reports a class one minute before close as a real free-until", () => {
    const file = block(["B3-101"], [thu("B3-101", "17:59", "19:00")]);
    expect(freeRooms(file, THU, 712)).toEqual([
      { id: "B3-101", floor: 1, freeUntil: "17:59", restOfDay: false },
    ]);
  });

  it("applies the 15 minute rule against campus close too", () => {
    const file = block(["B3-101"], []);
    expect(ids(freeRooms(file, THU, 1065))).toEqual(["B3-101"]); // 15 left
    expect(freeRooms(file, THU, 1066)).toEqual([]); // 14 left
  });

  it("returns nothing at or after campus close", () => {
    const file = block(["B3-101"], []);
    expect(freeRooms(file, THU, CLOSE)).toEqual([]);
    expect(freeRooms(file, THU, CLOSE + 1)).toEqual([]);
    expect(freeRooms(file, THU, 1439)).toEqual([]);
  });

  it("sorts by free-until descending, then room id ascending", () => {
    const file = block(
      ["B3-103", "B3-102", "B3-101", "B3-104"],
      [
        thu("B3-103", "14:00", "15:00"),
        thu("B3-102", "14:00", "15:00"),
        thu("B3-101", "16:00", "17:00"),
      ],
    );
    expect(freeRooms(file, THU, 600).map((r) => [r.id, r.freeUntil])).toEqual([
      ["B3-104", "18:00"],
      ["B3-101", "16:00"],
      ["B3-102", "14:00"],
      ["B3-103", "14:00"],
    ]);
  });

  it("breaks free-until ties by id even when input order is reversed", () => {
    const file = block(["B3-202", "B3-201"], []);
    expect(ids(freeRooms(file, THU, 600))).toEqual(["B3-201", "B3-202"]);
  });

  it("carries the floor of each room", () => {
    const file: BlockFile = {
      block: "B3",
      updatedAt: "2026-12-17T00:00:00Z",
      rooms: [{ id: "B3-301", floor: 3 }],
      busy: [],
    };
    expect(freeRooms(file, THU, 600)).toEqual([
      { id: "B3-301", floor: 3, freeUntil: "18:00", restOfDay: true },
    ]);
  });

  it("ignores busy entries from other days", () => {
    const file = block(["B3-101"], [{ room: "B3-101", day: 5, start: "09:00", end: "17:00" }]);
    expect(ids(freeRooms(file, THU, 600))).toEqual(["B3-101"]);
    expect(freeRooms(file, 5, 600)).toEqual([]);
  });

  it("ignores busy entries for rooms that are not listed", () => {
    const file = block(["B3-101"], [thu("B3-999", "09:00", "17:00")]);
    expect(ids(freeRooms(file, THU, 600))).toEqual(["B3-101"]);
  });

  it("rejects an out-of-range day or time", () => {
    const file = block(["B3-101"], []);
    expect(() => freeRooms(file, 0, 600)).toThrow(RangeError);
    expect(() => freeRooms(file, 8, 600)).toThrow(RangeError);
    expect(() => freeRooms(file, 1.5, 600)).toThrow(RangeError);
    expect(() => freeRooms(file, THU, -1)).toThrow(RangeError);
    expect(() => freeRooms(file, THU, 1440)).toThrow(RangeError);
    expect(() => freeRooms(file, THU, Number.NaN)).toThrow(RangeError);
  });
});

describe("nextFreeAt", () => {
  it("returns the first class end where a room is genuinely listed", () => {
    // t = 10:15. X busy till 12:00, Y busy all day.
    // W ends at 11:00 but is busy again 11:10 (10 min, hidden): must be skipped.
    const file = block(
      ["B3-101", "B3-102", "B3-103"],
      [
        thu("B3-101", "09:00", "12:00"),
        thu("B3-102", "09:00", "18:00"),
        thu("B3-103", "09:00", "11:00"),
        thu("B3-103", "11:10", "18:00"),
      ],
    );
    expect(freeRooms(file, THU, toMinutes("10:15"))).toEqual([]);
    expect(nextFreeAt(file, THU, toMinutes("10:15"))).toBe(toMinutes("12:00"));
  });

  it("returns null when nothing frees up again today", () => {
    const file = block(["B3-101"], [thu("B3-101", "09:00", "18:00")]);
    expect(nextFreeAt(file, THU, toMinutes("10:00"))).toBeNull();
  });

  it("returns null at or after campus close and for an empty block", () => {
    expect(nextFreeAt(block(["B3-101"], []), THU, CLOSE)).toBeNull();
    expect(nextFreeAt(block([], []), THU, 600)).toBeNull();
  });

  it("only looks at ends strictly after t", () => {
    const file = block(
      ["B3-101", "B3-102"],
      [thu("B3-101", "09:00", "10:00"), thu("B3-102", "09:00", "18:00")],
    );
    // At 10:00 B3-101 is already free, so freeRooms is non-empty, but the
    // next end after 10:00 is only B3-102's 18:00 (closed).
    expect(nextFreeAt(file, THU, 600)).toBeNull();
  });

  it("ignores other days", () => {
    const file = block(
      ["B3-101"],
      [thu("B3-101", "09:00", "18:00"), { room: "B3-101", day: 5, start: "10:00", end: "11:00" }],
    );
    expect(nextFreeAt(file, THU, 600)).toBeNull();
  });
});

describe("minute-scan oracle", () => {
  // Sample block: back-to-back, a gap, a no-class room, a late class, a tie
  // pair, a room busy until close, and a decoy on another day.
  const sample = block(
    ["B3-101", "B3-102", "B3-103", "B3-104", "B3-105", "B3-106", "B3-107", "B3-108", "B3-109"],
    [
      thu("B3-101", "09:00", "10:00"),
      thu("B3-101", "10:00", "11:00"), // back-to-back
      thu("B3-101", "11:00", "12:00"),
      thu("B3-102", "08:30", "09:30"), // gap
      thu("B3-102", "13:00", "14:30"),
      // B3-103: no classes
      thu("B3-104", "16:00", "17:30"),
      thu("B3-105", "13:00", "14:30"), // same free-until as B3-102 afternoon
      thu("B3-106", "09:00", "18:00"), // busy all day
      thu("B3-107", "10:30", "10:40"), // short class
      thu("B3-108", "18:00", "19:00"), // starts exactly at close
      thu("B3-109", "19:00", "20:00"), // starts after close
      { room: "B3-103", day: 2, start: "08:00", end: "18:00" },
    ],
  );

  /** Independent reference: one boolean per minute, then scan. */
  function oracleFree(file: BlockFile, day: number, t: number) {
    const close = toMinutes(CONFIG.campusClose);
    const rows: { id: string; floor: number; freeUntil: number; restOfDay: boolean }[] = [];
    if (t >= close) return rows;
    for (const room of file.rooms) {
      const busyAt = new Array<boolean>(1440).fill(false);
      const startsAt = new Array<boolean>(1440).fill(false);
      for (const b of file.busy) {
        if (b.room !== room.id || b.day !== day) continue;
        const s = toMinutes(b.start);
        const e = toMinutes(b.end);
        startsAt[s] = true;
        for (let m = s; m < e; m++) busyAt[m] = true;
      }
      if (busyAt[t]) continue;
      // Free until the first class start after t, but never past campus close.
      let until = close;
      let restOfDay = true;
      for (let m = t + 1; m < close; m++) {
        if (startsAt[m]) {
          until = m;
          restOfDay = false;
          break;
        }
      }
      if (until - t < CONFIG.minFreeMinutes) continue;
      rows.push({ id: room.id, floor: room.floor, freeUntil: until, restOfDay });
    }
    rows.sort((a, b) => b.freeUntil - a.freeUntil || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    return rows;
  }

  function oracleNext(file: BlockFile, day: number, t: number): number | null {
    const ends = new Set(file.busy.filter((b) => b.day === day).map((b) => toMinutes(b.end)));
    for (let m = t + 1; m < 1440; m++) {
      if (ends.has(m) && oracleFree(file, day, m).length > 0) return m;
    }
    return null;
  }

  it("matches freeRooms for every minute of the day", () => {
    for (let t = 0; t < 1440; t++) {
      const expected = oracleFree(sample, THU, t).map((r) => ({
        id: r.id,
        floor: r.floor,
        freeUntil: toHHMM(r.freeUntil),
        restOfDay: r.restOfDay,
      }));
      expect(freeRooms(sample, THU, t), `t=${t}`).toEqual(expected);
    }
  });

  it("matches nextFreeAt for every minute of the day", () => {
    for (let t = 0; t < 1440; t++) {
      expect(nextFreeAt(sample, THU, t), `t=${t}`).toBe(oracleNext(sample, THU, t));
    }
  });

  it("holds the invariants: not busy at t, >= 15 minutes free, sorted", () => {
    let nonEmpty = 0;
    for (let t = 0; t < 1440; t++) {
      const rows = freeRooms(sample, THU, t);
      if (rows.length > 0) nonEmpty++;
      for (const r of rows) {
        const busyNow = sample.busy.some(
          (b) =>
            b.room === r.id && b.day === THU && toMinutes(b.start) <= t && t < toMinutes(b.end),
        );
        expect(busyNow, `${r.id} busy at t=${t}`).toBe(false);
        expect(toMinutes(r.freeUntil) - t).toBeGreaterThanOrEqual(CONFIG.minFreeMinutes);
      }
      for (let i = 1; i < rows.length; i++) {
        const a = rows[i - 1];
        const b = rows[i];
        if (!a || !b) throw new Error("unreachable");
        const ua = toMinutes(a.freeUntil);
        const ub = toMinutes(b.freeUntil);
        expect(ua > ub || (ua === ub && a.id < b.id), `order at t=${t}`).toBe(true);
      }
    }
    // Guard against a vacuous scan: the sample must produce real output.
    expect(nonEmpty).toBeGreaterThan(500);
  });

  it("pins concrete sample values at 11:52", () => {
    expect(freeRooms(sample, THU, 712)).toEqual([
      { id: "B3-103", floor: 3, freeUntil: "18:00", restOfDay: true },
      { id: "B3-107", floor: 7, freeUntil: "18:00", restOfDay: true },
      { id: "B3-108", floor: 8, freeUntil: "18:00", restOfDay: true },
      { id: "B3-109", floor: 9, freeUntil: "18:00", restOfDay: true },
      { id: "B3-104", floor: 4, freeUntil: "16:00", restOfDay: false },
      { id: "B3-102", floor: 2, freeUntil: "13:00", restOfDay: false },
      { id: "B3-105", floor: 5, freeUntil: "13:00", restOfDay: false },
    ]);
  });
});
