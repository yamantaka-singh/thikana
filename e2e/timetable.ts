import { readFileSync } from "node:fs";
import type { BlockFile } from "../shared/types";
import { CONFIG } from "../src/config";
import { freeRooms, toMinutes } from "../src/lib/freeRooms";

// The site is built with the real timetable (public/data), which changes with every new PDF.
// So the tests look up a moment when D2 has free halls instead of naming one.
export const D2 = JSON.parse(readFileSync("public/data/D2.json", "utf8")) as BlockFile;

const found = [1, 2, 3, 4, 5, 6]
  .flatMap((day) => CONFIG.periodStarts.map((slot) => ({ day, slot })))
  .find(({ day, slot }) => freeRooms(D2, day, toMinutes(slot)).length > 0);
if (!found) throw new Error("D2 has no free hall at any period start");

/** A weekday (1 = Monday) and period start with at least one free hall in D2. */
export const FREE = found;

/** That period start in campus time, `daysBefore` days earlier. 13 December 2026 is a Sunday. */
export const freeMoment = (daysBefore = 0): Date =>
  new Date(`2026-12-${13 + FREE.day - daysBefore}T${FREE.slot}:00+05:30`);
