# Thikana — Product Requirements Document

| | |
|---|---|
| Version | 1.0 |
| Date | 2026-12-17 |
| Status | Approved design; build not started |
| Decision log | [DESIGN.md](DESIGN.md) (Q1–Q29 from the design grilling) |

---

## 1. Executive summary

Students at Chandigarh University (CU) lose much of their free periods walking a large campus looking for somewhere to sit. Many lecture halls sit empty at those same times. Thikana is an installable web app (PWA) that answers one question in under two seconds: **which lecture halls in my block are empty right now, and until when?**

It uses the university's official room-allocation timetable, which IT supplies through an API or a nightly export. It needs no login, works offline, and runs on Cloudflare (deployed with Void) with no database and no always-on server.

**North-star metric:** weekly active students who open the room list. The target is 300 within one semester of launching in a single block.

---

## 2. Problem definition

### 2.1 Customer problem

- **Who:** CU students with a free period between lectures. Timetables differ by day, section and block, so free periods are scattered and unpredictable.
- **Pain:** they walk between blocks and floors checking rooms, get turned away from occupied ones, and end up in crowded corridors, the library or the canteen.
- **Today's workaround:** asking friends, peeking through doors, or reusing a room that was empty last week.
- **Evidence:** first-hand experience of the founding team over several semesters (Q5). Usage after launch is the validation test; see §7.3 for the kill criteria.

### 2.2 Opportunity

Every timetabled hour, some share of the lecture halls on campus are unallocated. That capacity is already built and wasted. CU already holds the room-allocation data. Thikana makes it usable for students.

### 2.3 Case for the university

- Fewer students crowding corridors and the library during class hours.
- Better use of existing rooms, with no construction or new staff.
- It runs at no cost to CU. The student team builds and runs it; IT only supplies one data feed.

---

## 3. Solution overview

### 3.1 Proposed solution

A PWA with one main screen:

1. On first open, the student picks their block. The app remembers the choice on the device.
2. The app lists lecture halls in that block that are free now, longest free time first, each with "free until HH:MM".
3. A time picker answers "what will be free at 2 pm?"

Data refreshes nightly from IT's feed. The phone works out free rooms itself, so the app stays fast and works offline.

### 3.2 In scope (v1)

- Block picker, with the choice remembered on the device.
- List of rooms free now in the chosen block, with free-until time, sorted, hiding rooms free for less than 15 minutes.
- Time picker to check another time today.
- Offline support and installing to the home screen.
- A "per timetable" label and a "last updated" note.
- An exam-week banner (Q8).
- Nightly import from IT's feed.
- Anonymous, cookie-free analytics.

### 3.3 Out of scope (v1)

| Not in v1 | Why | When to add |
|---|---|---|
| Login | Status-only data has nothing per-user to protect (Q11) | If IT makes it a condition of the data |
| Live "taken" or "empty" reports | Need login to prevent abuse (Q3) | After v1 shows real usage |
| Push notifications | Weak on iOS and not needed for the core job (Q4) | If users ask for "tell me when a room frees up" |
| GPS ranking | Inaccurate indoors and needs a permission prompt (Q12) | Probably never |
| Showing section, subject or faculty | Privacy risk (Q2) | Never |
| Play Store or App Store app | A PWA covers the need (Q21) | Tauri 2 wrapper if a store listing is ever required |
| Labs and restricted rooms | Not open to students (Q6) | Never |

### 3.4 MVP definition

The MVP is one block, real IT data, and the main screen plus offline mode. It is done when a student in that block can install the app, pick the block, and see correct free rooms with no network.

---

## 4. Users and requirements

### 4.1 Personas

- **Between-lectures student (primary).** Has 50–110 minutes free, is standing in a corridor, and wants a room with the least walking.
- **Planner (secondary).** Checks before leaving class: "Is anything free in B3 at 2 pm for a group study session?"
- **Maintainer (internal).** A student-team developer. Needs to know when the nightly sync fails and must be able to fix it in minutes.

### 4.2 User stories and acceptance criteria

**US-1: Pick my block (Must)**
As a student, I pick my block once, so I don't have to choose it every time.
- First open shows the block list from `blocks.json`.
- The choice is saved in `localStorage` and reused on every visit.
- The block can be changed in one tap from the header.
- `?block=B3` in the URL pre-selects the block, so a link can be shared in WhatsApp groups.

**US-2: See free rooms now (Must)**
As a student, I see which rooms in my block are free now and until when.
- A room is listed if it has no busy entry covering the current IST time, following the rule in §6.4.
- Each row shows the room, the floor, and "free until HH:MM" or "free for the rest of the day".
- Rooms free for less than 15 minutes are hidden.
- Rooms are sorted by free-until time, latest first.
- If nothing is free, the screen says so and shows when the next room becomes free.

**US-3: Check a later time (Should)**
As a planner, I choose a time today and see what will be free then.
- One time select changes the reference time: "Now", then the period starts 09:30, 10:20, 11:10, 12:10, 13:00, 13:55, 14:45, 15:35 (replaced the native time input at the user's request, 2026-12-18).

**US-4: Works with bad signal (Must)**
As a student inside a concrete block, I can open the app with no network.
- The app shell and my block's last file are cached by the service worker.
- With no network, the app shows the cached data and its "updated" time.

**US-5: Know how fresh the data is (Must)**
As a student, I can tell whether the data is current.
- The footer shows "per timetable · updated <relative time>".
- If the data is more than 7 days old, a warning banner appears (Q14).
- During exam weeks, a banner says results may be wrong (Q8).

**US-6: Install it (Should)**
As a student, I can add Thikana to my home screen.
- A valid web manifest with icons passes the install check on Android Chrome and iOS Safari.

**US-7: Maintainer alert (Must)**
As a maintainer, I get a message as soon as a nightly sync fails.
- On any fetch, parse or validation failure, the job keeps the previous data and posts to an alert webhook with the error and the feed's HTTP status.

### 4.3 Functional requirements

| ID | Requirement | Priority |
|---|---|---|
| FR-1 | The nightly job fetches IT's feed: an API, or a CSV or Excel file at a URL. | Must |
| FR-2 | The job converts the feed to the §6.3 format, drops labs and restricted rooms, and drops every section, subject and faculty field. | Must |
| FR-3 | The job validates its output against the shared schema. If validation fails, nothing is written. | Must |
| FR-4 | The job writes `blocks.json` and one `<block>.json` per block, plus a sync status record. | Must |
| FR-5 | `GET /api/blocks` and `GET /api/blocks/:id` serve the files with cache headers. | Must |
| FR-6 | All free-room logic runs on the device, in campus time (Asia/Kolkata), whatever timezone the phone is set to. | Must |
| FR-7 | Exam-week date ranges come from a config value until the feed provides them. | Should |
| FR-8 | Cookie-free analytics record page views and block selection. | Should |

### 4.4 Non-functional requirements

| Area | Requirement |
|---|---|
| Performance | First-load JS under 100 KB gzipped (CI fails above it). Free rooms visible within 1.5 s on throttled 4G. Repeat visits served from cache. Lighthouse performance 95 or higher. |
| Availability | Served from Cloudflare's edge. With no network, the app works from cache. If the feed fails, the last good data keeps being served. |
| Privacy | No accounts, cookies or personal data. Analytics are aggregate and cookie-free. The data holds room status only. |
| Security | IT's feed URL and key are server-side secrets. Nothing secret uses the `VITE_` prefix (Void exposes those to the browser). HTTPS only. The importer validates all external input. |
| Accessibility | WCAG 2.2 AA colour contrast, a full keyboard path, screen-reader labels on room rows, and respect for `prefers-reduced-motion`. |
| Browser support | The last two versions of Chrome on Android and Safari on iOS, plus desktop Chrome, Edge and Firefox. |
| Maintainability | Near-zero operations work. One repo, one language (TypeScript). Handover doc before the founders graduate. |
| Cost | Expected to fit Cloudflare's free tier at campus scale. Confirm against current Cloudflare pricing at launch. |

---

## 5. Design and user experience

### 5.1 Design principles

1. **One glance:** the answer is visible on open, with no taps needed.
2. **Calm and premium:** warm neutral background, one accent colour, generous spacing, a serif and sans type pairing. The starting palette is inspired by Anthropic's warm, minimal style (no Anthropic name or logo). The final palette is chosen by the team (Q25).
3. **Motion with purpose:** list items animate in and out when the time or block changes. A hand-drawn circle marks the best room. All motion is disabled under reduced-motion.
4. **Honest data:** the "per timetable" label and freshness are always visible.

### 5.2 Main screen wireframe

```
┌──────────────────────────────┐
│ Thikana            [B3 ▾]    │  ← block switcher
│ Free now · 11:52   [⏱ Now]   │  ← time picker
├──────────────────────────────┤
│ ◯ B3-204   Floor 2           │  ← best room, circled by rough-notation
│   free until 14:40  (2h 48m) │
│ ─────────────────────────────│
│   B3-311   Floor 3           │
│   free until 13:30  (1h 38m) │
│ ─────────────────────────────│
│   B3-108   Floor 1           │
│   free until 12:40  (48m)    │
├──────────────────────────────┤
│ per timetable · updated 6h ago│
└──────────────────────────────┘
```

### 5.3 Information architecture

There is one route (`/`) with two states: the **block picker**, shown on first run or when switching, and the **room list**. There is no client-side router; state changes animate with View Transitions.

---

## 6. Technical specification

### 6.1 Stack

| Layer | Choice | Reason |
|---|---|---|
| Language | TypeScript (strict) everywhere | One language, with one shared data type (Q23) |
| Build | Vite | Required by Void (Q16, Q24) |
| UI | React | Team choice (Q16) |
| Styling | Tailwind CSS + shadcn/ui | Polished components you own, no runtime cost (Q22) |
| Icons | lucide-react | shadcn default; only the icons used get bundled |
| Fonts | Self-hosted via Fontsource | No third-party font request, which is faster and more private |
| Animation | Motion; CSS + View Transitions; rough-notation loaded after first paint | Q26/Q28. GSAP is reserved for a future marketing page. |
| PWA | `vite-plugin-pwa` (Workbox) | Generated service worker and manifest |
| State | React state + `localStorage` | Two pieces of state; no state library needed |
| Data fetching | `fetch` + service worker cache | One small JSON file per block; no query library needed |
| Dates | Native `Intl` / `Date`, minutes-since-midnight arithmetic | No date library |
| Server | Void on Cloudflare Workers: Hono file routes in `routes/`, a cron job in `crons/` | Q24, Q29 |
| Storage | Workers KV via `void/kv` | A few small JSON values, read-heavy, written nightly |
| Validation | Zod, in the importer only | Checks untrusted IT input; the browser trusts our own files |
| Feed parsing | Built-in CSV handling, or SheetJS if IT sends Excel | Chosen when IT's sample arrives |
| Alerts | One webhook POST (Discord or Telegram) from the cron job | One line of code, and the team already uses chat |
| Analytics | Cloudflare Web Analytics | Free and cookie-free, so no consent banner (Q19) |
| Lint/format | Biome | One fast tool for both |
| Tests | Vitest (unit), Playwright (one end-to-end flow) | See §6.7 |
| CI/CD | GitHub Actions; `npx void deploy` on `main` | See §6.8 |
| Package manager | npm | Matches Void's docs; one less tool |

### 6.2 Architecture

```
University IT feed (API, or a nightly CSV/Excel URL)
        │  02:00 IST nightly (cron "30 20 * * *", UTC)
        ▼
crons/sync.ts  (Void cron → Cloudflare Worker)
  fetch → parse → normalise → drop labs and private fields → Zod validate
  ├─ ok   → kv.put("blocks", …), kv.put("block:<id>", …), kv.put("sync", {ok, at})
  └─ fail → keep old keys, kv.put("sync", {ok:false, at, error}), POST alert webhook
        │
        ▼
routes/api/blocks.ts          GET /api/blocks       → kv.get("blocks")
routes/api/blocks/[id].ts     GET /api/blocks/:id   → kv.get("block:<id>")
  Cache-Control: public, max-age=300, stale-while-revalidate=86400
  (a session check is added here if IT requires login)
        │
        ▼
PWA (Vite + React on Cloudflare's edge)
  block picker ──► fetch /api/blocks/:id ──► compute free rooms on the device
  service worker: app shell precached; /api/* stale-while-revalidate
```

### 6.3 Data format (`shared/types.ts`)

Times are campus local time (Asia/Kolkata), `HH:MM`, 24-hour. `day` is 1 = Monday … 7 = Sunday.

```ts
export type BlockIndex = {
  updatedAt: string;                       // ISO 8601, last successful sync
  blocks: { id: string; name: string }[];
  examWeeks?: { from: string; to: string }[]; // ISO dates, optional
};

export type BlockFile = {
  block: string;                           // "B3"
  updatedAt: string;                       // ISO 8601
  rooms: { id: string; floor: number }[];  // lecture halls only
  busy: { room: string; day: 1 | 2 | 3 | 4 | 5 | 6 | 7; start: string; end: string }[];
};
```

The format has no field for section, subject or faculty, so that information cannot reach the browser even by mistake.

### 6.4 Free-room algorithm (`src/lib/freeRooms.ts`)

Input: a `BlockFile`, a day, and a time `t` in minutes since midnight, IST.

1. For each room, collect that day's `busy` intervals.
2. The room is **busy** if any interval has `start <= t < end`. Otherwise it is **free**.
3. **Free until** is the smallest interval `start` greater than `t`. If there is none, it is campus close. The campus hours are in `src/config.ts`: open 09:30 to 16:30, Monday to Saturday, closed on Sunday. Nothing is listed outside those hours.
4. Drop rooms where free-until minus `t` is less than 15 minutes.
5. Sort by free-until, latest first, then by room id.

This is O(rooms × intervals) per call, a few hundred operations for one block, so it needs no index.

### 6.5 API

| Method | Path | Response | Errors |
|---|---|---|---|
| GET | `/api/blocks` | `BlockIndex` | 503 if no successful sync has ever run |
| GET | `/api/blocks/:id` | `BlockFile` | 404 if the block is unknown |

The API is read-only and holds no data about users.

### 6.6 Security

- **Secrets:** `IT_FEED_URL`, `IT_FEED_TOKEN` and `ALERT_WEBHOOK_URL` are declared with `defineEnv` and set with `npx void secret put`. A local `.env` holds development values and is git-ignored.
- **Input:** the feed is untrusted. It is parsed with size limits, validated with Zod, and room ids are checked against a strict pattern.
- **Output:** private fields are dropped by construction (§6.3).
- **Transport:** HTTPS only, with an HSTS header.
- **If login is required later:** a college-email magic link and session cookie, with a check added in a `routes/api/_middleware.ts`. Nothing else changes.

### 6.7 Testing

- **Unit (Vitest):** the free-room algorithm (boundaries at `start`, at `end`, back-to-back classes, no classes, the 15-minute filter, IST on a device in another timezone) and the importer's normalisation and validation. Coverage of at least 80% on `src/lib` and `crons/`.
- **End-to-end (Playwright):** pick a block → see free rooms → reload offline → the same list appears.
- **Cron locally:** `POST /__void/scheduled` with the development token Void prints at startup.

### 6.8 CI/CD

On each pull request: Biome check, `tsc --noEmit`, Vitest with coverage, build, bundle-size check (first-load JS under 100 KB gzipped), Lighthouse CI (performance 95 or higher), and the Playwright run.
On merge to `main`: `npx void deploy`.

### 6.9 Repository layout

```
thikana/
├─ src/            React app (components/, lib/freeRooms.ts, main.tsx)
├─ routes/api/     Hono file routes (blocks.ts, blocks/[id].ts)
├─ crons/          sync.ts (nightly importer)
├─ shared/         types.ts + Zod schema
├─ public/         icons, manifest assets
├─ fixtures/       fake block data for development
├─ docs/           PRD.md, DESIGN.md
└─ vite.config.ts  voidPlugin(), voidReact(), VitePWA()
```

---

## 7. Launch

### 7.1 Launch plan

1. **Pilot:** one block, shared with the founders' sections and two or three WhatsApp groups. Two weeks.
2. **Fix and measure:** read analytics and collect wrong-room reports by hand.
3. **Campus rollout:** all blocks in IT's feed. Announced through the sponsoring HoD or faculty member, student clubs, and QR posters at block entrances.

### 7.2 Pricing

Free. No ads.

### 7.3 Success metrics

| Metric | Target | Source |
|---|---|---|
| Weekly active students (north star) | 300 within one semester at one block | Cloudflare Web Analytics |
| Return rate | 40% or more of weekly users return the next week | Analytics |
| Room accuracy | 90% or more of "free" rooms really free (spot checks) | Manual audit during the pilot |
| Time to answer | 1.5 s or less on 4G | Lighthouse CI |
| Sync reliability | 95% or more of nightly syncs succeed | Sync status in KV, plus alerts |
| **Kill criteria** | Fewer than 50 weekly users after one semester: stop or rethink | |

---

## 8. Risks and mitigations

| Risk | Likelihood | Impact | Mitigation |
|---|---|---|---|
| IT does not grant the feed | Medium | Blocking | Faculty or HoD sponsor (Q7). Pitch with this PRD and a working demo on fake data. |
| IT requires login | Medium | Medium | Login path designed in §6.6. Only the middleware changes. |
| Timetable differs from reality (extra or cancelled classes, events) | High | Medium | "Per timetable" label, exam banner, 10% error tolerance. Live reports in v2. |
| Free rooms are locked, or students get sent out | Low–Medium | High | Lecture halls only (Q6). Get admin's written OK for student use. |
| Feed format changes without notice | Medium | Low | Zod validation keeps the last good data, and the alert fires. |
| Void is new (open-sourced 2026-10-15) and some features are unverified | Medium | Medium | Milestone 0 spike checks crons, KV and PWA serving. Fallback: a plain Cloudflare Worker with Wrangler and the same code. |
| Animation weight breaks the speed budget | Medium | Medium | CI bundle-size gate. rough-notation loaded late. Motion is the only animation library. |
| Founders graduate and the app goes unmaintained | High (long term) | High | Zero-ops design and a handover doc to a club or IT (Q9). |

---

## 9. Timeline and milestones

| Milestone | Scope | Duration |
|---|---|---|
| M0: Platform spike | `void init`; Vite + React + PWA deployed; a test cron writes KV; a route reads it; the service worker works on the deployed URL | 2–3 days |
| M1: App on fake data | Block picker, free-room list, time picker, offline mode, design tokens, animations, tests, CI gates | 2 weeks |
| M2: Pitch | Demo plus this PRD to the HoD or faculty sponsor, then to IT. Ask about the feed format, whether public status is OK, exam schedules, and campus closing time. | Depends on CU |
| M3: Importer | Parser for IT's real sample; alert webhook; live nightly sync | 3–5 days after the sample arrives |
| M4: Pilot | One block for two weeks | 2 weeks |
| M5: Rollout | All blocks | 1 week |

M1 does not wait for M2. The app is built against `fixtures/` (Q18).

---

## 10. Team and resources

| Role | Who |
|---|---|
| Product and build | Founding student team |
| Sponsor | HoD or faculty member (Q7) |
| Data owner | CU IT (feed, room list, exam schedule) |
| Approvals | Admin's written OK for students to use free lecture halls |

Budget: ₹0 expected (Cloudflare free tier, no paid services). A custom domain is optional.

---

## 11. Appendix

### 11.1 Questions for IT (M2)

1. Is the feed an API or a nightly file? In what format? Please share a sample with fake values.
2. Can room free/busy status be shown publicly without login?
3. Which rooms are lecture halls, and which are labs or restricted?
4. Are exam-week schedules available in the same feed?
5. What time do blocks close each day?
6. Who do we contact when the feed changes?

### 11.2 Unverified platform details (check in M0)

From third-party guides, not Void's own docs: cron jobs live in `crons/` and export a schedule. Storage comes from `void/kv` and `void/storage`. Secrets use `defineEnv` and `npx void secret put`. Static assets and service-worker serving are not documented. Check all of this against void.cloud before M1.

### 11.3 References

- Decision log: [DESIGN.md](DESIGN.md)
- [Deploy with Void (Cloudflare blog)](https://blog.cloudflare.com/deploy-with-void/)
- [The complete guide to Void (flaviocopes.com)](https://flaviocopes.com/void/)
- [VoidZero is joining Cloudflare](https://blog.cloudflare.com/voidzero-joins-cloudflare)
