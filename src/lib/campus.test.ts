import { describe, expect, it } from "vitest";
import { CONFIG } from "../config";
import { campusOf } from "./campus";

describe("campusOf", () => {
  it("puts DD blocks on Adesh campus", () => {
    for (const id of ["DD1", "DD3", "DD9", "DD12"]) expect(campusOf(id).name).toBe("Adesh campus");
  });

  it("puts A, B and single-D blocks on the main campus", () => {
    for (const id of ["A1", "B3", "D1", "D8"]) expect(campusOf(id).name).toBe("Main campus");
  });

  it("defaults to the first configured campus, the main one", () => {
    expect(CONFIG.campuses[0].id).toBe("main");
    expect(campusOf("Z9")).toBe(CONFIG.campuses[0]);
  });
});
