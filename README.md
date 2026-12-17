# Thikana

Free lecture halls by block, no login. Sample timetable for now: not the real Chandigarh University schedule yet. A React PWA served by [Void](https://void.cloud) on Cloudflare Workers.
See `docs/PRD.md`, `docs/DESIGN.md` and `docs/decisions/`.

## Setup

Requires Node.js `^24.22.0 || >=26.12.0` (Void's requirement) and npm.

```sh
npm install          # also runs `void prepare` (.void/) and `npm run gen:fixtures` (sample feed)
```

The sample feed in `fixtures/` (24 blocks × 105 rooms, about 14 MB: A1–A3, B1–B5, D1–D5, D7, D8,
DD1 and DD2 on the main campus, E1–E7 on Adesh campus; D6 is the library and has no file) is
generated, not committed: only `fixtures/blocks.json` is tracked. `npm install` and `npm ci`
regenerate the block files through the `prepare` script; run `npm run gen:fixtures` yourself after
editing `fixtures/blocks.json` or `scripts/gen-fixtures.mjs`. The output is deterministic (fixed seed).

Local server values go in a git-ignored root `.env`; `env.ts` lists the keys. Void reads only `.env`
and refuses to build if `.env.example`, `.env.local` or `.dev.vars` exist.

## Commands

| Command | What it does |
|---|---|
| `npm run dev` | Dev server (prints the local cron trigger command) |
| `npm run build` | Regenerate the sample feed, then the production build → `dist/client` (browser) and `dist/ssr` (Worker) |
| `npm run preview` | Serve the production build locally in workerd |
| `npm run serve:e2e` | Build, serve on 127.0.0.1:4173, run the cron once to seed KV |
| `npm run lint` / `typecheck` / `test` | Biome, `tsc --noEmit`, Vitest |
| `npm run e2e` | Playwright (starts `serve:e2e`) |
| `npm run size` | Entry JS budget (100 KB gzipped) |
| `npm run gen:fixtures` | Regenerate the git-ignored sample feed in `fixtures/` |

No git hooks: run `npm run lint && npm run typecheck && npm test` before each commit.
