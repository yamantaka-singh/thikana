// Zod schemas for the public data contract (PRD §6.3, shared/types.ts).
// The importer (shared/importer.ts) validates everything it writes against these.
// Objects are strict: an unknown key (say, a stray `faculty`) is an error,
// so private fields cannot reach the site even if normalisation regresses.

import { z } from "zod";
import { BLOCK_ID, type BlockFile, type BlockIndex, ROOM_ID } from "./types";

export const MAX_BLOCKS = 64;
export const MAX_ROOMS_PER_BLOCK = 200;
export const MAX_BUSY_PER_BLOCK = 5000;
export const MAX_EXAM_WEEKS = 20;
export const MAX_BLOCK_NAME = 40;
export const MAX_FLOOR = 99;
/** Upper bound for an importer failure description (`safeError`). */
export const MAX_ERROR_LENGTH = 500;

const HH_MM = /^([01]\d|2[0-3]):[0-5]\d$/;
/** No control, format or other non-printable characters (Unicode category C). */
const PRINTABLE = /^\P{C}+$/u;

const blockId = z.string().regex(BLOCK_ID);
const roomId = z.string().regex(ROOM_ID);
const time = z.string().regex(HH_MM);

const RoomSchema = z.strictObject({
  id: roomId,
  floor: z.int().min(0).max(MAX_FLOOR),
});

const BusySchema = z
  .strictObject({
    room: roomId,
    day: z.literal([1, 2, 3, 4, 5, 6, 7]),
    start: time,
    end: time,
  })
  // Zero-padded HH:MM compares correctly as a string.
  .refine((b) => b.start < b.end, { path: ["end"], message: "end must be after start" });

export const BlockFileSchema = z
  .strictObject({
    block: blockId,
    updatedAt: z.iso.datetime(),
    rooms: z.array(RoomSchema).min(1).max(MAX_ROOMS_PER_BLOCK),
    busy: z.array(BusySchema).max(MAX_BUSY_PER_BLOCK),
  })
  .superRefine((file, ctx) => {
    const roomIds = new Set<string>();
    file.rooms.forEach((room, i) => {
      if (roomIds.has(room.id)) {
        ctx.addIssue({ code: "custom", path: ["rooms", i, "id"], message: "duplicate room" });
      }
      roomIds.add(room.id);
    });
    file.busy.forEach((entry, i) => {
      if (!roomIds.has(entry.room)) {
        ctx.addIssue({ code: "custom", path: ["busy", i, "room"], message: "unknown room" });
      }
    });
  });

const ExamWeekSchema = z
  .strictObject({ from: z.iso.date(), to: z.iso.date() })
  .refine((w) => w.from <= w.to, { path: ["to"], message: "to must not be before from" });

export const BlockIndexSchema = z.strictObject({
  updatedAt: z.iso.datetime(),
  blocks: z
    .array(
      z.strictObject({
        id: blockId,
        name: z.string().min(1).max(MAX_BLOCK_NAME).regex(PRINTABLE),
      }),
    )
    .min(1)
    .max(MAX_BLOCKS)
    .refine((blocks) => new Set(blocks.map((b) => b.id)).size === blocks.length, {
      message: "duplicate block id",
    }),
  examWeeks: z.array(ExamWeekSchema).max(MAX_EXAM_WEEKS).optional(),
});

// Compile-time check: the schemas and shared/types.ts describe the same shape.
type Equals<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;
type Expect<T extends true> = T;
export type SchemasMatchTypes = [
  Expect<Equals<z.infer<typeof BlockFileSchema>, BlockFile>>,
  Expect<Equals<z.infer<typeof BlockIndexSchema>, BlockIndex>>,
];
