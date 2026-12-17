import { expect, type Page, test } from "@playwright/test";

// Fixtures: Thu 2026-12-17 11:52 IST, when block B3 has at least 3 free rooms.
const NOW = new Date("2026-12-17T06:22:00Z");
const BLOCK_FILE_PATH = "/api/blocks/B3";

const freeRooms = (page: Page) =>
  page.getByRole("list", { name: "Free rooms" }).getByRole("listitem");

test("a picked block reloads offline from the service worker with the same rows", async ({
  context,
  page,
}) => {
  // The CSP in public/_headers must not block anything the app needs: collect every console
  // error that names it, across load, block pick, a reload and the offline reload.
  const cspErrors: string[] = [];
  page.on("console", (message) => {
    if (message.type() === "error" && /Content Security Policy|Refused to/.test(message.text())) {
      cspErrors.push(message.text());
    }
  });
  await page.clock.install({ time: NOW });
  await page.goto("/");
  await page.getByRole("button", { name: "Block B3" }).click();
  await expect(freeRooms(page).nth(2)).toBeVisible();
  const onlineRows = await freeRooms(page).allTextContents();

  // Wait for the SW to take control, then reload so the block file is fetched through it.
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null);
  await page.reload();
  await expect(freeRooms(page)).toHaveText(onlineRows);
  // StaleWhileRevalidate writes the cache after answering: wait for the stored copy.
  await expect
    .poll(() =>
      page.evaluate(
        async (path) => (await (await caches.open("api")).match(path))?.status ?? null,
        BLOCK_FILE_PATH,
      ),
    )
    .toBe(200);

  await context.setOffline(true);
  const blockResponse = page.waitForResponse((r) => new URL(r.url()).pathname === BLOCK_FILE_PATH);
  await page.reload();

  expect((await blockResponse).fromServiceWorker()).toBe(true);
  await expect(freeRooms(page)).toHaveText(onlineRows);
  await expect(page.getByText(/^per timetable/)).toBeVisible();
  await context.setOffline(false);
  expect(cspErrors).toEqual([]);
});

test("manifest is installable and every icon is a PNG", async ({ page, request }) => {
  await page.goto("/");
  const href = await page.locator('link[rel="manifest"]').getAttribute("href");
  expect(href).not.toBeNull();

  const res = await request.get(new URL(href ?? "", page.url()).pathname);
  expect(res.status()).toBe(200);
  const manifest = await res.json();
  expect(manifest).toMatchObject({
    name: "Thikana",
    short_name: "Thikana",
    description: expect.stringContaining("lecture halls"),
    id: "/",
    categories: ["education", "utilities"],
    start_url: "/",
    display: "standalone",
    theme_color: "#FAF9F5",
    background_color: "#FAF9F5",
  });

  const icons = manifest.icons as { src: string; sizes: string; type: string; purpose?: string }[];
  const summary = icons.map((i) => `${i.sizes} ${i.type} ${i.purpose ?? "any"}`);
  expect(summary).toEqual(
    expect.arrayContaining([
      "192x192 image/png any",
      "512x512 image/png any",
      "512x512 image/png maskable",
    ]),
  );
  for (const icon of icons) {
    const iconRes = await request.get(new URL(icon.src, page.url()).pathname);
    expect(iconRes.status(), icon.src).toBe(200);
    expect(iconRes.headers()["content-type"], icon.src).toBe("image/png");
  }
});

test("no analytics beacon is loaded when the build has no token", async ({ page }) => {
  const beaconRequests: string[] = [];
  page.on("request", (r) => {
    if (r.url().includes("cloudflareinsights.com")) beaconRequests.push(r.url());
  });

  await page.goto("/", { waitUntil: "load" });
  await expect(page.getByRole("heading", { level: 1, name: "Thikana" })).toBeVisible();

  await expect(page.locator('script[src*="cloudflareinsights.com"]')).toHaveCount(0);
  expect(beaconRequests).toEqual([]);
});
