/** Prints the Vigía case: `npm run demo:vigia`. Invented data, fixed clock; nothing is read or written. */
import { applyOption, assess, protectedIntact, type Assessment } from "../apps/web/src/vigia.ts";
import { CASE, reportSlip, vigiaCase } from "../apps/web/src/vigia-case.ts";

const { plan, ids } = vigiaCase("es");
const name = (id: string) => plan.input.resources.find((r) => r.id === id)?.name ?? plan.input.tasks.find((t) => t.id === id)?.name ?? id;
const h = (m: number) => `${m / 60} h`;
const show = (title: string, a: Assessment) => {
  console.log(`\n${title}`);
  if (a.status === "done" || a.status === "needs_update") { console.log(`  ${a.status}`); return; }
  console.log(`  estado: ${a.status} · prometido ${a.promised} · por hacer ${h(a.needMinutes)} · libre ${h(a.freeMinutes)} · brecha ${h(a.gapMinutes)}`);
  console.log(`  fin según los enlaces: ${a.linkedFinish} · primera fecha viable sin cambios: ${a.firstViable}`);
  for (const o of a.options) {
    console.log(o.kind === "reassign"
      ? `  opción: pasar «${name(o.taskId)}» (${h(o.minutes)}) de ${name(o.fromId)} a ${name(o.toId)} · comprobada hasta ${o.decideBy} · estimada hasta ${o.decideByOnPlan} · termina ${o.finish}`
      : `  opción: aceptar ${o.finish} (no cumple la fecha prometida)`);
  }
  if (a.status === "at_risk" && !a.canKeepPromise) console.log("  ninguna opción cumple la fecha con las reglas");
};

const a = plan.commitments!.find((c) => c.id === ids.commitmentA)!;
show(`Martes 09:00, antes del aviso · ${a.name}`, assess(plan, a, CASE.now));
const slipped = reportSlip(plan, ids);
const risk = assess(slipped, a, CASE.now);
show("Martes 09:00, Ana informa que a los pagos les quedan 10 h y no 4", risk);
if (risk.status === "at_risk" && risk.options[0]) {
  const applied = applyOption(slipped, ids.commitmentA, risk.options[0]);
  show("Con la primera opción aplicada sobre una copia", assess(applied, a, CASE.now));
  console.log(`  compromiso protegido intacto: ${protectedIntact(slipped, applied, CASE.now, ids.commitmentA)}`);
}
