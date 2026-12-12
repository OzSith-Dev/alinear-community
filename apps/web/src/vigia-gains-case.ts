/**
 * A worked case for Vigía's suggestions to deliver sooner. Invented data, fixed clock.
 *
 * Monday 09:00. Project A ends on Friday: Ana models the data on Monday and the build (22 h, hers too) was left to
 * start on Wednesday. Two ways to end on Thursday: add Beto, who shares her profile and is free from Wednesday, or
 * let Ana start the build on Tuesday, when she is free. Beto's inventory in project B is promised for Tuesday and
 * protected: neither way touches it.
 */

import { addPerson, addProfile, addProject, emptyPlan, setProfile, updateProject, type Plan } from "./model.ts";
import { fill } from "./sample.ts";

export const GAINS_CASE = { monday: "2027-01-11", now: "2027-01-11T09:00", buildWaitsFor: "2027-01-13T09:00", promisedA: "2027-01-15T16:00", promisedB: "2027-01-12T18:00" } as const;

export interface GainsCaseIds { ana: string; beto: string; carla: string; a: string; b: string; model: string; build: string; inventory: string; commitmentA: string; commitmentB: string }

export function gainsCase(lang: "en" | "es" = "es"): { plan: Plan; ids: GainsCaseIds } {
  const es = lang === "es";
  const n = {
    plan: es ? "Caso Vigía: terminar antes" : "Lookout case: deliver sooner",
    a: es ? "Portal de clientes" : "Customer portal", b: es ? "Bodega" : "Warehouse",
    model: es ? "Modelo de datos" : "Data model", build: es ? "Construcción" : "Build", inventory: es ? "Inventario" : "Inventory",
    developer: es ? "Analista Programador" : "Developer", designer: es ? "Diseñadora UX" : "UX designer",
  };
  const plan = emptyPlan(n.plan, GAINS_CASE.monday);
  delete plan.queue;   // the build waits for a date here, not for the automatic order
  const ana = addPerson(plan, "Ana Rojas")!, beto = addPerson(plan, "Beto Díaz")!, carla = addPerson(plan, "Carla Soto")!;
  const developer = addProfile(plan, n.developer)!, designer = addProfile(plan, n.designer)!;
  for (const r of plan.input.resources) setProfile(plan, r.id, r.id === carla ? designer : developer);

  const a = plan.input.projects[0]!.id;
  updateProject(plan, a, { name: n.a });
  fill(plan, a, [{ name: n.model, hours: 8, people: "Ana" }, { name: n.build, hours: 22, people: "Ana" }]);
  const b = addProject(plan, n.b, GAINS_CASE.monday)!;
  fill(plan, b, [{ name: n.inventory, hours: 16, people: "Beto" }]);
  const id = (name: string): string => plan.input.tasks.find((t) => t.name === name)!.id;
  const ids: GainsCaseIds = { ana, beto, carla, a, b, model: id(n.model), build: id(n.build), inventory: id(n.inventory), commitmentA: "c1", commitmentB: "c2" };
  // The build waits for a date, not for another task: nothing links it to the data model.
  // It is a wait the team chose, not an access or an approval: it can be lifted.
  plan.input.tasks.find((t) => t.id === ids.build)!.startNoEarlierThan = GAINS_CASE.buildWaitsFor;
  plan.startKinds = { [ids.build]: "flexible" };
  plan.commitments = [
    { id: ids.commitmentA, name: n.build, taskId: ids.build, promised: GAINS_CASE.promisedA, protected: false },
    { id: ids.commitmentB, name: n.inventory, taskId: ids.inventory, promised: GAINS_CASE.promisedB, protected: true },
  ];
  plan.demoNow = GAINS_CASE.now;
  return { plan, ids };
}
