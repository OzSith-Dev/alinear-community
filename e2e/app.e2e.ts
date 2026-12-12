import { expect, test, type Page } from "@playwright/test";
import { gainsCase } from "../apps/web/src/vigia-gains-case.ts";

const names = (page: Page) => page.locator(".grid-row:not(.add) .c-name input").evaluateAll((els) => els.map((e) => (e as HTMLInputElement).value));

// The tour opens by itself on a first visit; the other tests start as a visitor who has already seen it.
test.beforeEach(async ({ page }, info) => {
  if (!info.title.startsWith("the tour")) await page.addInitScript(() => localStorage.setItem("alinear.tour", "1"));
});

async function openSample(page: Page) {
  await page.goto("/");
  await expect(page.locator(".landing h1")).toBeVisible();
  await page.getByRole("button", { name: "Try it now, no account" }).first().click();
  await expect(page.locator(".grid-row:not(.add)").first()).toBeVisible();
}

test("the front page explains the app and lets a visitor in without an account", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  await openSample(page);
  expect((await names(page)).length).toBeGreaterThan(5);
  await expect(page.locator(".gbar").first()).toBeVisible();
  // The plan stays in this browser: a reload opens it again instead of the front page.
  await page.reload();
  await expect(page.locator(".grid-row:not(.add)").first()).toBeVisible();
  expect(errors).toEqual([]);
});

test("rows copied from a spreadsheet are pasted as tasks with hours and people", async ({ page }) => {
  await openSample(page);
  const before = await names(page);
  const first = page.locator(".grid-row:not(.add) .c-name input").first();
  await first.focus();
  await first.evaluate((el, text) => {
    const data = new DataTransfer();
    data.setData("text/plain", text);
    el.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
  }, "Pasted one\t8\tZoe\nPasted two\t1.5\n");
  await expect(page.locator(".notice")).toContainText("2 tasks pasted");
  const after = await names(page);
  expect(after.length).toBe(before.length + 2);
  expect(after).toContain("Pasted one");
  const row = page.locator(".grid-row", { has: page.locator('input[value="Pasted one"]') });
  await expect(row.locator(".c-hours input")).toHaveValue("8");
  await expect(row.locator(".c-people .tag")).toContainText("Zoe");
  await expect(row.locator(".c-people .tag-pct")).toHaveValue("100");
  // Half of Zoe's day: the same hours take twice as long. A duration typed then sets the hours.
  const finish = row.locator(".c-date input").last();
  const was = await finish.inputValue();
  await row.locator(".c-people .tag-pct").fill("50");
  await row.locator(".c-people .tag-pct").press("Enter");
  await expect(row.locator(".c-people .tag-pct")).toHaveValue("50");
  await expect(finish).not.toHaveValue(was);
  // Duration is worked out, not typed: 12 hours at half a day are three days.
  await row.locator(".c-hours input").fill("12");
  await row.locator(".c-hours input").press("Enter");
  await expect(row.locator(".c-dur")).toHaveText("3 d");
  await expect(row.locator(".c-dur input")).toHaveCount(0);
  // Hours typed move the duration and the finish at once, without leaving the cell.
  const moved = await finish.inputValue();
  await row.locator(".c-hours input").fill("24");
  await expect(row.locator(".c-dur")).not.toHaveText("3 d");
  await expect(finish).not.toHaveValue(moved);
  await expect(row.locator(".c-hours input")).toBeFocused();
  await row.locator(".c-hours input").fill("12");
  await expect(row.locator(".c-dur")).toHaveText("3 d");
  // A finish before the start is refused.
  await finish.fill("01-01-2020");
  await finish.press("Enter");
  await expect(page.locator(".notice")).toBeVisible();
  await expect(row.locator(".c-hours input")).toHaveValue("12");
});

test("a row is dragged to another place and undo puts it back", async ({ page }) => {
  await openSample(page);
  const before = await names(page);
  const leaves = page.locator(".grid-row.task");
  const a = await leaves.nth(0).locator(".c-name input").inputValue();
  const b = await leaves.nth(1).locator(".c-name input").inputValue();
  await leaves.nth(0).hover();
  const target = await leaves.nth(1).boundingBox();
  await leaves.nth(0).locator(".c-grip").dragTo(leaves.nth(1), { targetPosition: { x: 200, y: target!.height - 4 } });
  const after = await names(page);
  expect(after.indexOf(a)).toBeGreaterThan(after.indexOf(b));
  await page.getByRole("button", { name: "Undo" }).click();
  expect(await names(page)).toEqual(before);
});

test("dragging from the end of a bar to another bar makes the second task wait", async ({ page }) => {
  await openSample(page);
  // Two fresh tasks with hours and a person each, so both have a bar and neither waits for the other yet.
  const first = page.locator(".grid-row:not(.add) .c-name input").first();
  await first.focus();
  await first.evaluate((el) => {
    const data = new DataTransfer();
    data.setData("text/plain", "Link from\t8\tZoe\nLink to\t8\tYan\n");
    el.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
  });
  const rows = page.locator(".grid-row:not(.add)");
  const from = rows.filter({ has: page.locator('input[value="Link from"]') });
  const to = rows.filter({ has: page.locator('input[value="Link to"]') });
  const fromNumber = (await from.locator(".c-num .num").textContent())!.trim();
  await expect(to.locator(".c-after input")).toHaveValue("");
  const fromBar = page.locator('.gbar[title^="Link from"]');
  const toBar = page.locator('.gbar[title^="Link to"]');
  await fromBar.scrollIntoViewIfNeeded();
  await fromBar.hover();
  const dot = await fromBar.locator(".link-dot").boundingBox();
  const box = await toBar.boundingBox();
  await page.mouse.move(dot!.x + dot!.width / 2, dot!.y + dot!.height / 2);
  await page.mouse.down();
  await page.mouse.move(box!.x + box!.width / 2, box!.y + box!.height / 2, { steps: 6 });
  await page.mouse.up();
  await expect(to.locator(".c-after input")).toHaveValue(fromNumber);
});

test("a task waits for the previous one of the same person, and runs in parallel when given to someone else or linked as in Project", async ({ page }) => {
  await openSample(page);
  const first = page.locator(".grid-row:not(.add) .c-name input").first();
  await first.focus();
  await first.evaluate((el) => {
    const data = new DataTransfer();
    data.setData("text/plain", "Queue one\t8\tZoe\nQueue two\t8\tZoe\n");
    el.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
  });
  const rows = page.locator(".grid-row:not(.add)");
  const one = rows.filter({ has: page.locator('input[value="Queue one"]') });
  const two = rows.filter({ has: page.locator('input[value="Queue two"]') });
  const n = (await one.locator(".c-num .num").textContent())!.trim();
  const link = two.locator(".c-after input");
  // Same person: the second waits for the first by itself, and starts later.
  await expect(link).toHaveValue(n);
  await expect(two.locator(".c-after")).toHaveClass(/auto/);
  const startOf = (row: typeof one) => row.locator(".c-date input").first().inputValue();
  expect(await startOf(two)).not.toBe(await startOf(one));
  // Another person takes it: no wait, both start together.
  // The green plus lists the people of the team who are not on the task; a name typed there adds someone new.
  await two.locator(".c-people .tag-x").click();
  await two.locator(".c-people .tag-add").click();
  await expect(page.locator(".pick .pick-item", { hasText: "Zoe" })).toBeVisible();
  await page.locator(".pick .pick-new").fill("Yan");
  await page.locator(".pick .pick-new").press("Enter");
  await expect(two.locator(".c-people .tag")).toContainText("Yan");
  await expect(link).toHaveValue("");
  expect(await startOf(two)).toBe(await startOf(one));
  // Written as in Project: start-to-start with a lag; what is not understood is refused.
  await link.fill(`${n}SS+1d`);
  await link.press("Enter");
  await expect(link).toHaveValue(`${n}SS+1d`);
  // The cell shows what was typed at once; the dates follow when the plan is worked out again.
  await expect.poll(async () => (await startOf(two)) !== (await startOf(one))).toBe(true);
  await link.fill(`${n}XX`);
  await link.press("Enter");
  await expect(page.locator(".notice")).toContainText("as in Project");
});

test("a person's hours are set day by day, with a night shift, and undo puts them back", async ({ page }) => {
  await openSample(page);
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  const add = page.locator("form.form-row").filter({ hasText: "Add shift" });
  await add.getByLabel("Shift").fill("Night");
  await add.getByLabel("From").fill("22:00");
  await add.getByLabel("To").fill("06:00");
  await add.getByRole("button", { name: "Add shift" }).click();
  await expect(page.locator("table.maint tbody tr").first()).toContainText("8 h");
  const card = page.locator(".card").first();
  await expect(card.locator(".sched-sum")).toContainText("38 h a week");
  await card.getByRole("button", { name: "Edit hours" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Friday", { exact: true }).uncheck();
  await expect(dialog.locator("tfoot")).toContainText("32 h");
  await dialog.getByLabel("Monday: Timetable").selectOption({ label: "Night" });
  await expect(dialog.locator("tbody tr").first()).toContainText("22:00–06:00 +1");
  // A Saturday morning, outside the plan's week.
  await dialog.getByLabel("Saturday", { exact: true }).check();
  await expect(dialog.locator("tbody tr").nth(5).locator("select")).toHaveValue("custom");
  await dialog.locator(".modal-foot .btn.primary").click();
  await expect(card.locator(".sched-sum")).toContainText("Sat");
  for (let i = 0; i < 3; i++) await page.getByRole("button", { name: "Undo" }).click();
  await expect(card.locator(".sched-sum")).toContainText("38 h a week");
});

test("the team is made in Settings and given hours a day in the project", async ({ page }) => {
  await openSample(page);
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.getByLabel("New profile").fill("Developer");
  await page.getByRole("button", { name: "Add profile" }).click();
  await page.locator(".card").first().getByLabel("Profile", { exact: true }).selectOption({ label: "Developer" });
  await page.getByRole("button", { name: "Team", exact: true }).click();
  await expect(page.locator(".page h2").first()).toHaveText("Team assignment in the project");
  const row = page.locator("table.assign tbody tr").first();
  await expect(row).toContainText("Developer");
  await row.locator("input").fill("1");
  await row.locator("input").press("Enter");
  await expect(row).toContainText("over what was set aside");
  await expect(page.locator(".profile-sum")).toContainText("Developer");
  await expect(page.locator(".profile-sum")).toContainText("1 h a day set aside");
  await page.getByRole("button", { name: "People and profiles" }).click();
  await expect(page.locator(".card").first()).toBeVisible();
});

test("the app fits a phone without sideways scrolling of the page", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 800 });
  await page.goto("/");
  await expect(page.locator(".landing h1")).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.getByRole("button", { name: "Try it now, no account" }).first().click();
  await expect(page.locator(".grid-row:not(.add)").first()).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.getByRole("button", { name: "Conflicts" }).click();
  await expect(page.locator(".page h2").first()).toBeVisible();
});

test("the team keeps emails and reasons for time off, and progress lists each person's tasks", async ({ page }) => {
  await openSample(page);
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  const card = page.locator(".card").first();
  await expect(card.getByRole("button", { name: "Notify" })).toBeDisabled();
  await card.getByLabel("Email").fill("not an address");
  await card.getByLabel("Email").press("Enter");
  await expect(card.getByRole("alert")).toContainText("email address");
  await card.getByLabel("Email").fill("ana@acme.test");
  await card.getByLabel("Email").press("Enter");
  await expect(card.getByRole("button", { name: "Notify" })).toBeEnabled();
  await card.getByRole("button", { name: "Add time off" }).click();
  await card.getByLabel("Reason").fill("Sick leave");
  await card.locator(".absence-form button[type=submit]").click();
  await expect(card.locator(".absence").last()).toContainText("Sick leave");
  // Without an account there is nowhere to keep messages: the tasks are listed and the screen says why.
  await page.getByRole("button", { name: "Progress" }).click();
  await expect(page.locator(".notice")).toContainText("need an account");
  await expect(page.locator("table.pick tbody tr").first()).toBeVisible();
});

test("the tour opens on a first visit, walks through the sections and does not come back", async ({ page }) => {
  await openSample(page);
  const tour = page.locator(".tour");
  await expect(tour).toContainText("Tasks in hours, not in dates");
  await tour.getByRole("button", { name: "Next" }).click();
  await expect(tour).toContainText("The team's load");
  await expect(page.locator("table.heat")).toBeVisible();
  await tour.getByRole("button", { name: "Next" }).click();
  await expect(page.locator(".conflict").first()).toBeVisible();
  // The screen under the card stays usable.
  await page.getByRole("button", { name: "Suggest fixes" }).first().click();
  await expect(page.locator(".solution").first()).toBeVisible();
  await tour.getByRole("button", { name: "Next" }).click();
  await tour.getByRole("button", { name: "Next" }).click();
  await expect(page.locator(".grid-row:not(.add)").first()).toBeVisible();
  await tour.getByRole("button", { name: "Done" }).click();
  await expect(tour).toHaveCount(0);
  await page.reload();
  await expect(page.locator(".grid-row:not(.add)").first()).toBeVisible();
  await expect(tour).toHaveCount(0);
  await page.getByRole("button", { name: "One-minute tour" }).click();
  await expect(tour).toBeVisible();
});

test("the plan is renamed with the pencil in the top bar and the history tells what changed", async ({ page }) => {
  await openSample(page);
  await page.locator(".top .plan-name").hover();
  await page.locator(".top .plan-name .name-pencil").click();
  const field = page.locator(".top input.plan-name");
  await field.fill("Plan with a new name");
  await field.press("Enter");
  await expect(page.locator(".top .plan-name .name-text")).toHaveText("Plan with a new name");
  await page.locator(".grid-row.task .c-hours input").first().fill("33");
  await page.locator(".grid-row.task .c-hours input").first().press("Enter");
  await page.getByRole("button", { name: "History" }).click();
  await expect(page.locator(".history")).toContainText("Plan renamed");
  await expect(page.locator(".history")).toContainText("Hours");
  await expect(page.locator(".history")).toContainText("33 h");
});

test("the front page opens Vigía's case on the morning of the bad news, with no account", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "See a promised date saved in time" }).click();
  const delivery = page.locator(".vg-card").nth(0);
  await expect(delivery).toContainText("You are still in time");
  await expect(delivery).toContainText("6 h do not fit");
  await expect(delivery.locator(".solution")).toHaveCount(4);
  await expect(page.locator(".vg-card").nth(1)).toContainText("On track");
});

test("Vigía plans a person's work again and suggests who to add to end sooner", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "See a promised date saved in time" }).click();
  const delivery = page.locator(".vg-card").nth(0);
  // Planning again: Ana's tasks in a row, the promised date and the end of the project follow.
  const again = delivery.locator(".solution", { hasText: "Replan Ana Rojas's work" });
  await expect(again).toContainText("2 of their tasks start later");
  await expect(again).toContainText("“Friday delivery” moves from Fri 15 Jan, 16:00 to");
  await again.getByRole("button", { name: "Approve" }).click();
  await expect(delivery).toContainText("On track");
  await expect(delivery).not.toContainText("Promised: Fri 15 Jan, 16:00");
  await expect(page.locator(".vg-card").nth(1)).toContainText("Promised: Thu 14 Jan, 18:00");
  // A free person with the profile of a task: how much sooner the project would end.
  const gain = page.locator(".vg-gains .solution").first();
  await expect(gain).toContainText("Add Beto Díaz to");
  await expect(gain).toContainText("sooner");
  const before = await page.locator(".vg-gains .solution").count();
  await gain.getByRole("button", { name: "Add" }).click();
  await expect(page.locator(".notice")).toContainText("Added");
  await expect(page.locator(".vg-gains .solution")).not.toHaveCount(before);
});

test("Vigía compares adding a person with starting earlier with the same team, and recommends the one that asks for less", async ({ page }) => {
  // The worked case, as a plan kept in this browser: A ends on Friday, B's inventory is protected.
  await page.addInitScript((plan) => { if (!localStorage.getItem("alinear-community-plan-v1")) localStorage.setItem("alinear-community-plan-v1", plan); }, JSON.stringify(gainsCase("en").plan));
  await page.goto("/");
  const enter = page.getByRole("button", { name: "Try it now, no account" }).first();
  if (await enter.isVisible().catch(() => false)) await enter.click();
  await page.locator(".top .tabs button", { hasText: "Lookout" }).click();
  const options = page.locator(".vg-gains .solution");
  await expect(page.locator(".vg-gains .vg-options h4")).toContainText("Customer portal · ends today on Fri 15 Jan, 16:00");
  // The build waits for a date the team chose: it is listed as a flexible wait, which is why it can be brought forward.
  const kept = page.locator(".vg-starts tr", { hasText: "Build" });
  await expect(kept.locator("select")).toHaveValue("flexible");
  // Said to be a must (an access, an approval, a supplier), it is no longer offered; back to flexible, it is again.
  await kept.locator("select").selectOption("must");
  await expect(options).toHaveCount(1);
  await expect(options.first()).toContainText("Add Beto Díaz");
  await kept.locator("select").selectOption("flexible");
  await expect(options).toHaveCount(2);
  const again = options.nth(0), more = options.nth(1);
  await expect(again).toContainText("Same team: start «Build» earlier");
  await expect(again).toContainText("would end on Thu 14 Jan, 16:00 instead of Fri 15 Jan, 16:00");
  await expect(again).toContainText("“Build” (Ana Rojas) starts on Tue 12 Jan, 09:00 instead of Wed 13 Jan, 09:00");
  await expect(again).toContainText("Asks nobody else for hours");
  await expect(again).toContainText("Recommended: same day, with fewer extra hours");
  await expect(again).toContainText("Not moved: Inventory (Tue 12 Jan, 18:00)");
  await expect(more).toContainText("Add Beto Díaz to “Build”");
  await expect(more).toContainText("would end on Thu 14 Jan, 12:00");
  await expect(more).toContainText("Asks Beto Díaz for 11 h");
  await expect(more).not.toContainText("Recommended");
  // Nothing changed so far; applying the recommended one is the lead's own click, and it can be undone.
  await again.getByRole("button", { name: "Bring forward" }).click();
  await expect(page.locator(".notice")).toContainText("Brought forward");
  // Beto is busy on Tuesday, so with the build started then there is nothing left to gain.
  await expect(page.locator(".vg-gains")).toContainText("Today nothing would end a project sooner");
  await expect(page.locator(".vg-card")).toHaveCount(2);
  await expect(page.locator(".vg-card").nth(1)).toContainText("On track");
});

test("Vigía warns while there is still a way out, and approving it leaves the protected commitment alone", async ({ page }) => {
  await openSample(page);
  await page.getByRole("button", { name: "Lookout" }).click();
  page.once("dialog", (d) => void d.accept());
  await page.getByRole("button", { name: "Load the example" }).click();
  const delivery = page.locator(".vg-card").nth(0), migration = page.locator(".vg-card").nth(1);
  // Tuesday morning: everything fits.
  await expect(delivery).toContainText("On track");
  await expect(migration).toContainText("On track");
  // Ana says the payments need 10 h more, not 4.
  await delivery.locator("summary").click();
  const left = delivery.locator(".vg-left input").first();
  await left.fill("10");
  await left.press("Enter");
  await expect(delivery).toContainText("You are still in time");
  await expect(delivery).toContainText("6 h do not fit");
  // The limit shown is the one that was checked, with the cause that closes it; Wednesday 11:00 is named an estimate.
  const limit = delivery.locator(".vg-deadline");
  await expect(limit).toHaveAttribute("data-verified-until", "2027-01-12T09:00");
  await expect(limit).toHaveAttribute("data-fails-at", "2027-01-12T10:00");
  await expect(limit).toContainText("Checked at 09:00: this way out works if you decide now.");
  await expect(limit).toContainText("At the next hour checked, Tue 12 Jan, 10:00, it no longer does");
  await expect(limit).toContainText("The time between the two was not checked.");
  await expect(limit).toContainText("Estimate, not a guarantee");
  await expect(limit).toContainText("Wed 13 Jan, 11:00");
  // Three dates, each named: promised, by the links alone, and the forecast that fits.
  await expect(delivery.locator(".vg-three")).toContainText("Forecast that fits, changing nothingMon 18 Jan, 16:00");
  // A delivery that does not fit gets its ways out, not a gain against an end that cannot be reached.
  await expect(page.locator('.vg-holds [data-hold="at_risk"]')).toContainText("Customer portal");
  await expect(page.locator(".vg-gains .solution")).toHaveCount(0);
  await expect(delivery.locator(".solution")).toHaveCount(4);
  await expect(page.locator(".top .tabs button", { hasText: "Lookout" }).locator(".count")).toHaveText("1");
  // Asking about a date saves nothing.
  await page.locator(".vg-form select").selectOption({ label: "Friday delivery" });
  await page.locator('.vg-form input[type="date"]').fill("2027-01-18");
  await expect(page.locator(".vg-answer")).toContainText("fit before Mon 18 Jan, 18:00");
  await expect(page.locator(".vg-card")).toHaveCount(2);
  // Approve the recommended option: the delivery is back on track and the migration did not move.
  await delivery.getByRole("button", { name: "Approve" }).first().click();
  await expect(delivery).toContainText("On track");
  await expect(delivery).toContainText("Beto Díaz");
  await expect(migration).toContainText("On track");
  await expect(migration).toContainText("Thu 14 Jan, 18:00");
});

test("columns are dragged wider and the line between the sheet and the chart is moved, and both are kept", async ({ page }) => {
  await openSample(page);
  const width = (sel: string) => page.locator(sel).first().evaluate((el) => Math.round(el.getBoundingClientRect().width));
  const pull = async (sel: string, dx: number) => {
    const b = (await page.locator(sel).first().boundingBox())!;
    await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
    await page.mouse.down();
    await page.mouse.move(b.x + b.width / 2 + dx, b.y + b.height / 2, { steps: 4 });
    await page.mouse.up();
  };
  const name = await width(".grid-head .c-name");
  await pull(".grid-head .c-name .col-grip", 90);
  expect(await width(".grid-head .c-name")).toBe(name + 90);
  expect(await width(".grid-row:not(.add) .c-name")).toBe(name + 90);
  // The sheet is wider than its side of the page: it scrolls sideways by itself.
  expect(await page.locator(".grid.wide").evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(true);
  const grid = await width(".grid.wide");
  await pull(".split", -200);
  expect(await width(".grid.wide")).toBe(grid - 200);
  await page.reload();
  await expect(page.locator(".grid-row:not(.add)").first()).toBeVisible();
  expect(await width(".grid-head .c-name")).toBe(name + 90);
  expect(await width(".grid.wide")).toBe(grid - 200);
});

test("the warning mark of a row opens Vigía with the ways out, and applying one clears the conflict", async ({ page }) => {
  await openSample(page);
  const first = page.locator(".grid-row:not(.add) .c-name input").first();
  await first.focus();
  await first.evaluate((el, text) => {
    const data = new DataTransfer();
    data.setData("text/plain", text);
    el.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
  }, "Clash one\t16\tUma\nClash two\t16\tUma\n");
  const rows = page.locator(".grid-row:not(.add)");
  const one = rows.filter({ has: page.locator('input[value="Clash one"]') });
  const two = rows.filter({ has: page.locator('input[value="Clash two"]') });
  const n = (await one.locator(".c-num .num").textContent())!.trim();
  await two.locator(".c-after input").fill(`${n}SS`);
  await two.locator(".c-after input").press("Enter");
  await expect(two.locator(".mark-btn")).toBeVisible();
  await two.locator(".mark-btn").click();
  const dialog = page.locator(".issue-dialog");
  await expect(dialog).toContainText("Uma");
  await expect(dialog.locator(".way").first()).toBeVisible();
  await dialog.locator(".way", { hasText: "waits for" }).first().getByRole("button", { name: "Apply" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(two.locator(".mark-btn")).toHaveCount(0);
  await expect(one.locator(".mark-btn")).toHaveCount(0);
});
