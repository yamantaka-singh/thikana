import type { BlockFile } from "../../shared/types";
import { CONFIG } from "../config";

const CAMPUS_TZ = "Asia/Kolkata";
const MINUTES_PER_DAY = 1440;
const DAY_MS = 86_400_000;
const HHMM = /^([01]\d|2[0-3]):([0-5]\d)$/;

export type Weekday = BlockFile["busy"][number]["day"];

export type FreeRoom = {
  id: string;
  floor: number;
  /** `HH:MM`: start of the next class, or campus close. */
  freeUntil: string;
  /** True when no further class starts today, so the room is free until close. */
  restOfDay: boolean;
};

const WEEKDAY_NUMBER: Record<string, Weekday> = {
  Mon: 1,
  Tue: 2,
  Wed: 3,
  Thu: 4,
  Fri: 5,
  Sat: 6,
  Sun: 7,
};

// Built once: Intl formatter construction is the expensive part.
const campusFormat = new Intl.DateTimeFormat("en-US", {
  timeZone: CAMPUS_TZ,
  weekday: "short",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

/** `HH:MM` to minutes since midnight. Throws RangeError on anything else. */
export function toMinutes(hhmm: string): number {
  const match = HHMM.exec(hhmm);
  if (!match) throw new RangeError(`Invalid time "${hhmm}", expected HH:MM`);
  return Number(match[1]) * 60 + Number(match[2]);
}

/** Minutes since midnight (0..1439) to zero-padded `HH:MM`. */
export function toHHMM(minutes: number): string {
  if (!Number.isInteger(minutes) || minutes < 0 || minutes >= MINUTES_PER_DAY) {
    throw new RangeError(`Minutes out of range: ${minutes}`);
  }
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

/** The campus-local day (1 = Monday), minutes since midnight and ISO date for an instant. */
export function campusNow(date: Date): { day: Weekday; minutes: number; isoDate: string } {
  if (Number.isNaN(date.getTime())) throw new RangeError("Invalid date");
  const parts: Record<string, string> = {};
  for (const p of campusFormat.formatToParts(date)) parts[p.type] = p.value;
  const day = WEEKDAY_NUMBER[parts.weekday ?? ""];
  if (day === undefined) throw new RangeError("Could not resolve campus weekday");
  const minutes = Number(parts.hour) * 60 + Number(parts.minute);
  return { day, minutes, isoDate: `${parts.year}-${parts.month}-${parts.day}` };
}

/** A day the student can look at. */
export type OpenDay = { isoDate: string; day: Weekday; label: string };

/**
 * Today first (always, even when closed), then the open days among the next 6. `isoDate`
 * is the campus date (`campusNow`); the arithmetic stays in UTC, so the phone's time zone
 * and daylight saving never move a date.
 */
export function openDaysFrom(isoDate: string): [today: OpenDay, ...later: OpenDay[]] {
  const start = Date.parse(isoDate);
  const dayAt = (offset: number): OpenDay => {
    const date = new Date(start + offset * DAY_MS);
    // "Mon, 28 Dec 2026 00:00:00 GMT"
    const [weekday, dd, month] = date.toUTCString().replace(",", "").split(" ");
    const dated = `${weekday} ${Number(dd)} ${month}`;
    return {
      isoDate: date.toISOString().slice(0, 10),
      day: (date.getUTCDay() || 7) as Weekday,
      label: offset === 0 ? "Today" : offset === 1 ? "Tomorrow" : dated,
    };
  };
  const later = [1, 2, 3, 4, 5, 6].map(dayAt).filter((d) => !CONFIG.closedDays.includes(d.day));
  return [dayAt(0), ...later];
}

function assertDay(day: number): void {
  if (!Number.isInteger(day) || day < 1 || day > 7) throw new RangeError(`Invalid day: ${day}`);
}

function assertTime(t: number): void {
  if (!Number.isFinite(t) || t < 0 || t >= MINUTES_PER_DAY) {
    throw new RangeError(`Time out of range: ${t}`);
  }
}

/**
 * The one definition of "campus open": `day` is not in `CONFIG.closedDays` and `t`
 * (minutes since midnight) is in [`campusOpen`, `campusClose`). `freeRooms`,
 * `laterRooms` and `nextFreeAt` all return nothing when this is false, so a closed
 * campus is never read as free rooms. Throws RangeError on an invalid `day` or `t`.
 */
export function isCampusOpen(day: number, t: number): boolean {
  assertDay(day);
  assertTime(t);
  if (CONFIG.closedDays.includes(day)) return false;
  return toMinutes(CONFIG.campusOpen) <= t && t < toMinutes(CONFIG.campusClose);
}

type Interval = { start: number; end: number };

/** Each room's classes on `day`, in minutes, parsed once per call. */
function intervalsByRoom(file: BlockFile, day: number): Map<string, Interval[]> {
  const byRoom = new Map<string, Interval[]>();
  for (const b of file.busy) {
    if (b.day !== day) continue;
    const list = byRoom.get(b.room) ?? [];
    list.push({ start: toMinutes(b.start), end: toMinutes(b.end) });
    byRoom.set(b.room, list);
  }
  return byRoom;
}

const isBusyAt = (intervals: readonly Interval[], m: number) =>
  intervals.some((i) => i.start <= m && m < i.end);

/**
 * The one definition of "free": where a room with these classes is listed at minute
 * `m` (m < close), the minute it stays free until, capped at close; otherwise null
 * (busy at `m`, or free for fewer than `CONFIG.minFreeMinutes`).
 */
function freeUntilAt(intervals: readonly Interval[], m: number, close: number): number | null {
  if (isBusyAt(intervals, m)) return null;
  let next = Number.POSITIVE_INFINITY;
  for (const i of intervals) if (i.start > m && i.start < next) next = i.start;
  // A class at or after close does not shorten the room's day.
  const until = Math.min(next, close);
  return until - m >= CONFIG.minFreeMinutes ? until : null;
}

const byId = (a: { id: string }, b: { id: string }) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

/**
 * Rooms free at minute `t` on `day`, per PRD §6.4, free-until capped at campus close.
 * Empty outside campus hours (`isCampusOpen`). Sorted free-until desc, then id asc.
 * Callers must pass `t` in [0,1440).
 */
export function freeRooms(file: BlockFile, day: number, t: number): FreeRoom[] {
  if (!isCampusOpen(day, t)) return [];
  const close = toMinutes(CONFIG.campusClose);

  const byRoom = intervalsByRoom(file, day);
  const rows: (FreeRoom & { until: number })[] = [];
  for (const room of file.rooms) {
    const until = freeUntilAt(byRoom.get(room.id) ?? [], t, close);
    if (until === null) continue;
    const restOfDay = until === close;
    rows.push({ id: room.id, floor: room.floor, freeUntil: toHHMM(until), restOfDay, until });
  }

  rows.sort((a, b) => b.until - a.until || byId(a, b));
  return rows.map(({ until: _until, ...row }) => row);
}

export type LaterRoom = {
  id: string;
  floor: number;
  /** `HH:MM`: the first minute the room is listed as free again (a class end). */
  freeAt: string;
  /** `HH:MM`: the class start that ends that gap, or campus close. */
  freeUntil: string;
  /** True when the gap runs to campus close. */
  restOfDay: boolean;
};

/**
 * The rooms `freeRooms` does not list at minute `t` on `day` (busy now, or free for
 * fewer than `CONFIG.minFreeMinutes`) that do free up later today, each with its next
 * real gap: the first class end after `t` at which `freeRooms` would list the room.
 * Back-to-back and overlapping classes merge (an end inside another class is still
 * busy) and short gaps are skipped. A room with no such gap before close is left out:
 * there is nothing to plan with. So a room is in at most one of the two lists, and in
 * neither when it is not free again today. Sorted free-at asc, then id asc. Empty
 * outside campus hours (`isCampusOpen`). Callers must pass `t` in [0,1440).
 */
export function laterRooms(file: BlockFile, day: number, t: number): LaterRoom[] {
  if (!isCampusOpen(day, t)) return [];
  const close = toMinutes(CONFIG.campusClose);

  const byRoom = intervalsByRoom(file, day);
  const rows: { row: LaterRoom; at: number }[] = [];
  for (const room of file.rooms) {
    const intervals = byRoom.get(room.id) ?? [];
    if (freeUntilAt(intervals, t, close) !== null) continue; // freeRooms lists it
    const gap = nextGap(intervals, t, close);
    if (gap === null) continue; // not free again today
    rows.push({
      row: {
        id: room.id,
        floor: room.floor,
        freeAt: toHHMM(gap.at),
        freeUntil: toHHMM(gap.until),
        restOfDay: gap.until === close,
      },
      at: gap.at,
    });
  }

  rows.sort((a, b) => a.at - b.at || byId(a.row, b.row));
  return rows.map(({ row }) => row);
}

/**
 * The first gap after `t` that `freeRooms` would list, for a room it does not list at
 * `t`. Such a room can only become listed at a class end: within one free stretch the
 * gap only shrinks, so neither the rest of a too-short stretch at `t` nor any minute
 * after a stretch's first can qualify. Checking the ends in order finds the earliest.
 */
function nextGap(
  intervals: readonly Interval[],
  t: number,
  close: number,
): { at: number; until: number } | null {
  const ends = new Set(intervals.map((i) => i.end).filter((e) => e > t && e < close));
  for (const end of [...ends].sort((a, b) => a - b)) {
    const until = freeUntilAt(intervals, end, close);
    if (until !== null) return { at: end, until };
  }
  return null;
}

/**
 * Earliest class end after `t` at which at least one room is listed as free,
 * in minutes since midnight, or null if that never happens today or the campus is
 * closed at `t` (`isCampusOpen`).
 * Reuses `freeRooms` so there is one definition of "free".
 */
export function nextFreeAt(file: BlockFile, day: number, t: number): number | null {
  if (!isCampusOpen(day, t)) return null;
  const ends = new Set<number>();
  for (const b of file.busy) {
    if (b.day !== day) continue;
    const end = toMinutes(b.end);
    if (end > t && end < MINUTES_PER_DAY) ends.add(end);
  }
  for (const end of [...ends].sort((a, b) => a - b)) {
    if (freeRooms(file, day, end).length > 0) return end;
  }
  return null;
}
