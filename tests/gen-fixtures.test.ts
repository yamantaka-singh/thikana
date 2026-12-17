import { spawnSync } from "node:child_process";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

// The generator resolves ./../fixtures from its own location, so a copy of it in a temp tree
// runs against a temp index and can never touch the real fixtures/ directory.
const SCRIPT = join(process.cwd(), "scripts", "gen-fixtures.mjs");

let root: string;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "thikana-gen-"));
  mkdirSync(join(root, "scripts"));
  mkdirSync(join(root, "fixtures"));
  copyFileSync(SCRIPT, join(root, "scripts", "gen-fixtures.mjs"));
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

function run(index: unknown) {
  writeFileSync(join(root, "fixtures", "blocks.json"), JSON.stringify(index));
  return spawnSync(process.execPath, [join(root, "scripts", "gen-fixtures.mjs")], {
    encoding: "utf8",
  });
}

const listing = (id: unknown) => ({ blocks: [{ id, name: "Block" }] });

describe("scripts/gen-fixtures.mjs index validation", () => {
  it.each([
    ["a parent-directory path", "../escape"],
    ["a slash", "A/1"],
    ["lower case", "b3"],
    ["more than 8 characters", "ABCDEFGHI"],
    ["an empty string", ""],
    ["a number", 5],
  ])("exits non-zero and writes nothing for an id that is %s", (_label, id) => {
    const result = run(listing(id));

    expect(result.status).toBe(1);
    expect(result.stderr).toContain("invalid block id");
    expect(result.stderr).toContain(JSON.stringify(id));
    expect(readdirSync(join(root, "fixtures"))).toEqual(["blocks.json"]);
    expect(existsSync(join(root, "escape.json"))).toBe(false);
  });

  it("rejects an index whose blocks is not an array", () => {
    const result = run({ blocks: "A1" });

    expect(result.status).toBe(1);
    expect(result.stderr).toContain('"blocks" must be an array');
  });

  it("names every bad id and still writes nothing when only one of several is bad", () => {
    const result = run({ blocks: [{ id: "A1" }, { id: "x y" }, { id: "B2" }, { id: "../z" }] });

    expect(result.status).toBe(1);
    expect(result.stderr).toContain('"x y"');
    expect(result.stderr).toContain('"../z"');
    expect(readdirSync(join(root, "fixtures"))).toEqual(["blocks.json"]);
  });

  it("generates one file per valid id and exits 0", () => {
    const result = run({ blocks: [{ id: "A1" }, { id: "DD2" }, { id: "E7" }] });

    expect(result.status).toBe(0);
    expect(readdirSync(join(root, "fixtures")).sort()).toEqual([
      "A1.json",
      "DD2.json",
      "E7.json",
      "blocks.json",
    ]);
  });
});
