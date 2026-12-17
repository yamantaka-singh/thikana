// Data contract shared by the importer (shared/importer.ts), the API (routes/) and the app (src/).
// PRD §6.3. Times are campus local time (Asia/Kolkata), `HH:MM`, 24-hour.
// `day` is 1 = Monday … 7 = Sunday.
// There is deliberately no field for section, subject or faculty, so that
// information cannot reach the browser even by mistake.

export type BlockIndex = {
  updatedAt: string; // ISO 8601, last successful sync
  blocks: { id: string; name: string }[];
  examWeeks?: { from: string; to: string }[]; // ISO dates, optional
};

export type BlockFile = {
  block: string; // "B3"
  updatedAt: string; // ISO 8601
  rooms: { id: string; floor: number }[]; // lecture halls only
  busy: { room: string; day: 1 | 2 | 3 | 4 | 5 | 6 | 7; start: string; end: string }[];
};

/** Block id, e.g. `B3`. Checked before any KV key is built from untrusted input. */
export const BLOCK_ID = /^[A-Z0-9]{1,8}$/;

/** Room id, e.g. `B3-204`. */
export const ROOM_ID = /^[A-Z0-9]{1,8}-[A-Z0-9]{1,8}$/;
