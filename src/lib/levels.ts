import type { BlockFile } from "../../shared/types";

/** A floor's name in the UI: `0` → "Ground level", `2` → "Level 2". */
export const floorName = (floor: number): string =>
  floor === 0 ? "Ground level" : `Level ${floor}`;

/** The distinct floors of the block's rooms, lowest first. */
export function floorsOf(file: BlockFile): number[] {
  return [...new Set(file.rooms.map((room) => room.floor))].sort((a, b) => a - b);
}

/**
 * The block file narrowed to one floor's rooms (null: every floor). The engine runs on
 * this, so the free list, Free later and the next-free time all respect the level.
 * Returns a new object; `busy` is shared, since the engine only reads rooms it lists.
 */
export function onFloor(file: BlockFile, floor: number | null): BlockFile {
  if (floor === null) return file;
  return { ...file, rooms: file.rooms.filter((room) => room.floor === floor) };
}
