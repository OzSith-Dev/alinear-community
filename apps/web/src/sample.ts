/**
 * Example plan shown to a new user: two projects that share the same people in the same weeks, so the over-allocation
 * the product is about is visible from the first screen.
 */

import { addDays, isoWeekday } from "@alinear/scheduling";
import { addAbsence, addPerson, addProject, addTask, emptyPlan, indent, rowsOf, setPeople, setPredecessors, setProgress, setMilestone, setWorkMinutes, updateProject, type Plan } from "./model.ts";

/** Monday of the week that contains `date`. */
export function mondayOf(date: string): string {
  return addDays(date, 1 - isoWeekday(date));
}

export interface Line { name: string; hours?: number; people?: string; after?: number[]; child?: boolean; milestone?: boolean; done?: number }

/** Adds rows to a project: a line without `child` is a top-level row, lines with it go inside the last one. `after` holds row numbers. */
export function fill(plan: Plan, projectId: string, lines: Line[]): void {
  const ids: string[] = [];
  let last: string | null = null;
  let parent: string | null = null;
  for (const l of lines) {
    const id = addTask(plan, projectId, l.child && parent && last !== parent ? last : l.child ? null : parent ?? last, l.name);
    if (!id) return;
    ids.push(id);
    if (l.child) {
      // First child of a section: it was added after the section, so indenting puts it inside.
      if (last === parent) indent(plan, id);
    } else parent = id;
    last = id;
  }
  lines.forEach((l, i) => {
    const id = ids[i]!;
    if (l.milestone) setMilestone(plan, id, true);
    if (l.hours) setWorkMinutes(plan, id, l.hours * 60);
    if (l.people) setPeople(plan, id, l.people);
    if (l.done) setProgress(plan, id, l.done);
  });
  const rows = rowsOf(plan.input, projectId);
  lines.forEach((l, i) => { if (l.after?.length) setPredecessors(plan, ids[i]!, l.after.join(","), rows); });
}

/** `today` is a local date; the plan starts two weeks before so it shows work done, in progress and to come. */
export function samplePlan(today: string, lang: "en" | "es" = "en"): Plan {
  const es = lang === "es";
  const start = addDays(mondayOf(today), -14);
  const plan = emptyPlan(es ? "Planificación de ejemplo" : "Sample plan", start);
  for (const name of ["Ana Rojas", "Beto Díaz", "Carla Soto", "Diego Fuentes"]) addPerson(plan, name);
  const [ana, , carla] = plan.input.resources;

  const portal = plan.input.projects[0]!.id;
  updateProject(plan, portal, { name: es ? "Portal de clientes" : "Customer portal" });
  fill(plan, portal, [
    { name: es ? "Análisis" : "Analysis" },
    { name: es ? "Levantamiento de requisitos" : "Requirements", hours: 32, people: "Ana", child: true, done: 100 },
    { name: es ? "Prototipo navegable" : "Clickable prototype", hours: 24, people: "Carla", after: [2], child: true, done: 100 },
    { name: es ? "Construcción" : "Build" },
    { name: es ? "Inicio de sesión y perfiles" : "Sign-in and profiles", hours: 40, people: "Beto", after: [3], child: true, done: 60 },
    { name: es ? "Módulo de solicitudes" : "Requests module", hours: 64, people: "Beto", after: [5], child: true },
    { name: es ? "Portal web" : "Web portal", hours: 56, people: "Carla", after: [3], child: true, done: 30 },
    { name: es ? "Integración con el ERP" : "ERP integration", hours: 48, people: "Ana", after: [5], child: true },
    { name: es ? "Pruebas y salida" : "Testing and launch" },
    { name: es ? "Pruebas funcionales" : "Functional testing", hours: 40, people: "Diego", after: [6, 7, 8], child: true },
    { name: es ? "Paso a producción" : "Go-live", after: [10], child: true, milestone: true },
  ]);

  const erp = addProject(plan, es ? "Migración del ERP a la nube" : "ERP migration to the cloud", addDays(start, 14))!;
  fill(plan, erp, [
    { name: es ? "Preparación" : "Preparation" },
    { name: es ? "Inventario de servidores" : "Server inventory", hours: 24, people: "Ana", child: true },
    { name: es ? "Plan de migración" : "Migration plan", hours: 24, people: "Ana", after: [2], child: true },
    { name: es ? "Migración" : "Migration" },
    { name: es ? "Ambiente de pruebas" : "Test environment", hours: 32, people: "Beto", after: [2], child: true },
    { name: es ? "Migración de datos" : "Data migration", hours: 40, people: "Beto, Diego 50%", after: [3, 5], child: true },
    { name: es ? "Corte a producción" : "Cutover", after: [6], child: true, milestone: true },
  ]);

  if (carla) addAbsence(plan, carla.id, addDays(start, 21), addDays(start, 23));
  void ana;
  return plan;
}
