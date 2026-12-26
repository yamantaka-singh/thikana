# Thikana — Design

Thikana shows Chandigarh University students which lecture halls are empty right now, in the block they are in, and until when.

Status: design agreed on 2026-12-17. No code yet.

## Decisions

| # | Topic | Decision |
|---|-------|----------|
| Q1 | Ownership | Student-run app, with written approval from university IT. Can move under IT later. |
| Q2 | What is shown | Room status only ("B3-204 free until 14:40"). Never section, subject or faculty. |
| Q3 | Live reports | Not in v1. Timetable data only. |
| Q4 | Platform | PWA: installable, works offline, no push notifications. |
| Q5 | Problem validation | Skipped: the problem is known first-hand. |
| Q6 | Which rooms | Lecture halls only. Labs and restricted rooms are left out of the data. |
| Q7 | Sponsor | A faculty member or HoD pitches the data feed to IT. |
| Q8 | Accuracy | Up to about 10% wrong is acceptable. Results are labelled "per timetable". A banner shows during exam weeks unless the feed covers the exam schedule. While the feed is the made-up sample (`CONFIG.sampleData`), every block screen says so and the page is `noindex`. |
| Q9 | Maintenance | Near-zero operations work. Documented handover to a student tech club or to IT before the founders graduate. |
| Q10 | Success | 300 weekly active students within one semester of launch at a single block. Under 50: stop or rethink. |
| Q11 | Login | None, unless IT makes login a condition of the data. Fallback: college-email magic link. Never CUIMS sign-in. |
| Q12 | Ranking | User picks their block once; the choice is saved in `localStorage`. No GPS. |
| Q13 | Time model | Exact start and end times per entry, never period numbers. |
| Q14 | Sync failure | Keep serving the last good data with "updated N days ago". Warn users after 7 days. Alert the maintainers on the first failure. |
| Q15 | Backend | No database. A nightly job writes one JSON file per block. The phone computes free rooms. |
| Q16 | Frontend | Vite + React + TypeScript, with `vite-plugin-pwa` for the service worker. |
| Q17 | Free-room view | Shows rooms free now, sorted by longest free time. Rooms free for less than 15 minutes are hidden. A time picker checks later times. |
| Q18 | Data format | Our own JSON format, defined now. The app is built against fake data. The importer from IT's format is written once a real sample arrives. |
| Q19 | Analytics | Cloudflare Web Analytics: no cookies, no consent banner. |
| Q20 | Data security | The file is public and holds room status only. IT's feed key stays a server-side secret. We ask IT explicitly whether public status is acceptable. |
| Q21 | Native app / Rust | PWA only for now. If a store app is ever needed: Tauri 2, wrapping the same React UI. The importer is in TypeScript. |
| Q22 | Styling | Tailwind + shadcn/ui. Light mode first, then dark mode via `dark:` variants. |
| Q23 | Language | TypeScript throughout. The data format is one shared type. |
| Q24 | Hosting | Void (VoidZero's Vite deploy platform) on Cloudflare. |
| Q25 | Visual identity | Start from Anthropic's palette and calm, warm, generous-spacing feel. No Anthropic name or logo. Free fonts only. All colours live in one tokens file; the final palette is decided later. |
| Q26/Q28 | Animation | Motion for list, card and gesture animation. CSS and View Transitions for screen changes. rough-notation, loaded after first paint, for hand-drawn highlights. GSAP only for a future marketing page. Respects `prefers-reduced-motion`. |
| Q27 | Speed budget | See below. |
| Q29 | Sync | The maintainer converts the university's aSc timetable PDF to a feed, imports it with `npm run sync:kv` and writes per-block JSON to KV with wrangler; a Cloudflare Worker serves it. (Was a nightly GitHub Actions job on the sample feed, and before that a scheduled Worker. See ADR 0001 and README § Loading a new timetable.) |

## Architecture

```
aSc Timetables PDF (one page per room; private, never in the repo)
        │  scripts/pdf-to-feed.py on the maintainer's laptop:
        │  rooms, floors, kinds, busy times; no names, ids, sections, subjects
        ▼
npm run sync:kv (importer, FEED_FILE=…)
  - normalise the feed, drop labs
  - validate against the shared type and the data the site serves now;
    on failure write nothing (old data stays)
  - write kv-bulk.json and kv-delete.json (stale block keys)
        ▼
wrangler kv bulk put / bulk delete --remote (by hand)
        │
        ▼
Worker route  GET /data/blocks.json, GET /data/<block>.json
        │  (a session check is added here if IT demands login)
        ▼
PWA (Vite + React, deployed with Void)
  - block picker, choice kept in localStorage
  - computes free rooms on the device
  - service worker caches the app shell and the last block file for offline use
```

## Data format

Times are local campus time (Asia/Kolkata), `HH:MM`, 24-hour. `day` is 1 = Monday … 7 = Sunday.

```ts
// blocks.json
type BlockIndex = {
  updatedAt: string;              // ISO 8601 timestamp of the last successful sync
  blocks: { id: string; name: string }[];
};

// <block>.json, e.g. B3.json
type BlockFile = {
  block: string;                  // "B3"
  updatedAt: string;              // ISO 8601
  rooms: { id: string; floor: number }[];   // lecture halls only
  busy: { room: string; day: 1 | 2 | 3 | 4 | 5 | 6 | 7; start: string; end: string }[];
};
```

The format deliberately has no field for section, subject or faculty (Q2), so that information cannot leak through the file.

**Blocks and campuses.** The live data has D2 (AIT-CSE lecture rooms) for now; D3 and any D2 room with under 10 classes a week are held back, because the PDF lists only AIT-CSE classes and other departments likely use them, both on the main campus; more blocks come as timetables arrive. The sample feed for local development has 27 blocks on two campuses: A1–A3, B1–B5, C1–C3, D1–D5, D7, D8, DD1 and DD2 on the main campus, E1–E7 on Adesh campus. The picker always shows every main-campus block (`CONFIG.blockRows`); one without a timetable in the feed opens a short "coming soon" card. Adesh campus is one "coming soon" card, with no block names, until the feed has an E block. D6 is the library: it has no file in the feed, and its picker tile (`CONFIG.library`) opens a short joke card instead of rooms. The format has no campus field, so the app infers it from the id (`CONFIG.campuses`: ids starting `E` are Adesh, everything else is main) until the feed carries one. Both campuses use the same hours and period grid. The sample feed (`npm run gen:fixtures`, run by `npm install`) has 7 levels (0–6) of 15 rooms per block, 105 rooms each.

## Free-room rule

For a chosen day and time `t` (the day is today, or an open day among the next 6, picked in the day select; a later day has no "now", only period starts):

- A room is **free** if no `busy` entry for that room on that day has `start <= t < end`.
- **Campus hours** are 09:30 to 16:25 (period 1 start to period 8 end in the timetable PDF), Monday to Saturday (`CONFIG.campusOpen`, `CONFIG.campusClose`, `CONFIG.closedDays`). Outside those hours, and all day Sunday, nothing is free: the app shows a "campus closed" card instead of the list. Before opening on an open day the card offers "See 09:30".
- **Free until** is the earliest `start` after `t` for that room on that day, capped at campus close (16:25). A class that runs past 16:25 does not move the cap. If there is no later class, it is 16:25.
- Rooms free for less than 15 minutes are hidden.
- The list is sorted by free-until time, latest first.
- **Level filter:** the student can pick one level; the rule then runs on that floor's rooms only (free list, Free later and next-free time alike). The default is all levels.
- **Free later** lists the rooms that are busy at `t` but have a real gap of at least 15 minutes later the same day, before close. Each shows when it frees up and until when ("rest of day" when the gap runs to close). They are sorted by free-at time, earliest first. A room that is not free again today appears in neither list.

## Speed budget

These are enforced in CI:

- First-load JavaScript under 100 KB gzipped. The build fails above that.
- Free rooms visible within 1.5 s on campus 4G.
- Repeat visits served instantly from the service-worker cache.
- Lighthouse performance score of 95 or higher on every deploy.

## Open items

1. IT's real feed format. The importer is written once a sample arrives.
2. IT's answer on whether room status may be shown publicly, which decides Q11 and Q20.
3. How Void configures scheduled Workers and storage. Check the live docs at void.cloud when building.
4. Whether the feed includes exam-week schedules (Q8).
5. The final palette and fonts.

## Out of scope for v1

Live occupancy reports, push notifications, GPS, a native store app, and showing who uses a room.
