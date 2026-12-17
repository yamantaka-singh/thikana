# Thikana

Find a free classroom right now. A React PWA served by [Void](https://void.cloud) on Cloudflare Workers.
See `docs/PRD.md`, `docs/DESIGN.md` and `docs/decisions/`.

## Setup

Requires Node.js `^24.22.0 || >=26.12.0` (Void's requirement) and npm.

```sh
npm install          # also runs `void prepare`, which generates .void/
```

Local server values go in a git-ignored root `.env`; `env.ts` lists the keys. Void reads only `.env`
and refuses to build if `.env.example`, `.env.local` or `.dev.vars` exist.

## Commands

| Command | What it does |
|---|---|
| `npm run dev` | Dev server (prints the local cron trigger command) |
| `npm run build` | Production build → `dist/client` (browser) and `dist/ssr` (Worker) |
| `npm run preview` | Serve the production build locally in workerd |
| `npm run serve:e2e` | Build, serve on 127.0.0.1:4173, run the cron once to seed KV |
| `npm run lint` / `typecheck` / `test` | Biome, `tsc --noEmit`, Vitest |
| `npm run e2e` | Playwright (starts `serve:e2e`) |
| `npm run size` | Entry JS budget (100 KB gzipped) |

No git hooks: run `npm run lint && npm run typecheck && npm test` before each commit.
