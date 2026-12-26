# Thikana `v1.0.0`

**Live:** [thikana.yamantakasingh.workers.dev](https://thikana.yamantakasingh.workers.dev/)

Find a free lecture hall in your block at Chandigarh University, now or later today. No login.

An unofficial student React PWA served by [Void](https://void.cloud) on Cloudflare Workers. Lists empty lecture halls longest free stretch first (09:30–16:25, Mon–Sat; closed Sundays), currently covering **D2** (AIT-CSE lecture rooms) with more blocks as timetables arrive. See `docs/DESIGN.md` and `docs/decisions/`.

Report a problem or suggest a change: [open an issue](https://github.com/yamantaka-singh/thikana/issues/new).

## Setup

Requires Node.js `^24.22.0 || >=26.12.0` (Void's requirement) and npm.

```sh
npm install          # also runs `void prepare` (.void/) and `npm run gen:fixtures` (sample feed)
```

The sample feed in `fixtures/` (local development and e2e only; the live site serves the real timetable, see Data) (27 blocks × 105 rooms, about 15 MB: A1–A3, B1–B5, C1–C3, D1–D5, D7, D8,
DD1 and DD2 on the main campus, E1–E7 on Adesh campus; D6 is the library and has no file) is
generated, not committed: only `fixtures/blocks.json` is tracked. `npm install` and `npm ci`
regenerate the block files through the `prepare` script; run `npm run gen:fixtures` yourself after
editing `fixtures/blocks.json` or `scripts/gen-fixtures.mjs`. The output is deterministic (fixed seed).

Local server values go in a git-ignored root `.env`; `env.ts` lists the keys. Void reads only `.env`
and refuses to build if `.env.example`, `.env.local` or `.dev.vars` exist.

## Commands

| Command | What it does |
|---|---|
| `npm run dev` | Dev server |
| `npm run build` | Regenerate the sample feed, then the production build → `dist/client` (browser) and `dist/ssr` (Worker) |
| `npm run preview` | Serve the production build locally in workerd |
| `npm run serve:e2e` | Build, serve on 127.0.0.1:4173, seed local KV from the sample feed through the importer |
| `npm run lint` / `typecheck` / `test` | Biome, `tsc --noEmit`, Vitest |
| `npm run e2e` | Playwright (starts `serve:e2e`) |
| `npm run size` | Entry JS budget (100 KB gzipped) |
| `npm run gen:fixtures` | Regenerate the git-ignored sample feed in `fixtures/` |
| `npm run pdf:feed -- <pdf> <out.json>` | Convert the university's aSc timetable PDF to a raw feed (Python 3, stdlib only; needs poppler) |
| `npm run timetable -- <folder or PDFs>` | Put new timetables on the live site; asks first (see Loading a new timetable) |
| `npm run sync:kv` | Import a feed: needs `FEED_FILE` and `SITE_URL`; writes the git-ignored `kv-bulk.json` and `kv-delete.json` (see Loading a new timetable) |
| `npm run test:py` | The converter's Python unit tests (also run by `npm test`) |

No git hooks: run `npm run lint && npm run typecheck && npm test` before each commit.

## Data

The live data is the real timetable, D2 so far (AIT-CSE lecture rooms; D3 and D2 rooms with under 10 classes a week held back because the PDF covers only AIT-CSE classes), converted from the
university's aSc Timetables PDF (one page per room). There is no nightly job: the old one synced the
sample fixtures and would put them back over the real data, so `.github/workflows/sync.yml` is gone.
The Worker only serves `/api/*` from KV; KV is written by hand with wrangler.

**The PDF stays out of the repo.** It names faculty, staff ids and sections. Keep it, and the
converted feed, outside this folder (`*.pdf` and `feed*.json` are git-ignored as a backstop). The
converter never emits names, staff ids, sections or subjects: only rooms, floors, kinds (lecture or
lab) and busy times. Only lecture rooms reach KV.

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

It reads each block's PDFs, compares the result with the live site, shows what it found and asks
before publishing. Nothing is live until you answer `y`.

- **A PDF that covers two blocks goes in both folders.** Only that block's rooms are read from it.
- **To update a block, swap the PDF in its folder** and run the same command on the whole folder.
  The site shows exactly the blocks in it, and a missing block is removed (it says so first).
- **Delete the old PDF when a new one arrives.** Two versions of one timetable are refused: they put
  different classes in the same rooms at the same times.
- A room is busy when any PDF uses it. Labs are dropped. Halls with under 10 classes a week are
  held back and listed (`MIN_CLASSES` in `scripts/pdf-to-feed.py`).
- It stops when blocks disappear or classes fall by more than half. If that is right (say, a new
  semester), run it again with `ALLOW_SHRINK=1` in front.
- First time only: `brew install poppler` and `npx wrangler@4 login`.

The script is `scripts/load-timetable.sh`: `npm run pdf:feed` (PDFs to feed), `npm run sync:kv`
(validate and build the upload), then `wrangler kv bulk put` and `bulk delete`.

Room ids are `<block>-<room>` with only letters and digits after the dash (`508-A` in D2 →
`D2-508A`); the floor is the room number's first digit. Titles ending `LAB` or `SS LAB` are labs,
plain titles and `T` are lecture rooms; `Online` pages are skipped. A class spanning two periods
(a merged cell, no vertical line between them) is one busy slot. Period times come from the PDF's
header, which also set `CONFIG.periodStarts` and the 09:30 to 16:25 campus hours.
