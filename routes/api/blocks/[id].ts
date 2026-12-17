import { defineHandler } from "void";
import { BLOCK_ID, type BlockFile } from "../../../shared/types";
import { notFound, ok, read } from "./_http";

// GET /api/blocks/:id → the BlockFile for one block.
// The id is untrusted: it must match BLOCK_ID before it is used to build the
// KV key `block:<id>`, so no input can reach any other key. It is never echoed.
export const GET = defineHandler(async (c) => {
  const id = c.req.param("id");
  if (typeof id !== "string" || !BLOCK_ID.test(id)) return notFound();

  const result = await read<BlockFile>(`block:${id}`);
  if ("failure" in result) return result.failure;
  return result.value === null ? notFound() : ok(result.value);
});
