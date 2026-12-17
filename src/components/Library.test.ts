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

  it("appends the tile when D5 is missing, without changing the input", () => {
    const input = blocks("A1", "B3");

    expect(withLibrary(input)).toEqual([...blocks("A1", "B3"), LIBRARY]);
    expect(input).toHaveLength(2);
  });

  it("knows only D6 as the library", () => {
    expect(isLibrary("D6")).toBe(true);
    expect(isLibrary("D5")).toBe(false);
    expect(isLibrary("DD6")).toBe(false);
    expect(isLibrary(null)).toBe(false);
  });
});
