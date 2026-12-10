import { expect, test, type Page } from "@playwright/test";
import { addDependency, addPerson, addProfile, addProject, emptyPlan, setProfile, setStart, type Plan } from "../apps/web/src/model.ts";
import { fill } from "../apps/web/src/sample.ts";
import { reportSlip, vigiaCase } from "../apps/web/src/vigia-case.ts";

const KEY = "alinear-community-plan-v1";
const STILL = "aunque el cronograma todavía lo muestra en plazo";

test.use({ timezoneId: "America/Santiago", locale: "es-CL" });

async function openVigia(page: Page, plan: unknown): Promise<void> {
  await page.addInitScript(([key, doc]) => { localStorage.setItem("alinear.tour", "1"); if (!localStorage.getItem(key)) localStorage.setItem(key, doc); }, [KEY, JSON.stringify(plan)] as const);
  await page.goto("/");
  const enter = page.getByRole("button", { name: "Probar ahora, sin cuenta" }).first();
  if (await enter.isVisible().catch(() => false)) await enter.click();
  await page.locator(".top .tabs button", { hasText: "Vigía" }).click();
  await expect(page.locator(".app")).toHaveAttribute("data-vigia", "ready", { timeout: 15_000 });
}

/** Ana: 1 h any time and 7 h only from Thursday 16:00 (Carla's sign-off, 2 working hours later); Friday morning taken. */
function fiveHours(): Plan {
  const plan = emptyPlan("Caso de 5 h", "2027-01-11");
  delete plan.queue;
  const ana = addPerson(plan, "Ana Rojas")!, carla = addPerson(plan, "Carla Soto")!;
  setProfile(plan, ana, addProfile(plan, "Analista Programador")!);
  setProfile(plan, carla, addProfile(plan, "Abogada")!);
  const p = plan.input.projects[0]!.id;
  const id = (n: string) => plan.input.tasks.find((t) => t.name === n)!.id;
  fill(plan, p, [{ name: "Entrega del jueves" }, { name: "Revisión", hours: 1, people: "Ana", child: true }, { name: "Ajustes", hours: 7, people: "Ana", child: true }, { name: "Visto bueno legal", hours: 20, people: "Carla" }]);
  addDependency(plan, id("Visto bueno legal"), id("Ajustes"));
  plan.input.dependencies[0]!.lagMinutes = 120;
  const q = addProject(plan, "Soporte", "2027-01-11")!;
  fill(plan, q, [{ name: "Guardia del viernes", hours: 3, people: "Ana" }]);
  setStart(plan, id("Guardia del viernes"), "2027-01-15T09:00");
  plan.commitments = [{ id: "c1", name: "Entrega del jueves", taskId: id("Entrega del jueves"), promised: "2027-01-14T18:00", protected: false }];
  plan.demoNow = "2027-01-12T09:00";
  return plan;
}

test("the gap says the schedule still shows it on time only while the end by the links is within the date", async ({ page }) => {
  // The rescue: by the links it ends Wednesday 11:00, before Friday 16:00.
  const { plan, ids } = vigiaCase("es");
  await openVigia(page, reportSlip(plan, ids));
  await expect(page.locator(".vg-line.bad").first()).toContainText(`6 h no caben antes del vie, 15 ene, 16:00, ${STILL}`);
});

test("when the links already end after the date the gap does not say it is on time", async ({ page }) => {
  await openVigia(page, fiveHours());
  const line = page.locator(".vg-line.bad").first();
  await expect(line).toContainText("5 h no caben antes del jue, 14 ene, 18:00. Según dependencias ya termina después, el vie, 15 ene, 15:00.");
  await expect(page.locator("main, .app").first()).not.toContainText(STILL);
  await expect(page.getByText("lun, 18 ene, 11:00").first()).toBeVisible();
});
