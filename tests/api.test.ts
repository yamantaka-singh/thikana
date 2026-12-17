import { beforeEach, describe, expect, it, vi } from "vitest";
import scheduled, { cron } from "../crons/sync";
import { GET } from "../routes/api/blocks";
import type { BlockIndex } from "../shared/types";
import { kv, resetKv } from "./stubs/kv";

vi.mock("void/kv", () => import("./stubs/kv"));

const CACHE_OK = "public, max-age=300, stale-while-revalidate=86400";

// defineHandler(fn) returns fn unchanged at runtime, and this route ignores
// its Hono context, so an empty context is enough.
const context = {} as Parameters<typeof GET>[0];

async function getBlocks(): Promise<Response> {
  const res = await GET(context);
  if (!(res instanceof Response)) throw new Error("route must return a Response");
  return res;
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

describe("crons/sync stub", () => {
  it("runs nightly at 02:00 IST", () => {
    expect(cron).toBe("30 20 * * *");
  });

  it("seeds a BlockIndex with B3 that the route then serves", async () => {
    await scheduled(
      { cron, scheduledTime: Date.parse("2026-12-17T20:30:00Z"), noRetry() {} },
      {} as never,
      {} as never,
    );

    const res = await getBlocks();
    const body = (await res.json()) as BlockIndex;

    expect(res.status).toBe(200);
    expect(body.blocks.map((b) => b.id)).toEqual(["B3"]);
    expect(body.updatedAt).toBe("2026-12-17T20:30:00.000Z");
  });
});
