# Thikana

Free lecture halls by block, no login. Sample timetable for now: not the real Chandigarh University schedule yet. A React PWA served by [Void](https://void.cloud) on Cloudflare Workers.
See `docs/DESIGN.md` and `docs/decisions/`.

## Setup

Requires Node.js `^24.22.0 || >=26.12.0` (Void's requirement) and npm.

```sh
npm install          # also runs `void prepare` (.void/) and `npm run gen:fixtures` (sample feed)
```

The sample feed in `fixtures/` (27 blocks × 105 rooms, about 15 MB: A1–A3, B1–B5, C1–C3, D1–D5, D7, D8,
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
| `npm run sync:kv` | The nightly import: needs `SITE_URL`; writes the git-ignored `kv-bulk.json` (see Data sync) |

No git hooks: run `npm run lint && npm run typecheck && npm test` before each commit.

## Data sync

The timetable is imported nightly at 02:00 IST by a GitHub Actions job
(`.github/workflows/sync.yml`), not by the Worker: on Workers Free a Worker run gets 10 ms of CPU,
too little for the import. The job runs `npm run sync:kv` (import, validate, compare with what the
live site serves, write `kv-bulk.json`), then one `curl` to the Cloudflare KV bulk API writes it to KV. The Worker
only serves `/api/*` from KV. If any check fails, nothing is written, the old data stays, and
GitHub emails the failure (scheduled runs: to whoever last changed the workflow's schedule).

The repository owner must create a GitHub Environment named `production` (Settings → Environments), limit its deployment branches to `main`, and add two environment secrets to it:

| Secret | Value |
|---|---|
| `CLOUDFLARE_API_TOKEN` | A Cloudflare API token with only **Account → Workers KV Storage → Edit**, for this account only |
| `CLOUDFLARE_ACCOUNT_ID` | The Cloudflare account id |

Scheduled runs happen only from the default branch (`main`), and GitHub pauses them after 60 days
without repository activity. Run it by hand (the workflow must be on `main` first):
`gh workflow run sync.yml --ref <branch>`, or Actions → Nightly sync → Run workflow. To check the
import locally without writing KV: `SITE_URL=https://thikana.yamantakasingh.workers.dev npm run sync:kv`.
