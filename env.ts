import { defineEnv, url } from "void/env";

// Server-only values. Set in production with `npx void secret put <NAME>`;
// locally in the git-ignored root `.env` (the only dotenv file Void reads).
export default defineEnv({
  // Discord/Telegram webhook the nightly sync posts to when it fails.
  // Optional: an empty or missing value disables the alert.
  ALERT_WEBHOOK_URL: url().optional(),
});
