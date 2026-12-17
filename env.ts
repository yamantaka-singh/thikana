import { defineEnv } from "void/env";

// Server-only values. Set in production with `npx void secret put <NAME>`;
// locally in the git-ignored root `.env` (the only dotenv file Void reads).
// None yet: the nightly sync runs in GitHub Actions (.github/workflows/sync.yml), so its
// secrets live there and a failed run is reported by GitHub's own failure email.
// M3's IT_FEED_URL / IT_FEED_TOKEN will be workflow secrets too, not Worker values.
//
// Not here on purpose: VITE_CF_BEACON_TOKEN, the Cloudflare Web Analytics site token.
// It is public (it ships in the client bundle), not a secret, and is read at build
// time by src/analytics.ts via import.meta.env. Set it in the build environment, e.g.
// `VITE_CF_BEACON_TOKEN=<32 hex chars> npm run build`. Unset or malformed: no beacon.
export default defineEnv({});
