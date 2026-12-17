#!/usr/bin/env node
// Regenerate the fake campus feed in fixtures/: one file per block listed in fixtures/blocks.json
// (27 blocks: A1-A3, B1-B5, C1-C3, D1-D8, DD1 and DD2 on the main campus, E1-E7 on Adesh campus; D6
// is the library, which has no lecture halls, so it is not in the index and gets no file).
//
//   npm run gen:fixtures
//
// The block files are git-ignored (27 x 105 rooms is ~15 MB): `npm install` and `npm ci` run this
// script as `prepare`, so a fresh checkout has them before lint, tests or a build read them.
// Only fixtures/blocks.json is tracked.
//
// Real size: 7 levels (floor 0-6) x 15 rooms per block, ids <block>-<floor><01..15>, busy
// entries on the real period grid (CONFIG.periodStarts, 50-minute periods), Mon-Sat.
// Deterministic: a fixed seed per block, so a second run is byte-identical.
// The output is JSON.stringify with two-space indent, exactly what `biome format` prints,
// so `npm run lint` accepts it without a rewrite.

import { readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const FIXTURES_DIR = join(dirname(fileURLToPath(import.meta.url)), "..", "fixtures");

const SEED = 0x7e1c1a; // fixed: change it and every fixture changes
const FLOORS = 7;
const ROOMS_PER_FLOOR = 15;
const DAYS = [1, 2, 3, 4, 5, 6];
const THURSDAY = 4;
const PERIOD_STARTS = ["09:30", "10:20", "11:10", "12:10", "13:00", "13:55", "14:45", "15:35"];
const PERIOD_ENDS = ["10:20", "11:10", "12:00", "13:00", "13:50", "14:45", "15:35", "16:25"];
// Chance a free period starts a class. With DOUBLE_CHANCE this lands near 65% of room-periods taken.
const START_CHANCE = 0.61;
// Chance a class runs on into the next period (a double period).
const DOUBLE_CHANCE = 0.2;

const DEPARTMENTS = ["CSE", "ECE", "MECH", "CIVIL", "MBA", "BIO", "MATH", "PHY"];
const SECTIONS_PER_BLOCK = 40;
const SUBJECT_NUMBERS = 90;
const FACULTY_COUNT = 120;

// B3 on Thursday 11:52 must offer free lecture rooms that stay free for different lengths.
// Per room: periods that must stay empty, and the one period right after that must be taken.
const B3_THURSDAY_GAPS = [
  { room: "B3-101", free: [2], busy: 3 }, // free until 12:10
  { room: "B3-102", free: [2, 3], busy: 4 }, // free until 13:00
  { room: "B3-103", free: [2, 3, 4], busy: 5 }, // free until 13:55
];

/** mulberry32: a tiny seeded PRNG returning floats in [0, 1). */
function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** FNV-1a, so each block gets its own stream no matter the order blocks are generated in. */
function hashString(text) {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h;
}

const pad = (n, width) => String(n).padStart(width, "0");
const pick = (rand, list) => list[Math.floor(rand() * list.length)];
const randInt = (rand, max) => 1 + Math.floor(rand() * max);

/** Runs [first, last] of taken periods for one room on one day. */
function buildRuns(rand, forcedFree, forcedBusy) {
  const runs = [];
  let i = 0;
  while (i < PERIOD_STARTS.length) {
    if (forcedFree.has(i) || !(forcedBusy.has(i) || rand() < START_CHANCE)) {
      i += 1;
      continue;
    }
    const canExtend = i + 1 < PERIOD_STARTS.length && !forcedFree.has(i + 1);
    const last = canExtend && rand() < DOUBLE_CHANCE ? i + 1 : i;
    runs.push([i, last]);
    i = last + 1;
  }
  return runs;
}

function buildRooms(rand, block) {
  const labFloor = 0;
  const restrictedFloor = FLOORS - 1;
  const lab = `${block}-${labFloor}${pad(randInt(rand, ROOMS_PER_FLOOR), 2)}`;
  const restricted = `${block}-${restrictedFloor}${pad(randInt(rand, ROOMS_PER_FLOOR), 2)}`;
  const rooms = [];
  for (let floor = 0; floor < FLOORS; floor += 1) {
    for (let n = 1; n <= ROOMS_PER_FLOOR; n += 1) {
      const id = `${block}-${floor}${pad(n, 2)}`;
      const kind = id === lab ? "lab" : id === restricted ? "restricted" : "lecture";
      rooms.push({ id, floor, kind });
    }
  }
  return rooms;
}

function buildBusy(rand, block, rooms) {
  const gaps = block === "B3" ? B3_THURSDAY_GAPS : [];
  const gapByRoom = new Map(gaps.map((g) => [g.room, g]));
  const lectureRooms = rooms.filter((r) => r.kind === "lecture" && !gapByRoom.has(r.id));
  const noThursdayRoom = pick(rand, lectureRooms).id;

  const busy = [];
  for (const room of rooms) {
    for (const day of DAYS) {
      const forcedFree = new Set();
      const forcedBusy = new Set();
      if (room.id === noThursdayRoom && day === THURSDAY) {
        PERIOD_STARTS.forEach((_, i) => {
          forcedFree.add(i);
        });
      }
      const gap = gapByRoom.get(room.id);
      if (gap && day === THURSDAY) {
        for (const i of gap.free) forcedFree.add(i);
        forcedBusy.add(gap.busy);
      }
      for (const [first, last] of buildRuns(rand, forcedFree, forcedBusy)) {
        busy.push({
          room: room.id,
          day,
          start: PERIOD_STARTS[first],
          end: PERIOD_ENDS[last],
          section: `PRIVATE-SEC-${block}-${randInt(rand, SECTIONS_PER_BLOCK)}`,
          subject: `PRIVATE-SUBJ-${pick(rand, DEPARTMENTS)}${100 + randInt(rand, SUBJECT_NUMBERS)}`,
          faculty: `PRIVATE-FAC-${pad(randInt(rand, FACULTY_COUNT), 3)}`,
        });
      }
    }
  }
  return busy;
}

function buildBlock(block) {
  const rand = mulberry32(SEED ^ hashString(block));
  const rooms = buildRooms(rand, block);
  return { block, rooms, busy: buildBusy(rand, block, rooms) };
}

const INDEX_FILE = "blocks.json";
const index = JSON.parse(readFileSync(join(FIXTURES_DIR, INDEX_FILE), "utf8"));

// Same pattern as BLOCK_ID in shared/types.ts. An id becomes a file name below, so anything
// else (`../x`, a slash, lower case) stops the run before a path is built or a file removed.
const BLOCK_ID = /^[A-Z0-9]{1,8}$/;
if (!Array.isArray(index.blocks)) {
  console.error(`${INDEX_FILE}: "blocks" must be an array`);
  process.exit(1);
}
const badIds = index.blocks
  .map((block) => block?.id)
  .filter((id) => typeof id !== "string" || !BLOCK_ID.test(id));
if (badIds.length > 0) {
  console.error(
    `${INDEX_FILE}: invalid block id ${badIds.map((id) => JSON.stringify(id)).join(", ")}; each must match ${BLOCK_ID}`,
  );
  process.exit(1);
}

// A block dropped from the index must not linger: the worker imports every fixtures/*.json.
const listed = new Set(index.blocks.map(({ id }) => `${id}.json`));
for (const name of readdirSync(FIXTURES_DIR)) {
  if (name.endsWith(".json") && name !== INDEX_FILE && !listed.has(name)) {
    rmSync(join(FIXTURES_DIR, name));
    console.log(`removed ${name}: not in ${INDEX_FILE}`);
  }
}

let total = 0;
let taken = 0;
for (const { id } of index.blocks) {
  const file = buildBlock(id);
  writeFileSync(join(FIXTURES_DIR, `${id}.json`), `${JSON.stringify(file, null, 2)}\n`);
  total += file.rooms.length * DAYS.length * PERIOD_STARTS.length;
  for (const b of file.busy) {
    taken += PERIOD_ENDS.indexOf(b.end) - PERIOD_STARTS.indexOf(b.start) + 1;
  }
  console.log(`${id}: ${file.rooms.length} rooms, ${file.busy.length} classes`);
}
console.log(`room-periods taken: ${((100 * taken) / total).toFixed(1)}%`);
