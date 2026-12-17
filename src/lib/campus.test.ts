import { describe, expect, it } from "vitest";
import { CONFIG } from "../config";
import { campusOf } from "./campus";

describe("campusOf", () => {
  it("puts E blocks on Adesh campus", () => {
    for (const id of ["E1", "E3", "E7", "E12"]) expect(campusOf(id).name).toBe("Adesh campus");
  });

  it("puts A, B, C, D and DD blocks on the main campus, C1-C3, DD1 and DD2 included", () => {
    for (const id of ["A1", "B3", "C1", "C2", "C3", "D1", "D8", "DD1", "DD2"]) {
      expect(campusOf(id).name).toBe("Main campus");
    }
  });

  it("defaults to the first configured campus, the main one", () => {
    expect(CONFIG.campuses[0].id).toBe("main");
    expect(campusOf("Z9")).toBe(CONFIG.campuses[0]);
  });
});
