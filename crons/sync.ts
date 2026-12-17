import { defineScheduled } from "void";
import { kv } from "void/kv";
import type { BlockIndex } from "../shared/types";

// Nightly at 02:00 IST (20:30 UTC).
export const cron = "30 20 * * *";

// Task 0 stub: seeds a minimal index so the API and e2e have data.
// Task 1 replaces this with the fixture importer.
export default defineScheduled(async (controller) => {
  const index: BlockIndex = {
    updatedAt: new Date(controller.scheduledTime).toISOString(),
    blocks: [{ id: "B3", name: "Block B3" }],
  };
  await kv.put("blocks", index);
});
