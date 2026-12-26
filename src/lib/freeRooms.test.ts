import { describe, expect, it } from "vitest";
import type { BlockFile } from "../../shared/types";
import { CONFIG } from "../config";
import {
  campusNow,
  freeRooms,
  isCampusOpen,
  laterRooms,
  nextFreeAt,
  openDaysFrom,
  toHHMM,
  toMinutes,
} from "./freeRooms";

type Busy = BlockFile["busy"][number];

const THU = 4;
const SAT = 6;
const SUN = 7;
const OPEN = 570; // CONFIG.campusOpen = "09:30"
const CLOSE = 985; // CONFIG.campusClose = "16:25"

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
    expect(CONFIG.campusOpen).toBe("09:30");
    expect(CONFIG.campusClose).toBe("16:25");
    expect(CONFIG.closedDays).toEqual([SUN]);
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

describe("isCampusOpen", () => {
  it("is closed at 09:29, open at 09:30", () => {
    expect(isCampusOpen(THU, OPEN - 1)).toBe(false);
    expect(isCampusOpen(THU, OPEN)).toBe(true);
  });

  it("is open at 16:24, closed at 16:25", () => {
    expect(isCampusOpen(THU, CLOSE - 1)).toBe(true);
    expect(isCampusOpen(THU, CLOSE)).toBe(false);
  });

  it("is closed at midnight and at the last minute of the day", () => {
    expect(isCampusOpen(THU, 0)).toBe(false);
    expect(isCampusOpen(THU, 1439)).toBe(false);
  });

  it("is closed all day on Sunday, open on Saturday at 11:00", () => {
    expect(isCampusOpen(SUN, toMinutes("11:00"))).toBe(false);
    expect(isCampusOpen(SUN, OPEN)).toBe(false);
    expect(isCampusOpen(SAT, toMinutes("11:00"))).toBe(true);
  });

  it("is open at 11:00 on every day but Sunday", () => {
    const open = [1, 2, 3, 4, 5, 6, 7].filter((d) => isCampusOpen(d, toMinutes("11:00")));
    expect(open).toEqual([1, 2, 3, 4, 5, 6]);
  });

  it("follows CONFIG: another closed day and other hours", () => {
    const saved = { ...CONFIG, closedDays: [...CONFIG.closedDays] };
    try {
      CONFIG.closedDays = [SAT, SUN];
      CONFIG.campusOpen = "08:00";
      CONFIG.campusClose = "09:00";
      expect(isCampusOpen(SAT, 510)).toBe(false);
      expect(isCampusOpen(THU, 479)).toBe(false);
      expect(isCampusOpen(THU, 480)).toBe(true);
      expect(isCampusOpen(THU, 539)).toBe(true);
      expect(isCampusOpen(THU, 540)).toBe(false);
    } finally {
      CONFIG.closedDays = saved.closedDays;
      CONFIG.campusOpen = saved.campusOpen;
      CONFIG.campusClose = saved.campusClose;
    }
  });

  it("rejects an out-of-range day or time", () => {
    expect(() => isCampusOpen(0, 600)).toThrow(RangeError);
    expect(() => isCampusOpen(8, 600)).toThrow(RangeError);
    expect(() => isCampusOpen(THU, -1)).toThrow(RangeError);
    expect(() => isCampusOpen(THU, 1440)).toThrow(RangeError);
    expect(() => isCampusOpen(THU, Number.NaN)).toThrow(RangeError);
  });
});

describe("freeRooms", () => {
  it("treats a room as busy at start and free at end", () => {
    const file = block(["B3-101"], [thu("B3-101", "10:00", "11:00")]);
    expect(freeRooms(file, THU, toMinutes("10:00"))).toEqual([]);
    expect(freeRooms(file, THU, toMinutes("10:59"))).toEqual([]);
    expect(freeRooms(file, THU, toMinutes("11:00"))).toEqual([
      { id: "B3-101", floor: 1, freeUntil: "16:25", restOfDay: true },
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
      { id: "B3-101", floor: 1, freeUntil: "16:25", restOfDay: true },
    ]);
  });

  it("reports a room with no classes as free for the rest of the day", () => {
    const file = block(["B3-204"], []);
    expect(freeRooms(file, THU, 712)).toEqual([
      { id: "B3-204", floor: 1, freeUntil: "16:25", restOfDay: true },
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
    const file = block(["B3-101"], [thu("B3-101", "16:25", "17:30")]);
    expect(freeRooms(file, THU, 712)).toEqual([
      { id: "B3-101", floor: 1, freeUntil: "16:25", restOfDay: true },
    ]);
  });

  it("caps free-until at campus close when the next class starts after close", () => {
    const file = block(["B3-101"], [thu("B3-101", "17:30", "18:30")]);
    expect(freeRooms(file, THU, 712)).toEqual([
      { id: "B3-101", floor: 1, freeUntil: "16:25", restOfDay: true },
    ]);
  });

  it("still reports a class one minute before close as a real free-until", () => {
    const file = block(["B3-101"], [thu("B3-101", "16:24", "17:30")]);
    expect(freeRooms(file, THU, 712)).toEqual([
      { id: "B3-101", floor: 1, freeUntil: "16:24", restOfDay: false },
    ]);
  });

  it("applies the 15 minute rule against campus close too", () => {
    const file = block(["B3-101"], []);
    expect(ids(freeRooms(file, THU, CLOSE - 15))).toEqual(["B3-101"]); // 15 left
    expect(freeRooms(file, THU, CLOSE - 14)).toEqual([]); // 14 left
  });

  it("returns nothing at or after campus close", () => {
    const file = block(["B3-101"], []);
    expect(freeRooms(file, THU, CLOSE - 1)).toHaveLength(0); // 15 min left: below the rule
    expect(freeRooms(file, THU, CLOSE)).toEqual([]);
    expect(freeRooms(file, THU, CLOSE + 1)).toEqual([]);
    expect(freeRooms(file, THU, 1439)).toEqual([]);
  });

  it("returns nothing before campus opens, lists rooms from 09:30", () => {
    const file = block(["B3-101"], []);
    expect(freeRooms(file, THU, 0)).toEqual([]);
    expect(freeRooms(file, THU, OPEN - 1)).toEqual([]);
    expect(freeRooms(file, THU, OPEN)).toEqual([
      { id: "B3-101", floor: 1, freeUntil: "16:25", restOfDay: true },
    ]);
  });

  it("returns nothing all day on Sunday, even for a room with no classes", () => {
    const file = block(["B3-101"], []);
    expect(freeRooms(file, SUN, toMinutes("11:00"))).toEqual([]);
    expect(freeRooms(file, SUN, OPEN)).toEqual([]);
  });

  it("lists rooms on Saturday at 11:00", () => {
    const file = block(["B3-101"], []);
    expect(ids(freeRooms(file, SAT, toMinutes("11:00")))).toEqual(["B3-101"]);
  });

  it("keeps the 16:25 cap for a class that starts at close or runs 16:00-18:00", () => {
    const atClose = block(["B3-101"], [thu("B3-101", "16:25", "18:00")]);
    expect(freeRooms(atClose, THU, toMinutes("11:00"))).toEqual([
      { id: "B3-101", floor: 1, freeUntil: "16:25", restOfDay: true },
    ]);
    // A class that starts before close still shortens the day to its own start...
    const across = block(["B3-101"], [thu("B3-101", "16:00", "18:00")]);
    expect(freeRooms(across, THU, toMinutes("11:00"))).toEqual([
      { id: "B3-101", floor: 1, freeUntil: "16:00", restOfDay: false },
    ]);
    // ...and being busy until 18:00 does not make the room free at 16:25.
    expect(freeRooms(across, THU, CLOSE)).toEqual([]);
    expect(laterRooms(across, THU, toMinutes("16:05"))).toEqual([]);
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
      ["B3-104", "16:25"],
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
      { id: "B3-301", floor: 3, freeUntil: "16:25", restOfDay: true },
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

  it("returns null before campus opens, even when a class ends after opening", () => {
    const file = block(["B3-101"], [thu("B3-101", "09:30", "11:00")]);
    expect(nextFreeAt(file, THU, OPEN - 1)).toBeNull();
    expect(nextFreeAt(file, THU, 0)).toBeNull();
    expect(nextFreeAt(file, THU, OPEN)).toBe(toMinutes("11:00"));
  });

  it("returns null all day on Sunday", () => {
    const file = block(["B3-101"], [{ room: "B3-101", day: SUN, start: "10:00", end: "11:00" }]);
    expect(nextFreeAt(file, SUN, toMinutes("10:30"))).toBeNull();
    expect(nextFreeAt(file, SUN, OPEN)).toBeNull();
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
      thu("B3-108", "16:25", "17:30"), // starts exactly at close
      thu("B3-109", "17:30", "18:30"), // starts after close
      { room: "B3-103", day: 2, start: "08:00", end: "18:00" },
    ],
  );

  /** Independent reference: one boolean per minute, then scan. */
  function oracleFree(file: BlockFile, day: number, t: number) {
    const open = toMinutes(CONFIG.campusOpen);
    const close = toMinutes(CONFIG.campusClose);
    const rows: { id: string; floor: number; freeUntil: number; restOfDay: boolean }[] = [];
    if (t < open || t >= close) return rows;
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
    if (t < toMinutes(CONFIG.campusOpen) || t >= toMinutes(CONFIG.campusClose)) return null;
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
      if (t < OPEN || t >= CLOSE) expect(rows, `closed at t=${t}`).toEqual([]);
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
    expect(nonEmpty).toBeGreaterThan(CLOSE - OPEN - 60);
  });

  it("pins concrete sample values at 11:52", () => {
    expect(freeRooms(sample, THU, 712)).toEqual([
      { id: "B3-103", floor: 3, freeUntil: "16:25", restOfDay: true },
      { id: "B3-107", floor: 7, freeUntil: "16:25", restOfDay: true },
      { id: "B3-108", floor: 8, freeUntil: "16:25", restOfDay: true },
      { id: "B3-109", floor: 9, freeUntil: "16:25", restOfDay: true },
      { id: "B3-104", floor: 4, freeUntil: "16:00", restOfDay: false },
      { id: "B3-102", floor: 2, freeUntil: "13:00", restOfDay: false },
      { id: "B3-105", floor: 5, freeUntil: "13:00", restOfDay: false },
    ]);
  });
});

describe("laterRooms", () => {
  const at = (hhmm: string) => toMinutes(hhmm);

  it("gives the next real gap: busy 09-10 and 12-13, at 09:30 free at 10:00 until 12:00", () => {
    const file = block(
      ["B3-101"],
      [thu("B3-101", "09:00", "10:00"), thu("B3-101", "12:00", "13:00")],
    );
    expect(laterRooms(file, THU, at("09:30"))).toEqual([
      { id: "B3-101", floor: 1, freeAt: "10:00", freeUntil: "12:00", restOfDay: false },
    ]);
    // The second class: free from its end until close.
    expect(laterRooms(file, THU, at("12:00"))).toEqual([
      { id: "B3-101", floor: 1, freeAt: "13:00", freeUntil: "16:25", restOfDay: true },
    ]);
  });

  it("merges back-to-back classes: 10-11 then 11-12 is free at 12:00", () => {
    const file = block(
      ["B3-101"],
      [thu("B3-101", "10:00", "11:00"), thu("B3-101", "11:00", "12:00")],
    );
    expect(laterRooms(file, THU, at("10:30"))[0]?.freeAt).toBe("12:00");
    expect(laterRooms(file, THU, at("11:00"))[0]?.freeAt).toBe("12:00");
  });

  it("merges overlapping classes: 10-11:30 with 11-12 is free at 12:00", () => {
    const file = block(
      ["B3-101"],
      [thu("B3-101", "11:00", "12:00"), thu("B3-101", "10:00", "11:30")],
    );
    expect(laterRooms(file, THU, at("10:15"))).toEqual([
      { id: "B3-101", floor: 1, freeAt: "12:00", freeUntil: "16:25", restOfDay: true },
    ]);
  });

  it("skips a 10 minute gap and lands on the next real gap", () => {
    const file = block(
      ["B3-101"],
      [
        thu("B3-101", "09:00", "10:00"),
        thu("B3-101", "10:10", "11:00"),
        thu("B3-101", "13:00", "14:00"),
      ],
    );
    expect(laterRooms(file, THU, at("09:30"))).toEqual([
      { id: "B3-101", floor: 1, freeAt: "11:00", freeUntil: "13:00", restOfDay: false },
    ]);
  });

  it("counts a gap of exactly 15 minutes and skips one of 14", () => {
    const fifteen = block(
      ["B3-101"],
      [thu("B3-101", "09:00", "10:00"), thu("B3-101", "10:15", "11:00")],
    );
    expect(laterRooms(fifteen, THU, at("09:30"))[0]).toMatchObject({
      freeAt: "10:00",
      freeUntil: "10:15",
    });
    const fourteen = block(
      ["B3-101"],
      [thu("B3-101", "09:00", "10:00"), thu("B3-101", "10:14", "11:00")],
    );
    expect(laterRooms(fourteen, THU, at("09:30"))[0]).toMatchObject({
      freeAt: "11:00",
      freeUntil: "16:25",
    });
  });

  it("does not list a room that is not free again today: its last class ends at 16:20", () => {
    const file = block(["B3-101"], [thu("B3-101", "14:00", "16:20")]);
    expect(laterRooms(file, THU, at("15:00"))).toEqual([]);
  });

  it("does not list a room whose class ends at or after close", () => {
    const atClose = block(["B3-101"], [thu("B3-101", "15:00", "16:25")]);
    expect(laterRooms(atClose, THU, at("16:00"))).toEqual([]);
    const pastClose = block(["B3-101"], [thu("B3-101", "16:00", "18:00")]);
    expect(laterRooms(pastClose, THU, at("16:10"))).toEqual([]);
  });

  it("still finds a 15 minute gap right before close", () => {
    const file = block(["B3-101"], [thu("B3-101", "14:00", "16:10")]);
    expect(laterRooms(file, THU, at("15:00"))[0]).toMatchObject({
      freeAt: "16:10",
      freeUntil: "16:25",
      restOfDay: true,
    });
  });

  it("returns nothing at or after campus close", () => {
    const file = block(["B3-101"], [thu("B3-101", "16:00", "20:00")]);
    expect(laterRooms(file, THU, CLOSE)).toEqual([]);
    expect(laterRooms(file, THU, at("18:30"))).toEqual([]);
    expect(laterRooms(file, THU, 1439)).toEqual([]);
  });

  it("returns nothing before campus opens, lists the busy room at 09:30", () => {
    const file = block(["B3-101"], [thu("B3-101", "08:00", "10:00")]);
    expect(laterRooms(file, THU, 0)).toEqual([]);
    expect(laterRooms(file, THU, OPEN - 1)).toEqual([]);
    expect(laterRooms(file, THU, OPEN)).toEqual([
      { id: "B3-101", floor: 1, freeAt: "10:00", freeUntil: "16:25", restOfDay: true },
    ]);
  });

  it("returns nothing all day on Sunday", () => {
    const file = block(["B3-101"], [{ room: "B3-101", day: SUN, start: "10:00", end: "11:00" }]);
    expect(laterRooms(file, SUN, at("10:30"))).toEqual([]);
    expect(laterRooms(file, SUN, OPEN)).toEqual([]);
  });

  it("lists rooms free for under 15 minutes: B3 on Friday at 11:52 (fixture)", () => {
    // B3's lecture halls with the fixture's Friday timetable.
    const fri = (room: string, start: string, end: string): Busy => ({ room, day: 5, start, end });
    const file: BlockFile = {
      block: "B3",
      updatedAt: "2026-12-17T00:00:00Z",
      rooms: [
        { id: "B3-101", floor: 1 },
        { id: "B3-102", floor: 1 },
        { id: "B3-204", floor: 2 },
        { id: "B3-205", floor: 2 },
      ],
      busy: [
        fri("B3-101", "09:00", "09:50"),
        fri("B3-101", "10:00", "10:50"),
        fri("B3-102", "09:00", "09:50"),
        fri("B3-102", "12:00", "12:50"),
        fri("B3-102", "15:00", "15:50"),
        fri("B3-204", "10:00", "10:50"),
        fri("B3-204", "12:00", "12:50"),
        fri("B3-205", "14:00", "14:50"),
        fri("B3-205", "16:00", "16:50"),
      ],
    };
    const t = at("11:52");
    // Free for 8 minutes only, so freeRooms hides them; they must not vanish.
    expect(ids(freeRooms(file, 5, t))).toEqual(["B3-101", "B3-205"]);
    expect(laterRooms(file, 5, t)).toEqual([
      { id: "B3-102", floor: 1, freeAt: "12:50", freeUntil: "15:00", restOfDay: false },
      { id: "B3-204", floor: 2, freeAt: "12:50", freeUntil: "16:25", restOfDay: true },
    ]);
  });

  it("lists a room free now but for under 15 minutes, never one freeRooms lists", () => {
    const file = block(
      ["B3-101", "B3-102"],
      [thu("B3-101", "10:10", "11:00"), thu("B3-102", "10:15", "11:00")],
    );
    // 10 minutes until B3-101's class: not listed by freeRooms, so listed here.
    expect(ids(freeRooms(file, THU, at("10:00")))).toEqual(["B3-102"]);
    expect(laterRooms(file, THU, at("10:00"))).toEqual([
      { id: "B3-101", floor: 1, freeAt: "11:00", freeUntil: "16:25", restOfDay: true },
    ]);
  });

  it("does not list a room whose last free minutes before close are too few", () => {
    const file = block(["B3-101"], []);
    expect(freeRooms(file, THU, at("16:20"))).toEqual([]);
    expect(laterRooms(file, THU, at("16:20"))).toEqual([]);
  });

  it("never lists a room that freeRooms lists", () => {
    const file = block(
      ["B3-101", "B3-102", "B3-103"],
      [
        thu("B3-101", "09:00", "10:00"),
        thu("B3-102", "10:00", "11:00"), // starts at t: busy
        thu("B3-103", "08:00", "10:00"), // ends at t: free
      ],
    );
    expect(ids(laterRooms(file, THU, at("10:00")))).toEqual(["B3-102"]);
    expect(laterRooms(block(["B3-101"], []), THU, at("10:00"))).toEqual([]);
  });

  it("sorts by free-at ascending, then id ascending, and leaves out rooms not free again", () => {
    const file = block(
      ["B3-105", "B3-104", "B3-103", "B3-102", "B3-101"],
      [
        thu("B3-101", "09:00", "17:50"), // not free again today: left out
        thu("B3-102", "09:00", "11:00"),
        thu("B3-103", "09:00", "10:00"),
        thu("B3-104", "09:00", "11:00"),
        thu("B3-105", "09:00", "18:00"), // not free again today: left out
      ],
    );
    expect(laterRooms(file, THU, at("09:30")).map((r) => [r.id, r.freeAt])).toEqual([
      ["B3-103", "10:00"],
      ["B3-102", "11:00"],
      ["B3-104", "11:00"],
    ]);
  });

  it("ignores other days and unlisted rooms", () => {
    const file = block(
      ["B3-101"],
      [{ room: "B3-101", day: 5, start: "09:00", end: "16:00" }, thu("B3-999", "09:00", "16:00")],
    );
    expect(laterRooms(file, THU, at("10:00"))).toEqual([]);
    expect(laterRooms(file, 5, at("10:00"))[0]?.freeAt).toBe("16:00");
  });

  it("rejects an out-of-range day or time", () => {
    const file = block(["B3-101"], []);
    expect(() => laterRooms(file, 0, 600)).toThrow(RangeError);
    expect(() => laterRooms(file, 8, 600)).toThrow(RangeError);
    expect(() => laterRooms(file, THU, -1)).toThrow(RangeError);
    expect(() => laterRooms(file, THU, 1440)).toThrow(RangeError);
    expect(() => laterRooms(file, THU, Number.NaN)).toThrow(RangeError);
  });
});

describe("laterRooms minute-scan oracle", () => {
  // Fixture-like Thursday: B3's real timetable plus merges, short gaps,
  // late finishes and a decoy on another day.
  const sample = block(
    ["B3-101", "B3-102", "B3-204", "B3-205", "B3-301", "B3-302", "B3-303", "B3-304", "B3-305"],
    [
      thu("B3-101", "09:00", "09:50"),
      thu("B3-101", "13:00", "13:50"),
      thu("B3-102", "10:00", "11:00"),
      thu("B3-102", "11:00", "11:50"), // back-to-back
      thu("B3-102", "14:40", "15:30"),
      thu("B3-205", "11:30", "12:20"),
      thu("B3-205", "15:00", "15:50"),
      thu("B3-301", "09:00", "10:30"),
      thu("B3-301", "10:00", "11:15"), // overlapping
      thu("B3-301", "11:25", "12:00"), // 10 minute gap before it
      thu("B3-301", "12:14", "13:00"), // 14 minute gap before it
      thu("B3-302", "08:00", "16:20"), // ends 10 minutes before close
      thu("B3-303", "15:00", "16:25"), // ends at close
      thu("B3-304", "16:00", "18:00"), // runs past close
      thu("B3-305", "09:00", "09:30"),
      thu("B3-305", "09:45", "10:30"), // exactly 15 minutes between
      { room: "B3-204", day: 2, start: "08:00", end: "18:00" },
    ],
  );

  /** Independent reference: busy and class-start flags per room per minute. */
  function minuteFlags(file: BlockFile, day: number) {
    const flags = new Map<string, { busy: boolean[]; starts: boolean[] }>();
    for (const room of file.rooms) {
      const busy = new Array<boolean>(1440).fill(false);
      const starts = new Array<boolean>(1440).fill(false);
      for (const b of file.busy) {
        if (b.room !== room.id || b.day !== day) continue;
        const s = toMinutes(b.start);
        starts[s] = true;
        for (let m = s; m < toMinutes(b.end); m++) busy[m] = true;
      }
      flags.set(room.id, { busy, starts });
    }
    return flags;
  }

  /** Free-until for a room at minute m by scanning, or null if busy, closed or too short. */
  function oracleUntil(f: { busy: boolean[]; starts: boolean[] }, m: number): number | null {
    if (m < OPEN || m >= CLOSE || f.busy[m]) return null;
    let until = CLOSE;
    for (let k = m + 1; k < CLOSE; k++) {
      if (f.starts[k]) {
        until = k;
        break;
      }
    }
    return until - m >= CONFIG.minFreeMinutes ? until : null;
  }

  it("matches a minute scan for every room that frees later, and agrees with freeRooms", () => {
    const flags = minuteFlags(sample, THU);
    let withGap = 0;
    let neverFree = 0;
    let shortNow = 0;
    for (let t = 0; t < 1440; t++) {
      const expected: { id: string; freeAt: number; until: number }[] = [];
      if (t >= OPEN && t < CLOSE) {
        for (const room of sample.rooms) {
          const f = flags.get(room.id);
          if (!f || oracleUntil(f, t) !== null) continue;
          let gap: { freeAt: number; until: number } | null = null;
          for (let m = t; m < CLOSE && gap === null; m++) {
            const until = oracleUntil(f, m);
            if (until !== null) gap = { freeAt: m, until };
          }
          if (gap === null) neverFree++;
          else expected.push({ id: room.id, ...gap });
        }
      }
      expected.sort((a, b) => a.freeAt - b.freeAt || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));

      const actual = laterRooms(sample, THU, t);
      for (const r of actual) if (!flags.get(r.id)?.busy[t]) shortNow++;
      expect(
        actual.map((r) => [r.id, r.freeAt, r.freeUntil]),
        `t=${t}`,
      ).toEqual(expected.map((e) => [e.id, toHHMM(e.freeAt), toHHMM(e.until)]));

      // One definition of "free": at freeAt, freeRooms lists the room with the same until.
      for (const r of actual) {
        withGap++;
        const listed = freeRooms(sample, THU, toMinutes(r.freeAt)).find((x) => x.id === r.id);
        expect(listed, `${r.id} listed at ${r.freeAt} (t=${t})`).toEqual({
          id: r.id,
          floor: r.floor,
          freeUntil: r.freeUntil,
          restOfDay: r.restOfDay,
        });
      }
    }
    // Guard against a vacuous scan: rooms with a gap, rooms free now for under 15 minutes
    // and rooms that never free again must all occur often.
    expect(withGap).toBeGreaterThan(500);
    expect(shortNow).toBeGreaterThan(50);
    expect(neverFree).toBeGreaterThan(500);
  });

  it("never lists a room twice or one freeRooms lists, and leaves out only rooms with no gap left", () => {
    const flags = minuteFlags(sample, THU);
    const all = ids(sample.rooms).sort();
    let leftOut = 0;
    for (let t = OPEN; t < CLOSE; t++) {
      const free = ids(freeRooms(sample, THU, t));
      const later = ids(laterRooms(sample, THU, t));
      expect(new Set([...free, ...later]).size, `duplicate at t=${t}`).toBe(
        free.length + later.length,
      );
      for (const id of all.filter((room) => !free.includes(room) && !later.includes(room))) {
        leftOut++;
        const f = flags.get(id);
        for (let m = t; m < CLOSE; m++) {
          expect(f && oracleUntil(f, m), `${id} would be free at ${toHHMM(m)} (t=${t})`).toBeNull();
        }
      }
    }
    expect(leftOut).toBeGreaterThan(500);
  });

  it("lists nothing outside campus hours and on Sunday, whatever the classes", () => {
    for (let t = 0; t < OPEN; t++) expect(laterRooms(sample, THU, t), `t=${t}`).toEqual([]);
    for (let t = CLOSE; t < 1440; t++) expect(laterRooms(sample, THU, t), `t=${t}`).toEqual([]);
    for (let t = 0; t < 1440; t += 30) {
      expect(laterRooms(sample, SUN, t), `Sun t=${t}`).toEqual([]);
      expect(freeRooms(sample, SUN, t), `Sun t=${t}`).toEqual([]);
      expect(nextFreeAt(sample, SUN, t), `Sun t=${t}`).toBeNull();
    }
  });

  it("pins concrete sample values at 11:30", () => {
    expect(laterRooms(sample, THU, toMinutes("11:30"))).toEqual([
      { id: "B3-102", floor: 2, freeAt: "11:50", freeUntil: "14:40", restOfDay: false },
      { id: "B3-205", floor: 4, freeAt: "12:20", freeUntil: "15:00", restOfDay: false },
      { id: "B3-301", floor: 5, freeAt: "13:00", freeUntil: "16:25", restOfDay: true },
    ]);
  });
});

describe("openDaysFrom", () => {
  const labels = (iso: string) => openDaysFrom(iso).map((d) => d.label);

  it("lists today, tomorrow, then dated days with Sunday left out (from Thu 17 Dec)", () => {
    expect(openDaysFrom("2026-12-17")).toEqual([
      { isoDate: "2026-12-17", day: 4, label: "Today" },
      { isoDate: "2026-12-18", day: 5, label: "Tomorrow" },
      { isoDate: "2026-12-19", day: 6, label: "Sat 19 Dec" },
      { isoDate: "2026-12-21", day: 1, label: "Mon 21 Dec" },
      { isoDate: "2026-12-22", day: 2, label: "Tue 22 Dec" },
      { isoDate: "2026-12-23", day: 3, label: "Wed 23 Dec" },
    ]);
  });

  it("crosses the year end (from Wed 30 Dec)", () => {
    expect(labels("2026-12-30")).toEqual([
      "Today",
      "Tomorrow",
      "Fri 1 Jan",
      "Sat 2 Jan",
      "Mon 4 Jan",
      "Tue 5 Jan",
    ]);
    expect(openDaysFrom("2026-12-30")[2]?.isoDate).toBe("2027-01-01");
  });

  it("crosses a month end, and says 'Tomorrow' only for the next calendar day (Sat 27 Feb)", () => {
    expect(labels("2027-02-27")).toEqual([
      "Today",
      "Mon 1 Mar",
      "Tue 2 Mar",
      "Wed 3 Mar",
      "Thu 4 Mar",
      "Fri 5 Mar",
    ]);
  });

  it("keeps a closed today first (Sun 20 Dec)", () => {
    const [today, tomorrow] = openDaysFrom("2026-12-20");
    expect(today).toEqual({ isoDate: "2026-12-20", day: 7, label: "Today" });
    expect(tomorrow).toEqual({ isoDate: "2026-12-21", day: 1, label: "Tomorrow" });
  });

  it("gives only today when every day is closed", () => {
    const saved = CONFIG.closedDays;
    CONFIG.closedDays = [1, 2, 3, 4, 5, 6, 7];
    try {
      expect(labels("2026-12-17")).toEqual(["Today"]);
    } finally {
      CONFIG.closedDays = saved;
    }
  });

  it("does not depend on the phone's time zone", () => {
    const saved = process.env.TZ;
    const expected = openDaysFrom("2026-12-30");
    try {
      for (const zone of ["Pacific/Kiritimati", "Pacific/Pago_Pago", "America/Santiago"]) {
        process.env.TZ = zone;
        expect(openDaysFrom("2026-12-30")).toEqual(expected);
      }
    } finally {
      if (saved === undefined) delete process.env.TZ;
      else process.env.TZ = saved;
    }
  });

  it("for any date: 1-7 entries, strictly rising, none closed except today, weekdays right", () => {
    for (let i = 0; i < 800; i++) {
      const iso = new Date(Date.UTC(2026, 0, 1 + i)).toISOString().slice(0, 10);
      const days = openDaysFrom(iso);
      expect(days[0].isoDate).toBe(iso);
      expect(days.length).toBeGreaterThanOrEqual(1);
      expect(days.length).toBeLessThanOrEqual(7);
      days.forEach((d, n) => {
        // Independent oracle: the clock-reading path, at noon IST on that date.
        expect(d.day).toBe(campusNow(new Date(`${d.isoDate}T12:00:00+05:30`)).day);
        if (n === 0) return;
        expect(d.isoDate > (days[n - 1]?.isoDate ?? "")).toBe(true);
        expect(CONFIG.closedDays).not.toContain(d.day);
      });
      // Six open days of any week: exactly Sunday is missing from the window.
      expect(days.length).toBe(days[0].day === 7 ? 7 : 6);
    }
  });
});
