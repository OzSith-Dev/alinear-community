/** Prints the case of the question that changes the plan: `npm run demo:question`. Invented data, fixed clock; nothing is read or written. */
import type { Plan } from "../apps/web/src/model.ts";
import type { Option } from "../apps/web/src/vigia.ts";
import { tryQuestions, type Scenario } from "../apps/web/src/vigia-question.ts";
import { QUESTION_CASE, questionCase } from "../apps/web/src/vigia-question-case.ts";

const h = (m: number) => `${m / 60} h`;

function show(title: string, plan: Plan): void {
  const name = (id: string) => plan.input.resources.find((r) => r.id === id)?.name ?? plan.input.tasks.find((t) => t.id === id)?.name ?? id;
  const option = (o: Option): string => (o.kind === "share" ? `sumar a ${name(o.toId)} con ${h(o.minutes)} de ${name(o.fromId)} (${o.parts.map((x) => `${name(x.taskId)} ${h(x.minutes)}`).join(", ")}), comprobada hasta ${o.decideBy}`
    : o.kind === "reassign" ? `pasar «${name(o.taskId)}» (${h(o.minutes)}) de ${name(o.fromId)} a ${name(o.toId)}, comprobada hasta ${o.decideBy}`
    : o.kind === "replan" ? `replanificar el trabajo de ${name(o.resourceId)}` : `aceptar ${o.finish}`);
  const line = (s: Scenario, promised: string): void => {
    const r = s.recommendation, why = s.reason;
    console.log(`  ${s.answer === "before" ? "SÍ, antes" : "NO, después"} (simulado con la respuesta el ${s.gateAt}) · ${s.status}`);
    console.log(`    fecha viable sin cambiar nada: ${s.viable ?? "ninguna"}${s.viable && s.viable <= promised ? " (cumple la prometida)" : " (no cumple la prometida)"}`);
    console.log(`    motivo: ${why.kind === "fits" ? `${h(why.needMinutes)} por hacer y ${h(why.freeMinutes)} libres: cabe` : why.kind === "short" ? `faltan ${h(why.gapMinutes)} (${why.people.map((p) => name(p.resourceId)).join(", ")}): ${h(why.needMinutes)} por hacer y ${h(why.freeMinutes)} libres` : why.kind === "links" ? `por las dependencias termina ${why.linkedFinish}` : "faltan datos"}`);
    console.log(`    recomendación: ${r.kind === "keep" ? `mantener el plan; entrega ${r.delivery}` : r.kind === "option" ? `${option(r.option)}; entrega ${r.delivery}` : r.kind === "move_date" ? `avisar al cliente ${r.delivery ?? "una nueva fecha"}; ninguna salida cumple` : "poner el plan al día"}`);
  };
  const saved = JSON.stringify(plan);
  console.log(`\n${title}`);
  for (const q of tryQuestions(plan, QUESTION_CASE.now)) {
    console.log(`  ${q.question.text} · entrega prometida ${q.promised}`);
    line(q.before, q.promised);
    line(q.after, q.promised);
    console.log(q.ask
      ? "  → Las respuestas llevan a recomendaciones distintas: Vigía pregunta, y la fecha es condicional hasta tener la respuesta."
      : "  → La recomendación es la misma con cualquiera de las dos respuestas: Vigía no pregunta y la fecha es firme.");
  }
  // The same again: the scenarios can be repeated, and the plan is the one that was saved.
  const again = JSON.stringify(tryQuestions(plan, QUESTION_CASE.now)) === JSON.stringify(tryQuestions(plan, QUESTION_CASE.now));
  console.log(`  repetir los escenarios da lo mismo: ${again} · plan guardado sin cambios: ${JSON.stringify(plan) === saved}`);
}

console.log(`Martes ${QUESTION_CASE.now}. Datos ficticios.`);
show("Caso 1 · 20 h de construcción y 6 h de pruebas", questionCase("es").plan);
show("Caso 2 · el mismo plan con 12 h y 4 h", questionCase("es", true).plan);
