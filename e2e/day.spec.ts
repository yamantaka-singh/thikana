import { expect, test } from "@playwright/test";
import { freeRooms, toMinutes } from "../src/lib/freeRooms";
import { D2, FREE, freeMoment } from "./timetable";

test("picking tomorrow lists the halls that are free then", async ({ page }) => {
  await page.clock.install({ time: freeMoment(1) });
  await page.goto("/?block=D2");

  await page.getByRole("combobox", { name: "Day" }).selectOption({ label: "Tomorrow" });
  await page.getByRole("combobox", { name: "Time" }).selectOption(FREE.slot);

  await expect(page.getByRole("heading", { name: `Free tomorrow at ${FREE.slot}` })).toBeVisible();
  const expected = freeRooms(D2, FREE.day, toMinutes(FREE.slot)).map((room) => room.id);
  const rows = page.getByRole("list", { name: "Free rooms" }).locator('[data-slot="room-id"]');
  await expect(rows).toHaveText(expected);
});

test("a dated day fits on one line in the narrow desktop box", async ({ page }) => {
  await page.clock.install({ time: new Date("2026-12-17T06:22:00Z") });
  await page.goto("/?block=D2");
  const day = page.getByRole("combobox", { name: "Day" });

  await day.selectOption({ label: "Wed 23 Dec" });

  const spill = await day.evaluate((el) => [
    el.scrollWidth - el.clientWidth,
    el.scrollHeight - el.clientHeight,
  ]);
  expect(spill).toEqual([0, 0]);
});
