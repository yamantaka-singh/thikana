// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { LazyMotion } from "motion/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { type FreeRoom, freeRooms, type LaterRoom, laterRooms, toMinutes } from "@/lib/freeRooms";
import type { BlockFile } from "../../shared/types";
import { CONFIG } from "../config";
import {
  afterPageLoad,
  CampusClosed,
  formatDuration,
  RoomList,
  RoomListSkeleton,
} from "./RoomList";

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

const MORNING = toMinutes("11:52");
const AFTERNOON = toMinutes("14:00");

/** Visible rows only: leaving rows are aria-hidden while they fade out. */
const rows = () =>
  within(screen.getByRole("list", { name: "Free rooms" })).getAllByRole("listitem");
const rowLabels = () => rows().map((li) => li.getAttribute("aria-label"));
const roomIdOf = (row: HTMLElement | undefined) =>
  row?.querySelector<HTMLElement>('[data-slot="room-id"]');

afterEach(cleanup);

describe("RoomList", () => {
  it("now mode: the best room is a 'Free longest' card, the rest keep their labels", () => {
    render(
      <RoomList
        rooms={freeRooms(B3, THURSDAY, MORNING)}
        at={MORNING}
        picked={false}
        nextFree={null}
      />,
    );

    expect(rowLabels()).toEqual([
      "Free longest: B3-204, level 2, free for the rest of the day",
      "B3-102, level 1, free until 14:40",
      "B3-101, level 1, free until 13:00",
    ]);
    const [card] = rows();
    expect(within(card as HTMLElement).getByText("Free longest").className).toContain(
      "text-primary",
    );
  });

  it("picked mode: the card still reads 'Free longest' (the heading names the time)", () => {
    render(
      <RoomList rooms={freeRooms(B3, THURSDAY, AFTERNOON)} at={AFTERNOON} picked nextFree={null} />,
    );

    expect(rowLabels()).toEqual([
      "Free longest: B3-101, level 1, free for the rest of the day",
      "B3-204, level 2, free for the rest of the day",
      "B3-205, level 2, free until 15:00",
      "B3-102, level 1, free until 14:40",
    ]);
    expect(within(rows()[0] as HTMLElement).getByText("Free longest")).toBeTruthy();
  });

  it("a rest-of-day best room shows campus close and '(rest of day)', one step larger", () => {
    render(
      <RoomList
        rooms={freeRooms(B3, THURSDAY, MORNING)}
        at={MORNING}
        picked={false}
        nextFree={null}
      />,
    );

    const [card, row] = rows();
    expect(card?.textContent).toContain("B3-204");
    expect(card?.textContent).toContain("Level 2");
    expect(card?.textContent).toContain(`free until ${CONFIG.campusClose}`);
    expect(card?.textContent).toContain("(rest of day)");
    const close = within(card as HTMLElement).getByText(CONFIG.campusClose);
    expect(close.tagName).toBe("TIME");
    expect(close.getAttribute("datetime")).toBe(CONFIG.campusClose);
    // The card's id and time are display-lg; plain rows stay at display-sm.
    expect(close.className).toBe("font-serif text-display-lg");
    expect(roomIdOf(card)?.className).toContain("text-display-lg");
    expect(within(row as HTMLElement).getByText("14:40").className).toBe(
      "font-serif text-display-sm",
    );
    expect(roomIdOf(row)?.className).toContain("text-display-sm");
    expect(card?.querySelector("svg")).toBeNull();
  });

  it("plain rows show free-until time with its duration, rest-of-day rows until campus close", () => {
    render(
      <RoomList rooms={freeRooms(B3, THURSDAY, AFTERNOON)} at={AFTERNOON} picked nextFree={null} />,
    );

    const [, allDay, until, short] = rows();
    // Same layout as every other row: serif close time, muted "(rest of day)" under it.
    expect(allDay?.textContent).toContain(`free until ${CONFIG.campusClose}`);
    expect(allDay?.textContent).toContain("(rest of day)");
    const close = within(allDay as HTMLElement).getByText(CONFIG.campusClose);
    const fifteen = within(until as HTMLElement).getByText("15:00");
    expect(close.className).toBe(fifteen.className);
    expect(fifteen.getAttribute("datetime")).toBe("15:00");
    expect(until?.textContent).toContain("(1h)");
    expect(short?.textContent).toContain("free until 14:40");
    expect(short?.textContent).toContain("(40m)");
  });

  it("a single free room shows only the card", () => {
    const rooms: FreeRoom[] = [{ id: "A1-001", floor: 0, freeUntil: "13:00", restOfDay: false }];
    render(<RoomList rooms={rooms} at={toMinutes("12:00")} picked={false} nextFree={null} />);

    expect(rowLabels()).toEqual(["Free longest: A1-001, ground level, free until 13:00"]);
    expect(rows()[0]?.hasAttribute("data-best")).toBe(true);
    expect(screen.getByText("Ground level")).toBeTruthy();
    expect(rows()[0]?.textContent).toContain("(1h)");
  });

  it("marks only the first row as the best room", () => {
    render(
      <RoomList
        rooms={freeRooms(B3, THURSDAY, MORNING)}
        at={MORNING}
        picked={false}
        nextFree={null}
      />,
    );

    expect(rows().map((r) => r.hasAttribute("data-best"))).toEqual([true, false, false]);
    // The plain row right under the card carries the rule above it; the next does not.
    const [card, first, second] = rows();
    expect(first?.className).toBe(`${second?.className} border-t`);
    expect(card?.className).not.toBe(first?.className);
  });

  it("moves the card to the new best room, which then leaves the plain rows", () => {
    const { rerender } = render(
      <RoomList rooms={freeRooms(B3, THURSDAY, MORNING)} at={MORNING} picked nextFree={null} />,
    );
    const oldCard = rows()[0];

    rerender(
      <RoomList rooms={freeRooms(B3, THURSDAY, AFTERNOON)} at={AFTERNOON} picked nextFree={null} />,
    );

    expect(rowLabels()).toEqual([
      "Free longest: B3-101, level 1, free for the rest of the day",
      "B3-204, level 2, free for the rest of the day",
      "B3-205, level 2, free until 15:00",
      "B3-102, level 1, free until 14:40",
    ]);
    const newCard = rows()[0];
    expect(newCard).not.toBe(oldCard);
    expect(roomIdOf(newCard)?.textContent).toBe("B3-101");
    // Its own key: the old card left (at once here, with Motion's features unloaded)
    // rather than turning into a plain row, so exactly one card remains.
    expect(oldCard?.isConnected).toBe(false);
    expect(document.querySelectorAll("li[data-best]")).toHaveLength(1);
    expect(document.querySelector("li[data-best]")).toBe(newCard);
  });

  it("first render is fully visible even if Motion's features never load", () => {
    const neverLoads = () => new Promise<never>(() => {});
    render(
      <LazyMotion features={neverLoads}>
        <RoomList
          rooms={freeRooms(B3, THURSDAY, MORNING)}
          at={MORNING}
          picked={false}
          nextFree={null}
        />
      </LazyMotion>,
    );

    expect(rows()).toHaveLength(3);
    for (const row of rows()) {
      // Motion hides entering rows with opacity 0.001, so anything but full opacity fails.
      expect(["", "1"]).toContain(row.style.opacity);
      expect(row.style.transform).not.toMatch(/translate/);
    }
  });

  it("empty in now mode says nothing is free right now and when the next room frees", () => {
    render(<RoomList rooms={[]} at={MORNING} picked={false} nextFree={750} />);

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

  it("skeleton rows have exactly the geometry of real rows, card first", () => {
    const { container } = render(
      <>
        <RoomListSkeleton />
        <RoomList
          rooms={freeRooms(B3, THURSDAY, MORNING)}
          at={MORNING}
          picked={false}
          nextFree={null}
        />
      </>,
    );

    const skeletonRows = [...container.querySelectorAll("[data-skeleton-row]")];
    expect(skeletonRows.map((row) => row.className)).toEqual(rows().map((row) => row.className));
    expect(skeletonRows[0]?.className).toBe(container.querySelector("li[data-best]")?.className);
    expect(skeletonRows[0]?.className).toContain("h-26");
    expect(container.querySelector("[data-skeleton-row]")?.closest("[aria-hidden]")).toBeTruthy();
  });
});

describe("RoomList: rooms free later", () => {
  const laterRows = () =>
    within(screen.getByRole("list", { name: "Rooms free later" })).getAllByRole("listitem");
  const laterLabels = () => laterRows().map((li) => li.getAttribute("aria-label"));
  const LATE = toMinutes("15:10");

  it("a muted 'Free later' section under the free list says when each room frees", () => {
    render(
      <RoomList
        rooms={freeRooms(B3, THURSDAY, MORNING)}
        later={laterRooms(B3, THURSDAY, MORNING)}
        at={MORNING}
        picked={false}
        nextFree={null}
      />,
    );

    expect(laterLabels()).toEqual(["B3-205, level 2, free at 12:20 until 15:00"]);
    const label = screen.getByRole("heading", { name: "Free later" });
    expect(label.tagName).toBe("H3");
    expect(label.className).toContain("text-label");
    expect(label.className).toContain("uppercase");
    expect(label.className).toContain("text-muted-foreground");
    // Free rooms come first in reading order; rooms free later sit below them.
    const free = screen.getByRole("list", { name: "Free rooms" });
    const later = screen.getByRole("list", { name: "Rooms free later" });
    expect(free.compareDocumentPosition(later) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    const [row] = laterRows();
    expect(row?.textContent).toContain("free at 12:20");
    expect(row?.textContent).toContain("until 15:00");
    const time = within(row as HTMLElement).getByText("12:20");
    expect(time.tagName).toBe("TIME");
    expect(time.getAttribute("datetime")).toBe("12:20");
    expect(time.className).toContain("font-serif");
  });

  it("later rows share the plain rows' geometry, with the id muted so free rooms lead", () => {
    render(
      <RoomList
        rooms={freeRooms(B3, THURSDAY, MORNING)}
        later={laterRooms(B3, THURSDAY, MORNING)}
        at={MORNING}
        picked={false}
        nextFree={null}
      />,
    );

    const plain = within(screen.getByRole("list", { name: "Free rooms" })).getAllByRole(
      "listitem",
    )[1];
    const [row] = laterRows();
    // The first later row carries the rule above it, like the first plain row.
    expect(row?.className).toBe(plain?.className);
    const id = roomIdOf(row);
    expect(id?.className).toContain("font-serif");
    expect(id?.className).toContain("text-display-sm");
    expect(id?.className).toContain("text-muted-foreground");
    expect(roomIdOf(plain)?.className).not.toContain("text-muted-foreground");
  });

  it("picked mode keeps the 'Free later' label; rest-of-day gaps read '(rest of day)'", () => {
    render(
      <RoomList
        rooms={freeRooms(B3, THURSDAY, LATE)}
        later={laterRooms(B3, THURSDAY, LATE)}
        at={LATE}
        picked
        nextFree={null}
      />,
    );

    expect(screen.getByRole("heading", { name: "Free later" })).toBeTruthy();
    expect(laterLabels()).toEqual([
      "B3-102, level 1, free at 15:30 for the rest of the day",
      "B3-205, level 2, free at 15:50 for the rest of the day",
    ]);
    expect(laterRows()[0]?.textContent).toContain("free at 15:30");
    expect(laterRows()[0]?.textContent).toContain("(rest of day)");
    expect(laterRows()[0]?.textContent).not.toContain("until");
  });

  it("lists a room free now for under 15 minutes instead of dropping it", () => {
    // B3-101 is free 11:52-12:00 only (8 minutes), so freeRooms hides it.
    const file: BlockFile = {
      ...B3,
      busy: [...B3.busy, { room: "B3-101", day: 4, start: "12:00", end: "12:50" }],
    };
    render(
      <RoomList
        rooms={freeRooms(file, THURSDAY, MORNING)}
        later={laterRooms(file, THURSDAY, MORNING)}
        at={MORNING}
        picked={false}
        nextFree={null}
      />,
    );

    expect(rowLabels()).not.toContain("B3-101, level 1, free until 12:00");
    expect(laterLabels()).toEqual([
      "B3-205, level 2, free at 12:20 until 15:00",
      "B3-101, level 1, free at 13:50 for the rest of the day", // 12:50-13:00 is too short
    ]);
  });

  it("a ground-floor room reads 'ground level' in its accessible name", () => {
    const later: LaterRoom[] = [
      { id: "A1-001", floor: 0, freeAt: "15:00", freeUntil: "16:00", restOfDay: false },
    ];
    render(
      <RoomList rooms={[]} later={later} at={toMinutes("14:00")} picked={false} nextFree={null} />,
    );

    expect(laterLabels()).toEqual(["A1-001, ground level, free at 15:00 until 16:00"]);
  });

  it("empty state: the 'no rooms' card, then the later list below it", () => {
    const later: LaterRoom[] = [
      { id: "B3-101", floor: 1, freeAt: "12:30", freeUntil: "18:00", restOfDay: true },
    ];
    render(<RoomList rooms={[]} later={later} at={MORNING} picked={false} nextFree={750} />);

    expect(screen.queryByRole("list", { name: "Free rooms" })).toBeNull();
    const card = screen.getByText("No rooms free right now");
    const list = screen.getByRole("list", { name: "Rooms free later" });
    expect(card.compareDocumentPosition(list) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(laterLabels()).toEqual(["B3-101, level 1, free at 12:30 for the rest of the day"]);
  });

  it("hides the section when no room frees later, even if rooms are busy", () => {
    // At 16:00 B3-101 is busy until close and the others are free: no room frees later.
    const file: BlockFile = {
      ...B3,
      busy: [...B3.busy, { room: "B3-101", day: 4, start: "15:00", end: "16:30" }],
    };
    const at = toMinutes("16:00");
    const later = laterRooms(file, THURSDAY, at);
    expect(later).toEqual([]);
    render(
      <RoomList
        rooms={freeRooms(file, THURSDAY, at)}
        later={later}
        at={at}
        picked
        nextFree={null}
      />,
    );

    expect(screen.queryByRole("list", { name: "Rooms free later" })).toBeNull();
    expect(screen.queryByText("Free later")).toBeNull();
  });
});

/** Pretends the page is still loading (or done); tests restore jsdom's own value. */
function stubReadyState(state: DocumentReadyState) {
  Object.defineProperty(document, "readyState", { value: state, configurable: true });
}

/** jsdom has no requestIdleCallback: run idle work on the next task. */
const stubIdle = () => {
  const idle = vi.fn((cb: IdleRequestCallback) =>
    window.setTimeout(() => cb({ didTimeout: false, timeRemaining: () => 50 }), 0),
  );
  vi.stubGlobal("requestIdleCallback", idle);
  vi.stubGlobal("cancelIdleCallback", (id: number) => window.clearTimeout(id));
  return idle;
};

describe("CampusClosed", () => {
  const SUNDAY = 7;
  const SATURDAY = 6;
  const OPEN = toMinutes(CONFIG.campusOpen);

  it("now mode before opening: says closed, when it opens, and offers 'See 09:30'", () => {
    const onSeeOpen = vi.fn();
    render(
      <CampusClosed day={THURSDAY} at={toMinutes("07:30")} picked={false} onSeeOpen={onSeeOpen} />,
    );

    expect(screen.getByText("Campus is closed")).toBeTruthy();
    expect(screen.getByText(`Lecture halls open at ${CONFIG.campusOpen}.`)).toBeTruthy();
    const button = screen.getByRole("button", { name: `See ${CONFIG.campusOpen}` });
    expect(onSeeOpen).not.toHaveBeenCalled();
    fireEvent.click(button);
    expect(onSeeOpen).toHaveBeenCalledTimes(1);
  });

  it("picked mode before opening: names the picked time and still offers 'See 09:30'", () => {
    render(<CampusClosed day={THURSDAY} at={toMinutes("08:05")} picked onSeeOpen={() => {}} />);

    expect(screen.getByText("Campus closed at 08:05")).toBeTruthy();
    expect(screen.getByRole("button", { name: "See 09:30" })).toBeTruthy();
  });

  it("after close on an open day: says when it closed and when it is back, no button", () => {
    render(
      <CampusClosed day={THURSDAY} at={toMinutes("17:00")} picked={false} onSeeOpen={() => {}} />,
    );

    expect(screen.getByText("Campus is closed")).toBeTruthy();
    expect(
      screen.getByText(
        `Lecture halls closed at ${CONFIG.campusClose}. Back at ${CONFIG.campusOpen}.`,
      ),
    ).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("at exactly closing time it reads as after close", () => {
    render(
      <CampusClosed
        day={THURSDAY}
        at={toMinutes(CONFIG.campusClose)}
        picked
        onSeeOpen={() => {}}
      />,
    );

    expect(screen.getByText("Campus closed at 16:25")).toBeTruthy();
    expect(screen.getByText(/^Lecture halls closed at 16:25/)).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("on Sunday: closed all day, back Monday, no button, even at 08:00", () => {
    for (const hhmm of ["08:00", "11:00", "17:00"]) {
      render(
        <CampusClosed day={SUNDAY} at={toMinutes(hhmm)} picked={false} onSeeOpen={() => {}} />,
      );

      expect(screen.getByText("Campus is closed")).toBeTruthy();
      expect(
        screen.getByText(`Closed on Sundays. Back Monday at ${CONFIG.campusOpen}.`),
      ).toBeTruthy();
      expect(screen.queryByRole("button")).toBeNull();
      cleanup();
    }
  });

  it("after close on Saturday: back Monday, not 'tomorrow', because Sunday is closed", () => {
    render(<CampusClosed day={SATURDAY} at={toMinutes("17:00")} picked onSeeOpen={() => {}} />);

    expect(screen.getByText("Campus closed at 17:00")).toBeTruthy();
    expect(
      screen.getByText(
        `Lecture halls closed at ${CONFIG.campusClose}. Back Monday at ${CONFIG.campusOpen}.`,
      ),
    ).toBeTruthy();
  });

  it("the button hands the opening minute to the caller via onSeeOpen", () => {
    const onSeeOpen = vi.fn();
    render(<CampusClosed day={THURSDAY} at={OPEN - 1} picked onSeeOpen={onSeeOpen} />);

    fireEvent.click(screen.getByRole("button", { name: "See 09:30" }));

    expect(onSeeOpen).toHaveBeenCalledTimes(1);
  });

  it("reads the hours and days from CONFIG, not from the copy", () => {
    const saved = { open: CONFIG.campusOpen, close: CONFIG.campusClose, days: CONFIG.closedDays };
    try {
      CONFIG.campusOpen = "08:00";
      CONFIG.campusClose = "15:00";
      CONFIG.closedDays = [6, 7];
      render(
        <CampusClosed day={THURSDAY} at={toMinutes("07:00")} picked={false} onSeeOpen={() => {}} />,
      );
      expect(screen.getByText("Lecture halls open at 08:00.")).toBeTruthy();
      expect(screen.getByRole("button", { name: "See 08:00" })).toBeTruthy();
      cleanup();

      render(<CampusClosed day={5} at={toMinutes("16:00")} picked={false} onSeeOpen={() => {}} />);
      expect(screen.getByText("Lecture halls closed at 15:00. Back Monday at 08:00.")).toBeTruthy();
      cleanup();

      render(<CampusClosed day={6} at={toMinutes("11:00")} picked={false} onSeeOpen={() => {}} />);
      expect(screen.getByText("Closed on Saturdays. Back Monday at 08:00.")).toBeTruthy();
    } finally {
      CONFIG.campusOpen = saved.open;
      CONFIG.campusClose = saved.close;
      CONFIG.closedDays = saved.days;
    }
  });

  it("uses the empty card's look and tabular numerals", () => {
    const { container } = render(
      <CampusClosed day={THURSDAY} at={toMinutes("07:30")} picked={false} onSeeOpen={() => {}} />,
    );

    const card = container.firstElementChild as HTMLElement;
    expect(card.className).toContain("rounded-lg");
    expect(card.className).toContain("border-border");
    expect(card.className).toContain("tabular-nums");
    expect(within(card).getByText("Campus is closed").className).toContain("font-serif");
  });
});

describe("afterPageLoad", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    Reflect.deleteProperty(document, "readyState");
  });

  it("waits for the window load event, then a settle delay and an idle slot", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const idle = stubIdle();
    stubReadyState("loading");
    // The page finishes loading at the dispatch below.
    vi.spyOn(performance, "getEntriesByType").mockImplementation(
      () => [{ loadEventStart: performance.now() }] as unknown as PerformanceEntryList,
    );
    const task = vi.fn();

    afterPageLoad(task);
    await vi.advanceTimersByTimeAsync(5000);
    expect(idle).not.toHaveBeenCalled();

    stubReadyState("complete");
    window.dispatchEvent(new Event("load"));
    await vi.advanceTimersByTimeAsync(900);
    expect(idle).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(200);
    expect(idle).toHaveBeenCalledTimes(1);
    expect(task).toHaveBeenCalledTimes(1);
  });

  it("never runs a task cancelled before the page loaded", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const idle = stubIdle();
    stubReadyState("loading");
    const task = vi.fn();

    afterPageLoad(task)();
    stubReadyState("complete");
    window.dispatchEvent(new Event("load"));
    await vi.advanceTimersByTimeAsync(5000);

    expect(idle).not.toHaveBeenCalled();
    expect(task).not.toHaveBeenCalled();
  });

  it("falls back to a timeout where requestIdleCallback is missing", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    vi.stubGlobal("requestIdleCallback", undefined);
    const task = vi.fn();

    afterPageLoad(task);
    await vi.advanceTimersByTimeAsync(5000);

    expect(task).toHaveBeenCalledTimes(1);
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

describe("CampusClosed: the next open day", () => {
  const closed = (day: number, hhmm: string, label: string, onSee = () => {}) =>
    render(
      <CampusClosed
        day={day}
        at={toMinutes(hhmm)}
        picked={false}
        onSeeOpen={() => {}}
        next={{ label, onSee }}
      />,
    );

  it("after close: offers 'See tomorrow' and hands the click to the caller", () => {
    const onSee = vi.fn();
    closed(THURSDAY, "17:00", "Tomorrow", onSee);

    fireEvent.click(screen.getByRole("button", { name: "See tomorrow" }));

    expect(onSee).toHaveBeenCalledTimes(1);
  });

  it("names a later day by its date, on a closed day too", () => {
    closed(7, "08:00", "Mon 28 Dec");

    expect(screen.getByRole("button", { name: "See Mon 28 Dec" })).toBeTruthy();
  });

  it("before opening offers only today's 'See 09:30'", () => {
    closed(THURSDAY, "07:30", "Tomorrow");

    expect(screen.getAllByRole("button").map((b) => b.textContent)).toEqual(["See 09:30"]);
  });
});

describe("RoomList: a later day", () => {
  it("says nothing frees up again 'that day', not 'today'", () => {
    render(<RoomList rooms={[]} at={MORNING} picked nextFree={null} otherDay />);

    expect(screen.getByText("Nothing frees up again that day.")).toBeTruthy();
    expect(screen.queryByText(/today/)).toBeNull();
  });

  it("'Show all' stays collapsed on coming back to a view it was opened at", () => {
    const later = Array.from({ length: 8 }, (_, i) => ({
      id: `B3-30${i}`,
      floor: 3,
      freeAt: "12:20",
      freeUntil: "16:25",
      restOfDay: true,
    }));
    const list = (laterKey: string) => (
      <RoomList rooms={[]} at={MORNING} picked nextFree={null} later={later} laterKey={laterKey} />
    );
    const { rerender } = render(list("2026-12-17"));
    fireEvent.click(screen.getByRole("button", { name: "Show all 8" }));

    rerender(list("2026-12-18"));
    rerender(list("2026-12-17"));

    expect(screen.getByRole("button", { name: "Show all 8" }).getAttribute("aria-expanded")).toBe(
      "false",
    );
  });
});
