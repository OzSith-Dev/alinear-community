/**
 * Demostración reproducible del motor: `npm run demo:engine`.
 * Imprime los escenarios AC-02, AC-03, AC-04, AC-05 y AC-06 con fixtures sintéticos.
 */

import { schedule } from "../src/schedule.ts";
import { MONDAY, TENANT, allocation, assign, calendarAc01, emptyInput, project, resource, scenarioAc02, scenarioAc06, task } from "../src/fixtures.ts";
import type { ScheduleInput, ScheduleResult } from "../src/types.ts";

const hh = (m: number): string => `${(m / 60).toFixed(m % 60 === 0 ? 0 : 2)} HH`;

function show(title: string, input: ScheduleInput, r: ScheduleResult): void {
  console.log(`\n=== ${title} ===`);
  if (!r.ok) {
    for (const e of r.errors) console.log(`ERROR ${e.code}: ${e.message}`);
    return;
  }
  const byId = new Map(input.tasks.map((t) => [t.id, t] as const));
  for (const t of input.tasks) {
    const s = r.tasks[t.id]!;
    const indent = t.parentId ? "  " : "";
    const label = `${indent}${t.name}`.padEnd(28);
    console.log(`${label} ${s.kind.padEnd(9)} ${hh(s.workMinutes).padStart(8)}  ${s.start ?? "—"} → ${s.finish ?? "—"}${s.scheduled ? "" : "  [NO PROGRAMADA]"}`);
  }
  for (const a of Object.values(r.assignments)) {
    const dist = a.distribution.map((d) => `${d.date.slice(5)}:${d.minutes}`).join(" ");
    console.log(`  · ${byId.get(a.taskId)?.name} / ${a.resourceId}: ${dist}`);
  }
  for (const w of r.warnings) console.log(`  AVISO ${w.code}: ${w.message}`);
  for (const c of r.conflicts) {
    if (c.code === "reservation_overflow") console.log(`  CONFLICTO reserva ${c.resourceId} ${c.date}: reservado ${c.reservedMinutes} > capacidad ${c.capacityMinutes} (exceso ${c.excessMinutes}) proyectos ${c.projectIds.join(",")}`);
    else if (c.code === "demand_overflow") console.log(`  CONFLICTO demanda (${c.scope}) ${c.resourceId} ${c.date}: demanda ${c.demandMinutes} > ${c.capacityMinutes} en ${c.taskIds.join(",")}`);
    else if (c.code === "absence_impact") console.log(`  AUSENCIA ${c.resourceId} ${c.date}: −${c.lostMinutes} min en '${byId.get(c.taskId)?.name}'; alternativas: ${c.alternativeResourceIds.join(",") || "ninguna"}`);
    else console.log(`  SIN DISPONIBILIDAD ${c.resourceId} para '${byId.get(c.taskId)?.name}' desde ${c.fromDate}`);
  }
}

const ac02 = scenarioAc02();
show("AC-02: 20 HH al 50 % desde lunes 09:00", ac02, schedule(ac02));

const ac03 = scenarioAc02();
ac03.calendars[0]!.exceptions.push({ from: "2026-10-14", to: "2026-10-14", intervals: [], name: "Feriado" });
show("AC-03: con miércoles feriado", ac03, schedule(ac03));

const ac04 = emptyInput();
ac04.calendars.push(calendarAc01());
ac04.resources.push(resource("r1", "Ana", "cal-ac01"));
ac04.projects.push(project("p1", "P1", `${MONDAY}T09:00`), project("p2", "P2", `${MONDAY}T09:00`), project("p3", "P3", `${MONDAY}T09:00`));
ac04.allocations.push(allocation("al1", "p1", "r1", MONDAY, "2026-10-13", 50), allocation("al2", "p2", "r1", MONDAY, "2026-10-13", 50), allocation("al3", "p3", "r1", MONDAY, "2026-10-13", 25));
ac04.tasks.push(task("t1", "p1", "A", 4), task("t2", "p1", "B", 4));
ac04.assignments.push(assign("a1", "t1", "r1", 4, 50), assign("a2", "t2", "r1", 4, 50));
show("AC-04: reservas 50/50 + 25 % y demanda concurrente", ac04, schedule(ac04));

const ac05 = scenarioAc02();
ac05.resources.push(resource("r2", "Bruno (AP)", "cal-ac01", { profile: "analista_programador" }));
ac05.absences.push({ id: "ab1", tenantId: TENANT, resourceId: "r1", from: "2026-10-14", to: "2026-10-15" });
show("AC-05: licencia miércoles y jueves", ac05, schedule(ac05));

const ac06 = scenarioAc06();
show("AC-06/07: programación ∥ web → QA → certificación → entrega", ac06, schedule(ac06));
