import { LazyMotion, MotionConfig } from "motion/react";
import { type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { BlockPicker, PICKER_ROW_CLASS } from "@/components/BlockPicker";
import { type ExamWeeks, FreshnessBanners, FreshnessFooter } from "@/components/Freshness";
import { InstallSlot } from "@/components/InstallSlot";
import { blockTiles, isLibrary, NoHallsCard } from "@/components/Library";
import {
  afterPageLoad,
  CampusClosed,
  RoomList,
  RoomListSkeleton,
  SkeletonBar,
} from "@/components/RoomList";
import { MakerCorner } from "@/components/SiteLinks";
import { Button } from "@/components/ui/button";
import { campusOf } from "@/lib/campus";
import {
  campusNow,
  freeRooms,
  isCampusOpen,
  laterRooms,
  nextFreeAt,
  openDaysFrom,
  toHHMM,
  toMinutes,
} from "@/lib/freeRooms";
import { floorName, floorsOf, onFloor } from "@/lib/levels";
import { cn } from "@/lib/utils";
import { BLOCK_ID, type BlockFile, type BlockIndex, ROOM_ID } from "../shared/types";
import { CONFIG } from "./config";

const STORAGE_KEY = "thikana:block";
const BLOCK_PARAM = "block";
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
/** "Now" mode re-reads the clock this often. */
const REFRESH_MS = 30_000;
/** The time select's value for "now" mode; every other option is a slot's `HH:MM`. */
const NOW_VALUE = "now";
/** The level select's value for every floor; every other option is a floor number. */
const ALL_LEVELS = "all";

// Our own API is trusted (ADR 0001), so the shape checks below are cheap structural
// checks, not a schema library in the bundle.

type Failure = "not-synced" | "unreachable" | "malformed";
type Loaded<T> = { ok: true; value: T } | { ok: false; failure: Failure };

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

function isBlockIndex(v: unknown): v is BlockIndex {
  return (
    isRecord(v) &&
    typeof v.updatedAt === "string" &&
    Array.isArray(v.blocks) &&
    v.blocks.every(
      (b) =>
        isRecord(b) &&
        typeof b.id === "string" &&
        BLOCK_ID.test(b.id) &&
        typeof b.name === "string" &&
        b.name.length > 0,
    ) &&
    (v.examWeeks === undefined || isExamWeeks(v.examWeeks))
  );
}

function isExamWeeks(v: unknown): v is ExamWeeks {
  return (
    Array.isArray(v) &&
    v.every(
      (w) =>
        isRecord(w) &&
        typeof w.from === "string" &&
        ISO_DATE.test(w.from) &&
        typeof w.to === "string" &&
        ISO_DATE.test(w.to),
    )
  );
}

/** Minutes for a strict `HH:MM`, else null. One definition of a time: `toMinutes`'s. */
function parseHHMM(v: unknown): number | null {
  if (typeof v !== "string") return null;
  try {
    return toMinutes(v);
  } catch {
    return null;
  }
}

function isBlockFile(v: unknown, id: string): v is BlockFile {
  return (
    isRecord(v) &&
    v.block === id &&
    typeof v.updatedAt === "string" &&
    Array.isArray(v.rooms) &&
    v.rooms.every(
      (r) =>
        isRecord(r) && typeof r.id === "string" && ROOM_ID.test(r.id) && Number.isInteger(r.floor),
    ) &&
    Array.isArray(v.busy) &&
    // The room list parses these times on every render, so a bad one must stop here.
    v.busy.every(
      (e) =>
        isRecord(e) &&
        typeof e.room === "string" &&
        Number.isInteger(e.day) &&
        Number(e.day) >= 1 &&
        Number(e.day) <= 7 &&
        parseHHMM(e.start) !== null &&
        parseHHMM(e.end) !== null,
    )
  );
}

async function getJson<T>(url: string, accept: (v: unknown) => v is T): Promise<Loaded<T>> {
  let response: Response;
  try {
    response = await fetch(url, { headers: { accept: "application/json" } });
  } catch {
    return { ok: false, failure: "unreachable" };
  }
  if (response.status === 503) return { ok: false, failure: "not-synced" };
  if (!response.ok) return { ok: false, failure: "unreachable" };
  try {
    const body: unknown = await response.json();
    return accept(body) ? { ok: true, value: body } : { ok: false, failure: "malformed" };
  } catch {
    return { ok: false, failure: "malformed" };
  }
}

const fetchIndex = () => getJson("/api/blocks", isBlockIndex);
const fetchBlock = (id: string) =>
  getJson(`/api/blocks/${encodeURIComponent(id)}`, (v): v is BlockFile => isBlockFile(v, id));

// localStorage can throw (blocked storage, private modes): Thikana then simply
// does not remember the block.
function readStoredBlock(): string | null {
  try {
    return window.localStorage.getItem(STORAGE_KEY);
  } catch {
    return null;
  }
}

function storeBlock(id: string | null): void {
  try {
    if (id === null) window.localStorage.removeItem(STORAGE_KEY);
    else window.localStorage.setItem(STORAGE_KEY, id);
  } catch {
    // Storage unavailable: nothing to remember or forget.
  }
}

function setBlockParam(id: string | null): void {
  const url = new URL(window.location.href);
  if (id === null) url.searchParams.delete(BLOCK_PARAM);
  else url.searchParams.set(BLOCK_PARAM, id);
  window.history.replaceState(window.history.state, "", `${url.pathname}${url.search}${url.hash}`);
}

/**
 * `?block=` if it is in the index (or is the library), else the stored block if it is,
 * else null. Drops stale values.
 */
function resolveBlock(index: BlockIndex): string | null {
  const known = new Set([...index.blocks.map((b) => b.id), CONFIG.library.id]);
  const fromUrl = new URLSearchParams(window.location.search).get(BLOCK_PARAM);
  if (fromUrl !== null) {
    if (known.has(fromUrl)) return fromUrl;
    setBlockParam(null);
  }
  const stored = readStoredBlock();
  if (stored !== null) {
    if (known.has(stored)) return stored;
    storeBlock(null);
  }
  return null;
}

/**
 * The block `resolveBlock` will most likely pick, so its file can load alongside the
 * index: `?block=`, else the stored block. A value that fails BLOCK_ID can never be
 * in the index, so it is skipped here and never sent to the server. Nor is the library,
 * which has no file.
 */
function likelyBlock(): string | null {
  const fromUrl = new URLSearchParams(window.location.search).get(BLOCK_PARAM);
  if (fromUrl !== null && BLOCK_ID.test(fromUrl)) return isLibrary(fromUrl) ? null : fromUrl;
  const stored = readStoredBlock();
  return stored !== null && BLOCK_ID.test(stored) && !isLibrary(stored) ? stored : null;
}

/** Only shapes the first skeleton; the real choice waits for the index. */
const hasBlockHint = () =>
  new URLSearchParams(window.location.search).has(BLOCK_PARAM) || readStoredBlock() !== null;

type Screen =
  | { kind: "loading"; index: BlockIndex | null; blockId: string | null }
  | { kind: "not-synced" }
  | { kind: "error"; index: BlockIndex | null; blockId: string | null }
  | { kind: "picker"; index: BlockIndex; currentId: string | null }
  | { kind: "block"; index: BlockIndex; file: BlockFile }
  /**
   * The library or a block without a timetable: no file, no fetch. `returnTo` is the block to
   * mark when going back to the picker.
   */
  | { kind: "no-halls"; index: BlockIndex; id: string; returnTo: string | null };

const blockName = (index: BlockIndex, id: string) =>
  index.blocks.find((b) => b.id === id)?.name ?? id;

/** The feed's exam weeks when it sends them, else the configured ones (FR-7). */
const examWeeksOf = (index: BlockIndex): ExamWeeks => index.examWeeks ?? CONFIG.examWeeks;

/**
 * Motion's DOM features live in their own chunk, fetched only after the page has
 * loaded so it never competes with the first room list (which paints without it).
 */
export const loadMotionFeatures = () =>
  new Promise<void>((resolve) => {
    afterPageLoad(resolve);
  })
    .then(() => import("./motionFeatures"))
    .then((mod) => mod.default);

/**
 * Runs a screen swap inside a View Transition (the 240 ms cross-fade in index.css)
 * where the browser has one; elsewhere it is a plain state update.
 */
function withViewTransition(update: () => void): void {
  if (typeof document.startViewTransition !== "function") {
    update();
    return;
  }
  const transition = document.startViewTransition(() => flushSync(update));
  // `ready` rejects when a newer swap skips this one; the DOM update still applies.
  transition.ready.catch(() => {});
}

export function App() {
  const [screen, setScreen] = useState<Screen>({ kind: "loading", index: null, blockId: null });
  // Each load takes a ticket; answers to an older ticket are ignored.
  const ticket = useRef(0);
  // After the user picks or changes a block, the next screen's heading takes focus,
  // so keyboard and screen-reader users land where the content is. Never on first load.
  const focusNext = useRef<"block" | "picker" | "no-halls" | null>(null);
  const mainRef = useRef<HTMLElement>(null);
  const kind = screen.kind;

  useEffect(() => {
    const target = focusNext.current;
    if (target === null || kind === "loading") return;
    focusNext.current = null;
    if (kind !== target) return;
    // The first h2 is the screen heading; BlockPicker's has no tabIndex of its own.
    const heading = mainRef.current?.querySelector("h2");
    if (!heading) return;
    heading.tabIndex = -1;
    heading.focus();
  }, [kind]);

  /** Shows `id`'s skeleton, then its file or the error, unless a newer load took over. */
  const showBlock = useCallback(
    async (mine: number, index: BlockIndex, id: string, file: Promise<Loaded<BlockFile>>) => {
      setScreen({ kind: "loading", index, blockId: id });
      const result = await file;
      if (mine !== ticket.current) return;
      if (result.ok) {
        setScreen({ kind: "block", index, file: result.value });
        return;
      }
      if (result.failure === "malformed") storeBlock(null);
      setScreen({ kind: "error", index, blockId: id });
    },
    [],
  );

  const loadBlock = useCallback(
    (index: BlockIndex, id: string) => showBlock(++ticket.current, index, id, fetchBlock(id)),
    [showBlock],
  );

  const loadAll = useCallback(async () => {
    const mine = ++ticket.current;
    setScreen({ kind: "loading", index: null, blockId: null });
    // The likely block's file loads alongside the index: one round trip instead of two.
    // The index still decides; a file for an id it does not list is dropped unread.
    const indexRequest = fetchIndex();
    const guess = likelyBlock();
    const early = guess === null ? null : { id: guess, file: fetchBlock(guess) };
    const result = await indexRequest;
    if (mine !== ticket.current) return;
    if (!result.ok) {
      if (result.failure === "malformed") storeBlock(null);
      setScreen(
        result.failure === "not-synced"
          ? { kind: "not-synced" }
          : { kind: "error", index: null, blockId: null },
      );
      return;
    }
    const index = result.value;
    if (index.blocks.length === 0) {
      setScreen({ kind: "not-synced" });
      return;
    }
    const id = resolveBlock(index);
    if (id === null) setScreen({ kind: "picker", index, currentId: null });
    else if (isLibrary(id)) setScreen({ kind: "no-halls", index, id, returnTo: null });
    else await showBlock(mine, index, id, early?.id === id ? early.file : fetchBlock(id));
  }, [showBlock]);

  useEffect(() => {
    void loadAll();
    return () => {
      ticket.current++;
    };
  }, [loadAll]);

  const pick = (index: BlockIndex, id: string, currentId: string | null) => {
    if (isLibrary(id) || !index.blocks.some((b) => b.id === id)) {
      // No timetable: nothing to fetch, store or put in the URL.
      ticket.current++;
      focusNext.current = "no-halls";
      withViewTransition(() => setScreen({ kind: "no-halls", index, id, returnTo: currentId }));
      return;
    }
    focusNext.current = "block";
    storeBlock(id);
    setBlockParam(id);
    // loadBlock shows the block skeleton synchronously, so the swap lands on it.
    withViewTransition(() => void loadBlock(index, id));
  };

  const changeBlock = (index: BlockIndex, currentId: string | null) => {
    ticket.current++;
    focusNext.current = "picker";
    setBlockParam(null);
    withViewTransition(() => setScreen({ kind: "picker", index, currentId }));
  };

  const retry = () => {
    if (screen.kind === "error" && screen.index && screen.blockId) {
      void loadBlock(screen.index, screen.blockId);
    } else {
      void loadAll();
    }
  };

  // The header's block switcher, whenever a block is chosen or being opened.
  const chosen =
    screen.kind === "block"
      ? { index: screen.index, id: screen.file.block }
      : (screen.kind === "loading" || screen.kind === "error") && screen.index && screen.blockId
        ? { index: screen.index, id: screen.blockId }
        : null;

  return (
    // `strict`: a stray `motion.*` component (which would pull every feature into
    // the entry chunk) throws in development. Use `m.*` inside.
    <LazyMotion features={loadMotionFeatures} strict>
      <MotionConfig reducedMotion="user">
        {/* Bottom padding: the 96 px fade under the corner group (16 px offset + 56 px avatar
            + 24 px of fade above it), so at the end of the scroll the last row clears it. */}
        <div className="mx-auto flex min-h-dvh w-full max-w-column flex-col px-5 pb-[calc(6rem+env(safe-area-inset-bottom))] sm:px-6">
          <header className="flex h-16 shrink-0 items-center justify-between gap-4 border-border border-b">
            <h1 className="flex items-baseline gap-0.5 font-semibold font-serif text-display-sm">
              Thikana
              <span aria-hidden="true" className="size-1.5 rounded-full bg-primary" />
            </h1>
            {chosen && (
              <Button
                variant="outline"
                size="sm"
                onClick={() => changeBlock(chosen.index, chosen.id)}
              >
                <span className="font-serif text-base">{chosen.id}</span>{" "}
                <span aria-hidden="true" className="h-4 w-px bg-border" />
                Change block
              </Button>
            )}
          </header>

          <main ref={mainRef} aria-busy={screen.kind === "loading"} className="flex-1 pt-10">
            {screen.kind === "loading" &&
              (screen.blockId || (!screen.index && hasBlockHint()) ? (
                <BlockSkeleton index={screen.index} />
              ) : (
                <PickerSkeleton />
              ))}
            {screen.kind === "not-synced" && (
              <StatePanel role="status" title="No timetable yet">
                The timetable has not loaded yet. Check back soon.
              </StatePanel>
            )}
            {screen.kind === "error" && (
              <StatePanel
                role="alert"
                title="Can’t reach Thikana. Check your connection."
                action={<Button onClick={retry}>Retry</Button>}
              />
            )}
            {screen.kind === "picker" && (
              <BlockPicker
                blocks={blockTiles(screen.index.blocks)}
                currentId={screen.currentId}
                onPick={(id) => pick(screen.index, id, screen.currentId)}
              />
            )}
            {screen.kind === "no-halls" && (
              <NoHallsCard
                id={screen.id}
                onBack={() => changeBlock(screen.index, screen.returnTo)}
              />
            )}
            {screen.kind === "block" && (
              <BlockScreen
                key={screen.file.block}
                name={blockName(screen.index, screen.file.block)}
                file={screen.file}
                examWeeks={examWeeksOf(screen.index)}
              />
            )}
          </main>

          <MakerCorner />
        </div>
      </MotionConfig>
    </LazyMotion>
  );
}

type StatePanelProps = {
  role: "status" | "alert";
  title: string;
  children?: ReactNode;
  action?: ReactNode;
};

function StatePanel({ role, title, children, action }: StatePanelProps) {
  return (
    <section role={role} className="flex flex-col items-start gap-6">
      <div className="flex flex-col gap-3">
        <h2 className="max-w-[22ch] font-serif text-display-lg">{title}</h2>
        {children && <p className="max-w-[36ch] text-muted-foreground">{children}</p>}
      </div>
      {action}
    </section>
  );
}

/** The clock, re-read every `intervalMs` by one interval that is cleared on unmount. */
function useNow(intervalMs: number): Date {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const id = window.setInterval(() => setNow(new Date()), intervalMs);
    return () => window.clearInterval(id);
  }, [intervalMs]);
  return now;
}

type BlockScreenProps = { name: string; file: BlockFile; examWeeks: ExamWeeks };

/**
 * "Free" only while the campus is open: when it is closed, no room is free at that time.
 * `when` names a later day (" tomorrow"); those are always open, at a picked time.
 */
function timeHeading(open: boolean, picked: boolean, time: string, when: string): string {
  if (picked) return open ? `Free${when} at ${time}` : `At ${time}`;
  return open ? `Free now · ${time}` : `Now · ${time}`;
}

/** The everyday screen: which rooms in this block are free now, or at a picked time. */
function BlockScreen({ name, file, examWeeks }: BlockScreenProps) {
  const now = useNow(REFRESH_MS);
  // null is today; otherwise the ISO date of a later day.
  const [chosenDate, setChosenDate] = useState<string | null>(null);
  // null follows the clock ("now" mode, today only); a number is a picked minute of the day.
  const [picked, setPicked] = useState<number | null>(null);
  // null shows every floor; a number narrows the lists to that floor.
  const [level, setLevel] = useState<number | null>(null);
  const timeSelect = useRef<HTMLSelectElement>(null);

  // Dates are the campus's (IST), whatever the phone's own zone.
  const campus = campusNow(now);
  const days = openDaysFrom(campus.isoDate);
  const [today, nextDay] = days;
  // A chosen date that has passed is no longer listed: back to today.
  const selected = days.find((d) => d.isoDate === chosenDate) ?? today;
  const otherDay = selected !== today;
  const when = !otherDay
    ? ""
    : selected.label === "Tomorrow"
      ? " tomorrow"
      : ` on ${selected.label}`;
  const at = picked ?? campus.minutes;
  const time = toHHMM(at);
  const open = isCampusOpen(selected.day, at);
  const floors = floorsOf(file);
  const shown = onFloor(file, level);
  const rooms = freeRooms(shown, selected.day, at);
  const nextFree = rooms.length === 0 ? nextFreeAt(shown, selected.day, at) : null;
  const later = laterRooms(shown, selected.day, at);
  const count = file.rooms.length;

  /** "See 09:30" picks the opening slot; the button goes away, so focus moves to the select. */
  const seeOpening = () => {
    setPicked(toMinutes(CONFIG.campusOpen));
    timeSelect.current?.focus();
  };

  /** A later day has no "now": keep a picked time, else start at opening. Today follows the clock. */
  const chooseDay = (isoDate: string) => {
    const isLater = isoDate !== today.isoDate;
    setChosenDate(isLater ? isoDate : null);
    setPicked(isLater ? (picked ?? toMinutes(CONFIG.campusOpen)) : null);
  };

  return (
    <section aria-labelledby="block-heading" className="flex flex-col gap-8">
      <div className="flex flex-col gap-2">
        <h2 id="block-heading" tabIndex={-1} className="font-serif text-display-xl">
          {name}
        </h2>
        <p className="text-muted-foreground">
          {count} lecture {count === 1 ? "hall" : "halls"}
        </p>
      </div>

      <FreshnessBanners
        updatedAt={file.updatedAt}
        examWeeks={examWeeks}
        now={now}
        date={selected.isoDate}
      />

      <div className="flex flex-col gap-4">
        <h3 className="font-serif text-display-sm">
          {timeHeading(open, picked !== null, time, when)}
        </h3>
        <div data-select-row className={SELECT_ROW_CLASS}>
          <select
            aria-label="Day"
            value={selected.isoDate}
            onChange={(e) => chooseDay(e.currentTarget.value)}
            className={cn(SELECT_CLASS, DAY_CLASS)}
          >
            {days.map((d) => (
              <option key={d.isoDate} value={d.isoDate}>
                {d.label}
              </option>
            ))}
          </select>
          <select
            ref={timeSelect}
            aria-label="Time"
            value={picked === null ? NOW_VALUE : toHHMM(picked)}
            onChange={(e) => {
              const { value } = e.currentTarget;
              setPicked(value === NOW_VALUE ? null : parseHHMM(value));
            }}
            className={SELECT_CLASS}
          >
            {!otherDay && <option value={NOW_VALUE}>Now</option>}
            {CONFIG.periodStarts.map((slot) => (
              <option key={slot} value={slot}>
                {slot}
              </option>
            ))}
          </select>
          <select
            aria-label="Level"
            value={level === null ? ALL_LEVELS : String(level)}
            onChange={(e) => {
              const floor = Number(e.currentTarget.value);
              setLevel(floors.includes(floor) ? floor : null);
            }}
            className={SELECT_CLASS}
          >
            <option value={ALL_LEVELS}>All levels</option>
            {floors.map((floor) => (
              <option key={floor} value={floor}>
                {floorName(floor)}
              </option>
            ))}
          </select>
        </div>
      </div>

      {open ? (
        <RoomList
          rooms={rooms}
          later={later}
          laterKey={`${selected.isoDate}:${picked ?? NOW_VALUE}:${level ?? ALL_LEVELS}`}
          at={at}
          picked={picked !== null}
          nextFree={nextFree}
          otherDay={otherDay}
        />
      ) : (
        // Only today can be closed: later days are open ones, at open times.
        <CampusClosed
          day={today.day}
          at={at}
          picked={picked !== null}
          onSeeOpen={seeOpening}
          next={
            nextDay && {
              label: nextDay.label,
              onSee: () => {
                setChosenDate(nextDay.isoDate);
                seeOpening();
              },
            }
          }
        />
      )}

      <FreshnessFooter updatedAt={file.updatedAt} now={now} />

      {/* Last on the screen, so it never shifts what is above it; loads after the page. */}
      <InstallSlot />
    </section>
  );
}

// Day, time and level. On phones Day fills its own row and Time and Level halve the row
// under it; from 640 px all three share one row in equal thirds. Shared with the skeleton.
const SELECT_ROW_CLASS = "grid grid-cols-2 gap-3 sm:flex";
const SELECT_BOX_CLASS = "h-11 w-full min-w-0 rounded-lg border border-border bg-card";
const DAY_CLASS = "col-span-2";

// A native select dressed as an outline control, 44 px, hairline, muted on hover and press,
// global clay focus ring. 16 px text stops iOS from zooming on focus. `time-select` in
// src/index.css adds the chevron and, where supported, the styled base-select popup.
const SELECT_CLASS = cn(
  "time-select cursor-pointer whitespace-nowrap text-base text-foreground tabular-nums",
  SELECT_BOX_CLASS,
  "transition-[background-color,border-color] duration-150 ease-out [-webkit-tap-highlight-color:transparent]",
  "hover:border-border-strong hover:bg-muted active:bg-muted",
);

/** The main campus's rows, as the picker first shows them (a test compares the two). */
const PICKER_ROWS = Object.entries(CONFIG.blockRows).filter(
  ([letters]) => campusOf(letters).id === CONFIG.campuses[0].id,
);

function PickerSkeleton() {
  return (
    <div className="flex flex-col gap-10">
      <span className="sr-only">Loading blocks</span>
      <div aria-hidden="true" className="flex flex-col gap-3">
        <SkeletonBar className="my-1 h-7 w-4/5" />
        {/* The intro wraps to two lines. */}
        <SkeletonBar className="mt-1 mb-6.5 h-4 w-3/5" />
        {/* The sample-data line under the intro, so the picker does not shift when it lands. */}
        {CONFIG.sampleData && <SkeletonBar className="my-1 h-3 w-2/5" />}
      </div>
      <div aria-hidden="true" className="flex flex-col">
        <div
          data-picker-skeleton-tabs
          className="flex h-11 items-center gap-6 border-border border-b"
        >
          <SkeletonBar className="h-4 w-24" />
          <SkeletonBar className="h-4 w-24" />
        </div>
        <div className="flex flex-col">
          {PICKER_ROWS.map(([letters, size]) => (
            <div key={letters} data-picker-skeleton-row className={PICKER_ROW_CLASS}>
              <span className="flex h-14 items-center">
                <SkeletonBar className="h-3 w-2.5" />
              </span>
              <div className="grid grid-cols-4 gap-2">
                {Array.from({ length: size }, (_, i) => (
                  // biome-ignore lint/suspicious/noArrayIndexKey: static placeholders, never reordered
                  <div key={i} className="h-14 rounded-lg border border-border bg-card" />
                ))}
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

/** Same geometry as BlockScreen, so nothing moves when the block file arrives. */
function BlockSkeleton({ index }: { index: BlockIndex | null }) {
  return (
    <div className="flex flex-col gap-8">
      <span className="sr-only">Loading timetable</span>
      <div aria-hidden="true" className="flex flex-col gap-2">
        <SkeletonBar className="my-1 h-9 w-44" />
        <SkeletonBar className="my-1 h-4 w-28" />
      </div>
      {/* The index is synced with the block files, so its banners match what will load. Before
          the index arrives (a remembered block opening first) only the sample notice is known. */}
      <FreshnessBanners
        updatedAt={index?.updatedAt ?? new Date().toISOString()}
        examWeeks={index ? examWeeksOf(index) : CONFIG.examWeeks}
        now={new Date()}
      />
      <div aria-hidden="true" className="flex flex-col gap-4">
        <SkeletonBar className="my-1 h-5 w-40" />
        <div data-select-row className={SELECT_ROW_CLASS}>
          <div className={cn(SELECT_BOX_CLASS, DAY_CLASS)} />
          <div className={SELECT_BOX_CLASS} />
          <div className={SELECT_BOX_CLASS} />
        </div>
      </div>
      <RoomListSkeleton />
      <SkeletonBar className="my-1 h-3 w-56" />
    </div>
  );
}
