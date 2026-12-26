// Tunable campus constants. Times are campus local time (Asia/Kolkata).
export const CONFIG = {
  /**
   * First minute lecture halls are open, `HH:MM`: the start of period 1. Source: the aSc timetable
   * PDF's period header (user: "Use the PDF times").
   */
  campusOpen: "09:30",
  /** The minute they close, `HH:MM`: the end of period 8; nothing is free from here on. Same source. */
  campusClose: "16:25",
  /** Days the campus is shut all day, numbered like `campusNow` (1 = Mon … 7 = Sun). Source: "also closed on sundays". */
  closedDays: [7] as number[],
  /**
   * Lecture period start times, `HH:MM`: the time select's options after "Now". Source: the aSc
   * timetable PDF's period header (9:30-10:20, 10:20-11:10, 11:20-12:10, 12:10-13:00,
   * 13:05-13:55, 13:55-14:45, 14:45-15:35, 15:35-16:25); user: "Use the PDF times".
   */
  periodStarts: ["09:30", "10:20", "11:20", "12:10", "13:05", "13:55", "14:45", "15:35"],
  /**
   * How many blocks each main-campus letter row has, so A is A1-A3. The picker shows them all;
   * one the feed has no timetable for opens a "coming soon" page. Adesh has none on purpose:
   * its tab says "coming soon" until the feed has an E block. Source: user, "add coming soon to
   * the other blocks", "whole Adesh campus should be coming soon ... no block names there".
   */
  blockRows: { A: 3, B: 5, C: 3, D: 8, DD: 2 } as Record<string, number>,
  /**
   * The campuses the home page tabs switch between, in tab order; the first is the default.
   * A block belongs to the campus with the longest `idPrefix` its id starts with: ids starting
   * `E` are Adesh, everything else is main. Source: user, "dd1 and dd2 are in main campus rest
   * you can name adesh campus blocks as e blocks" (correcting the first brief, which put every
   * DD block on Adesh).
   * ponytail: campus is inferred from the block id because the feed has no campus field; move it
   * to a `campus` field on the block index when the IT data carries one.
   */
  campuses: [
    { id: "main", name: "Main campus", idPrefix: "" },
    { id: "adesh", name: "Adesh campus", idPrefix: "E" },
  ] as const,
  /**
   * D6 is the library, not a lecture block: the feed has no file for it, and tapping its tile
   * shows a joke instead of rooms. Source: user, "remove d6 it is star library ... a good
   * developer joke when someone clicks d6".
   */
  library: { id: "D6", name: "Block D6, library" },
  /**
   * True while the feed is the made-up sample timetable (fixtures/, 27 blocks), not the real
   * timetable (now D2 from the university's aSc PDF, scripts/pdf-to-feed.py). While true the block screen and the picker say so,
   * and index.html carries `<meta name="robots" content="noindex">`. Source: user chose "banner +
   * noindex" for the first deploy, then "turn it off the sample data banner" (2026-12-18), with the
   * sample feed still live. The description, FAQ and llms.txt still say the data is a sample until
   * the real feed ships; a test fails while the noindex meta and this flag disagree.
   */
  sampleData: false,
  /** Exam-week ranges (inclusive ISO dates) until the feed provides them (FR-7). */
  examWeeks: [] as { from: string; to: string }[],
  /** Rooms free for fewer minutes than this are hidden (Q17). */
  minFreeMinutes: 15,
  /** Data older than this many days triggers the stale banner (Q14). */
  staleDays: 7,
  /** Where students leave suggestions. Source: user asked for a "suggestions tab" linking to GitHub issues. */
  suggestionsUrl: "https://github.com/yamantaka-singh/thikana/issues/new",
  /** The maker's GitHub profile, behind the floating avatar. Source: user asked for the profile picture bottom right. */
  makerUrl: "https://github.com/yamantaka-singh",
};
