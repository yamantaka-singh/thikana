import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

// scripts/pdf-to-feed.py is Python (stdlib only); its unit tests live in
// tests/test_pdf_to_feed.py and run here so `npm test` covers them.
const PY_TESTS = fileURLToPath(new URL("./test_pdf_to_feed.py", import.meta.url));

describe("pdf-to-feed.py", () => {
  it("passes its Python unit tests (synthetic pages only)", () => {
    const run = spawnSync("python3", ["-I", "-B", PY_TESTS], { encoding: "utf8", timeout: 60_000 });

    expect(run.error).toBeUndefined();
    expect(run.stderr).toMatch(/^OK$/m);
    expect(run.status).toBe(0);
  });
});
