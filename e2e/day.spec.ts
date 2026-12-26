import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import type { BlockFile } from "../shared/types";
import { freeRooms, toMinutes } from "../src/lib/freeRooms";

// Fixtures: Thu 2026-12-17 11:52 IST, so "Tomorrow" is Friday (day 5).
const NOW = new Date("2026-12-17T06:22:00Z");
const FRIDAY = 5;
const B3 = JSON.parse(readFileSync("fixtures/B3.json", "utf8")) as BlockFile;

test("picking tomorrow lists the halls that are free then", async ({ page }) => {
  await page.clock.install({ time: NOW });
  await page.goto("/?block=B3");

  await page.getByRole("combobox", { name: "Day" }).selectOption({ label: "Tomorrow" });

  await expect(page.getByRole("heading", { name: "Free tomorrow at 09:30" })).toBeVisible();
  await expect(page.getByRole("combobox", { name: "Time" })).toHaveValue("09:30");
  const expected = freeRooms(B3, FRIDAY, toMinutes("09:30")).map((room) => room.id);
  expect(expected.length).toBeGreaterThan(0);
  const rows = page.getByRole("list", { name: "Free rooms" }).locator('[data-slot="room-id"]');
  await expect(rows).toHaveText(expected);
});

test("a dated day fits on one line in the narrow desktop box", async ({ page }) => {
  await page.clock.install({ time: NOW });
  await page.goto("/?block=B3");
  const day = page.getByRole("combobox", { name: "Day" });

  await day.selectOption({ label: "Wed 23 Dec" });

  const spill = await day.evaluate((el) => [
    el.scrollWidth - el.clientWidth,
    el.scrollHeight - el.clientHeight,
  ]);
  expect(spill).toEqual([0, 0]);
});
