import { expect, test } from "@playwright/test";
import type { BlockIndex } from "../shared/types";

test("GET /api/blocks serves the seeded index as cacheable JSON", async ({ request }) => {
  const res = await request.get("/api/blocks");

  expect(res.status()).toBe(200);
  expect(res.headers()["content-type"]).toMatch(/^application\/json/);
  expect(res.headers()["cache-control"]).toBe("public, max-age=300, stale-while-revalidate=86400");
  const body = (await res.json()) as BlockIndex;
  expect(body.blocks.map((b) => b.id)).toContain("B3");
});

test("home page renders Thikana", async ({ page }) => {
  await page.goto("/");

  await expect(page.getByRole("heading", { level: 1, name: "Thikana" })).toBeVisible();
});

test("service worker registers and activates", async ({ page, request }) => {
  await page.goto("/");

  const sw = await page.evaluate(async () => {
    const registration = await navigator.serviceWorker.ready;
    return { url: registration.active?.scriptURL ?? null, scope: registration.scope };
  });

  expect(sw.url).not.toBeNull();
  const swUrl = new URL(sw.url ?? "");
  expect(swUrl.pathname).toBe("/sw.js");
  expect(new URL(sw.scope).pathname).toBe("/");

  const script = await request.get(swUrl.pathname);
  expect(script.status()).toBe(200);
  expect(script.headers()["content-type"]).toMatch(/javascript/);
  expect(script.headers()["cache-control"] ?? "").not.toMatch(/immutable/);
});

test("cron trigger rejects a request without credentials", async ({ request }) => {
  const res = await request.post("/__void/scheduled", {
    data: { cron: "30 20 * * *", scheduledTime: Date.now() },
  });

  expect([401, 403, 404]).toContain(res.status());
});
