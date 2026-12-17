import { describe, expect, it } from "vitest";
import { CONFIG } from "../config";
import { inExamWeek, isStale, updatedLabel } from "./freshness";

const NOW = new Date("2026-12-17T06:22:00Z");
const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const ago = (ms: number) => new Date(NOW.getTime() - ms).toISOString();

describe("updatedLabel", () => {
  it.each([
    [0, "just now"],
    [30_000, "just now"],
    [59_999, "just now"],
    [MIN, "1 minute ago"],
    [5 * MIN, "5 minutes ago"],
    [59 * MIN, "59 minutes ago"],
    [HOUR, "1 hour ago"],
    [3 * HOUR, "3 hours ago"],
    [23 * HOUR, "23 hours ago"],
    [DAY, "yesterday"],
    [2 * DAY, "2 days ago"],
    [8 * DAY, "8 days ago"],
  ])("labels %d ms old data as %j", (age, expected) => {
    expect(updatedLabel(ago(age), NOW)).toBe(expected);
  });

  it("treats a timestamp in the future (clock skew) as just now", () => {
    expect(updatedLabel(new Date(NOW.getTime() + 5 * MIN).toISOString(), NOW)).toBe("just now");
  });

  it("does not throw on an unparsable timestamp", () => {
    expect(updatedLabel("garbage", NOW)).toBe("at an unknown time");
  });
});

describe("isStale", () => {
  it("is fresh at exactly 7 days and stale just past it", () => {
    expect(CONFIG.staleDays).toBe(7);
    expect(isStale(ago(7 * DAY), NOW)).toBe(false);
    expect(isStale(ago(7 * DAY + 1), NOW)).toBe(true);
  });

  it("is fresh for recent data and stale at 8 days", () => {
    expect(isStale(ago(0), NOW)).toBe(false);
    expect(isStale(ago(6 * DAY), NOW)).toBe(false);
    expect(isStale(ago(8 * DAY), NOW)).toBe(true);
  });

  it("is not stale for a timestamp in the future", () => {
    expect(isStale(new Date(NOW.getTime() + DAY).toISOString(), NOW)).toBe(false);
  });

  it("fails safe: unparsable timestamp counts as stale", () => {
    expect(isStale("garbage", NOW)).toBe(true);
    expect(isStale("", NOW)).toBe(true);
  });
});

describe("inExamWeek", () => {
  const weeks = [
    { from: "2026-12-14", to: "2026-12-19" },
    { from: "2027-04-20", to: "2027-04-25" },
  ];

  it("is inclusive at both ends", () => {
    expect(inExamWeek("2026-12-14", weeks)).toBe(true);
    expect(inExamWeek("2026-12-19", weeks)).toBe(true);
  });

  it("is true inside and false just outside a range", () => {
    expect(inExamWeek("2026-12-17", weeks)).toBe(true);
    expect(inExamWeek("2026-12-13", weeks)).toBe(false);
    expect(inExamWeek("2026-12-20", weeks)).toBe(false);
  });

  it("checks every range", () => {
    expect(inExamWeek("2027-04-22", weeks)).toBe(true);
  });

  it("is a single-day range when from equals to", () => {
    expect(inExamWeek("2026-12-17", [{ from: "2026-12-17", to: "2026-12-17" }])).toBe(true);
    expect(inExamWeek("2026-12-18", [{ from: "2026-12-17", to: "2026-12-17" }])).toBe(false);
  });

  it("is false with no ranges (CONFIG default)", () => {
    expect(inExamWeek("2026-12-17", CONFIG.examWeeks)).toBe(false);
    expect(inExamWeek("2026-12-17", [])).toBe(false);
  });

  it("never matches an inverted range", () => {
    expect(inExamWeek("2026-12-17", [{ from: "2026-12-19", to: "2026-12-14" }])).toBe(false);
  });

  it("rejects a malformed date instead of comparing strings", () => {
    expect(inExamWeek("2026-12-1", [{ from: "2026-12-01", to: "2026-12-31" }])).toBe(false);
    expect(inExamWeek("", [{ from: "2026-12-01", to: "2026-12-31" }])).toBe(false);
    expect(inExamWeek("2026-12-17T06:22:00Z", [{ from: "2026-12-01", to: "2026-12-31" }])).toBe(
      false,
    );
  });
});
