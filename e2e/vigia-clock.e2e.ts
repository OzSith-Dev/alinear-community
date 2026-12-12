import { expect, test, type Page } from "@playwright/test";
import { reportSlip, vigiaCase } from "../apps/web/src/vigia-case.ts";
import { bigPlan } from "../apps/web/src/vigia-scale-case.ts";

const KEY = "alinear-community-plan-v1";

test.use({ timezoneId: "America/Santiago" });
test.beforeEach(async ({ page }) => { await page.addInitScript(() => localStorage.setItem("alinear.tour", "1")); });

/** Opens a plan kept in this browser, as if the visitor had it from before. */
async function openPlan(page: Page, plan: unknown): Promise<void> {
  await page.addInitScript(([key, doc]) => { if (!localStorage.getItem(key)) localStorage.setItem(key, doc); }, [KEY, JSON.stringify(plan)] as const);
  await page.goto("/");
  const enter = page.getByRole("button", { name: "Try it now, no account" }).first();
  if (await enter.isVisible().catch(() => false)) await enter.click();
}
const saved = (page: Page) => page.evaluate((key) => localStorage.getItem(key), KEY);

test("an option seen at 09:00:50 and clicked at 09:01:01, before the screen is redrawn, changes nothing", async ({ page }) => {
  // A real plan, not a demonstration: no clock of its own, so the time is the browser's.
  const { plan, ids } = vigiaCase("en");
  const real = reportSlip(plan, ids);
  delete real.demoNow;
  await page.clock.setFixedTime(new Date("2027-01-12T09:00:50-03:00"));
  await openPlan(page, real);
  await page.locator(".top .tabs button", { hasText: "Lookout" }).click();
  await expect(page.locator(".app")).toHaveAttribute("data-vigia", "ready");
  const delivery = page.locator(".vg-card").nth(0);
  const first = delivery.locator(".solution").first();
  await expect(first).toContainText("Hand “Acceptance tests” (6 h) over from Ana Rojas to Beto Díaz");
  await expect(delivery.locator(".vg-deadline")).toContainText("Checked at 09:00");
  const before = await saved(page);

  // Eleven seconds past the minute. The screen still shows what it worked out at 09:00: nothing redraws it yet.
  await page.clock.setFixedTime(new Date("2027-01-12T09:01:01-03:00"));
  await expect(first).toContainText("Acceptance tests");
  await expect(first.getByRole("button", { name: "Approve" })).toBeEnabled();
  await first.getByRole("button", { name: "Approve" }).click();

  // The click read 09:01, checked the plan as it is, and found the option gone: nothing was applied.
  await expect(page.locator(".notice")).toContainText("no longer holds. Nothing was applied.");
  await page.waitForTimeout(300);
  expect(await saved(page)).toBe(before);
  await expect(page.locator(".top .tabs button", { hasText: "Plan" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Undo" })).toBeDisabled();
});

test("the same click at 09:00:59 applies it: the clock of the click decides, not the one of the screen", async ({ page }) => {
  const { plan, ids } = vigiaCase("en");
  const real = reportSlip(plan, ids);
  delete real.demoNow;
  await page.clock.setFixedTime(new Date("2027-01-12T09:00:50-03:00"));
  await openPlan(page, real);
  await page.locator(".top .tabs button", { hasText: "Lookout" }).click();
  await expect(page.locator(".app")).toHaveAttribute("data-vigia", "ready");
  const first = page.locator(".vg-card").nth(0).locator(".solution").first();
  await page.clock.setFixedTime(new Date("2027-01-12T09:00:59-03:00"));
  await first.getByRole("button", { name: "Approve" }).click();
  await expect(page.locator(".notice")).toContainText("Applied. The plan was checked again before changing it");
  const onTests = async () => (JSON.parse((await saved(page))!) as { input: { assignments: Array<{ taskId: string; resourceId: string }> } }).input.assignments.filter((a) => a.taskId === ids.acceptance).map((a) => a.resourceId);
  await expect.poll(onTests).toEqual([ids.beto]);
});

test("with 180 tasks the screen can be used while Vigía works, and nothing from an older version can be applied", async ({ page }) => {
  // Long tasks of the main thread, recorded from the start.
  await page.addInitScript(() => {
    (window as unknown as { longTasks: number[] }).longTasks = [];
    new PerformanceObserver((l) => { for (const e of l.getEntries()) (window as unknown as { longTasks: number[] }).longTasks.push(e.duration); }).observe({ type: "longtask", buffered: true });
  });
  await openPlan(page, bigPlan());
  await expect(page.locator(".grid-row:not(.add)").first()).toBeVisible();
  await expect(page.locator(".app")).toHaveAttribute("data-vigia", "ready", { timeout: 30_000 });

  // A change that makes Vigía work again.
  await page.locator(".top .tabs button", { hasText: "Lookout" }).click();
  await expect(page.locator(".vg-card").first()).toBeVisible();
  const reset = await page.evaluate(() => { const w = window as unknown as { longTasks: number[] }; w.longTasks = []; return true; });
  expect(reset).toBe(true);
  const card = page.locator(".vg-card").filter({ has: page.locator(".solution") }).first();
  await card.locator("summary").click();
  const left = card.locator(".vg-left input").first();
  await left.fill("30");
  await left.press("Enter");

  // While it works: what is shown is marked as from before the change, and none of it can be applied.
  await expect(page.locator(".app")).toHaveAttribute("data-vigia", "working");
  await expect(page.locator(".vg-working")).toContainText("cannot be applied until it is done");
  const buttons = page.locator(".vg-card .solution button, .vg-gains .solution button");
  const n = await buttons.count();
  for (let i = 0; i < n; i++) await expect(buttons.nth(i)).toBeDisabled();

  // And the rest of the app answers: another tab opens while Vigía is still at it.
  const t0 = Date.now();
  await page.locator(".top .tabs button", { hasText: "Team" }).click();
  await expect(page.locator(".page h2").first()).toBeVisible();
  const opened = Date.now() - t0;
  await expect(page.locator(".app")).toHaveAttribute("data-vigia", "working");
  await page.locator(".top .tabs button", { hasText: "Plan" }).click();
  await expect(page.locator(".grid-row:not(.add)").first()).toBeVisible();

  // When it is done, the answer is for the plan as it is now, and the buttons come back.
  await expect(page.locator(".app")).toHaveAttribute("data-vigia", "ready", { timeout: 30_000 });
  const longest = await page.evaluate(() => Math.max(0, ...(window as unknown as { longTasks: number[] }).longTasks));
  console.log(`SCALE-E2E tab opened in ${opened} ms while Vigía worked; longest main-thread task meanwhile ${Math.round(longest)} ms`);
  expect(opened).toBeLessThan(1500);
  expect(longest).toBeLessThan(1000);
  await page.locator(".top .tabs button", { hasText: "Lookout" }).click();
  await expect(page.locator(".vg-working")).toHaveCount(0);
  await expect(page.locator(".vg-card .solution button").first()).toBeEnabled();
});
