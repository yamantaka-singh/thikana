// @vitest-environment jsdom
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import { LazyMotion } from "motion/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type FreeRoom, freeRooms, toMinutes } from "@/lib/freeRooms";
import type { BlockFile } from "../../shared/types";
import { CONFIG } from "../config";
import { handLoopPath } from "./HandCircle";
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

/** Lets queued timers settle. */
const nextTask = () => new Promise((resolve) => setTimeout(resolve, 20));

const roomIdOf = (row: HTMLElement | undefined) =>
  row?.querySelector<HTMLElement>('[data-slot="room-id"]');

/** The room id's box: jsdom lays nothing out, so every element gets it. */
const ID_BOX = { width: 72, height: 28 };

const circles = () => document.querySelectorAll<SVGSVGElement>('svg[data-slot="hand-circle"]');
const circledRow = () => circles()[0]?.closest("li") ?? undefined;
const circlePath = () => circles()[0]?.querySelector("path");

describe("RoomList: best-room circle", () => {
  beforeEach(() => {
    // jsdom has no requestIdleCallback either; run idle work on the next task.
    vi.stubGlobal("requestIdleCallback", (cb: IdleRequestCallback) =>
      window.setTimeout(() => cb({ didTimeout: false, timeRemaining: () => 50 }), 0),
    );
    vi.stubGlobal("cancelIdleCallback", (id: number) => window.clearTimeout(id));
    vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(ID_BOX.width);
    vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(ID_BOX.height);
  });

  afterEach(() => {
    cleanup(); // unmount while the stubs still exist
    vi.unstubAllGlobals();
    Reflect.deleteProperty(document, "readyState");
  });

  it("circles only the best room's id, whole and still under reduced motion", async () => {
    stubReducedMotion(true);
    const at = toMinutes("11:52");
    render(<RoomList rooms={freeRooms(B3, THURSDAY, at)} at={at} picked={false} nextFree={null} />);

    await waitFor(() => expect(circles()).toHaveLength(1));
    const best = screen.getAllByRole("listitem")[0];
    expect(circledRow()).toBe(best);
    expect(roomIdOf(best)?.textContent).toBe("B3-204");
    // Beside the id in its `relative` wrapper, so it never takes part in the row's layout.
    const svg = circles()[0];
    expect(svg?.parentElement).toBe(roomIdOf(best)?.parentElement);
    expect(svg?.parentElement?.className).toContain("relative");
    expect(svg?.getAttribute("aria-hidden")).toBe("true");
    expect(circlePath()?.getAttribute("d")).toBe(
      handLoopPath("B3-204", ID_BOX.width, ID_BOX.height),
    );
    expect(circlePath()?.hasAttribute("class")).toBe(false);
  });

  it("draws the circle on when motion is allowed", async () => {
    stubReducedMotion(false);
    const at = toMinutes("11:52");
    render(<RoomList rooms={freeRooms(B3, THURSDAY, at)} at={at} picked={false} nextFree={null} />);

    await waitFor(() => expect(circles()).toHaveLength(1));
    expect(circlePath()?.getAttribute("class")).toBe("animate-hand-draw");
  });

  it("keeps the same loop, not a redraw, while the same room stays best", async () => {
    stubReducedMotion(false);
    const at = toMinutes("11:52");
    const rooms = freeRooms(B3, THURSDAY, at);
    const { rerender } = render(<RoomList rooms={rooms} at={at} picked={false} nextFree={null} />);
    await waitFor(() => expect(circles()).toHaveLength(1));
    const [svg, d] = [circles()[0], circlePath()?.getAttribute("d")];

    rerender(<RoomList rooms={rooms} at={at + 1} picked={false} nextFree={null} />);

    expect(circles()).toHaveLength(1);
    expect(circles()[0]).toBe(svg);
    expect(circlePath()?.getAttribute("d")).toBe(d);
  });

  it("moves to a new best room with a fresh loop, and goes away on unmount", async () => {
    stubReducedMotion(false);
    const morning = toMinutes("11:52");
    const afternoon = toMinutes("14:00");
    const { rerender, unmount } = render(
      <RoomList rooms={freeRooms(B3, THURSDAY, morning)} at={morning} picked nextFree={null} />,
    );
    await waitFor(() => expect(circles()).toHaveLength(1));
    const before = circles()[0];

    rerender(
      <RoomList rooms={freeRooms(B3, THURSDAY, afternoon)} at={afternoon} picked nextFree={null} />,
    );

    await waitFor(() => expect(roomIdOf(circledRow())?.textContent).toBe("B3-101"));
    expect(circles()).toHaveLength(1);
    expect(circledRow()).toBe(screen.getAllByRole("listitem")[0]);
    expect(circles()[0]).not.toBe(before);
    expect(circlePath()?.getAttribute("d")).toBe(
      handLoopPath("B3-101", ID_BOX.width, ID_BOX.height),
    );
    expect(circlePath()?.getAttribute("class")).toBe("animate-hand-draw");

    unmount();
    expect(circles()).toHaveLength(0);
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
    expect(circles()).toHaveLength(0);

    stubReadyState("complete");
    window.dispatchEvent(new Event("load"));

    await waitFor(() => expect(circles()).toHaveLength(1));
    expect(idle).toHaveBeenCalledTimes(1);
    expect(circledRow()).toBe(screen.getAllByRole("listitem")[0]);
  });

  it("holds the circle until a second has passed since load, then draws it", async () => {
    stubReducedMotion(true);
    const idle = vi.fn((cb: IdleRequestCallback) =>
      window.setTimeout(() => cb({ didTimeout: false, timeRemaining: () => 50 }), 0),
    );
    vi.stubGlobal("requestIdleCallback", idle);
    // The page finished loading just now.
    const justLoaded = [{ loadEventStart: performance.now() }] as unknown as PerformanceEntryList;
    const navigation = vi.spyOn(performance, "getEntriesByType").mockReturnValue(justLoaded);
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      const at = toMinutes("11:52");
      render(
        <RoomList rooms={freeRooms(B3, THURSDAY, at)} at={at} picked={false} nextFree={null} />,
      );

      await vi.advanceTimersByTimeAsync(900);
      expect(idle).not.toHaveBeenCalled();
      expect(circles()).toHaveLength(0);

      await vi.advanceTimersByTimeAsync(200);
      expect(idle).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
      navigation.mockRestore();
    }
    await waitFor(() => expect(circles()).toHaveLength(1));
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
    expect(circles()).toHaveLength(0);
  });

  it("never throws when matchMedia and requestIdleCallback are missing", async () => {
    vi.stubGlobal("matchMedia", undefined);
    vi.stubGlobal("requestIdleCallback", undefined);
    const at = toMinutes("11:52");
    render(<RoomList rooms={freeRooms(B3, THURSDAY, at)} at={at} picked={false} nextFree={null} />);

    expect(screen.getAllByRole("listitem")).toHaveLength(3);
    await waitFor(() => expect(circles()).toHaveLength(1));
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
