import { expect, test } from "@playwright/test";

// Dark mode follows the system setting with CSS alone (src/index.css). Fixtures: Thu
// 2026-12-17 11:52 IST, when block B3 has free rooms, so the card, rows and selects render.
const NOW = new Date("2026-12-17T06:22:00Z");
const DARK_BACKGROUND = "rgb(26, 25, 21)"; // --background in the dark block, #1a1915
const DARK_CARD = "rgb(37, 36, 32)"; // --card in the dark block, #252420
const DARK_INK = "rgb(239, 236, 227)"; // --foreground in the dark block, #efece3

test.use({ colorScheme: "dark" });

test("a dark system setting paints the dark tokens with no console error", async ({ page }) => {
  const errors: string[] = [];
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  page.on("pageerror", (error) => errors.push(error.message));
  await page.clock.install({ time: NOW });

  await page.goto("/?block=B3");
  const freeRooms = page.getByRole("list", { name: "Free rooms" }).getByRole("listitem");
  await expect(freeRooms.first()).toBeVisible();

  const body = page.locator("body");
  await expect(body).toHaveCSS("background-color", DARK_BACKGROUND);
  await expect(body).toHaveCSS("color", DARK_INK);
  // The best-room card sits one step above the ground.
  await expect(freeRooms.first()).toHaveCSS("background-color", DARK_CARD);
  // Native controls follow too: the root opts into both schemes.
  await expect(page.locator("html")).toHaveCSS("color-scheme", "light dark");
  expect(errors).toEqual([]);
});
