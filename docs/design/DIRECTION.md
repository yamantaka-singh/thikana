# Thikana design direction (v1)

**Mood: calm, warm, exact.** A student glances at a phone between classes. The screen reads like a well-set printed timetable on warm paper: one clay accent, ink-black figures, hairline rules, nothing that shouts. `src/index.css` is the only tokens file and implements everything below. **Dark mode is out of scope for v1.** The tokens are named so a `.dark` block can be added later (Q22).

## Type
Source Serif 4 Variable (display: block ids and names, the big time). Inter Variable (all UI). Latin subset only. **Every number and time uses tabular figures** (`tabular-nums`, set on `body`).

**Golden-ratio scale:** every size is 16 px × φ^(n/2) (φ = 1.618). Whole steps give a φ hierarchy, and √φ half-steps keep phone sizes readable because no jump between neighbours is wider than 1.272×. Line-heights sit on a 2 px grid; body uses 26 px, close to 16 × φ.

| Role | Token | Step | Font | Size / line-height | Tracking | Weight |
|---|---|---|---|---|---|---|
| display-xl (block name, the time) | `text-display-xl` | φ² | Serif | 41.89 / 46 px | -0.02em | 500 |
| display-lg (screen heading, error heading, best-room id and time) | `text-display-lg` | φ | Serif | 25.89 / 30 px | -0.015em | 500 |
| display-sm (wordmark, picker ids, room ids, free-until time) | `text-display-sm` | √φ (φ^0.5) | Serif | 20.35 / 24 px | -0.01em | 500 |
| body (UI, inputs; never below 16 px) | `text-base`, unsized text | 1 (φ⁰) | Inter | 16 / 26 px | 0 | 400 |
| small (floor, duration, footer, buttons) | `text-sm` | φ^-0.25 | Inter | 14.19 / 22 px | 0 | 400–500 |
| label (group letters, meta, best-room label in clay caps) | `text-label` | φ^-0.5 | Inter | 12.58 / 16 px | +0.06em | 500, muted |

φ^1.5 (32.93 px) is free for a role that needs it. Use no size outside this table.

Headings use `text-wrap: balance` and copy uses `text-wrap: pretty`. Paragraphs are at most 36ch wide.

## Space, layout, radius, elevation
- **4-pt scale:** 4, 8, 12, 16, 20, 24, 32, 40, 48, 64 px (Tailwind's default 0.25rem step). Screen sections are 32–48 px apart.
- **Layout:** phone first (375 px). Content sits in one centred column, at most 512 px wide, with 20 px gutters (24 px at 640 px and up). At 1280 px the column stays a column and the cream ground does the rest.
- **Radius:** 10 px (`--radius`) for tiles and buttons, 6 px for small chips, 4 px for skeleton bars. Never pill-shaped.
- **Elevation:** hairlines, not shadows. Use a 1 px `--border` rule to separate and `--border-strong` on hover. No drop shadows anywhere. Focus is the only "raised" signal.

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
| destructive | `#8F3B22` | errors (same clay hue, deeper) | 7.08:1 on bg |
| border / border-strong | `#E3DFD3` / `#CFC9BA` | hairlines (decorative; components are identified by their text labels) | 1.26 / 1.57:1 |

Clay text never sits on a background darker than `muted`.

## Motion (spec for T6; T4 only ships colour and press transitions)
- **Durations:** 100 ms press; 150 ms hover and colour; 240 ms screen swap (picker to list, View Transition cross-fade); 320 ms list-row enter and 180 ms exit; 30 ms stagger, capped at 8 rows.
- **Easing:** enter `cubic-bezier(0.22, 1, 0.36, 1)`; exit `cubic-bezier(0.4, 0, 1, 1)`; swap `cubic-bezier(0.65, 0, 0.35, 1)`.
- **What moves:** list rows and the best-room card (opacity plus 6 px rise), screen swaps, the press scale (0.97), and the skeleton's slow 1.6 s opacity pulse.
- **What never moves:** the header, the wordmark, digits (no count-ups or rolling numbers), page layout (no shift between loading and loaded), and the freshness line. Nothing loops except the skeleton pulse.
- **`prefers-reduced-motion: reduce`:** no transforms, no pulse, colour changes are instant.

## Best room

Labelled "Free longest", not "Best": Thikana does not know the student's own timetable (no login), so the card promotes the longest free stretch from the chosen time and claims nothing more.
The first free room (the list is sorted best first) is promoted by type and layout, not decoration.
- **Card:** the list's first `<li>`, a white `--card` tile with the hairline border and 10 px radius, 104 px tall, 20 px side padding, 16 px above the remaining rows. A 2 px clay rule runs down its left edge, inside the card, full height.
- **Inside:** a clay label in label caps, "Free longest" in both modes (the "Free now" / "Free at HH:MM" heading above already names the time; a longer label truncated at 375 px). Under it the room id in serif display-lg and the floor in small muted text. On the right, "free until" in small muted text plus the time in serif display-lg, with the duration under it; rest of day shows the campus close time plus "(rest of day)". This is the same structure as the other rows, one step larger.
- **Rows below** stay as they are, with a hairline above the first one. One free room shows only the card. No "Also free" heading: the card's white surface already separates it.
- **Accessible name:** "Free longest: B3-205, floor 2, free until 14:00" (or "…, free for the rest of the day"). Other rows keep their plain labels.
- **Motion:** none of its own. When the best room changes, the old card leaves and the new one enters like any row.
- **Loading:** the skeleton's first row uses the card's exact class, so loading to loaded never shifts.

## Rooms free later
Free rooms come first. Below them, muted, sit the rooms that are not free at the shown time but free up later today, so a student can plan the next gap. That covers rooms busy now and rooms free for under 15 minutes. A room that is not free again today is not listed: there is nothing to plan with.
- **Section:** a muted `h3` in label caps, "Free later" (now and picked time alike), then its own list ("Rooms free later"). It sits 32 px below the free list, or below the empty card when nothing is free. It is hidden when no room frees up later today.
- **Rows:** the plain rows' geometry, hairlines and motion. The room id is serif display-sm in muted ink, so it never competes with a free room. On the right, "free at" plus the serif time, with "until HH:MM" or "(rest of day)" under it in small muted text.
- **When it frees:** the first class end where the free list would show the room. Back-to-back classes merge and gaps under 15 minutes are skipped, the same rule as the free list. A room is in at most one of the two lists, and in neither when no such gap is left before close.
- **Accessible name:** "B3-204, floor 2, free at 12:50 until 15:00" (or "…, free at 12:50 for the rest of the day").

## Campus closed
Outside campus hours (before 09:30, from 16:30, and all Sunday; `CONFIG`) the screen never lists rooms as free. One card in the empty card's look (clay dash, serif title, muted body, tabular numerals) replaces the free list, the empty card and "Free later". The time input and Now button stay, so the student can pick an open time. The heading stays too, but drops "Free": "Now · HH:MM" while following the clock, "At HH:MM" at a picked time (open hours keep "Free now · HH:MM" and "Free at HH:MM").
- **Title:** "Campus is closed" while following the clock, "Campus closed at HH:MM" at a picked time.
- **Body:** before opening, "Lecture halls open at 09:30." plus an outline "See 09:30" button that picks the opening time. After close, "Lecture halls closed at 16:30. Back at 09:30." (or "Back Monday at 09:30." when tomorrow is closed). On Sunday, "Closed on Sundays. Back Monday at 09:30." No button after close or on Sunday: there is nothing to plan.

## Suggestions link and maker avatar
- **Suggestions:** one quiet text link in a page footer below `<main>`, on every screen (picker, loading, block, error). Small muted ink (`text-sm`, 5.63:1), a hairline rule above, an underline on hover only, the global clay focus ring. It is a 44 px tall target, opens `CONFIG.suggestionsUrl` in a new tab, and its accessible name adds "(opens GitHub in a new tab)" as visually hidden text.
- **Avatar:** the maker's GitHub picture, `/avatar.png`, picture only (no name), in a 44 px circle (`size-11`, the one place a circle is allowed) with a 1 px `--border` ring. It is `position: fixed`, 16 px from the bottom and right edges plus `env(safe-area-inset-*)`, above content. Hover moves the ring to clay (pointer devices, 150 ms, instant under reduced motion). Focus uses the global ring. The `<img>` has `width`/`height`, `decoding="async"` and empty `alt`, and the link carries `aria-label="Made by yamantaka-singh on GitHub"`, so nothing shifts and the name is read once.
- **Never covers content:** the footer's bottom padding is 80 px plus `env(safe-area-inset-bottom)` (16 + 44 + 16 + 4), so the last row, the Suggestions link, "Retry", "See 09:30" and "Now" scroll clear of the avatar at 375 × 812. Any new bottom content goes above the footer, never below it.

## Component states
- **Rest:** card surface, hairline border, ink label.
- **Hover** (pointer devices only): muted surface, `border-strong`.
- **Pressed:** scale 0.97 plus muted surface, for tap feedback.
- **Focus-visible:** a 2 px clay ring with a 2 px cream offset, on every control. It is never removed.
- **Selected** (current block): clay border and clay id, plus `aria-current`.
- **Disabled:** 50 % opacity, no pointer events. Inactive controls are exempt from contrast rules.
- **Loading:** a skeleton with the same geometry as the loaded screen. No spinners, no layout shift.
- **Empty:** one calm serif line plus one muted sentence, for example "No timetable yet".
- **Error:** the same layout plus a Retry button. The message is "Can't reach Thikana. Check your connection." It never shows raw errors and never leaves a white screen.
- **Touch targets:** at least 44 × 44 px. Buttons are 44 px tall and block tiles are 56 px.

## Reference cues (described, nothing copied)
1. **A printed railway timetable:** ledger-aligned tabular figures, hairline rules, and information density without decoration.
2. **A university-press book on uncoated cream stock:** serif display, ink-black text, and a single terracotta rubric used the way a scribe used red ink, only where the eye must land.
3. **Campus wayfinding signage:** big, confident block letters grouped by zone (A / B / D), readable from a step away.
