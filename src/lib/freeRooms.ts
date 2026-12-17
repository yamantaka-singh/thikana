import type { BlockFile } from "../../shared/types";
import { CONFIG } from "../config";

const CAMPUS_TZ = "Asia/Kolkata";
const MINUTES_PER_DAY = 1440;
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

function assertDay(day: number): void {
  if (!Number.isInteger(day) || day < 1 || day > 7) throw new RangeError(`Invalid day: ${day}`);
}

function assertTime(t: number): void {
  if (!Number.isFinite(t) || t < 0 || t >= MINUTES_PER_DAY) {
    throw new RangeError(`Time out of range: ${t}`);
  }
}

/**
 * Rooms free at minute `t` on `day`, per PRD §6.4, free-until capped at campus close.
 * Sorted free-until desc, then id asc. Callers must pass `t` in [0,1440).
 */
export function freeRooms(file: BlockFile, day: number, t: number): FreeRoom[] {
  assertDay(day);
  assertTime(t);
  const close = toMinutes(CONFIG.campusClose);
  if (t >= close) return [];

  // Parse each room's intervals for the day once.
  const byRoom = new Map<string, { start: number; end: number }[]>();
  for (const b of file.busy) {
    if (b.day !== day) continue;
    const list = byRoom.get(b.room) ?? [];
    list.push({ start: toMinutes(b.start), end: toMinutes(b.end) });
    byRoom.set(b.room, list);
  }

  const rows: (FreeRoom & { until: number })[] = [];
  for (const room of file.rooms) {
    const intervals = byRoom.get(room.id) ?? [];
    if (intervals.some((i) => i.start <= t && t < i.end)) continue;
    let next = Number.POSITIVE_INFINITY;
    for (const i of intervals) if (i.start > t && i.start < next) next = i.start;
    // A class at or after close does not shorten the room's day.
    const restOfDay = next >= close;
    const until = Math.min(next, close);
    if (until - t < CONFIG.minFreeMinutes) continue;
    rows.push({ id: room.id, floor: room.floor, freeUntil: toHHMM(until), restOfDay, until });
  }

  rows.sort((a, b) => b.until - a.until || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return rows.map(({ until: _until, ...row }) => row);
}

/**
 * Earliest class end after `t` at which at least one room is listed as free,
 * in minutes since midnight, or null if that never happens today.
 * Reuses `freeRooms` so there is one definition of "free".
 */
export function nextFreeAt(file: BlockFile, day: number, t: number): number | null {
  assertDay(day);
  assertTime(t);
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
