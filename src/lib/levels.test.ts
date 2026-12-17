import { describe, expect, it } from "vitest";
import type { BlockFile } from "../../shared/types";
import { floorName, floorsOf, onFloor } from "./levels";

const FILE: BlockFile = {
  block: "B3",
  updatedAt: "2026-12-17T02:00:00.000Z",
  rooms: [
    { id: "B3-204", floor: 2 },
    { id: "B3-001", floor: 0 },
    { id: "B3-101", floor: 1 },
    { id: "B3-205", floor: 2 },
  ],
  busy: [{ room: "B3-204", day: 4, start: "09:30", end: "10:20" }],
};

describe("levels", () => {
  it("names the ground floor and numbers the rest", () => {
    expect(floorName(0)).toBe("Ground level");
    expect(floorName(1)).toBe("Level 1");
    expect(floorName(6)).toBe("Level 6");
  });

  it("lists each floor once, lowest first", () => {
    expect(floorsOf(FILE)).toEqual([0, 1, 2]);
    expect(floorsOf({ ...FILE, rooms: [] })).toEqual([]);
  });

  it("keeps only the chosen floor's rooms without touching the original", () => {
    const level2 = onFloor(FILE, 2);

    expect(level2.rooms.map((r) => r.id)).toEqual(["B3-204", "B3-205"]);
    expect(level2.block).toBe("B3");
    expect(level2.busy).toBe(FILE.busy);
    expect(FILE.rooms).toHaveLength(4);
    expect(onFloor(FILE, 5).rooms).toEqual([]);
  });

  it("returns the file itself for all levels", () => {
    expect(onFloor(FILE, null)).toBe(FILE);
  });
});
