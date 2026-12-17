// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { type FreeRoom, freeRooms, toMinutes } from "@/lib/freeRooms";
import type { BlockFile } from "../../shared/types";
import { formatDuration, RoomList, RoomListSkeleton } from "./RoomList";

const THURSDAY = 4;

/** Lecture halls of the B3 fixture with its Thursday timetable. */
const B3: BlockFile = {
  block: "B3",
  updatedAt: "2026-12-17T02:00:00.000Z",
  rooms: [
    { id: "B3-101", floor: 1 },
    { id: "B3-102", floor: 1 },
    { id: "B3-204", floor: 2 },
    { id: "B3-205", floor: 2 },
  ],
  busy: [
    { room: "B3-101", day: 4, start: "09:00", end: "09:50" },
    { room: "B3-101", day: 4, start: "13:00", end: "13:50" },
    { room: "B3-102", day: 4, start: "10:00", end: "11:00" },
    { room: "B3-102", day: 4, start: "11:00", end: "11:50" },
    { room: "B3-102", day: 4, start: "14:40", end: "15:30" },
    { room: "B3-205", day: 4, start: "11:30", end: "12:20" },
    { room: "B3-205", day: 4, start: "15:00", end: "15:50" },
  ],
};

const rowLabels = () =>
  within(screen.getByRole("list", { name: "Free rooms" }))
    .getAllByRole("listitem")
    .map((li) => li.getAttribute("aria-label"));

afterEach(cleanup);

describe("RoomList", () => {
  it("lists B3's free rooms at 11:52 in order with full accessible labels", () => {
    const at = toMinutes("11:52");
    render(<RoomList rooms={freeRooms(B3, THURSDAY, at)} at={at} picked={false} nextFree={null} />);

    expect(rowLabels()).toEqual([
      "B3-204, floor 2, free for the rest of the day",
      "B3-102, floor 1, free until 14:40",
      "B3-101, floor 1, free until 13:00",
    ]);
  });

  it("shows free-until time with its duration, and rest-of-day rows without one", () => {
    const at = toMinutes("11:52");
    render(<RoomList rooms={freeRooms(B3, THURSDAY, at)} at={at} picked={false} nextFree={null} />);

    const [allDay, until, short] = screen.getAllByRole("listitem");
    expect(allDay?.textContent).toContain("B3-204");
    expect(allDay?.textContent).toContain("Floor 2");
    expect(allDay?.textContent).toContain("free for the rest of the day");
    expect(allDay?.textContent).not.toContain("(");
    expect(until?.textContent).toContain("free until 14:40");
    expect(until?.textContent).toContain("(2h 48m)");
    expect(short?.textContent).toContain("free until 13:00");
    expect(short?.textContent).toContain("(1h 8m)");
    expect(
      within(until as HTMLElement)
        .getByText("14:40")
        .getAttribute("datetime"),
    ).toBe("14:40");
  });

  it("marks only the first row as the best room, keyed for later motion", () => {
    const at = toMinutes("11:52");
    render(<RoomList rooms={freeRooms(B3, THURSDAY, at)} at={at} picked={false} nextFree={null} />);

    const rows = screen.getAllByRole("listitem");
    expect(rows.map((r) => r.hasAttribute("data-best"))).toEqual([true, false, false]);
  });

  it("names floor 0 the ground floor", () => {
    const rooms: FreeRoom[] = [{ id: "A1-001", floor: 0, freeUntil: "13:00", restOfDay: false }];
    render(<RoomList rooms={rooms} at={toMinutes("12:00")} picked={false} nextFree={null} />);

    expect(rowLabels()).toEqual(["A1-001, ground floor, free until 13:00"]);
    expect(screen.getByText("Ground floor")).toBeTruthy();
  });

  it("empty in now mode says nothing is free right now and when the next room frees", () => {
    render(<RoomList rooms={[]} at={toMinutes("11:52")} picked={false} nextFree={750} />);

    expect(screen.queryByRole("list")).toBeNull();
    expect(screen.getByText("No rooms free right now")).toBeTruthy();
    expect(screen.getByText(/^Next room frees at/).textContent).toBe("Next room frees at 12:30.");
  });

  it("empty at a picked time names that time, and says when nothing frees up again", () => {
    render(<RoomList rooms={[]} at={toMinutes("19:00")} picked nextFree={null} />);

    expect(screen.getByText("No rooms free at 19:00")).toBeTruthy();
    expect(screen.getByText("Nothing frees up again today.")).toBeTruthy();
    expect(screen.queryByText(/Next room frees/)).toBeNull();
  });

  it("skeleton rows have exactly the geometry of real rows", () => {
    const at = toMinutes("11:52");
    const { container } = render(
      <>
        <RoomListSkeleton />
        <RoomList rooms={freeRooms(B3, THURSDAY, at)} at={at} picked={false} nextFree={null} />
      </>,
    );

    const skeletonRows = container.querySelectorAll("[data-skeleton-row]");
    expect(skeletonRows).toHaveLength(3);
    const realRow = screen.getAllByRole("listitem")[0];
    for (const row of skeletonRows) expect(row.className).toBe(realRow?.className);
    expect(container.querySelector("[data-skeleton-row]")?.closest("[aria-hidden]")).toBeTruthy();
  });
});

describe("formatDuration", () => {
  it.each([
    [168, "2h 48m"],
    [68, "1h 8m"],
    [45, "45m"],
    [120, "2h"],
  ])("%i minutes reads %s", (minutes, label) => {
    expect(formatDuration(minutes)).toBe(label);
  });
});
