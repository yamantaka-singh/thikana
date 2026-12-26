# Thikana `v1.0.0`

**Live:** [thikana.yamantakasingh.workers.dev](https://thikana.yamantakasingh.workers.dev/)

Find a free lecture hall in your block at Chandigarh University, now or later today. No login.

An unofficial student React PWA: a static site on Cloudflare, no server code. Lists empty lecture halls longest free stretch first (09:30–16:25, Mon–Sat; closed Sundays), currently covering **D2** (AIT-CSE lecture rooms) with more blocks as timetables arrive. See `docs/DESIGN.md` and `docs/decisions/`.

Report a problem or suggest a change: [open an issue](https://github.com/yamantaka-singh/thikana/issues/new).

## Setup

Requires Node.js `^24.22.0 || >=26.12.0` and npm.

```sh
npm install
npm run dev
```

Localhost shows the same timetable as the live site: both read `public/data/`.

## Commands

| Command | What it does |
|---|---|
| `npm run dev` | Dev server |
| `npm run build` | Production build → `dist/` |
| `npm run serve` | Build and serve on 127.0.0.1:4173 the way Cloudflare does (headers, redirects) |
| `npm run deploy` | Build and publish to Cloudflare (needs `npx wrangler login` once) |
| `npm run lint` / `typecheck` / `test` | Biome, `tsc --noEmit`, Vitest |
| `npm run e2e` | Playwright (starts `serve`) |
| `npm run size` | Entry JS budget (100 KB gzipped) |
| `npm run pdf:feed -- <pdf> <out.json>` | Convert the university's aSc timetable PDF to a raw feed (Python 3, stdlib only; needs poppler) |
| `npm run timetable -- <folder or PDFs>` | Put new timetables on the live site; asks first (see Loading a new timetable) |
| `npm run test:py` | The converter's Python unit tests (also run by `npm test`) |

No git hooks: run `npm run lint && npm run typecheck && npm test` before each commit.

## Data

The live data is the real timetable, D2 so far (AIT-CSE lecture rooms; D3 and D2 rooms with under 10 classes a week held back because the PDF covers only AIT-CSE classes), converted from the
university's aSc Timetables PDF (one page per room). It lives in the repo as plain files, `public/data/blocks.json`
and one `public/data/<block>.json` per block, and ships with the site. The app works out free halls on
the phone, so nothing runs on a server: requests are free and have no daily limit. There is no nightly job.

**The PDF stays out of the repo.** It names faculty, staff ids and sections. Keep it, and the
converted feed, outside this folder (`*.pdf` and `feed*.json` are git-ignored as a backstop). The
converter never emits names, staff ids, sections or subjects: only rooms, floors, kinds (lecture or
lab) and busy times. Only lecture rooms reach `public/data/`.

## Loading a new timetable

Keep the current PDFs outside the repo, one folder per block:

```
~/timetables/
  D2/  AIT.pdf  CSE.pdf
  D3/  AIT.pdf
```

Then:

```sh
npm run timetable -- ~/timetables
```

It reads each block's PDFs, compares the result with `public/data/`, shows what it found and asks
before publishing. Nothing is live until you answer `y`. Then commit `public/data/`, so the next deploy
from any copy of the repo has the new timetable.

- **A PDF that covers two blocks goes in both folders.** Only that block's rooms are read from it.
- **To update a block, swap the PDF in its folder** and run the same command on the whole folder.
  The site shows exactly the blocks in it, and a missing block is removed (it says so first).
- **Delete the old PDF when a new one arrives.** Two versions of one timetable are refused: they put
  different classes in the same rooms at the same times.
- A room is busy when any PDF uses it. Labs are dropped. Halls with under 10 classes a week are
  held back and listed (`MIN_CLASSES` in `scripts/pdf-to-feed.py`).
- It stops when blocks disappear or classes fall by more than half. If that is right (say, a new
  semester), run it again with `ALLOW_SHRINK=1` in front.
- First time only: `brew install poppler` and `npx wrangler login`.

The script is `scripts/load-timetable.sh`: `scripts/pdf-to-feed.py` (PDFs to feed),
`scripts/import-feed.mjs` (validate, compare, write the files), then `npm run deploy`.

Room ids are `<block>-<room>` with only letters and digits after the dash (`508-A` in D2 →
`D2-508A`); the floor is the room number's first digit. Titles ending `LAB` or `SS LAB` are labs,
plain titles and `T` are lecture rooms; `Online` pages are skipped. A class spanning two periods
(a merged cell, no vertical line between them) is one busy slot. Period times come from the PDF's
header, which also set `CONFIG.periodStarts` and the 09:30 to 16:25 campus hours.
