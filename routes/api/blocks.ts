import { defineHandler } from "void";
import type { BlockIndex } from "../../shared/types";
import { notSynced, ok, read } from "./blocks/_http";

// GET /api/blocks → the BlockIndex the nightly sync writes to KV (scripts/sync-kv.mjs,
// run by .github/workflows/sync.yml).
// 503 until the first successful sync; 500 if KV is unreachable.
export const GET = defineHandler(async () => {
  const result = await read<BlockIndex>("blocks");
  if ("failure" in result) return result.failure;
  return result.value === null ? notSynced() : ok(result.value);
});
