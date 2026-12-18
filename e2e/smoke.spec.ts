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

test("pages and API answer with the security headers from public/_headers and the route", async ({
  request,
}) => {
  const page = await request.get("/");
  expect(page.headers()["content-security-policy"]).toContain("default-src 'self'");
  expect(page.headers()["x-content-type-options"]).toBe("nosniff");
  expect(page.headers()["x-frame-options"]).toBe("DENY");

  const api = await request.get("/api/blocks");
  expect(api.headers()["x-content-type-options"]).toBe("nosniff");
  expect(api.headers()["cross-origin-resource-policy"]).toBe("same-origin");
  expect(api.headers()["referrer-policy"]).toBe("strict-origin-when-cross-origin");
  expect(api.headers()["content-security-policy"]).toContain("frame-ancestors 'none'");
});

test("home page renders Thikana", async ({ page }) => {
  await page.goto("/");

  await expect(page.getByRole("heading", { level: 1, name: "Thikana" })).toBeVisible();
});

test("crawler files and page metadata are served", async ({ page, request }) => {
  const robots = await request.get("/robots.txt");
  expect(robots.status()).toBe(200);
  expect(robots.headers()["content-type"]).toMatch(/^text\/plain/);
  expect(await robots.text()).toContain("User-agent");

  const llms = await request.get("/llms.txt");
  expect(llms.status()).toBe(200);
  expect(await llms.text()).toMatch(/^# Thikana/);

  await page.goto("/");
  await expect(page.locator('meta[name="description"]')).toHaveAttribute("content", /.+/);
  const jsonLd = await page.locator('script[type="application/ld+json"]').textContent();
  expect(() => JSON.parse(jsonLd ?? "")).not.toThrow();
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

test("the Worker has no cron trigger: /__void/scheduled is refused", async ({ request }) => {
  // KV is loaded by hand (README, "Loading a new timetable"); the build has no cron, so Void generates no
  // scheduled route. The path falls to Void's credential-gated internal route instead.
  const res = await request.post("/__void/scheduled", {
    data: { cron: "30 20 * * *", scheduledTime: Date.now() },
  });

  expect([401, 403, 404]).toContain(res.status());
});
