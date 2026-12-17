import { defineHandler } from "void";
import { kv } from "void/kv";
import type { BlockIndex } from "../../shared/types";

const CACHE_OK = "public, max-age=300, stale-while-revalidate=86400";

// GET /api/blocks → the BlockIndex written by crons/sync.ts.
// 503 until the first successful sync. `void/kv` decodes stored JSON on read,
// so the value is serialised back unchanged.
export const GET = defineHandler(async () => {
  const index = await kv.get<BlockIndex>("blocks");
  if (index === null) {
    return new Response(JSON.stringify({ error: "not synced" }), {
      status: 503,
      headers: { "content-type": "application/json", "cache-control": "no-store" },
    });
  }
  return new Response(JSON.stringify(index), {
    status: 200,
    headers: { "content-type": "application/json", "cache-control": CACHE_OK },
  });
});
