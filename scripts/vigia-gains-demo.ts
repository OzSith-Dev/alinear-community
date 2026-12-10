/** Prints the case of the suggestions to deliver sooner: `npm run demo:gains`. Invented data, fixed clock; nothing is read or written. */
import { assessAll, forecast } from "../apps/web/src/vigia.ts";
import { applyGain, gains, overload } from "../apps/web/src/vigia-gains.ts";
import { GAINS_CASE, gainsCase } from "../apps/web/src/vigia-gains-case.ts";

const { plan, ids } = gainsCase("es");
const now = GAINS_CASE.now;
const name = (id: string) => plan.input.resources.find((r) => r.id === id)?.name ?? plan.input.tasks.find((t) => t.id === id)?.name ?? plan.input.projects.find((p) => p.id === id)?.name ?? id;
const h = (m: number) => `${Math.round((m / 60) * 10) / 10} h`;

const fc = forecast(plan, now);
console.log(`Lunes ${now}. Plan vigente:`);
for (const t of plan.input.tasks) console.log(`  ${name(t.projectId)} · ${t.name}: ${fc.result.tasks[t.id]?.start} → ${fc.result.tasks[t.id]?.finish}${t.startNoEarlierThan ? ` (espera una fecha: ${t.startNoEarlierThan})` : ""}`);
console.log(`  sobrecarga por persona y día: ${JSON.stringify([...overload(fc.result)])}`);
console.log(`  compromisos: ${assessAll(plan, now).map((a) => `${a.commitmentId} ${a.status}`).join(" · ")}`);

const found = gains(plan, now);
console.log("\nSugerencias para terminar antes:");
for (const g of found) {
  console.log(`  ${g.kind === "add" ? `sumar a ${name(g.resourceId)} en «${name(g.taskId)}»` : g.kind === "parallel" ? `en paralelo: ${name(g.toId)} hace «${name(g.taskId)}» (parte ${g.start.to} en vez de ${g.start.from})` : `mismo equipo: ${g.moves.map((m) => `«${name(m.taskId)}» (${m.resourceIds.map(name).join(", ")}) parte ${m.to} en vez de ${m.from}`).join("; ")}`}`);
  console.log(`    ${name(g.projectId)} termina ${g.to} en vez de ${g.from} · gana ${h(g.gainedMinutes)} hábiles · capacidad adicional ${h(g.addedMinutes)}${g.recommended ? ` · RECOMENDADA (${g.recommended})` : ""}`);
  for (const i of g.impacts) console.log(`    compromiso ${i.commitmentId}: su trabajo termina ${i.to} en vez de ${i.from}`);
  console.log(`    protegidos intactos: ${g.protectedIds.join(", ") || "—"}`);
}

const chosen = found.find((g) => g.recommended) ?? found[0];
if (chosen) {
  const draft = structuredClone(plan);
  console.log(`\nAplicar la recomendada sobre una copia: ${applyGain(draft, chosen, now)}`);
  const after = forecast(draft, now);
  console.log(`  ${name(ids.a)} termina ${after.result.tasks[ids.build]?.finish} · ${name(ids.inventory)} termina ${after.result.tasks[ids.inventory]?.finish} (prometido ${GAINS_CASE.promisedB})`);
  console.log(`  compromisos: ${assessAll(draft, now).map((a) => `${a.commitmentId} ${a.status}`).join(" · ")} · sobrecarga: ${JSON.stringify([...overload(after.result)])}`);
  console.log(`  aplicarla otra vez: ${applyGain(draft, chosen, now)}`);
}
