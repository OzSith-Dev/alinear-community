// QA of "the question that changes the plan" with a real backend and a real read-only link, through the ordinary
// screens only: an owner with an account saves a question, shares the plan, and a reader without an account opens the
// link in a browser of its own. Invented data. Nothing is mocked, no request is touched, no read-only mode is forced.
//
// Usage (Node 24, from the repository root, against a TEST environment that is already authorised and reachable):
//   QA_IS_TEST_ENV=yes QA_URL=<address of the web app of the test environment> node scripts/vigia-question-shared-qa.mjs
// Optional: QA_EMAIL and QA_PASSWORD of an existing test account (otherwise a new one with an invented address is
// created by the normal sign-up form). The link, the address and the password are never printed.
// Screenshots go to test-results/ (ignored by git); they show pages, not addresses.
import { chromium } from "@playwright/test";
import { randomBytes } from "node:crypto";
import { mkdirSync } from "node:fs";

const url = (process.env.QA_URL ?? "").replace(/\/+$/, "");
if (!/^https?:\/\//.test(url)) { console.error("Set QA_URL to the web app of the test environment."); process.exit(2); }
// It creates an account and a plan: whoever runs it says, on purpose, that the address is a test environment.
if (process.env.QA_IS_TEST_ENV !== "yes") { console.error("Set QA_IS_TEST_ENV=yes to confirm that QA_URL is a test environment, never production."); process.exit(2); }
const stamp = Date.now().toString(36);
const email = process.env.QA_EMAIL ?? `qa-vigia-${stamp}@example.com`;
const password = process.env.QA_PASSWORD ?? randomBytes(12).toString("base64url");
const fresh = !process.env.QA_EMAIL;
const TEXT = `¿Aprueba el cliente el diseño antes del martes a las 14:00? (QA ${stamp})`;
const PLAN = "Caso Vigía: la pregunta que cambia el plan";

mkdirSync("test-results", { recursive: true });
const out = [];
let failed = false;
const ok = (criterion, pass, evidence = "") => { failed ||= !pass; out.push(`${pass ? "PASS" : "FAIL"} [${criterion}] ${evidence}`); };
const text = async (loc) => (await loc.innerText()).replace(/\s+/g, " ").trim();
const visible = (loc) => loc.first().isVisible().catch(() => false);

async function toVigia(page) {
  await page.locator(".top .tabs button", { hasText: "Vigía" }).click();
  await page.locator('.app[data-vigia="ready"]').waitFor({ timeout: 30_000 });
  await page.locator(".vg-card").first().waitFor({ timeout: 30_000 });
}
/** What the Vigía tab says about the delivery, without the notices that come and go. */
const cardState = async (page) => {
  const card = page.locator(".vg-card").first();
  const q = card.locator(".vg-question");
  return {
    date: await card.getAttribute("data-date"), kicker: await text(card.locator(".vg-kicker")), header: await text(card.locator("header")),
    questions: await card.locator(".vg-question").count(), state: await q.first().getAttribute("data-state").catch(() => null),
    question: await text(q.locator(".vg-line").first()).catch(() => ""), scenarios: await text(q.locator(".vg-options")).catch(() => ""),
  };
};

const ownerBrowser = await chromium.launch();
const readerBrowser = await chromium.launch();   // another browser altogether: no cookie, no storage, no account
let step = "start";
try {
  // ---------------------------------------------------------------- owner: account and invented plan
  const owner = await (await ownerBrowser.newContext({ viewport: { width: 1500, height: 1000 }, locale: "es-CL", timezoneId: "America/Santiago" })).newPage();
  owner.setDefaultTimeout(25_000);
  step = "owner: open the app";
  await owner.goto(url);
  step = "owner: account form";
  const account = owner.locator("form#account");
  await account.waitFor();
  if (fresh) {
    await account.getByRole("button", { name: "Necesito una cuenta" }).click();
    await account.getByLabel("Tu nombre").fill("QA Vigía");
  }
  await account.getByLabel("Correo").fill(email);
  await account.locator('input[type="password"]').fill(password);
  step = fresh ? "owner: create the test account (normal sign-up)" : "owner: sign in";
  await account.getByRole("button", { name: fresh ? "Crear cuenta" : "Iniciar sesión", exact: true }).click();
  step = "owner: list of plans after signing in (if this fails: the environment asks to confirm the e-mail, or refused the account)";
  await owner.getByRole("button", { name: "Nueva planificación", exact: true }).waitFor();
  step = "owner: create an empty plan";
  await owner.getByRole("button", { name: "Nueva planificación", exact: true }).click();
  await owner.locator(".top .tabs").waitFor();
  step = "owner: load the invented example in Vigía";
  await owner.locator(".top .tabs button", { hasText: "Vigía" }).click();
  owner.once("dialog", (d) => void d.accept());
  await owner.getByRole("button", { name: "Ejemplo: la pregunta que cambia el plan" }).click();
  const card = owner.locator(".vg-card").first();
  await card.locator(".vg-question").waitFor({ timeout: 30_000 });

  // ---------------------------------------------------------------- criterion 1: save a question with the form
  step = "owner: remove the question of the example, to add one with the form";
  await card.locator(".vg-question").getByRole("button", { name: "Quitar la pregunta" }).click();
  await card.locator(".vg-question").waitFor({ state: "detached" });
  step = "owner: fill in the form";
  const panel = owner.locator(".vg-qform");
  await panel.getByRole("button", { name: "Agregar una pregunta" }).click();
  await panel.getByLabel("Tarea o hito que se espera (aún pendiente)").selectOption({ label: "  Aprobación del diseño por el cliente (hito)" });
  await panel.getByLabel("La pregunta, como la harías").fill(TEXT);
  await panel.getByLabel("«Sí»: ocurre a más tardar el").fill("2027-01-12T14:00");
  await panel.getByLabel("«No»: el momento con que se simula en ese caso").fill("2027-01-13T14:00");
  step = "owner: save the question";
  await panel.getByRole("button", { name: "Guardar la pregunta" }).click();
  await card.locator('.vg-question[data-state="open"]').waitFor({ timeout: 30_000 });
  step = "owner: wait for the normal save to the backend";
  await owner.locator('.top .save.saved').waitFor({ timeout: 30_000 });
  const saveText = await text(owner.locator(".top .save"));
  const before = await cardState(owner);
  ok("1 question saved with the backend", before.questions === 1 && before.question === TEXT && /^Guardad|^Plan guardado/.test(saveText) && !/navegador/.test(saveText),
    `save status "${saveText}" · question "${before.question}" · header "${before.header}"`);
  await owner.screenshot({ path: "test-results/qa-shared-1-owner.png", fullPage: true });

  // ---------------------------------------------------------------- criterion 2: the real read-only link, clean session
  step = "owner: create the link in Settings (normal flow)";
  await owner.locator(".top .tabs button", { hasText: "Configuración" }).click();
  await owner.getByRole("button", { name: "Crear enlace" }).click();
  const linkBox = owner.getByLabel("Compartir", { exact: true });
  await linkBox.waitFor();
  const link = await linkBox.inputValue();
  const linkOk = link.startsWith(`${new URL(url).origin}/?share=`) && link.length > `${new URL(url).origin}/?share=`.length + 8;
  step = "reader: open the link in another browser, without an account";
  const readerContext = await readerBrowser.newContext({ viewport: { width: 1500, height: 1000 }, locale: "es-CL", timezoneId: "America/Santiago" });
  const cookiesBefore = (await readerContext.cookies()).length;
  const reader = await readerContext.newPage();
  reader.setDefaultTimeout(25_000);
  await reader.goto(link);
  await reader.locator(".app.readonly").waitFor({ timeout: 30_000 });
  const badge = await text(reader.locator(".top .badge").first());
  ok("2 real read-only link opened in a clean session", linkOk && cookiesBefore === 0 && /solo lectura/.test(badge) && !(await visible(reader.locator(".top .avatar"))),
    `link made by "Crear enlace" (not shown) · separate browser, ${cookiesBefore} cookies before opening · banner "${badge}" · no account menu`);

  // ---------------------------------------------------------------- criterion 3: the reader sees it, tries both answers, date stays conditional
  step = "reader: Vigía tab";
  await toVigia(reader);
  const rcard = reader.locator(".vg-card").first();
  const rq = rcard.locator(".vg-question");
  await rq.waitFor({ timeout: 30_000 });
  const seen = await cardState(reader);
  ok("3a reader sees the question, date conditional", seen.question === TEXT && seen.state === "open" && seen.date === "conditional" && /condicional hasta tener la respuesta/.test(seen.header),
    `question "${seen.question}" · kicker "${seen.kicker}" · header "${seen.header}"`);
  for (const [answer, label] of [["before", "sí"], ["after", "no"]]) {
    step = `reader: try the answer "${label}"`;
    await rq.locator(`[data-answer="${answer}"]`).getByRole("button", { name: "Probar esta respuesta" }).click();
    await reader.locator(`.vg-question[data-state="${answer}"]`).waitFor();
    const during = await cardState(reader);
    const hyp = await text(rq.locator('[data-part="date"]'));
    ok(`3b reader simulates "${label}", date still conditional`, during.date === "conditional" && /condicional hasta tener la respuesta/.test(during.header) && /^Hipotético:/.test(hyp) && /sigue condicional/.test(hyp),
      `scenario "${hyp}" · header "${during.header}"`);
    await reader.screenshot({ path: `test-results/qa-shared-3-reader-${answer}.png`, fullPage: true });
    await rq.getByRole("button", { name: "Volver a la pregunta" }).click();
    await reader.locator('.vg-question[data-state="open"]').waitFor();
  }
  const undone = await cardState(reader);
  ok("3c after undoing, the reader is back at the question", undone.state === "open" && undone.date === "conditional", `header "${undone.header}"`);

  // ---------------------------------------------------------------- criterion 4: nothing to create or remove with
  step = "reader: look for controls that change the plan";
  const controls = {
    "form panel": await visible(reader.locator(".vg-qform")),
    "«Agregar una pregunta»": await visible(reader.getByRole("button", { name: "Agregar una pregunta" })),
    "«Guardar la pregunta»": await visible(reader.getByRole("button", { name: "Guardar la pregunta" })),
    "«Quitar la pregunta»": await visible(reader.getByRole("button", { name: "Quitar la pregunta" })),
    "«Quitar el compromiso»": await visible(rcard.locator("header .icon-btn.danger")),
    "«Aprobar»": await visible(reader.getByRole("button", { name: "Aprobar" })),
    "Configuración tab": await visible(reader.locator(".top .tabs button", { hasText: "Configuración" })),
  };
  const shown = Object.entries(controls).filter(([, v]) => v).map(([k]) => k);
  ok("4 no controls to create or remove questions for the reader", shown.length === 0, shown.length ? `VISIBLE: ${shown.join(", ")}` : `none visible of: ${Object.keys(controls).join(", ")}`);
  step = "reader: reload the link";
  await reader.reload();
  await reader.locator(".app.readonly").waitFor({ timeout: 30_000 });
  await toVigia(reader);
  const again = await cardState(reader);
  ok("4b after a reload the reader sees the same, still without controls", again.question === TEXT && again.state === "open" && again.date === "conditional" && !(await visible(reader.locator(".vg-qform"))) && !(await visible(reader.getByRole("button", { name: "Quitar la pregunta" }))),
    `question "${again.question}" · header "${again.header}"`);

  // ---------------------------------------------------------------- criterion 5: the owner's saved plan is intact
  step = "owner: reload and open the plan again from the backend";
  await owner.reload();
  // Back at the list of plans, as after any reload: the plan is opened from there, read from the backend.
  await owner.locator("table.plans").waitFor({ timeout: 30_000 });
  const listed = await owner.locator("table.plans tbody tr").count();
  const named = owner.locator("table.plans tbody tr").filter({ has: owner.locator(`[value="${PLAN}"], :text("${PLAN}")`) });
  const row = (await named.count()) > 0 ? named.first() : owner.locator("table.plans tbody tr").first();
  if ((await named.count()) === 0 && listed !== 1) throw new Error(`the plan "${PLAN}" was not found by name among ${listed} plans`);
  await row.getByRole("button", { name: "Abrir", exact: true }).click();
  await owner.locator(".top .tabs").waitFor();
  await toVigia(owner);
  await owner.locator(".vg-card").first().locator(".vg-question").waitFor({ timeout: 30_000 });
  const after = await cardState(owner);
  const same = JSON.stringify(after) === JSON.stringify(before);
  const ownerCan = (await visible(owner.locator(".vg-qform"))) && (await visible(owner.getByRole("button", { name: "Quitar la pregunta" })));
  ok("5 owner reloads: the plan saved in the backend is intact", same && after.questions === 1 && ownerCan,
    same ? `identical to what was saved: 1 question "${after.question}", ${after.date}, header "${after.header}" · the owner still has the form and the remove button` : `BEFORE ${JSON.stringify(before)} · AFTER ${JSON.stringify(after)}`);
  await owner.screenshot({ path: "test-results/qa-shared-5-owner-after.png", fullPage: true });
} catch (e) {
  ok(`blocked at: ${step}`, false, String(e).split("\n")[0].replace(/[?&]share=[^\s"']+/g, "?share=<hidden>"));
}
await ownerBrowser.close();
await readerBrowser.close();
console.log(`node ${process.version} · test account ${fresh ? "created for this run (invented address)" : "given"} · link and credentials not printed`);
console.log(out.join("\n"));
process.exit(failed ? 1 : 0);
