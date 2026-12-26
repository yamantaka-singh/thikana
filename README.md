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

Run from the repo root, with the PDF and the feed outside the repo (here `~/timetables/`):

```sh
# 1. PDF → raw feed. Prints one line per page (room, kind, busy count) and per-block totals;
#    exits 1 on a title, header or grid it cannot read.
npm run pdf:feed -- ~/timetables/timetable.pdf ~/timetables/feed.json

# 2. Validate and build the KV files, comparing with what the live site serves now.
#    Add ALLOW_SHRINK=1 only for a deliberate shrink (fewer blocks, an emptied block, under half
#    the classes), such as the first real load replacing the 27 sample blocks; it is logged loudly
#    and validation still runs in full.
FEED_FILE=~/timetables/feed.json SITE_URL=https://thikana.yamantakasingh.workers.dev npm run sync:kv

# 3. Write the new data, then remove the blocks the new feed no longer has (wrangler is not a
#    dependency; `npx wrangler@4 login` first; bulk delete asks before deleting).
npx wrangler@4 kv bulk put kv-bulk.json --namespace-id 253087bf42b542e0a0f96cccaa86ba6a --remote
npx wrangler@4 kv bulk delete kv-delete.json --namespace-id 253087bf42b542e0a0f96cccaa86ba6a --remote

# 4. Delete the local KV files.
rm kv-bulk.json kv-delete.json
```

`kv-bulk.json` holds every `block:<id>`, then `blocks` and `sync`. `kv-delete.json` lists the
`block:<id>` keys the live index has and the new feed drops (empty when the site was unreachable or
never synced). Both are git-ignored and owner-only.

Room ids are `<block>-<room>` with only letters and digits after the dash (`508-A` in D2 →
`D2-508A`); the floor is the room number's first digit. Titles ending `LAB` or `SS LAB` are labs,
plain titles and `T` are lecture rooms; `Online` pages are skipped. A class spanning two periods
(a merged cell, no vertical line between them) is one busy slot. Period times come from the PDF's
header, which also set `CONFIG.periodStarts` and the 09:30 to 16:25 campus hours.
