import { expect, test, type Page } from "@playwright/test";
import { setStart, type Plan } from "../apps/web/src/model.ts";
import { questionCase } from "../apps/web/src/vigia-question-case.ts";

const KEY = "alinear-community-plan-v1";
const TEXT = "¿Aprueba el cliente el diseño antes del martes a las 14:00?";

test.use({ timezoneId: "America/Santiago", locale: "es-CL" });

/** Invented data: a plan as saved before questions existed. A promised Friday, an approval still to come, no question. */
function olderPlan(): Plan {
  const { plan, ids } = questionCase("es");
  delete plan.questions;
  setStart(plan, ids.approval, null);
  return plan;
}

async function openVigia(page: Page, plan: unknown): Promise<void> {
  await page.addInitScript(([key, doc]) => { localStorage.setItem("alinear.tour", "1"); if (!localStorage.getItem(key)) localStorage.setItem(key, doc); }, [KEY, JSON.stringify(plan)] as const);
  await page.goto("/");
  await toVigia(page);
}
async function toVigia(page: Page): Promise<void> {
  const enter = page.getByRole("button", { name: "Probar ahora, sin cuenta" }).first();
  if (await enter.isVisible().catch(() => false)) await enter.click();
  await page.locator(".top .tabs button", { hasText: "Vigía" }).click();
  await expect(page.locator(".app")).toHaveAttribute("data-vigia", "ready", { timeout: 15_000 });
}
const savedPlan = async (page: Page) => JSON.parse((await page.evaluate((key) => localStorage.getItem(key), KEY))!) as Plan;
const questions = async (page: Page) => (await savedPlan(page)).questions ?? [];

test("a question is created from the form, validated, cancelled, saved with the plan, kept after a reload and tried with the date still conditional", async ({ page }) => {
  await openVigia(page, olderPlan());
  const card = page.locator(".vg-card").first();
  const panel = page.locator(".vg-qform");
  const form = panel.locator("form");
  const error = panel.getByRole("alert");
  const save = panel.getByRole("button", { name: "Guardar la pregunta" });
  const task = panel.getByLabel("Tarea o hito que se espera (aún pendiente)");
  const yes = panel.getByLabel("«Sí»: ocurre a más tardar el");
  const no = panel.getByLabel("«No»: el momento con que se simula en ese caso");

  // An older plan: on track, no question, a firm date.
  await expect(card).toHaveAttribute("data-date", "firm");
  await expect(card.locator(".vg-question")).toHaveCount(0);
  expect((await savedPlan(page)).questions).toBeUndefined();

  // Cancel: whatever was typed is dropped and nothing reaches the plan.
  await panel.getByRole("button", { name: "Agregar una pregunta" }).click();
  await expect(panel).toHaveAttribute("data-form", "open");
  await panel.getByLabel("La pregunta, como la harías").fill("Se descarta");
  await yes.fill("2027-01-12T14:00");
  await panel.getByRole("button", { name: "Cancelar" }).click();
  await expect(form).toHaveCount(0);
  expect((await savedPlan(page)).questions).toBeUndefined();
  await expect(card).toHaveAttribute("data-date", "firm");

  // Open again: empty, with the only promised date already chosen.
  await panel.getByRole("button", { name: "Agregar una pregunta" }).click();
  await expect(panel.getByLabel("La pregunta, como la harías")).toHaveValue("");
  await expect(yes).toHaveValue("");
  await expect(panel.getByLabel("Fecha prometida que puede cambiar")).toHaveValue("c1");
  // Only what is still to be done is offered: the milestone and the two tasks, not the section.
  await expect(task.locator("option")).toHaveText(["—", /Aprobación del diseño por el cliente \(hito\)/, /Construcción de pantallas/, /Pruebas de aceptación/]);

  // Validation, one thing at a time, in the order of the form. Nothing is saved meanwhile.
  await save.click();
  await expect(error).toHaveAttribute("data-error", "task");
  await expect(error).toHaveText("Elige la tarea o el hito que el plan espera. Tiene que estar pendiente.");
  await task.selectOption({ label: "  Aprobación del diseño por el cliente (hito)" });
  await expect(error).toHaveCount(0);
  await save.click();
  await expect(error).toHaveAttribute("data-error", "threshold");
  await yes.fill("2027-01-12T14:00");
  await save.click();
  await expect(error).toHaveAttribute("data-error", "otherwise");
  await no.fill("2027-01-12T14:00");
  await save.click();
  await expect(error).toHaveAttribute("data-error", "order");
  await expect(error).toHaveText("El segundo momento tiene que ser posterior al primero.");
  await expect(no).toHaveAttribute("aria-invalid", "true");
  await panel.getByLabel("La pregunta, como la harías").fill("x".repeat(201));
  await save.click();
  await expect(error).toHaveAttribute("data-error", "text");
  expect((await savedPlan(page)).questions).toBeUndefined();
  await expect(card.locator(".vg-question")).toHaveCount(0);

  // Create.
  await panel.getByLabel("La pregunta, como la harías").fill(TEXT);
  await no.fill("2027-01-13T14:00");
  await save.click();
  await expect(form).toHaveCount(0);
  await expect(page.locator(".notice")).toHaveText("Pregunta guardada con el plan.");
  const q = card.locator(".vg-question");
  await expect(q).toHaveAttribute("data-state", "open", { timeout: 10_000 });
  await expect(q).toContainText(TEXT);
  await expect(card).toHaveAttribute("data-date", "conditional");
  await expect(card.locator("header")).toContainText("vie, 15 ene, 16:00 · condicional hasta tener la respuesta");
  // Saved with the plan, as a PlanQuestion, by the normal save.
  await expect.poll(async () => (await questions(page)).length).toBe(1);
  const [stored] = await questions(page);
  expect(stored).toMatchObject({ commitmentId: "c1", threshold: "2027-01-12T14:00", otherwise: "2027-01-13T14:00", text: TEXT });
  expect(Object.keys(stored!).sort()).toEqual(["commitmentId", "id", "otherwise", "taskId", "text", "threshold"]);

  // The same one twice is refused.
  await panel.getByRole("button", { name: "Agregar una pregunta" }).click();
  await task.selectOption({ label: "  Aprobación del diseño por el cliente (hito)" });
  await yes.fill("2027-01-12T14:00");
  await no.fill("2027-01-13T14:00");
  await save.click();
  await expect(error).toHaveAttribute("data-error", "duplicate");
  await panel.getByRole("button", { name: "Cancelar" }).click();
  expect(await questions(page)).toHaveLength(1);

  // After a reload it is still there.
  await page.reload();
  await toVigia(page);
  await expect(q).toHaveAttribute("data-state", "open", { timeout: 10_000 });
  await expect(q).toContainText(TEXT);
  await expect(card).toHaveAttribute("data-date", "conditional");
  const before = JSON.stringify(await savedPlan(page));

  // Trying each answer: the scenario shows its hypothetical result, the promised date stays conditional, the plan is untouched.
  await expect(q.locator('[data-answer="before"] [data-part="recommendation"]')).toHaveText("Recomendación: mantener el plan como está.");
  await expect(q.locator('[data-answer="after"] [data-part="reason"]')).toContainText("faltan 8 h (Ana Rojas)");
  for (const answer of ["after", "before"] as const) {
    await q.locator(`[data-answer="${answer}"]`).getByRole("button", { name: "Probar esta respuesta" }).click();
    await expect(q).toHaveAttribute("data-state", answer);
    await expect(q.locator('[data-part="date"]')).toHaveAttribute("data-hypothetical", answer);
    await expect(q.locator('[data-part="date"]')).toContainText("La fecha prometida sigue condicional hasta tener la respuesta real.");
    await expect(card).toHaveAttribute("data-date", "conditional");
    await expect(card.locator("header")).toContainText("condicional hasta tener la respuesta");
    await q.getByRole("button", { name: "Volver a la pregunta" }).click();
    await expect(q).toHaveAttribute("data-state", "open");
    await expect(card).toHaveAttribute("data-date", "conditional");
  }
  expect(JSON.stringify(await savedPlan(page))).toBe(before);

  // Removing it is a change of the plan like any other: the date is firm again, and undo brings the question back.
  await q.getByRole("button", { name: "Quitar la pregunta" }).click();
  await expect(card.locator(".vg-question")).toHaveCount(0);
  await expect(card).toHaveAttribute("data-date", "firm");
  await expect.poll(async () => (await savedPlan(page)).questions).toBeUndefined();
  await page.keyboard.press("Control+z");
  await expect(card.locator(".vg-question")).toHaveAttribute("data-state", "open", { timeout: 10_000 });
});

test("the form follows the language, and without a promised date it says what is missing", async ({ page }) => {
  const plan = olderPlan();
  await page.addInitScript(() => localStorage.setItem("alinear-lang", "en"));
  await openVigiaIn(page, plan, "en");
  const panel = page.locator(".vg-qform");
  await expect(panel.locator("h3")).toHaveText("Add a question that changes the plan");
  await panel.getByRole("button", { name: "Add a question" }).click();
  await panel.getByRole("button", { name: "Save the question" }).click();
  await expect(panel.getByRole("alert")).toHaveText("Choose the task or milestone the plan is waiting for. It must be one that is not done yet.");
  // Without a wording the question reads from the task, in the language of whoever looks.
  await panel.getByLabel("Task or milestone awaited (not done yet)").selectOption({ index: 1 });
  await panel.getByLabel("“Yes”: it happens by, at the latest").fill("2027-01-12T14:00");
  await panel.getByLabel("“No”: the moment to simulate it at instead").fill("2027-01-13T14:00");
  await panel.getByRole("button", { name: "Save the question" }).click();
  await expect(page.locator(".vg-question .vg-line").first()).toHaveText("Does “Aprobación del diseño por el cliente” happen before Tue 12 Jan, 14:00?", { timeout: 10_000 });
  // The plan is saved a moment after the change, as always.
  await expect.poll(async () => (await questions(page)).length).toBe(1);
  expect("text" in (await questions(page))[0]!).toBe(false);

  // No promised dates: nothing to ask about.
  await page.locator(".vg-card .icon-btn.danger[title='Remove the commitment']").click();
  await expect(panel).toContainText("Promise a date first");
  await expect(panel.getByRole("button", { name: "Add a question" })).toHaveCount(0);
  await expect.poll(async () => (await savedPlan(page)).questions).toBeUndefined();
});

test("a visitor who can only read sees the question but neither the form nor the button to remove it", async ({ page }) => {
  await openVigia(page, questionCase("es").plan);
  await expect(page.locator(".vg-question")).toBeVisible();
  await expect(page.locator(".vg-qform")).toBeVisible();
  // The shared, read-only view is the same screen under `.readonly`: what can change the plan is not shown there.
  await page.locator(".app").evaluate((el) => el.classList.add("readonly"));
  await expect(page.locator(".vg-question")).toBeVisible();
  await expect(page.locator(".vg-qform")).toBeHidden();
  await expect(page.locator(".vg-question").getByRole("button", { name: "Quitar la pregunta" })).toBeHidden();
  // Trying an answer changes nothing, so it stays.
  await expect(page.locator(".vg-question").getByRole("button", { name: "Probar esta respuesta" }).first()).toBeVisible();
});

async function openVigiaIn(page: Page, plan: unknown, lang: "en" | "es"): Promise<void> {
  await page.addInitScript(([key, doc]) => { localStorage.setItem("alinear.tour", "1"); if (!localStorage.getItem(key)) localStorage.setItem(key, doc); }, [KEY, JSON.stringify(plan)] as const);
  await page.goto("/");
  const enter = page.getByRole("button", { name: lang === "en" ? /no account/i : "Probar ahora, sin cuenta" }).first();
  if (await enter.isVisible().catch(() => false)) await enter.click();
  await page.locator(".top .tabs button", { hasText: "Vigía" }).click();
  await expect(page.locator(".app")).toHaveAttribute("data-vigia", "ready", { timeout: 15_000 });
}
