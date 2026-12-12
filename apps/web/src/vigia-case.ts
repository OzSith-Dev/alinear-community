/**
 * The case Vigía is shown with: a small team shared by two projects, with invented names and a fixed clock.
 *
 * On Tuesday morning the delivery of Friday still reads "on time". Ana has two tasks left on it; the migration of the
 * other project, whose date is protected, takes most of her week. Beto can do the same work but is away on Thursday
 * and Friday; Carla is free and does something else. Nothing in the numbers below is a rule: the gap, the options
 * and the last moment to decide come out of the calendar, the absences and the hours.
 */

import { addAbsence, addPerson, addProfile, addProject, addTimeEntry, emptyPlan, setProfile, updateProject, type Plan } from "./model.ts";
import { fill } from "./sample.ts";

export const CASE = {
  monday: "2027-01-11",
  /** Tuesday, at the start of the day. */
  now: "2027-01-12T09:00",
  /** Friday, at the end of the short day. */
  promisedA: "2027-01-15T16:00",
  /** Thursday, at the end of the day. */
  promisedB: "2027-01-14T18:00",
} as const;

export interface CaseIds { ana: string; beto: string; carla: string; delivery: string; payments: string; acceptance: string; migration: string; commitmentA: string; commitmentB: string }

const task = (plan: Plan, name: string): string => plan.input.tasks.find((t) => t.name === name)!.id;

/** Tuesday 09:00, before the news: Ana said on Monday that 4 h were left on the payments. Everything fits. */
export function vigiaCase(lang: "en" | "es" = "es"): { plan: Plan; ids: CaseIds } {
  const es = lang === "es";
  const n = {
    plan: es ? "Caso Vigía: dos proyectos, un equipo" : "Lookout case: two projects, one team",
    a: es ? "Portal de clientes" : "Customer portal", b: es ? "Migración de bodega" : "Warehouse migration",
    delivery: es ? "Entrega del viernes" : "Friday delivery", payments: es ? "Integración de pagos" : "Payments integration",
    acceptance: es ? "Pruebas de aceptación" : "Acceptance tests", migration: es ? "Migración de datos" : "Data migration",
    away: es ? "Vacaciones" : "Holiday",
    developer: es ? "Analista Programador" : "Developer", designer: es ? "Diseñadora UX" : "UX designer",
  };
  const plan = emptyPlan(n.plan, CASE.monday);
  delete plan.queue;   // the case is about two things asked of Ana at once: no automatic order
  const ana = addPerson(plan, "Ana Rojas")!, beto = addPerson(plan, "Beto Díaz")!, carla = addPerson(plan, "Carla Soto")!;
  // Ana and Beto share a profile, so one can take the other's work; Carla does something else.
  const developer = addProfile(plan, n.developer)!, designer = addProfile(plan, n.designer)!;
  for (const r of plan.input.resources) setProfile(plan, r.id, r.id === carla ? designer : developer);
  addAbsence(plan, beto, "2027-01-14", "2027-01-15", n.away);

  const a = plan.input.projects[0]!.id;
  updateProject(plan, a, { name: n.a });
  fill(plan, a, [
    { name: n.delivery },
    { name: n.payments, hours: 16, people: "Ana", child: true, done: 50 },
    { name: n.acceptance, hours: 6, people: "Ana", child: true },
  ]);
  const b = addProject(plan, n.b, "2027-01-12")!;
  fill(plan, b, [{ name: n.migration, hours: 20, people: "Ana" }]);

  const ids: CaseIds = { ana, beto, carla, delivery: task(plan, n.delivery), payments: task(plan, n.payments), acceptance: task(plan, n.acceptance), migration: task(plan, n.migration), commitmentA: "c1", commitmentB: "c2" };
  addTimeEntry(plan, { date: CASE.monday, taskId: ids.payments, resourceId: ana, minutes: 8 * 60 });
  plan.remaining = { [ids.payments]: { minutes: 4 * 60, asOf: CASE.monday } };
  plan.commitments = [
    { id: ids.commitmentA, name: n.delivery, taskId: ids.delivery, promised: CASE.promisedA, protected: false },
    { id: ids.commitmentB, name: n.migration, taskId: ids.migration, promised: CASE.promisedB, protected: true },
  ];
  plan.demoNow = CASE.now;
  return { plan, ids };
}

/** The news of Tuesday: the payments need 10 h more, not 4. Returns a copy. */
export function reportSlip(plan: Plan, ids: CaseIds, asOf = "2027-01-12"): Plan {
  const next = structuredClone(plan);
  next.remaining = { ...(next.remaining ?? {}), [ids.payments]: { minutes: 10 * 60, asOf } };
  return next;
}
