// Tunable campus constants. Times are campus local time (Asia/Kolkata).
export const CONFIG = {
  /** Last bookable minute of the day, `HH:MM`. To be confirmed with IT (PRD §6.4). */
  campusClose: "18:00",
  /** Exam-week ranges (inclusive ISO dates) until the feed provides them (FR-7). */
  examWeeks: [] as { from: string; to: string }[],
  /** Rooms free for fewer minutes than this are hidden (Q17). */
  minFreeMinutes: 15,
  /** Data older than this many days triggers the stale banner (Q14). */
  staleDays: 7,
};
