import { defineHandler } from "void";
import type { BlockIndex } from "../../shared/types";
import { notSynced, ok, read } from "./blocks/_http";

// GET /api/blocks → the BlockIndex written by crons/sync.ts.
// 503 until the first successful sync; 500 if KV is unreachable.
export const GET = defineHandler(async () => {
  const result = await read<BlockIndex>("blocks");
  if ("failure" in result) return result.failure;
  return result.value === null ? notSynced() : ok(result.value);
});
