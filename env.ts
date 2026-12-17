import { defineEnv, url } from "void/env";

// Server-only values. Set in production with `npx void secret put <NAME>`;
// locally in the git-ignored root `.env` (the only dotenv file Void reads).
//
// Not here on purpose: VITE_CF_BEACON_TOKEN, the Cloudflare Web Analytics site token.
// It is public (it ships in the client bundle), not a secret, and is read at build
// time by src/analytics.ts via import.meta.env. Set it in the build environment, e.g.
// `VITE_CF_BEACON_TOKEN=<32 hex chars> npm run build`. Unset or malformed: no beacon.
export default defineEnv({
  // Discord/Telegram webhook the nightly sync posts to when it fails.
  // Optional: an empty or missing value disables the alert.
  ALERT_WEBHOOK_URL: url().optional(),
});
