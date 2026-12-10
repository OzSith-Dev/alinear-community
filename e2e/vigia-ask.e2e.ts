import { expect, test, type Page } from "@playwright/test";
import { emptyPlan } from "../apps/web/src/model.ts";
import { reportSlip, vigiaCase } from "../apps/web/src/vigia-case.ts";

const KEY = "alinear-community-plan-v1";
/** How long each answer of the worker is held back: long enough to look at the screen while it is being worked out. */
const DELAY = 1500;

test.use({ timezoneId: "America/Santiago", locale: "es-CL" });

test.beforeEach(async ({ page }) => {
  await page.addInitScript((delay) => {
    localStorage.setItem("alinear.tour", "1");
    // Every answer of Vigía's workers arrives `delay` ms late, as on a slow computer with a large plan.
    const Real = window.Worker;
    class Slow extends Real {
      override set onmessage(fn: ((e: MessageEvent) => void) | null) {
        super.onmessage = fn ? (e: MessageEvent) => { setTimeout(() => fn.call(this, e), delay); } : null;
      }
      override get onmessage() { return super.onmessage; }
    }
    window.Worker = Slow;
  }, DELAY);
});

async function openPlan(page: Page, plan: unknown): Promise<void> {
  await page.addInitScript(([key, doc]) => { if (!localStorage.getItem(key)) localStorage.setItem(key, doc); }, [KEY, JSON.stringify(plan)] as const);
  await page.goto("/");
  const enter = page.getByRole("button", { name: "Probar ahora, sin cuenta" }).first();
  if (await enter.isVisible().catch(() => false)) await enter.click();
}
const commitments = async (page: Page) => (JSON.parse((await page.evaluate((key) => localStorage.getItem(key), KEY))!) as { commitments: Array<{ taskId: string; promised: string }> }).commitments;

test("«¿Puedo prometer esta fecha?»: changing the date blocks Prometer until the answer for that date arrives", async ({ page }) => {
  // Tuesday 12 January, 09:00, after Ana's news: the Friday delivery is short, the next Monday fits.
  const { plan, ids } = vigiaCase("es");
  await openPlan(page, reportSlip(plan, ids));
  await page.locator(".top .tabs button", { hasText: "Vigía" }).click();
  await expect(page.locator(".app")).toHaveAttribute("data-vigia", "ready", { timeout: 15_000 });

  const ask = page.locator(".vg-ask");
  const answer = ask.locator(".vg-answer");
  const promise = ask.getByRole("button", { name: "Prometerla y vigilarla" });
  const anyway = ask.getByRole("button", { name: "Prometerla igual y vigilarla" });
  await ask.getByLabel("Qué se entrega").selectOption(ids.delivery);

  // Monday 18: worked out first, then it fits.
  await ask.getByLabel("Fecha").fill("2027-01-18");
  await expect(answer).toHaveAttribute("data-ask", "working");
  await expect(answer).toContainText("Calculando para esta tarea y fecha");
  await expect(promise).toBeDisabled();
  await expect(answer).toHaveAttribute("data-ask", "ready", { timeout: 10_000 });
  await expect(answer).toHaveClass(/on_track/);
  await expect(promise).toBeEnabled();

  // Friday 15: the answer about Monday no longer counts, at once and for as long as the new one takes.
  await ask.getByLabel("Fecha").fill("2027-01-15");
  await expect(answer).toHaveAttribute("data-ask", "working");
  await expect(promise).toBeDisabled();
  await expect(anyway).toHaveCount(0);
  await expect(answer).not.toHaveClass(/on_track/);
  // Still blocked well into the calculation, not only for the first frame.
  await page.waitForTimeout(DELAY * 0.7);
  await expect(answer).toHaveAttribute("data-ask", "working");
  await expect(promise).toBeDisabled();
  await expect(anyway).toHaveCount(0);

  // Then the answer for Friday: 6 h short, and the button says so.
  await expect(answer).toHaveAttribute("data-ask", "ready", { timeout: 10_000 });
  await expect(answer).toHaveClass(/at_risk/);
  await expect(answer).toContainText("faltan 6 h");
  await expect(anyway).toBeEnabled();
  await expect(promise).toHaveCount(0);

  // What is promised is what was answered: that task, Friday at the end of its short day.
  const before = (await commitments(page)).length;
  await anyway.click();
  await expect.poll(async () => (await commitments(page)).length).toBe(before + 1);
  expect((await commitments(page)).at(-1)).toMatchObject({ taskId: ids.delivery, promised: "2027-01-15T16:00" });
});

test("an empty plan offers the example in Vigía at once: nothing to work out, nothing to wait for", async ({ page }) => {
  await openPlan(page, emptyPlan("Plan vacío", "2027-01-11"));
  await page.locator(".top .tabs button", { hasText: "Vigía" }).click();
  await expect(page.locator(".all-good")).toContainText("Aún no hay fechas prometidas", { timeout: 2_000 });
  page.once("dialog", (d) => void d.accept());
  await page.getByRole("button", { name: "Cargar el ejemplo" }).click();
  await expect(page.locator(".vg-card")).toHaveCount(2, { timeout: 10_000 });
});
