import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

// The env checks in scripts/sync-kv.mjs run before it loads the importer or touches
// any file, so these runs write nothing. syncToFile itself is tested in importer-io.test.ts.
const SCRIPT = fileURLToPath(new URL("../scripts/sync-kv.mjs", import.meta.url));

function runSync(env: Record<string, string>) {
  return spawnSync(process.execPath, [SCRIPT], {
    encoding: "utf8",
    env: { PATH: process.env.PATH ?? "", ...env },
    timeout: 30_000,
  });
}

describe("npm run sync:kv settings", () => {
  const site = { SITE_URL: "https://thikana.example.test" };

  it("requires FEED_FILE, so the sample fixtures can never be synced over real data", () => {
    const run = runSync(site);

    expect(run.status).toBe(1);
    expect(run.stderr).toBe(
      "sync:kv failed: FEED_FILE is not set (the feed from scripts/pdf-to-feed.py)\n",
    );
  });

  it("accepts only ALLOW_SHRINK=1", () => {
    const run = runSync({ ...site, FEED_FILE: "feed.json", ALLOW_SHRINK: "yes" });

    expect(run.status).toBe(1);
    expect(run.stderr).toBe("sync:kv failed: ALLOW_SHRINK must be 1 or unset\n");
  });

  it("requires SITE_URL", () => {
    const run = runSync({ FEED_FILE: "feed.json" });

    expect(run.status).toBe(1);
    expect(run.stderr).toBe("sync:kv failed: SITE_URL is not set\n");
  });
});
