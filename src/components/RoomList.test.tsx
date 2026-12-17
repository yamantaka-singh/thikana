// @vitest-environment jsdom
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import { LazyMotion } from "motion/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type FreeRoom, freeRooms, toMinutes } from "@/lib/freeRooms";
import type { BlockFile } from "../../shared/types";
import { CONFIG } from "../config";
import { formatDuration, RoomList, RoomListSkeleton } from "./RoomList";

// rough-notation draws with SVG path lengths jsdom does not have, so the
// circle's contract is checked against a stand-in with the same API.
const rough = vi.hoisted(() => ({ annotate: vi.fn(), show: vi.fn(), remove: vi.fn() }));
vi.mock("rough-notation", () => ({ annotate: rough.annotate }));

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

  it("shows free-until time with its duration, and rest-of-day rows until campus close", () => {
    const at = toMinutes("11:52");
    render(<RoomList rooms={freeRooms(B3, THURSDAY, at)} at={at} picked={false} nextFree={null} />);

    const [allDay, until, short] = screen.getAllByRole("listitem");
    expect(allDay?.textContent).toContain("B3-204");
    expect(allDay?.textContent).toContain("Floor 2");
    // Same layout as every other row: serif close time, muted "(rest of day)" under it.
    expect(allDay?.textContent).toContain(`free until ${CONFIG.campusClose}`);
    expect(allDay?.textContent).toContain("(rest of day)");
    const close = within(allDay as HTMLElement).getByText(CONFIG.campusClose);
    expect(close.tagName).toBe("TIME");
    expect(close.getAttribute("datetime")).toBe(CONFIG.campusClose);
    expect(close.className).toBe(
      within(until as HTMLElement)
        .getByText("14:40")
        .getAttribute("class"),
    );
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

  it("first render is fully visible even if Motion's features never load", () => {
    const at = toMinutes("11:52");
    const neverLoads = () => new Promise<never>(() => {});
    render(
      <LazyMotion features={neverLoads}>
        <RoomList rooms={freeRooms(B3, THURSDAY, at)} at={at} picked={false} nextFree={null} />
      </LazyMotion>,
    );

    const rows = screen.getAllByRole("listitem");
    expect(rows).toHaveLength(3);
    for (const row of rows) {
      // Motion hides entering rows with opacity 0.001, so anything but full opacity fails.
      expect(["", "1"]).toContain(row.style.opacity);
      expect(row.style.transform).not.toMatch(/translate/);
    }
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

/** jsdom has no matchMedia: answer every reduced-motion query with `reduce`. */
function stubReducedMotion(reduce: boolean) {
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: reduce && query.includes("prefers-reduced-motion"),
    media: query,
    onchange: null,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
    dispatchEvent: () => false,
  }));
}

/** Pretends the page is still loading (or done); `afterEach` restores jsdom's own value. */
function stubReadyState(state: DocumentReadyState) {
  Object.defineProperty(document, "readyState", { value: state, configurable: true });
}

/** Lets queued timers and the mocked chunk's import settle. */
const nextTask = () => new Promise((resolve) => setTimeout(resolve, 20));

const roomIdOf = (row: HTMLElement | undefined) =>
  row?.querySelector<HTMLElement>('[data-slot="room-id"]');

describe("RoomList: best-room circle", () => {
  beforeEach(() => {
    for (const fn of Object.values(rough)) fn.mockReset();
    rough.annotate.mockImplementation(() => ({ show: rough.show, remove: rough.remove }));
    // jsdom has no requestIdleCallback either; run idle work on the next task.
    vi.stubGlobal("requestIdleCallback", (cb: IdleRequestCallback) =>
      window.setTimeout(() => cb({ didTimeout: false, timeRemaining: () => 50 }), 0),
    );
    vi.stubGlobal("cancelIdleCallback", (id: number) => window.clearTimeout(id));
    document.documentElement.style.setProperty("--primary", "#a94e2c");
  });

  afterEach(() => {
    cleanup(); // unmount while the stubs still exist
    vi.unstubAllGlobals();
    Reflect.deleteProperty(document, "readyState");
    document.documentElement.style.removeProperty("--primary");
  });

  it("circles the best room's id in clay, without animation under reduced motion", async () => {
    stubReducedMotion(true);
    const at = toMinutes("11:52");
    render(<RoomList rooms={freeRooms(B3, THURSDAY, at)} at={at} picked={false} nextFree={null} />);

    await waitFor(() => expect(rough.annotate).toHaveBeenCalledTimes(1));
    const [target, config] = rough.annotate.mock.calls[0] ?? [];
    expect(target).toBe(roomIdOf(screen.getAllByRole("listitem")[0]));
    expect((target as HTMLElement).textContent).toBe("B3-204");
    expect(config).toMatchObject({ type: "circle", color: "#a94e2c", animate: false });
    expect(rough.show).toHaveBeenCalledTimes(1);
  });

  it("draws the circle over 800 ms when motion is allowed", async () => {
    stubReducedMotion(false);
    const at = toMinutes("11:52");
    render(<RoomList rooms={freeRooms(B3, THURSDAY, at)} at={at} picked={false} nextFree={null} />);

    await waitFor(() => expect(rough.annotate).toHaveBeenCalledTimes(1));
    expect(rough.annotate.mock.calls[0]?.[1]).toMatchObject({
      animate: true,
      animationDuration: 800,
    });
  });

  it("removes the old circle before circling a new best room, and on unmount", async () => {
    stubReducedMotion(true);
    const morning = toMinutes("11:52");
    const afternoon = toMinutes("14:00");
    const { rerender, unmount } = render(
      <RoomList rooms={freeRooms(B3, THURSDAY, morning)} at={morning} picked nextFree={null} />,
    );
    await waitFor(() => expect(rough.annotate).toHaveBeenCalledTimes(1));

    rerender(
      <RoomList rooms={freeRooms(B3, THURSDAY, afternoon)} at={afternoon} picked nextFree={null} />,
    );

    expect(rough.remove).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(rough.annotate).toHaveBeenCalledTimes(2));
    const target = rough.annotate.mock.calls[1]?.[0] as HTMLElement;
    expect(target.textContent).toBe("B3-101");
    expect(target).toBe(roomIdOf(screen.getAllByRole("listitem")[0]));
    expect(rough.remove.mock.invocationCallOrder[0]).toBeLessThan(
      rough.annotate.mock.invocationCallOrder[1] ?? 0,
    );

    unmount();
    expect(rough.remove).toHaveBeenCalledTimes(2);
  });

  it("waits for the window load event before scheduling or drawing the circle", async () => {
    stubReducedMotion(true);
    const idle = vi.fn((cb: IdleRequestCallback) =>
      window.setTimeout(() => cb({ didTimeout: false, timeRemaining: () => 50 }), 0),
    );
    vi.stubGlobal("requestIdleCallback", idle);
    stubReadyState("loading");
    const at = toMinutes("11:52");
    render(<RoomList rooms={freeRooms(B3, THURSDAY, at)} at={at} picked={false} nextFree={null} />);

    await nextTask();
    expect(screen.getAllByRole("listitem")).toHaveLength(3);
    expect(idle).not.toHaveBeenCalled();
    expect(rough.annotate).not.toHaveBeenCalled();

    stubReadyState("complete");
    window.dispatchEvent(new Event("load"));

    await waitFor(() => expect(rough.annotate).toHaveBeenCalledTimes(1));
    expect(idle).toHaveBeenCalledTimes(1);
    expect(rough.annotate.mock.calls[0]?.[0]).toBe(roomIdOf(screen.getAllByRole("listitem")[0]));
  });

  it("holds the circle until a second has passed since load, then draws it", async () => {
    stubReducedMotion(true);
    const idle = vi.fn((cb: IdleRequestCallback) =>
      window.setTimeout(() => cb({ didTimeout: false, timeRemaining: () => 50 }), 0),
    );
    vi.stubGlobal("requestIdleCallback", idle);
    // The page finished loading just now.
    const justLoaded = [{ loadEventStart: performance.now() }] as unknown as PerformanceEntryList;
    vi.spyOn(performance, "getEntriesByType").mockReturnValue(justLoaded);
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      const at = toMinutes("11:52");
      render(
        <RoomList rooms={freeRooms(B3, THURSDAY, at)} at={at} picked={false} nextFree={null} />,
      );

      await vi.advanceTimersByTimeAsync(900);
      expect(idle).not.toHaveBeenCalled();

      await vi.advanceTimersByTimeAsync(200);
      expect(idle).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
      vi.restoreAllMocks();
    }
    await waitFor(() => expect(rough.annotate).toHaveBeenCalledTimes(1));
  });

  it("never circles a list that unmounted before the page loaded", async () => {
    const idle = vi.fn((cb: IdleRequestCallback) =>
      window.setTimeout(() => cb({ didTimeout: false, timeRemaining: () => 50 }), 0),
    );
    vi.stubGlobal("requestIdleCallback", idle);
    stubReadyState("loading");
    const at = toMinutes("11:52");
    const { unmount } = render(
      <RoomList rooms={freeRooms(B3, THURSDAY, at)} at={at} picked={false} nextFree={null} />,
    );

    unmount();
    window.dispatchEvent(new Event("load"));
    await nextTask();

    expect(idle).not.toHaveBeenCalled();
    expect(rough.annotate).not.toHaveBeenCalled();
  });

  it("never throws when matchMedia and requestIdleCallback are missing", async () => {
    vi.stubGlobal("matchMedia", undefined);
    vi.stubGlobal("requestIdleCallback", undefined);
    const at = toMinutes("11:52");
    render(<RoomList rooms={freeRooms(B3, THURSDAY, at)} at={at} picked={false} nextFree={null} />);

    expect(screen.getAllByRole("listitem")).toHaveLength(3);
    await waitFor(() => expect(rough.annotate).toHaveBeenCalledTimes(1));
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
