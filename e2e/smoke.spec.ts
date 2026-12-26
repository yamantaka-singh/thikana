import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import type { BlockIndex } from "../shared/types";

test("the timetable is served as plain JSON files, with the security headers", async ({
  request,
}) => {
  const res = await request.get("/data/blocks.json");
  expect(res.status()).toBe(200);
  expect(res.headers()["content-type"]).toMatch(/^application\/json/);
  const { blocks } = (await res.json()) as BlockIndex;
  expect(blocks.map((b) => b.id)).toContain("D2");

  for (const path of ["/", "/data/D2.json"]) {
    const headers = (await request.get(path)).headers();
    expect(headers["content-security-policy"], path).toContain("default-src 'self'");
    expect(headers["content-security-policy"], path).toContain("frame-ancestors 'none'");
    expect(headers["x-content-type-options"], path).toBe("nosniff");
    expect(headers["x-frame-options"], path).toBe("DENY");
    expect(headers["referrer-policy"], path).toBe("strict-origin-when-cross-origin");
  }
});

test("apps installed before the move still get the timetable from the old addresses", async ({
  request,
}) => {
  for (const [old, now] of [
    ["/api/blocks", "/data/blocks.json"],
    ["/api/blocks/D2", "/data/D2.json"],
  ] as const) {
    const res = await request.get(old, { maxRedirects: 0 });
    expect(res.status(), old).toBe(200);
    expect(await res.json(), old).toEqual(await (await request.get(now)).json());
  }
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

test("a missing timetable is a real 404, so phones never keep a page as one; a typo still opens the app", async ({
  page,
  request,
}) => {
  for (const path of ["/data/Z9.json", "/api/blocks/Z9"]) {
    expect((await request.get(path)).status(), path).toBe(404);
  }
  await page.goto("/typo");
  await expect(page.getByRole("heading", { level: 1, name: "Thikana" })).toBeVisible();
});

test("the site has no Worker code, so requests are free and never hit a daily limit", () => {
  const config = readFileSync("wrangler.jsonc", "utf8").replace(/^\s*\/\/.*$/gm, "");

  expect(Object.keys(JSON.parse(config)).sort()).toEqual([
    "assets",
    "compatibility_date",
    "name",
    "workers_dev",
  ]);
  expect(config).not.toContain("run_worker_first");
});
