import { expect, test, type Page } from "@playwright/test";
import { questionCase } from "../apps/web/src/vigia-question-case.ts";

const KEY = "alinear-community-plan-v1";

test.use({ timezoneId: "America/Santiago", locale: "es-CL" });

async function openVigia(page: Page, plan: unknown): Promise<void> {
  await page.addInitScript(([key, doc]) => { localStorage.setItem("alinear.tour", "1"); if (!localStorage.getItem(key)) localStorage.setItem(key, doc); }, [KEY, JSON.stringify(plan)] as const);
  await page.goto("/");
  const enter = page.getByRole("button", { name: "Probar ahora, sin cuenta" }).first();
  if (await enter.isVisible().catch(() => false)) await enter.click();
  await page.locator(".top .tabs button", { hasText: "Vigía" }).click();
  await expect(page.locator(".app")).toHaveAttribute("data-vigia", "ready", { timeout: 15_000 });
}
const saved = (page: Page) => page.evaluate((key) => localStorage.getItem(key), KEY);

test("the question that changes the plan: the promised date stays conditional before, while either answer is tried and after undoing; only the scenario shows its hypothetical result", async ({ page }) => {
  const { plan } = questionCase("es");
  await openVigia(page, plan);
  const before = await saved(page);

  const card = page.locator(".vg-card").first();
  const q = card.locator(".vg-question");
  /** The notice of the header, as the lead reads it: it must be on screen whatever is being tried. */
  const conditional = async (): Promise<void> => {
    await expect(card).toHaveAttribute("data-date", "conditional");
    await expect(card.locator(".vg-kicker")).toHaveText("Depende de una respuesta");
    await expect(card.locator("header")).toContainText("vie, 15 ene, 16:00 · condicional hasta tener la respuesta");
    await expect(card.locator("header em")).toBeVisible();
    await expect(card.locator(".vg-kicker")).not.toHaveText("En plazo");
  };

  // Before trying anything.
  await expect(q).toHaveAttribute("data-state", "open");
  await conditional();
  await expect(q).toContainText("¿El cliente aprueba el diseño antes del martes a las 14:00?");

  // Yes: it fits, Friday holds as it is.
  const yes = q.locator('[data-answer="before"]');
  await expect(yes).toContainText("a más tardar el mar, 12 ene, 14:00");
  await expect(yes.locator('[data-part="viable"]')).toHaveText("Fecha viable: vie, 15 ene, 16:00, la prometida.");
  await expect(yes.locator('[data-part="reason"]')).toContainText("26 h por hacer y 26 h libres");
  await expect(yes.locator('[data-part="recommendation"]')).toHaveText("Recomendación: mantener el plan como está.");
  // No: 8 h short, Monday unless Beto takes part of the build.
  const no = q.locator('[data-answer="after"]');
  await expect(no).toContainText("simulado el mié, 13 ene, 14:00");
  await expect(no.locator('[data-part="viable"]')).toContainText("Fecha viable sin cambiar nada: lun, 18 ene, 18:00");
  await expect(no.locator('[data-part="reason"]')).toContainText("faltan 8 h (Ana Rojas): 26 h por hacer y solo 18 h libres");
  await expect(no.locator('[data-part="recommendation"]')).toContainText("Sumar a Beto Díaz: toma 8 h de Ana Rojas");
  await expect(q.locator('[data-part="date"]')).toContainText("Fecha condicional: vie, 15 ene, 16:00 si es sí · vie, 15 ene, 16:00 solo con el cambio propuesto (sin cambiar nada, lun, 18 ene, 18:00) si es no.");

  // Trying "no": only that scenario stays, with its result named as hypothetical. The header does not move.
  await no.getByRole("button", { name: "Probar esta respuesta" }).click();
  await expect(q).toHaveAttribute("data-state", "after");
  await expect(q.locator("[data-answer]")).toHaveCount(1);
  await expect(q.locator('[data-part="date"]')).toHaveAttribute("data-hypothetical", "after");
  await expect(q.locator('[data-part="date"]')).toContainText("Hipotético: con esta respuesta la fecha sería vie, 15 ene, 16:00 solo con el cambio propuesto (sin cambiar nada, lun, 18 ene, 18:00).");
  await expect(q.locator('[data-part="date"]')).toContainText("La fecha prometida sigue condicional hasta tener la respuesta real.");
  await conditional();
  expect(await saved(page)).toBe(before);

  // Undoing it: both scenarios again, the header as it was.
  await q.getByRole("button", { name: "Volver a la pregunta" }).click();
  await expect(q).toHaveAttribute("data-state", "open");
  await expect(q.locator("[data-answer]")).toHaveCount(2);
  await expect(q.locator('[data-part="date"]')).not.toHaveAttribute("data-hypothetical");
  await conditional();
  expect(await saved(page)).toBe(before);

  // Trying "yes": even the answer that keeps Friday does not make the date firm, because nobody has answered yet.
  await q.locator('[data-answer="before"]').getByRole("button", { name: "Probar esta respuesta" }).click();
  await expect(q).toHaveAttribute("data-state", "before");
  await expect(q.locator("[data-answer]")).toHaveCount(1);
  await expect(q.locator('[data-part="date"]')).toHaveAttribute("data-hypothetical", "before");
  await expect(q.locator('[data-part="date"]')).toContainText("Hipotético: con esta respuesta la fecha sería vie, 15 ene, 16:00.");
  await expect(q.locator('[data-part="date"]')).toContainText("La fecha prometida sigue condicional hasta tener la respuesta real.");
  await conditional();
  expect(await saved(page)).toBe(before);

  // Undone again, and after a reload the plan is the one that was saved: nothing of the trials was kept.
  await q.getByRole("button", { name: "Volver a la pregunta" }).click();
  await expect(q.locator("[data-answer]")).toHaveCount(2);
  await conditional();
  expect(await saved(page)).toBe(before);
  await page.reload();
  await page.locator(".top .tabs button", { hasText: "Vigía" }).click();
  await expect(page.locator(".app")).toHaveAttribute("data-vigia", "ready", { timeout: 15_000 });
  await expect(q).toHaveAttribute("data-state", "open");
  await conditional();
  expect(await saved(page)).toBe(before);
});

test("when both answers lead to the same recommendation Vigía does not ask and the date is firm", async ({ page }) => {
  await openVigia(page, questionCase("es", true).plan);
  const start = await saved(page);
  const card = page.locator(".vg-card").first();
  await expect(card).toHaveAttribute("data-date", "firm");
  await expect(card.locator(".vg-kicker")).toHaveText("En plazo");
  await expect(card.locator(".vg-question")).toHaveCount(0);
  await expect(card.getByRole("button", { name: "Probar esta respuesta" })).toHaveCount(0);
  await expect(card.locator('[data-state="same"]')).toContainText("la recomendación es la misma con cualquiera de las dos respuestas");
  await expect(card.locator("header")).toContainText("Prometido: vie, 15 ene, 16:00");
  await expect(card.locator("header")).not.toContainText("condicional");
  await expect(card.locator("header em")).toHaveCount(0);
  await expect(card.locator('[data-part="date"]')).toHaveCount(0);
  expect(await saved(page)).toBe(start);
});

test("the example with a question can be loaded from an empty Vigía", async ({ page }) => {
  const { plan } = questionCase("es");
  await openVigia(page, { ...plan, commitments: [], questions: [] });
  page.once("dialog", (d) => void d.accept());
  await page.getByRole("button", { name: "Ejemplo: la pregunta que cambia el plan" }).click();
  await expect(page.locator(".vg-question")).toHaveAttribute("data-state", "open", { timeout: 10_000 });
});
