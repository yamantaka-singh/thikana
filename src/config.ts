// Tunable campus constants. Times are campus local time (Asia/Kolkata).
export const CONFIG = {
  /** First minute lecture halls are open, `HH:MM`. Source: "college time is 9:30 am to 4:30 pm". */
  campusOpen: "09:30",
  /** The minute they close, `HH:MM`: nothing is free from here on. Same source as `campusOpen`. */
  campusClose: "16:30",
  /** Days the campus is shut all day, numbered like `campusNow` (1 = Mon … 7 = Sun). Source: "also closed on sundays". */
  closedDays: [7] as number[],
  /** Exam-week ranges (inclusive ISO dates) until the feed provides them (FR-7). */
  examWeeks: [] as { from: string; to: string }[],
  /** Rooms free for fewer minutes than this are hidden (Q17). */
  minFreeMinutes: 15,
  /** Data older than this many days triggers the stale banner (Q14). */
  staleDays: 7,
};
