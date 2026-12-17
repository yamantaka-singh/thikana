import { fileURLToPath } from "node:url";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { GET } from "../routes/api/blocks";
import { GET as GET_BLOCK } from "../routes/api/blocks/[id]";
import { seedEntries } from "../shared/importer-io";
import { BLOCK_ID, type BlockFile, type BlockIndex } from "../shared/types";
import { kv, rawKv, resetKv } from "./stubs/kv";

vi.mock("void/kv", () => import("./stubs/kv"));

const CACHE_OK = "public, max-age=300, stale-while-revalidate=86400";
const SECRET = "https://discord.com/api/webhooks/1/SECRETTOKEN";

// defineHandler(fn) returns fn unchanged at runtime, and this route ignores
// its Hono context, so an empty context is enough.
const context = {} as Parameters<typeof GET>[0];

async function getBlocks(): Promise<Response> {
  const res = await GET(context);
  if (!(res instanceof Response)) throw new Error("route must return a Response");
  return res;
}

// `[id].ts` reads only `c.req.param("id")`. Void leaves the param undefined
// when the segment is empty, so `undefined` stands for the empty id.
async function getBlock(id: string | undefined): Promise<Response> {
  const ctx = { req: { param: () => id } } as unknown as Parameters<typeof GET_BLOCK>[0];
  const res = await GET_BLOCK(ctx);
  if (!(res instanceof Response)) throw new Error("route must return a Response");
  return res;
}

function blockFile(block: string): BlockFile {
  return {
    block,
    updatedAt: "2026-12-17T20:30:00.000Z",
    rooms: [{ id: `${block}-101`, floor: 1 }],
    busy: [{ room: `${block}-101`, day: 1, start: "09:00", end: "10:00" }],
  };
}

/** Every key passed to `kv.get` so far. */
function keysRead(spy: { mock: { calls: unknown[][] } }): string[] {
  return spy.mock.calls.map((call) => String(call[0]));
}

function expectKeyIsAllowed(key: string): void {
  if (key === "blocks") return;
  expect(key.startsWith("block:")).toBe(true);
  expect(key.slice("block:".length)).toMatch(BLOCK_ID);
}

function expectNoCookie(res: Response): void {
  expect(res.headers.get("set-cookie")).toBeNull();
  expect(res.headers.get("access-control-allow-origin")).toBeNull();
}

/** Every API response, error or not, carries the same three hardening headers. */
function expectHardened(res: Response): void {
  expect(res.headers.get("x-content-type-options")).toBe("nosniff");
  expect(res.headers.get("cross-origin-resource-policy")).toBe("same-origin");
}

/** The only log line is the fixed text plus the error name: no message, no stack. */
function expectLoggedNameOnly(log: { mock: { calls: unknown[][] } }): void {
  expect(log.mock.calls).toEqual([["kv read failed", "Error"]]);
  for (const arg of log.mock.calls.flat()) {
    expect(String(arg)).not.toContain("SECRETTOKEN");
    expect(String(arg)).not.toContain("boom");
    expect(String(arg)).not.toMatch(/\bat /);
  }
}

const index: BlockIndex = {
  updatedAt: "2026-12-17T20:30:00.000Z",
  blocks: [{ id: "B3", name: "Block B3" }],
};

beforeEach(() => {
  resetKv();
});

describe("GET /api/blocks", () => {
  it("returns 503 with no-store when no sync has ever run", async () => {
    const res = await getBlocks();

    expect(res.status).toBe(503);
    expect(res.headers.get("cache-control")).toBe("no-store");
  });

  it("returns 200 JSON with the public cache header when blocks is set", async () => {
    await kv.put("blocks", index);

    const res = await getBlocks();

    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toMatch(/^application\/json/);
    expect(res.headers.get("cache-control")).toBe(CACHE_OK);
    expect(await res.json()).toEqual(index);
  });
});

const NOT_FOUND = { error: "unknown block" };
const UNAVAILABLE = { error: "unavailable" };

describe("GET /api/blocks/:id", () => {
  it.each(["A1", "B3", "D8"])("returns 200 raw JSON with the cache header for %s", async (id) => {
    await kv.put(`block:${id}`, blockFile(id));
    const get = vi.spyOn(kv, "get");

    const res = await getBlock(id);

    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toMatch(/^application\/json/);
    expect(res.headers.get("cache-control")).toBe(CACHE_OK);
    expectNoCookie(res);
    expect(await res.text()).toBe(rawKv(`block:${id}`));
    expect(keysRead(get)).toEqual([`block:${id}`]);
  });

  it.each(["C1", "D9"])("returns 404 no-store for %s, which has no stored file", async (id) => {
    const get = vi.spyOn(kv, "get");

    const res = await getBlock(id);

    expect(res.status).toBe(404);
    expect(res.headers.get("content-type")).toMatch(/^application\/json/);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expectNoCookie(res);
    expect(await res.json()).toEqual(NOT_FOUND);
    expect(keysRead(get)).toEqual([`block:${id}`]);
  });

  const hostile: [label: string, id: string | undefined][] = [
    ["lowercase", "b3"],
    ["path traversal", "../sync"],
    ["colon suffix", "B3:x"],
    ["bare key name", "sync"],
    ["blocks key", "blocks"],
    ["key prefix", "block:B3"],
    ["200 chars", "A".repeat(200)],
    ["9 chars", "A".repeat(9)],
    ["empty string", ""],
    ["missing param", undefined],
    ["trailing newline", "B3\n"],
    ["leading space", " B3"],
    ["literal %42%33 string (not decoded again)", "%42%33"],
    ["null byte", "B3\0"],
    ["unicode lookalike", "В3"],
    ["prototype key", "__proto__"],
    ["slash", "B3/../sync"],
  ];

  it.each(hostile)("rejects %s with 404 and never reads KV", async (_label, id) => {
    await kv.put("sync", { ok: true });
    await kv.put("blocks", index);
    const get = vi.spyOn(kv, "get");

    const res = await getBlock(id);
    const body = await res.text();

    expect(res.status).toBe(404);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(res.headers.get("content-type")).toMatch(/^application\/json/);
    expectNoCookie(res);
    expect(JSON.parse(body)).toEqual(NOT_FOUND);
    if (id) expect(body).not.toContain(id);
    expect(get).not.toHaveBeenCalled();
  });

  it("only ever reads blocks or block:<valid id>, whatever the input", async () => {
    const get = vi.spyOn(kv, "get");
    const inputs = [
      "A1",
      "C1",
      "D9",
      "b3",
      "../sync",
      "B3:x",
      "sync",
      "blocks",
      "",
      undefined,
      "A".repeat(200),
      "B3\n",
      "block:A1",
      "__proto__",
    ];

    for (const id of inputs) await getBlock(id);

    expect(get.mock.calls.length).toBeGreaterThan(0);
    for (const key of keysRead(get)) expectKeyIsAllowed(key);
  });

  it("returns 404 without echoing the id when the stored file is missing", async () => {
    const res = await getBlock("B3");

    expect(res.status).toBe(404);
    expect(await res.json()).toEqual(NOT_FOUND);
  });

  it("returns a generic 500 no-store when kv.get rejects", async () => {
    const failure = new Error(`boom ${SECRET}`);
    vi.spyOn(kv, "get").mockRejectedValue(failure);
    const log = vi.spyOn(console, "error").mockImplementation(() => {});

    const res = await getBlock("B3");
    const body = await res.text();

    expect(res.status).toBe(500);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(res.headers.get("content-type")).toMatch(/^application\/json/);
    expectNoCookie(res);
    expect(JSON.parse(body)).toEqual(UNAVAILABLE);
    expect(body).not.toContain("SECRETTOKEN");
    expect(body).not.toContain(failure.stack ?? "no-stack");
    expectLoggedNameOnly(log);
  });
});

describe("GET /api/blocks error and cookie rules", () => {
  it("returns a generic 500 no-store when kv.get rejects", async () => {
    const failure = new Error(`boom ${SECRET}`);
    vi.spyOn(kv, "get").mockRejectedValue(failure);
    const log = vi.spyOn(console, "error").mockImplementation(() => {});

    const res = await getBlocks();
    const body = await res.text();

    expect(res.status).toBe(500);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(res.headers.get("content-type")).toMatch(/^application\/json/);
    expectNoCookie(res);
    expect(JSON.parse(body)).toEqual(UNAVAILABLE);
    expect(body).not.toContain("SECRETTOKEN");
    expect(body).not.toContain(failure.stack ?? "no-stack");
    expectLoggedNameOnly(log);
  });

  it("sets no cookie on the 200 or 503 response and reads only the blocks key", async () => {
    const get = vi.spyOn(kv, "get");

    const empty = await getBlocks();
    await kv.put("blocks", index);
    const ok = await getBlocks();

    expect(empty.status).toBe(503);
    expect(ok.status).toBe(200);
    expectNoCookie(empty);
    expectNoCookie(ok);
    expect(keysRead(get)).toEqual(["blocks", "blocks"]);
  });
});

describe("API hardening headers", () => {
  it("sets nosniff, same-origin CORP on 200, 404, 503 and 500", async () => {
    const notSynced = await getBlocks();
    await kv.put("blocks", index);
    await kv.put("block:B3", blockFile("B3"));
    const ok = await getBlocks();
    const okBlock = await getBlock("B3");
    const unknown = await getBlock("Z9");
    const invalid = await getBlock("../sync");
    vi.spyOn(kv, "get").mockRejectedValue(new Error("boom"));
    vi.spyOn(console, "error").mockImplementation(() => {});
    const failed = await getBlock("B3");

    expect([notSynced, ok, okBlock, unknown, invalid, failed].map((r) => r.status)).toEqual([
      503, 200, 200, 404, 404, 500,
    ]);
    for (const res of [notSynced, ok, okBlock, unknown, invalid, failed]) expectHardened(res);
  });
});

describe("read-only routes", () => {
  it("never write or delete KV on any path", async () => {
    await kv.put("block:B3", blockFile("B3"));
    await kv.put("blocks", index);
    const put = vi.spyOn(kv, "put");
    const del = vi.spyOn(kv, "delete");

    await getBlocks();
    await getBlock("B3");
    await getBlock("C1");
    await getBlock("../sync");
    vi.spyOn(kv, "get").mockRejectedValue(new Error("down"));
    vi.spyOn(console, "error").mockImplementation(() => {});
    await getBlocks();
    await getBlock("B3");

    expect(put).not.toHaveBeenCalled();
    expect(del).not.toHaveBeenCalled();
  });
});

describe("importer → route integration", () => {
  it("serves the 27 lecture blocks the importer's bulk entries hold; D6, the library, is a 404", async () => {
    const fixturesDir = fileURLToPath(new URL("../fixtures", import.meta.url));
    const entries = await seedEntries(fixturesDir, new Date("2026-12-17T20:30:00Z"));
    // The stub stores JSON.stringify(value), so this stores exactly each entry's text.
    for (const { key, value } of entries) await kv.put(key, JSON.parse(value));
    for (const { key, value } of entries) expect(rawKv(key)).toBe(value);

    const res = await getBlocks();
    const body = (await res.json()) as BlockIndex;

    expect(res.status).toBe(200);
    expect(body.blocks.map((b) => b.id)).toEqual([
      "A1",
      "A2",
      "A3",
      "B1",
      "B2",
      "B3",
      "B4",
      "B5",
      "C1",
      "C2",
      "C3",
      "D1",
      "D2",
      "D3",
      "D4",
      "D5",
      "D7",
      "D8",
      "DD1",
      "DD2",
      "E1",
      "E2",
      "E3",
      "E4",
      "E5",
      "E6",
      "E7",
    ]);
    expect(body.updatedAt).toBe("2026-12-17T20:30:00.000Z");
    expect((await getBlock("D6")).status).toBe(404);
    const b3 = entries.find((e) => e.key === "block:B3");
    expect(await (await getBlock("B3")).text()).toBe(b3?.value);
  });
});
