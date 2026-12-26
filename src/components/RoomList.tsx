import { AnimatePresence, m, useIsPresent } from "motion/react";
import { type ReactNode, useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { type FreeRoom, type LaterRoom, toHHMM, toMinutes } from "@/lib/freeRooms";
import { floorName } from "@/lib/levels";
import { cn } from "@/lib/utils";
import { CONFIG } from "../config";

// One geometry for real rows and skeleton rows, so loading never shifts the page.
// 72 px: a 24 px serif id line over a 22 px floor line, with 13 px above and below.
const ROW_CLASS =
  "grid h-18 grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 border-border border-b";
/** The first plain row, right under the best-room card, also gets the rule above it. */
const FIRST_ROW_CLASS = cn(ROW_CLASS, "border-t");

// The best room's card (DIRECTION.md § Best room), shared with the skeleton's first row.
// 104 px: a 16 px label, 4 px gap, 30 px serif id line and 22 px floor line (72 px of
// content) centred inside a 1 px hairline. `content-center` centres that one grid row;
// `items-end` then sits the free-until time on the id's line and the duration on the
// floor's. The 2 px clay rule is a pseudo-element, clipped to the card's radius.
const BEST_CLASS = cn(
  "relative mb-4 grid h-26 grid-cols-[minmax(0,1fr)_auto] content-center items-end gap-x-4",
  "overflow-hidden rounded-lg border border-border bg-card px-5",
  "before:absolute before:inset-y-0 before:left-0 before:w-0.5 before:bg-primary",
);

/** The same in both modes: the heading above the list already names the shown time. */
const BEST_TITLE = "Free longest";

const rowClass = (index: number) => (index === 1 ? FIRST_ROW_CLASS : ROW_CLASS);

/** "Free later" shows this many rows until the student asks for all of them. */
const LATER_PREVIEW_ROWS = 6;

// Row motion (DIRECTION.md § Motion). The eases are the JS twins of
// --ease-enter and --ease-exit in src/index.css.
const ROW_ENTER = { duration: 0.32, ease: [0.22, 1, 0.36, 1] } as const;
const ROW_EXIT = { duration: 0.18, ease: [0.4, 0, 1, 1] } as const;
const ROW_STAGGER_S = 0.03;
const MAX_STAGGERED_ROWS = 8;
const ROW_RISE_PX = 6;

// `afterPageLoad`: deferred work waits until the browser is idle after page load.
const IDLE_TIMEOUT_MS = 1000;
/** Where requestIdleCallback is missing (Safari), wait this long instead. */
const IDLE_FALLBACK_MS = 200;
/**
 * Decorative chunks also wait this long past `load`: the room list paints only after
 * its data is fetched, and fetches do not hold `load` back.
 */
const SETTLE_AFTER_LOAD_MS = 1000;

type RoomListProps = {
  /** From `freeRooms`: already filtered and sorted, best first. */
  rooms: readonly FreeRoom[];
  /** The minute of the day the list is for. */
  at: number;
  /** True when the user picked a time; false while following the clock. */
  picked: boolean;
  /** From `nextFreeAt`, only read when `rooms` is empty. */
  nextFree: number | null;
  /** From `laterRooms`: rooms that free up later today, muted below the free ones. */
  later?: readonly LaterRoom[];
  /** Changes when the student picks another day, time or level: "Free later" collapses again. */
  laterKey?: string;
  /** True when the list is for a later day than today. */
  otherDay?: boolean;
};

/** `168` → `2h 48m`, `45` → `45m`, `120` → `2h`. */
export function formatDuration(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const min = minutes % 60; // not `m`: that name is Motion's component factory here
  if (h === 0) return `${min}m`;
  return min === 0 ? `${h}h` : `${h}h ${min}m`;
}

const placeLabel = (room: { id: string; floor: number }) =>
  `${room.id}, ${floorName(room.floor).toLowerCase()}`;

function roomLabel(room: FreeRoom): string {
  const when = room.restOfDay ? "free for the rest of the day" : `free until ${room.freeUntil}`;
  return `${placeLabel(room)}, ${when}`;
}

function laterLabel(room: LaterRoom): string {
  const until = room.restOfDay ? "for the rest of the day" : `until ${room.freeUntil}`;
  return `${placeLabel(room)}, free at ${room.freeAt} ${until}`;
}

/** False where matchMedia is missing (old browsers, jsdom): motion is then allowed. */
export const prefersReducedMotion = (): boolean =>
  typeof window.matchMedia === "function" &&
  window.matchMedia("(prefers-reduced-motion: reduce)").matches;

export function RoomList({
  rooms,
  at,
  picked,
  nextFree,
  later = [],
  laterKey = "",
  otherDay = false,
}: RoomListProps) {
  const still = prefersReducedMotion();
  return (
    <>
      {rooms.length === 0 ? (
        <NoRooms at={at} picked={picked} nextFree={nextFree} otherDay={otherDay} />
      ) : (
        <FreeList rooms={rooms} at={at} still={still} />
      )}
      {later.length > 0 && <LaterList later={later} resetKey={laterKey} still={still} />}
    </>
  );
}

type FreeListProps = { rooms: readonly FreeRoom[]; at: number; still: boolean };

function FreeList({ rooms, at, still }: FreeListProps) {
  return (
    // `relative`: popLayout lifts leaving rows out of the flow, positioned against the list.
    <ul aria-label="Free rooms" className="relative">
      {/* initial={false}: the first list paints fully visible without waiting for
          Motion's lazy features (it is the LCP element); only later changes animate. */}
      <AnimatePresence initial={false} mode="popLayout">
        {rooms.map((room, i) =>
          i === 0 ? (
            // Its own key: when the best room changes, the old card leaves and the new
            // one enters like any row, instead of a plain row turning into a card.
            <BestRoomCard key={`best:${room.id}`} room={room} at={at} still={still} />
          ) : (
            <RoomRow key={room.id} room={room} at={at} index={i} still={still} />
          ),
        )}
      </AnimatePresence>
    </ul>
  );
}

type LaterListProps = {
  later: readonly LaterRoom[];
  /** A new value collapses the list again (a new day, time or level). */
  resetKey: string;
  still: boolean;
};

/**
 * Rooms free later (DIRECTION.md § Rooms free later): the rooms the free list leaves
 * out that do free up today, below it and muted, each with when it frees up next. Same
 * rows, hairlines and motion as the free list; no new colours. Only the first
 * `LATER_PREVIEW_ROWS` show until "Show all N"; the button stays (as "Show fewer") and
 * keeps focus, and the new rows appear where it was.
 */
function LaterList({ later, resetKey, still }: LaterListProps) {
  const listId = useId();
  // Expanded only for the day, time and level it was opened at: no effect needed to reset.
  const [openFor, setOpenFor] = useState<string | null>(null);
  // Forgotten once the view changes, so coming back to it starts collapsed too.
  if (openFor !== null && openFor !== resetKey) setOpenFor(null);
  const expanded = openFor === resetKey;
  const capped = later.length > LATER_PREVIEW_ROWS;
  const shown = capped && !expanded ? later.slice(0, LATER_PREVIEW_ROWS) : later;
  return (
    <div className="flex flex-col gap-3">
      <h3 className="text-label text-muted-foreground uppercase">Free later</h3>
      <ul id={listId} aria-label="Rooms free later" className="relative">
        <AnimatePresence initial={false} mode="popLayout">
          {shown.map((room, i) => (
            <LaterRow key={room.id} room={room} index={i} still={still} />
          ))}
        </AnimatePresence>
      </ul>
      {capped && (
        <button
          type="button"
          aria-expanded={expanded}
          aria-controls={listId}
          onClick={() => setOpenFor(expanded ? null : resetKey)}
          className="-mt-3 flex h-11 cursor-pointer items-center self-start font-medium text-muted-foreground text-sm underline-offset-4 transition-colors duration-150 ease-out [-webkit-tap-highlight-color:transparent] hover:text-foreground hover:underline"
        >
          {expanded ? "Show fewer" : `Show all ${later.length}`}
        </button>
      )}
    </div>
  );
}

function LaterRow({ room, index, still }: { room: LaterRoom; index: number; still: boolean }) {
  // A leaving row fades out over the list for 180 ms; nobody should read it.
  const present = useIsPresent();
  return (
    <m.li
      aria-label={laterLabel(room)}
      aria-hidden={!present || undefined}
      className={index === 0 ? FIRST_ROW_CLASS : ROW_CLASS}
      {...rowMotion(index, still)}
    >
      <div className="flex min-w-0 flex-col">
        <span
          data-slot="room-id"
          className="truncate font-serif text-display-sm text-muted-foreground"
        >
          {room.id}
        </span>
        <span className="text-muted-foreground text-sm">{floorName(room.floor)}</span>
      </div>
      <FreeAt room={room} />
    </m.li>
  );
}

/** Right column: "free at" + the serif time, "until" (or rest of day) under it. */
function FreeAt({ room }: { room: LaterRoom }) {
  return (
    <div className="flex flex-col items-end text-right">
      <p className="flex items-baseline gap-1.5">
        <span className="text-muted-foreground text-sm">free at</span>{" "}
        <time dateTime={room.freeAt} className="font-serif text-display-sm">
          {room.freeAt}
        </time>
      </p>
      <span className="text-muted-foreground text-sm">
        {room.restOfDay ? (
          "(rest of day)"
        ) : (
          <>
            until <time dateTime={room.freeUntil}>{room.freeUntil}</time>
          </>
        )}
      </span>
    </div>
  );
}

/** Enter (fade plus a 6 px rise, staggered by position) and exit (fade) for any row. */
function rowMotion(index: number, still: boolean) {
  const delay = Math.min(index, MAX_STAGGERED_ROWS - 1) * ROW_STAGGER_S;
  return {
    initial: { opacity: 0, y: still ? 0 : ROW_RISE_PX },
    animate: { opacity: 1, y: 0, transition: { ...ROW_ENTER, delay } },
    exit: { opacity: 0, transition: ROW_EXIT },
  };
}

type RowProps = {
  room: FreeRoom;
  at: number;
  /** Reduced motion: rows fade but do not rise. */
  still: boolean;
};

/** The best free room: a white card with a clay rule, its id and time one step larger. */
function BestRoomCard({ room, at, still }: RowProps) {
  // A leaving card fades out over the list for 180 ms; nobody should read it.
  const present = useIsPresent();
  return (
    <m.li
      aria-label={`${BEST_TITLE}: ${roomLabel(room)}`}
      aria-hidden={!present || undefined}
      data-best={present || undefined}
      className={BEST_CLASS}
      {...rowMotion(0, still)}
    >
      <div className="flex min-w-0 flex-col">
        <span className="mb-1 truncate text-label text-primary uppercase">{BEST_TITLE}</span>
        <span data-slot="room-id" className="truncate font-serif text-display-lg">
          {room.id}
        </span>
        <span className="text-muted-foreground text-sm">{floorName(room.floor)}</span>
      </div>
      <FreeUntil room={room} at={at} timeClass="text-display-lg" />
    </m.li>
  );
}

function RoomRow({ room, at, index, still }: RowProps & { index: number }) {
  // A leaving row fades out over the list for 180 ms; nobody should read it.
  const present = useIsPresent();
  return (
    <m.li
      aria-label={roomLabel(room)}
      aria-hidden={!present || undefined}
      className={rowClass(index)}
      {...rowMotion(index, still)}
    >
      <div className="flex min-w-0 flex-col">
        <span data-slot="room-id" className="truncate font-serif text-display-sm">
          {room.id}
        </span>
        <span className="text-muted-foreground text-sm">{floorName(room.floor)}</span>
      </div>
      <FreeUntil room={room} at={at} timeClass="text-display-sm" />
    </m.li>
  );
}

type FreeUntilProps = {
  room: FreeRoom;
  at: number;
  /** The serif time's size: one step larger on the best-room card. */
  timeClass: "text-display-sm" | "text-display-lg";
};

/** Right column: "free until" + the serif time, the duration under it. */
function FreeUntil({ room, at, timeClass }: FreeUntilProps) {
  return (
    <div className="flex flex-col items-end text-right">
      <p className="flex items-baseline gap-1.5">
        <span className="text-muted-foreground text-sm">free until</span>{" "}
        <time dateTime={room.freeUntil} className={`font-serif ${timeClass}`}>
          {room.freeUntil}
        </time>
      </p>
      {/* Rest-of-day rows run to campus close (`freeRooms` caps at CONFIG.campusClose). */}
      <span className="text-muted-foreground text-sm">
        ({room.restOfDay ? "rest of day" : formatDuration(toMinutes(room.freeUntil) - at)})
      </span>
    </div>
  );
}

/** Runs `task` when the browser is idle after paint; returns a cancel function. */
function whenIdle(task: () => void): () => void {
  // Read once: the cancel must pair with the request that scheduled the task.
  const { requestIdleCallback: request, cancelIdleCallback: cancel } = window;
  if (typeof request === "function" && typeof cancel === "function") {
    const id = request.call(window, task, { timeout: IDLE_TIMEOUT_MS });
    return () => cancel.call(window, id);
  }
  const id = window.setTimeout(task, IDLE_FALLBACK_MS);
  return () => window.clearTimeout(id);
}

/**
 * Milliseconds since the `load` event began: 0 while it is still being dispatched,
 * Infinity where Navigation Timing is missing (the page is then long loaded).
 */
function msSinceLoad(): number {
  const entries =
    typeof performance.getEntriesByType === "function"
      ? performance.getEntriesByType("navigation")
      : [];
  const nav = entries[0] as PerformanceNavigationTiming | undefined;
  if (!nav) return Number.POSITIVE_INFINITY;
  return nav.loadEventStart > 0 ? performance.now() - nav.loadEventStart : 0;
}

/**
 * Runs `task` in the first idle slot once `SETTLE_AFTER_LOAD_MS` have passed since the
 * window's `load` event; returns a cancel function. Decorative chunks wait on this,
 * so their downloads never compete with the first paint of the room list. Long after
 * load (later list changes) only the idle slot remains.
 */
export function afterPageLoad(task: () => void): () => void {
  let cancelStep = () => {};
  const settleThenIdle = () => {
    const wait = Math.max(0, SETTLE_AFTER_LOAD_MS - msSinceLoad());
    const id = window.setTimeout(() => {
      cancelStep = whenIdle(task);
    }, wait);
    cancelStep = () => window.clearTimeout(id);
  };
  if (document.readyState === "complete") {
    settleThenIdle();
  } else {
    window.addEventListener("load", settleThenIdle, { once: true });
    cancelStep = () => window.removeEventListener("load", settleThenIdle);
  }
  return () => cancelStep();
}

/** The card for "nothing to list": hairline clay dash, serif title, muted body. */
type EmptyCardProps = {
  title: string;
  /** The library and coming soon cards' title is their screen's heading; elsewhere it is a plain line. */
  titleAs?: "p" | "h2";
  titleId?: string;
  children: ReactNode;
};

export function EmptyCard({ title, titleAs: Title = "p", titleId, children }: EmptyCardProps) {
  return (
    <div className="flex flex-col gap-2 rounded-lg border border-border bg-card px-5 py-8 tabular-nums">
      <span aria-hidden="true" className="mb-2 h-px w-8 bg-primary" />
      <Title id={titleId} className="font-serif text-display-sm">
        {title}
      </Title>
      {children}
    </div>
  );
}

function NoRooms({ at, picked, nextFree, otherDay }: Omit<RoomListProps, "rooms" | "later">) {
  const title = picked ? `No rooms free at ${toHHMM(at)}` : "No rooms free right now";
  return (
    <EmptyCard title={title}>
      {nextFree === null ? (
        <p className="max-w-[36ch] text-muted-foreground">
          Nothing frees up again {otherDay ? "that day" : "today"}.
        </p>
      ) : (
        <p className="max-w-[36ch] text-muted-foreground">
          Next room frees at{" "}
          <time dateTime={toHHMM(nextFree)} className="font-medium text-foreground">
            {toHHMM(nextFree)}
          </time>
          .
        </p>
      )}
    </EmptyCard>
  );
}

// Weekday names, numbered like `campusNow` (1 = Monday).
const DAY_NAMES = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

/** The name of the day, 1 = Monday. */
const dayName = (day: number) => DAY_NAMES[day - 1] ?? "";

/** The next day after `day` that is not in `CONFIG.closedDays`, or null if every day is closed. */
function nextOpenDay(day: number): number | null {
  for (let step = 1; step <= DAY_NAMES.length; step++) {
    const candidate = ((day - 1 + step) % DAY_NAMES.length) + 1;
    if (!CONFIG.closedDays.includes(candidate)) return candidate;
  }
  return null;
}

/**
 * "Back at 09:30" after close when tomorrow is open; "Back Monday at 09:30" when the
 * next open day is later, or when today is a closed day (the day is then the news).
 */
function backAt(day: number): string {
  const next = nextOpenDay(day);
  if (next === null) return "";
  const tomorrow = (day % DAY_NAMES.length) + 1;
  const tomorrowOpen = !CONFIG.closedDays.includes(day) && next === tomorrow;
  return tomorrowOpen
    ? `Back at ${CONFIG.campusOpen}.`
    : `Back ${dayName(next)} at ${CONFIG.campusOpen}.`;
}

type CampusClosedProps = {
  /** The campus-local day (1 = Monday) the time belongs to. */
  day: number;
  /** The minute of the day shown; the campus is closed at it. */
  at: number;
  /** True when the user picked a time; false while following the clock. */
  picked: boolean;
  /** Called by the "See 09:30" button: the caller shows the list at `CONFIG.campusOpen`. */
  onSeeOpen: () => void;
  /** The next open day, offered after close and on a closed day. */
  next?: { label: string; onSee: () => void } | undefined;
};

/**
 * The closed state (DIRECTION.md § Campus closed): one card in the empty card's look
 * that replaces the list, the empty card and "Free later". Three bodies: a closed day,
 * before opening (plus a "See 09:30" button so an early student can plan), after close.
 * The other two offer the next open day ("See tomorrow"). Every time and day name in the
 * body comes from `CONFIG`.
 */
export function CampusClosed({ day, at, picked, onSeeOpen, next }: CampusClosedProps) {
  const title = picked ? `Campus closed at ${toHHMM(at)}` : "Campus is closed";
  const closedDay = CONFIG.closedDays.includes(day);
  const beforeOpening = !closedDay && at < toMinutes(CONFIG.campusOpen);
  const back = backAt(day);
  const body = closedDay
    ? `Closed on ${dayName(day)}s. ${back}`.trim()
    : beforeOpening
      ? `Lecture halls open at ${CONFIG.campusOpen}.`
      : `Lecture halls closed at ${CONFIG.campusClose}. ${back}`.trim();
  return (
    <EmptyCard title={title}>
      <p className="max-w-[36ch] text-muted-foreground">{body}</p>
      {beforeOpening && (
        <Button variant="outline" onClick={onSeeOpen} className="mt-4 self-start tabular-nums">
          See {CONFIG.campusOpen}
        </Button>
      )}
      {!beforeOpening && next && (
        <Button variant="outline" onClick={next.onSee} className="mt-4 self-start tabular-nums">
          See {next.label === "Tomorrow" ? "tomorrow" : next.label}
        </Button>
      )}
    </EmptyCard>
  );
}

/** A muted placeholder bar: 4 px radius, slow pulse unless reduced motion. */
export function SkeletonBar({ className }: { className: string }) {
  return <div className={cn("rounded-sm bg-muted motion-safe:animate-skeleton", className)} />;
}

const SKELETON_ROWS = 3;

/** Placeholder rows with exactly the real list's geometry: the best-room card, then rows. */
export function RoomListSkeleton() {
  return (
    <div aria-hidden="true">
      <div data-skeleton-row className={BEST_CLASS}>
        <div className="flex flex-col gap-2">
          <SkeletonBar className="h-3 w-24" />
          <SkeletonBar className="h-6 w-24" />
          <SkeletonBar className="h-3 w-14" />
        </div>
        <div className="flex flex-col items-end gap-2">
          <SkeletonBar className="h-6 w-32" />
          <SkeletonBar className="h-3 w-12" />
        </div>
      </div>
      {Array.from({ length: SKELETON_ROWS - 1 }, (_, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: static placeholders, never reordered
        <div key={i} data-skeleton-row className={rowClass(i + 1)}>
          <div className="flex flex-col gap-2">
            <SkeletonBar className="h-5 w-20" />
            <SkeletonBar className="h-3 w-14" />
          </div>
          <div className="flex flex-col items-end gap-2">
            <SkeletonBar className="h-5 w-28" />
            <SkeletonBar className="h-3 w-12" />
          </div>
        </div>
      ))}
    </div>
  );
}
