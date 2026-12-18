import { describe, expect, it } from "vitest";
import { isLibrary, withLibrary } from "./Library";

const blocks = (...ids: string[]) => ids.map((id) => ({ id, name: `Block ${id}` }));
const LIBRARY = { id: "D6", name: "Block D6, library" };

describe("withLibrary", () => {
  it("puts the library tile right after D5", () => {
    expect(withLibrary(blocks("D4", "D5", "D7"))).toEqual([
      ...blocks("D4", "D5"),
      LIBRARY,
      ...blocks("D7"),
    ]);
  });

  it("keeps one library tile when the feed lists D6 itself", () => {
    const result = withLibrary(blocks("D5", "D6", "D7"));

    expect(result.map((b) => b.id)).toEqual(["D5", "D6", "D7"]);
    expect(result[1]).toEqual(LIBRARY);
  });

  it("with D5 missing, puts the tile after the last lower D block (D2, D3 → D2, D3, D6)", () => {
    const input = blocks("D2", "D3");

    expect(withLibrary(input)).toEqual([...blocks("D2", "D3"), LIBRARY]);
    expect(input).toHaveLength(2);
  });

  it("keeps number order inside the D row and stays out of the DD row", () => {
    expect(withLibrary(blocks("C1", "D3", "D7", "DD1")).map((b) => b.id)).toEqual([
      "C1",
      "D3",
      "D6",
      "D7",
      "DD1",
    ]);
  });

  it("goes before the first D block when every D block is numbered above it", () => {
    expect(withLibrary(blocks("C1", "D7", "D8")).map((b) => b.id)).toEqual([
      "C1",
      "D6",
      "D7",
      "D8",
    ]);
  });

  it("adds no tile when the index has no D block (no D row to put it in)", () => {
    expect(withLibrary(blocks("A1", "DD1", "E2"))).toEqual(blocks("A1", "DD1", "E2"));
    expect(withLibrary(blocks("D6"))).toEqual([]);
  });

  it("knows only D6 as the library", () => {
    expect(isLibrary("D6")).toBe(true);
    expect(isLibrary("D5")).toBe(false);
    expect(isLibrary("DD6")).toBe(false);
    expect(isLibrary(null)).toBe(false);
  });
});
