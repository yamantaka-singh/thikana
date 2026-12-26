import { describe, expect, it } from "vitest";
import { blockTiles, isLibrary } from "./Library";

const block = (id: string) => ({ id, name: `Block ${id}` });
const ids = (...feed: string[]) => blockTiles(feed.map(block)).map((tile) => tile.id);
const ALL = "A1 A2 A3 B1 B2 B3 B4 B5 C1 C2 C3 D1 D2 D3 D4 D5 D6 D7 D8 DD1 DD2".split(" ");

describe("blockTiles", () => {
  it("lists every main campus block once, in order, then feed blocks the config does not list", () => {
    expect(ids("D2")).toEqual(ALL);
    expect(ids("E1", "D2", "A1")).toEqual([...ALL, "E1"]);
  });

  it("marks blocks without a timetable as coming soon, and only those", () => {
    const tiles = blockTiles([block("D2")]);

    expect(tiles.find((t) => t.id === "D2")).toEqual({ ...block("D2"), soon: false });
    expect(tiles.find((t) => t.id === "D3")).toEqual({
      id: "D3",
      name: "Block D3, coming soon",
      soon: true,
    });
    expect(tiles.filter((t) => !t.soon).map((t) => t.id)).toEqual(["D2", "D6"]);
  });

  it("D6 is always the library, even when the feed lists it", () => {
    const library = { id: "D6", name: "Block D6, library", soon: false };

    expect(blockTiles([block("D2")]).find((t) => t.id === "D6")).toEqual(library);
    expect(blockTiles([block("D6")]).find((t) => t.id === "D6")).toEqual(library);
  });

  it("puts a feed block the config does not know in its own row, in number order", () => {
    const tiles = ids("D10", "D9");

    expect(tiles.slice(tiles.indexOf("D8"), tiles.indexOf("DD2"))).toEqual([
      "D8",
      "D9",
      "D10",
      "DD1",
    ]);
  });

  it("knows only D6 as the library", () => {
    expect(isLibrary("D6")).toBe(true);
    expect(isLibrary("D5")).toBe(false);
    expect(isLibrary("DD6")).toBe(false);
    expect(isLibrary(null)).toBe(false);
  });
});
