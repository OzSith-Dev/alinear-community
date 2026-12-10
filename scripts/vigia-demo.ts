/** Prints the Vigía case: `npm run demo:vigia`. Invented data, fixed clock; nothing is read or written. */
import { approve, assess, protectedIntact, type Assessment, type Option } from "../apps/web/src/vigia.ts";
import { CASE, reportSlip, vigiaCase } from "../apps/web/src/vigia-case.ts";

const { plan, ids } = vigiaCase("es");
const name = (id: string) => plan.input.resources.find((r) => r.id === id)?.name ?? plan.input.tasks.find((t) => t.id === id)?.name ?? id;
const h = (m: number) => `${m / 60} h`;
const window = (o: Extract<Option, { kind: "reassign" | "share" }>): string => {
  const w = o.window;
  if (!w) return `estimada hasta ${o.decideByOnPlan}`;
  const end = w.failsAt ? `ya no sirve en la siguiente hora revisada, ${w.failsAt} (${w.closedBy})` : w.atLeast ? `sirve al menos hasta entonces (${w.blocks} bloques)` : "sirve hasta la última hora antes de la fecha";
  return `comprobada hasta ${w.verifiedUntil} · ${end} · estimación si el trabajo avanza: ${o.decideByOnPlan}`;
};
const show = (title: string, a: Assessment) => {
  console.log(`\n${title}`);
  if (a.status === "done") { console.log("  terminado"); return; }
  if (a.status === "needs_update") { console.log(`  necesita actualización: ${a.missing.map((m) => `${name(m.taskId)} (${m.kind})`).join(", ")}`); return; }
  console.log(`  estado: ${a.status} · por hacer ${h(a.needMinutes)} · libre ${h(a.freeMinutes)} · brecha ${h(a.gapMinutes)}`);
  console.log(`  prometida ${a.promised} · según dependencias ${a.linkedFinish} · pronóstico factible sin cambios ${a.firstViable}`);
  for (const o of a.options) {
    console.log(o.kind === "reassign"
      ? `  opción: pasar «${name(o.taskId)}» (${h(o.minutes)}) de ${name(o.fromId)} a ${name(o.toId)} · termina ${o.finish}\n    ${window(o)}`
      : o.kind === "share"
      ? `  opción: sumar a ${name(o.toId)} con ${h(o.minutes)} de ${name(o.fromId)} (${o.parts.map((x) => `${name(x.taskId)} ${h(x.minutes)}`).join(", ")}) · termina ${o.finish}${o.keepsPromise ? `\n    ${window(o)}` : " · no cumple la fecha"}`
      : o.kind === "replan"
      ? `  opción: replanificar el trabajo de ${name(o.resourceId)} · termina ${o.finish}${o.keepsPromise ? "" : " · no cumple la fecha"}`
      : `  opción: aceptar ${o.finish} (no cumple la fecha prometida)`);
  }
  if (a.status === "at_risk" && !a.canKeepPromise) console.log("  ninguna opción cumple la fecha con las reglas");
};

const a = plan.commitments!.find((c) => c.id === ids.commitmentA)!;
show(`Martes 09:00, antes del aviso · ${a.name}`, assess(plan, a, CASE.now));
const slipped = reportSlip(plan, ids);
const risk = assess(slipped, a, CASE.now);
show("Martes 09:00, Ana informa que a los pagos les quedan 10 h y no 4", risk);
for (const at of ["2027-01-12T10:00", "2027-01-12T15:00"]) show(`Mismo plan, sin registrar nada, reloj en ${at}`, assess(slipped, a, at));
if (risk.status === "at_risk" && risk.options[0]) {
  const first = risk.options[0];
  for (const at of [CASE.now, "2027-01-12T09:01"]) {
    const copy = structuredClone(slipped);
    console.log(`\nAprobar la primera opción a las ${at.slice(11)}: ${approve(copy, ids.commitmentA, first, at)}${at === CASE.now ? ` · compromiso protegido intacto: ${protectedIntact(slipped, copy, CASE.now, ids.commitmentA)}` : ""}`);
    if (at === CASE.now) show("Con la opción aprobada", assess(copy, a, CASE.now));
  }
}
