# Thikana design direction (v1)

**Mood: calm, warm, exact.** A student glances at a phone between classes. The screen reads like a well-set printed timetable on warm paper: one clay accent, ink-black figures, hairline rules, nothing that shouts. `src/index.css` is the only tokens file and implements everything below. Dark mode follows the phone's own setting (`prefers-color-scheme`), CSS only: see § Dark mode.

## Type
Source Serif 4 Variable (display: block ids and names, the big time). Inter Variable (all UI). Latin subset only. **Every number and time uses tabular figures** (`tabular-nums`, set on `body`).

**Golden-ratio scale:** every size is 16 px × φ^(n/2) (φ = 1.618). Whole steps give a φ hierarchy, and √φ half-steps keep phone sizes readable because no jump between neighbours is wider than 1.272×. Line-heights sit on a 2 px grid; body uses 26 px, close to 16 × φ.

| Role | Token | Step | Font | Size / line-height | Tracking | Weight |
|---|---|---|---|---|---|---|
| display-xl (block name, the time) | `text-display-xl` | φ² | Serif | 41.89 / 46 px | -0.02em | 500 |
| display-lg (screen heading, error heading, best-room id and time) | `text-display-lg` | φ | Serif | 25.89 / 30 px | -0.015em | 500 |
| display-sm (wordmark, picker ids, room ids, free-until time) | `text-display-sm` | √φ (φ^0.5) | Serif | 20.35 / 24 px | -0.01em | 500 |
| body (UI, inputs, the time select; never below 16 px) | `text-base`, unsized text | 1 (φ⁰) | Inter | 16 / 26 px | 0 | 400 |
| small (level, duration, freshness footer, Suggestions, buttons) | `text-sm` | φ^-0.25 | Inter | 14.19 / 22 px | 0 | 400–500 |
| label (group letters, meta, best-room label in clay caps) | `text-label` | φ^-0.5 | Inter | 12.58 / 16 px | +0.06em | 500, muted |

φ^1.5 (32.93 px) is free for a role that needs it. Use no size outside this table.

Headings use `text-wrap: balance` and copy uses `text-wrap: pretty`. Paragraphs are at most 36ch wide.

## Space, layout, radius, elevation
- **4-pt scale:** 4, 8, 12, 16, 20, 24, 32, 40, 48, 64 px (Tailwind's default 0.25rem step). Screen sections are 32–48 px apart.
- **Layout:** phone first (375 px). Content sits in one centred column, at most 512 px wide, with 20 px gutters (24 px at 640 px and up). At 1280 px the column stays a column and the cream ground does the rest.
- **Radius:** 10 px (`--radius`) for tiles, buttons, the time select and its popup, 6 px for small chips and popup rows, 4 px for skeleton bars. Never pill-shaped, except the corner group (the Suggestions pill and the avatar circle).
- **Elevation:** hairlines, not shadows. Use a 1 px `--border` rule to separate and `--border-strong` on hover. No drop shadows, with one exception: the time select's popup carries a single hairline-soft shadow (`0 1px 2px` at 6 % ink) so it reads as above the list. Focus is the only other "raised" signal.

## Colour (hex, measured WCAG 2.x contrast)
| Token | Hex | Use | Contrast |
|---|---|---|---|
| background | `#FAF9F5` | warm cream ground | — |
| foreground | `#141413` | ink text | 17.50:1 on bg, 18.43:1 on card |
| card | `#FFFFFF` | tiles, panels | — |
| muted | `#F0EEE6` | hover, skeleton, quiet panels | — |
| muted-foreground | `#66645C` | secondary text | 5.63:1 on bg, 5.10:1 on muted, 5.93:1 on card |
| primary (clay) | `#A94E2C` | the one accent: links, selected, focus ring, primary button | 5.23:1 on bg, 4.74:1 on muted, 5.51:1 on card |
| primary-foreground | `#FAF9F5` | text on clay | 5.23:1 (6.59:1 on hover `#924222`) |
| primary-soft (clay-soft) | `#F8F1EE` | hover and focus tint of the time select's popup rows (clay 8 % on card) | ink 16.51:1, clay 4.93:1 on it |
| destructive | `#8F3B22` | errors (same clay hue, deeper) | 7.08:1 on bg |
| border / border-strong | `#E3DFD3` / `#CFC9BA` | hairlines (decorative; components are identified by their text labels) | 1.26 / 1.57:1 |

Clay text never sits on a background darker than `muted`.

## Dark mode
The same printed timetable, read under a desk lamp. When the phone is set to dark, one `@media (prefers-color-scheme: dark)` block in `src/index.css` redefines every token above; components never name a colour, so nothing else changes and it costs no JavaScript. The ground is a warm near-black (never `#000`, which smears on OLED and feels cold), cards lift one quiet step above it, ink becomes a soft ivory rather than white so long lists do not glare, and the clay is brightened until it reads on dark while staying terracotta, still the one accent. Hairlines stay hairlines. `color-scheme: light dark` lets scrollbars, native pickers and the select popup follow, and two `theme-color` metas colour the browser chrome per scheme. The manifest keeps the light colours (it allows only one; the splash shows the cream icon). `src/theme.test.ts` re-measures every pair below in both schemes.

| Token | Hex | Use | Contrast |
|---|---|---|---|
| background | `#1A1915` | warm near-black ground | — |
| foreground | `#EFECE3` | soft ivory ink | 14.89:1 on bg, 13.15:1 on card, 11.64:1 on muted |
| card / popover | `#252420` | tiles, panels, select popup (one step up) | 1.13:1 on bg |
| muted | `#2F2D28` | hover, skeleton, alerts | 1.28:1 on bg |
| muted-foreground | `#A39F93` | secondary text, select chevron | 6.65:1 on bg, 5.20:1 on muted, 5.87:1 on card |
| primary (clay) | `#E0845F` | the one accent, focus ring | 6.40:1 on bg, 5.65:1 on card, 5.00:1 on muted |
| primary-foreground | `#1A1915` | dark ink on clay | 6.40:1 (7.96:1 on hover `#EB9B7A`) |
| primary-soft | `#3B3028` | popup row hover tint (clay 12 % on card) | ink 10.84:1, clay 4.66:1 on it |
| destructive | `#F0907A` | errors (clay hue, lighter on dark) | 7.52:1 on bg, 6.64:1 on card |
| border / border-strong | `#39362F` / `#524E45` | hairlines (decorative) | 1.46 / 2.12:1 on bg |

The popup's shadow is a token too (`--popup-shadow`): 6 % ink in light, 40 % black in dark, where a faint shadow would vanish. The install invite keeps the real cream home-screen icon on the dark card, framed by its hairline, because it shows what the student will actually get.

## Motion (spec for T6; T4 only ships colour and press transitions)
- **Durations:** 100 ms press; 150 ms hover and colour; 240 ms screen swap (picker to list, View Transition cross-fade); 320 ms list-row enter and 180 ms exit; 30 ms stagger, capped at 8 rows.
- **Easing:** enter `cubic-bezier(0.22, 1, 0.36, 1)`; exit `cubic-bezier(0.4, 0, 1, 1)`; swap `cubic-bezier(0.65, 0, 0.35, 1)`.
- **What moves:** list rows and the best-room card (opacity plus 6 px rise), screen swaps, the press scale (0.97), the skeleton's slow 1.6 s opacity pulse, and the time select's popup (150 ms fade plus 4 px drop, chevron turns 180°, enter easing; only where `appearance: base-select` is supported).
- **What never moves:** the header, the wordmark, digits (no count-ups or rolling numbers), page layout (no shift between loading and loaded), and the freshness line. Nothing loops except the skeleton pulse.
- **`prefers-reduced-motion: reduce`:** no transforms, no pulse, colour changes are instant. The select popup opens and closes without motion (its transitions sit inside `prefers-reduced-motion: no-preference`, because the global rule does not reach `::picker`).

## Best room

Labelled "Free longest", not "Best": Thikana does not know the student's own timetable (no login), so the card promotes the longest free stretch from the chosen time and claims nothing more.
The first free room (the list is sorted best first) is promoted by type and layout, not decoration.
- **Card:** the list's first `<li>`, a white `--card` tile with the hairline border and 10 px radius, 104 px tall, 20 px side padding, 16 px above the remaining rows. A 2 px clay rule runs down its left edge, inside the card, full height.
- **Inside:** a clay label in label caps, "Free longest" in both modes (the "Free now" / "Free at HH:MM" heading above already names the time; a longer label truncated at 375 px). Under it the room id in serif display-lg and the level in small muted text. On the right, "free until" in small muted text plus the time in serif display-lg, with the duration under it; rest of day shows the campus close time plus "(rest of day)". This is the same structure as the other rows, one step larger.
- **Rows below** stay as they are, with a hairline above the first one. One free room shows only the card. No "Also free" heading: the card's white surface already separates it.
- **Accessible name:** "Free longest: B3-205, level 2, free until 14:00" (or "…, free for the rest of the day"). Other rows keep their plain labels.
- **Motion:** none of its own. When the best room changes, the old card leaves and the new one enters like any row.
- **Loading:** the skeleton's first row uses the card's exact class, so loading to loaded never shifts.

## Rooms free later
Free rooms come first. Below them, muted, sit the rooms that are not free at the shown time but free up later today, so a student can plan the next gap. That covers rooms busy now and rooms free for under 15 minutes. A room that is not free again today is not listed: there is nothing to plan with.
- **Section:** a muted `h3` in label caps, "Free later" (now and picked time alike), then its own list ("Rooms free later"). It sits 32 px below the free list, or below the empty card when nothing is free. It is hidden when no room frees up later today.
- **Rows:** the plain rows' geometry, hairlines and motion. The room id is serif display-sm in muted ink, so it never competes with a free room. On the right, "free at" plus the serif time, with "until HH:MM" or "(rest of day)" under it in small muted text.
- **When it frees:** the first class end where the free list would show the room. Back-to-back classes merge and gaps under 15 minutes are skipped, the same rule as the free list. A room is in at most one of the two lists, and in neither when no such gap is left before close.
- **Accessible name:** "B3-204, level 2, free at 12:50 until 15:00" (or "…, free at 12:50 for the rest of the day").
- **Cap:** the first 6 rows show (the existing sort, earliest first); more than 6 adds a quiet text button under the list, "Show all N" (N = every room in the section), in small muted text, weight 500, 44 px tall, no box; hover turns it ink and underlines it. It expands the list in place: the new rows enter below row 6 with the usual row motion, and the button stays, now "Show fewer", with `aria-expanded` and `aria-controls` pointing at the list. Focus stays on the button, so keyboard and screen-reader users hear the state change and nothing jumps. Six or fewer rows: no button. Picking another day, time or level, or opening a block, collapses it again (following the clock does not), and going back to an earlier choice does not reopen it. The count is one constant, `LATER_PREVIEW_ROWS` in `RoomList.tsx`.

## Campus closed
Outside campus hours (before 09:30, from 16:25, and all Sunday; `CONFIG`) the screen never lists rooms as free. One card in the empty card's look (clay dash, serif title, muted body, tabular numerals) replaces the free list, the empty card and "Free later". The day and time selects stay, so the student can pick another day or an open time. Only today can be closed: the day select leaves closed days out. The heading stays too, but drops "Free": "Now · HH:MM" while following the clock, "At HH:MM" at a picked time (open hours keep "Free now · HH:MM" and "Free at HH:MM").
- **Title:** "Campus is closed" while following the clock, "Campus closed at HH:MM" at a picked time.
- **Body:** before opening, "Lecture halls open at 09:30." plus an outline "See 09:30" button that selects the opening slot in the time select and moves focus to it. After close, "Lecture halls closed at 16:25. Back at 09:30." (or "Back Monday at 09:30." when tomorrow is closed). On Sunday, "Closed on Sundays. Back Monday at 09:30." After close and on a closed day there is nothing left to plan today, so an outline button offers the next open day ("See tomorrow", or "See Mon 28 Dec"): it selects that day at 09:30 and moves focus to the time select.

## Campus tabs
The home page (block picker) serves two campuses: the main campus (A, B, D and DD1–DD2 blocks) and Adesh campus (E1–E7), a separate site. Two quiet tabs above the block grid show one campus's blocks at a time. Both tabs always show; a campus without blocks shows one coming soon card (see Coming soon). Campuses and the id rule (ids starting `E` are Adesh, everything else main) live in `CONFIG.campuses`, never in the component. Assumption: both campuses keep the same hours and period grid.
- **Control:** editorial tabs, not a segmented pill: "Main campus" and "Adesh campus" side by side, 24 px apart, left-aligned over one full-width 1 px hairline. Each is a 44 px-tall text target, body text (16 px), weight 500. No boxes, no fill, no tint.
- **States:** rest is muted ink (5.63:1 on cream); hover turns the text ink (150 ms). The selected tab is ink with a 2 px clay underline the width of its label, sitting on the hairline. Focus draws the global clay ring (2 px, 2 px offset, small radius) around the tab's label.
- **Motion:** switching shrinks the old underline and grows the new one from the centre (scale-x, 150 ms, `ease-out`), only under `prefers-reduced-motion: no-preference`; with reduced motion the underline swaps instantly. A real slide between the two tabs would need JS measurement or anchor positioning, which this control does not justify.
- **Semantics:** a `radiogroup` named "Campus" holding two native radios (visually hidden inside their labels, one shared `name`), so the pair is one tab stop, arrow keys move the choice and screen readers announce "Main campus, radio button, checked, 1 of 2".
- **Initial campus:** the campus of the current block (stored or `?block=`) when Change block opens the picker, else the main campus. The choice is not remembered on its own: picking a block remembers it.
- **Rows:** the grid groups by an id's leading letters (A, B, D, DD on main; E on Adesh), so DD1 and DD2 get their own "DD" row and never join the D row. The tabs' hairline is the rule above the first row; later rows keep their own top rule.
- **Loading:** the picker skeleton draws the two tabs' bar and the main campus's rows from `CONFIG.blockRows`, so the grid does not shift when the index arrives; a test compares it with the real picker.

## Coming soon
The picker shows every main-campus block (`CONFIG.blockRows`), not only those with a timetable, so students see where Thikana is going. A block becomes a normal tile by itself when the feed lists it.
- **Tile:** same size and hairline, but no card surface and a muted id, so the blocks that work stand out. Named "Block A1, coming soon" for assistive tech.
- **Tap:** no fetch, nothing stored, no `?block=`. The same card as the library: "A1 is coming soon" (the `h2`, which takes focus), "Thikana does not have this block's timetable yet.", and "Back to blocks" under it.
- **Adesh campus:** no tiles and no block names. Its tab holds one card in the same look, "Adesh campus is coming soon", "Thikana does not have its timetables yet.", until the feed has an E block; then its blocks show as normal tiles.
- **Links and stored blocks:** `?block=A1`, or a stored block the feed no longer has, is ignored: the stored block opens, else the picker.

## D6, the library
D6 is the library, so the feed has no file for it, but students still look for it in the D row. The picker keeps a D6 tile there (`CONFIG.library`), in number order, styled like a block that has a timetable, named "Block D6, library" for assistive tech.
- **Tap:** no fetch, nothing stored, no `?block=`. The main area swaps (the usual 240 ms cross-fade) to one card in the empty card's look: the clay dash, the serif title "D6 is the library" (the screen's `h2`, which takes focus), and one muted line, "Lecture halls: 404 Not Found. Quiet: 200 OK. Shh." Below it an outline "Back to blocks" button returns to the picker with the previous block still marked.
- **Motion:** "Shh." is clay, weight 500, and wobbles once (rotate −9° to 7° and settling, 560 ms, swap easing, about its baseline). Nothing else moves. Under `prefers-reduced-motion: reduce` it never gets the animation class.
- **Deep links:** `?block=D6`, or a D6 stored by an older version, open the same card with no block request.

## Sample-data notice
While the feed is the made-up sample timetable (`CONFIG.sampleData`, true until the real feed ships), the app says so, calmly, and the page carries `noindex`.
- **Block screen:** one more banner in the freshness stack, first in the stack and above the time heading: the info icon in clay, title "Sample timetable", one muted line "Not the real Chandigarh University schedule yet: check the door." The same `Alert` look and `role="status"` as the stale and exam banners. The block skeleton draws it too, so nothing shifts when the file arrives.
- **Picker:** one 14 px muted line under the intro, "Sample timetable for now: check the door." The picker skeleton gets a matching 12 px bar.
- **Off switch:** `CONFIG.sampleData = false` removes both, with the `noindex` meta and the "sample" wording in `index.html` and `public/llms.txt` (a test fails while the meta and the flag disagree).

## Install invite
One calm invite to put Thikana on the home screen (it opens like an app and works offline). It is never a banner, a modal or a toast, and it never comes back after the student answers it.
- **When:** only on the block screen, so a student sees it once they have opened a block (a tap or a remembered block), never on the picker. Never when Thikana already runs installed (`display-mode: standalone` or iOS's `navigator.standalone`). Never again after "Not now" or after answering the browser's own prompt: one localStorage key, `thikana:install-dismissed`. `inviteKind` in `src/lib/install.ts` is the one place that decides.
- **Where:** the last thing on the block screen, 32 px under the freshness footer, inside the column, so nothing above it shifts when it arrives and the corner group's fade never covers it at the end of the scroll.
- **Look:** a white `--card` tile with the hairline border and 10 px radius, 20 px padding. On the left the home-screen icon itself (`/pwa-64x64.png`, 40 px, 10 px radius, hairline), so the student sees what they would get; beside it "Install Thikana" in serif display-sm and "Opens like an app, works offline." in small muted text.
- **Chromium and Android** (the browser handed over its `beforeinstallprompt`, which `src/main.tsx` stores at startup and keeps from showing the browser's own infobar): a clay "Install" button that opens the browser's install dialog, then a quiet ghost "Not now" in muted text. Either answer ends the invite.
- **iOS and iPadOS Safari** (no install event): no Install button. One small line instead, "Tap **Share** [share glyph in clay], then **Add to Home Screen**.", then "Not now". Other iOS browsers and in-app web views show nothing.
- **Elsewhere** (desktop Firefox, Safari on a Mac, any browser without the event): nothing.
- **Accessibility:** a `section` named by its title, no live region and no focus on arrival, so it is met in reading order. Real buttons, 44 px tall. When the focused invite goes away, focus moves to the block heading (without scrolling).
- **Motion:** it arrives with the row enter (opacity plus 6 px rise, 320 ms, enter easing), only under `prefers-reduced-motion: no-preference`; otherwise it simply appears.
- **Budget:** only the event catcher and the slot sit in the entry chunk; the card and its rules are their own chunk, fetched after the page has loaded (like Motion's features).

## Day select
A native `<select>`, first of the three, lets a student see which halls will be empty later in the week. Its accessible name is "Day".
- **Options:** "Today", "Tomorrow", then "Mon 28 Dec" (no leading zero): the next 7 days counting today, without closed days. No past days and no calendar. "Tomorrow" is only ever the next calendar day, so on Saturday the second option is Monday's date. Dates are campus dates (IST), whatever the phone's zone (`openDaysFrom` in `src/lib/freeRooms.ts`).
- **Later day:** the time select loses "Now" and starts at 09:30; a time already picked is kept, across later days too. The heading names the day: "Free tomorrow at 11:20", "Free on Mon 28 Dec at 11:20". An empty list says "Nothing frees up again that day." The exam-week banner follows the chosen date and then reads "It's exam week that day"; the stale banner and the footer stay about now.
- **Back to Today:** returns to "Now". A chosen date that has passed falls back to today; a chosen "Tomorrow" that becomes today after midnight reads "Today" and keeps the picked time.
- **Look and place:** the time select's closed control exactly. On phones it fills its own row, with Time and Level halving the row under it (12 px gaps). From 640 px all three share one row in equal thirds of the 464 px column (146.7 px each), and a label never wraps.

## Time select
One native `<select>` sets the time (the day and level selects around it are described above and below); there is no separate Now button. The heading above it ("Free now · HH:MM", "Free at HH:MM") already names the time, so the select's accessible name is just "Time".
- **Options:** first "Now" (value `now`; the heading above names the live time; today only), then the lecture period starts in `CONFIG.periodStarts` (09:30, 10:20, 11:10, 12:10, 13:00, 13:55, 14:45, 15:35), labelled `HH:MM`. The slots come from `CONFIG`, never typed out in the component. "Now" follows the clock; a slot fixes the time.
- **Closed control:** the outline-control look: 44 px tall, as wide as its place in the select row, 10 px radius, 1 px `--border`, card surface, body text in ink with tabular figures, a 16 px muted chevron 14 px from the right. Hover and press tint to `muted` with `border-strong` (150 ms). Focus uses the global clay ring.
- **Popup** (progressive enhancement, `@supports (appearance: base-select)` in `src/index.css`): a white card on a hairline, 10 px radius, 4 px inner padding, at most 18 rem tall and scrolling inside, one hairline-soft shadow. Rows are 44 px tall with 6 px radius and tabular figures; hover and keyboard focus tint them `primary-soft`, the focus ring sits inset. The checked row is clay, weight 500, with the checkmark in clay at the row's right end.
- **Without support** (Safari, Firefox, and phones today): the native picker stays. The phone wheel is the right control there; only the closed control is styled.

## Level select
A third native `<select>` sits beside the time select, 12 px to its right, so a student can narrow the room list to one floor. Its accessible name is "Level".
- **Options:** first "All levels" (value `all`), then the floors present in the block file, lowest first, named the way the rows name them ("Ground level", "Level 1" … "Level 6"). The floors come from the file, never typed out.
- **Look:** the time select's closed control exactly (same class, chevron and popup). On phones the two are equal halves of the row (161.5 px at 375 px); they may shrink on narrower screens rather than wrap.
- **Effect:** the free list, the Free longest card, Free later, the empty card and its "Next room frees at" time all count only that floor's rooms (the engine runs on the block file narrowed to the floor, in one place). The "N lecture halls" line under the block name stays the block's total. The heading above keeps naming only the time.
- **Reset:** a new block starts at "All levels". The level survives day and time changes.
- **Loading:** the block skeleton draws all three selects' boxes in the same row and layout.

## Corner group: Suggestions and the maker avatar
One `MakerCorner` group, after `<main>` on every screen (picker, loading, block, error): the Suggestions pill and the avatar side by side, 12 px apart, at the bottom right **of the content column**.
- **Anchoring:** a `fixed inset-x-0` layer, 16 px plus `env(safe-area-inset-bottom)` from the bottom, that ignores the pointer. Its inner box is the column itself (`mx-auto max-w-column`, the same 20/24 px gutters) with the items pushed right, so at 1280 px the group sits at the column's right edge, never at the far viewport edge. Only the two links take the pointer.
- **Suggestions:** a quiet pill: 44 px tall, fully rounded, 16 px side padding, 1 px `--border`, card surface, small muted text (5.93:1 on card), weight 500. Hover turns the text ink and the border `border-strong` (150 ms). It opens `CONFIG.suggestionsUrl` in a new tab, and its accessible name adds "(opens GitHub in a new tab)" as visually hidden text.
- **Avatar:** the maker's GitHub picture, `/avatar.png` (96 px source, 2×), in a 56 px portrait frame: a 2 px clay ring, a 2 px card-white gap, then the 48 px round photo. Picture only (no name). Hover deepens the ring to `primary-hover` (150 ms, instant under reduced motion). The `<img>` has `width`/`height` 48, `decoding="async"` and empty `alt`, and the link carries `aria-label="Made by yamantaka-singh on GitHub"`, so nothing shifts and the name is read once.
- **Focus:** both links use the global clay ring.
- **Fade:** behind the group, one full-width fixed layer, 96 px plus `env(safe-area-inset-bottom)` tall, fades from transparent to the page background (`--background`), so rows dissolve under the pill and avatar instead of clashing with their times. Pure CSS, `aria-hidden`, `pointer-events: none`, painted before the group (the group stays on top). It does not move.
- **Never covers content at rest:** the page column's bottom padding is 96 px plus `env(safe-area-inset-bottom)`, the fade's height (16 offset + 56 avatar + 24 px of fade above them), so at the end of the scroll the last row, the freshness line, "Retry" and "See 09:30" sit fully above the fade at 375 × 812. Any new bottom content goes inside the column, above that padding.

## Component states
- **Rest:** card surface, hairline border, ink label.
- **Hover** (pointer devices only): muted surface, `border-strong`.
- **Pressed:** scale 0.97 plus muted surface, for tap feedback.
- **Focus-visible:** a 2 px clay ring with a 2 px offset on the page ground, on every control. It is never removed.
- **Selected** (current block): clay border and clay id, plus `aria-current`.
- **Disabled:** 50 % opacity, no pointer events. Inactive controls are exempt from contrast rules.
- **Loading:** a skeleton with the same geometry as the loaded screen. No spinners, no layout shift.
- **Empty:** one calm serif line plus one muted sentence, for example "No timetable yet".
- **Error:** the same layout plus a Retry button. The message is "Can't reach Thikana. Check your connection." It never shows raw errors and never leaves a white screen.
- **Touch targets:** at least 44 × 44 px. Buttons are 44 px tall and block tiles are 56 px.

## Reference cues (described, nothing copied)
1. **A printed railway timetable:** ledger-aligned tabular figures, hairline rules, and information density without decoration.
2. **A university-press book on uncoated cream stock:** serif display, ink-black text, and a single terracotta rubric used the way a scribe used red ink, only where the eye must land.
3. **Campus wayfinding signage:** big, confident block letters grouped by zone (A / B / D / DD / E), readable from a step away.
