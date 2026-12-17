import { CONFIG } from "../config";

const MS_PER_MINUTE = 60_000;
const MS_PER_HOUR = 60 * MS_PER_MINUTE;
const MS_PER_DAY = 24 * MS_PER_HOUR;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

const relative = new Intl.RelativeTimeFormat("en", { numeric: "auto" });

/** Age of `updatedAt` in ms, clamped at 0 for clock skew; NaN if unparsable. */
function ageMs(updatedAt: string, now: Date): number {
  const then = Date.parse(updatedAt);
  if (Number.isNaN(then)) return Number.NaN;
  return Math.max(0, now.getTime() - then);
}

/** Human label such as "3 hours ago" or "yesterday". */
export function updatedLabel(updatedAt: string, now: Date): string {
  const age = ageMs(updatedAt, now);
  if (Number.isNaN(age)) return "at an unknown time";
  if (age < MS_PER_MINUTE) return "just now";
  if (age < MS_PER_HOUR) return relative.format(-Math.floor(age / MS_PER_MINUTE), "minute");
  if (age < MS_PER_DAY) return relative.format(-Math.floor(age / MS_PER_HOUR), "hour");
  return relative.format(-Math.floor(age / MS_PER_DAY), "day");
}

/** True when the data is more than `CONFIG.staleDays` old. Unparsable timestamps count as stale. */
export function isStale(updatedAt: string, now: Date): boolean {
  const age = ageMs(updatedAt, now);
  return Number.isNaN(age) || age > CONFIG.staleDays * MS_PER_DAY;
}

/** True when `isoDate` (YYYY-MM-DD) falls in any range, both ends inclusive. */
export function inExamWeek(
  isoDate: string,
  weeks: readonly { from: string; to: string }[],
): boolean {
  if (!ISO_DATE.test(isoDate)) return false;
  // Zero-padded ISO dates sort the same as chronologically.
  return weeks.some((w) => w.from <= isoDate && isoDate <= w.to);
}
