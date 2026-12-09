/**
 * Fixtures sintéticos para pruebas y demostración. NO son la jornada aprobada del equipo
: calendario 09:00–17:00 L–J y 09:00–15:00 V, sin pausa.
 */

import type { Calendar, TimeInterval } from "./calendar.ts";
import type { AllocationPeriod, Assignment, Dependency, Project, Resource, ScheduleInput, Task } from "./types.ts";

export const TENANT = "empresa-a";
export const TZ = "America/Santiago";

/** Lunes 12 de octubre de 2026. */
export const MONDAY = "2026-10-12";

const H = (h: number, m = 0): number => h * 60 + m;

export function calendarAc01(id = "cal-ac01", tenantId = TENANT): Calendar {
  const monThu: TimeInterval[] = [{ start: H(9), end: H(17) }];
  const fri: TimeInterval[] = [{ start: H(9), end: H(15) }];
  return { id, tenantId, name: "AC-01 L–J 09–17, V 09–15", timeZone: TZ, weekDays: { 1: monThu, 2: monThu, 3: monThu, 4: monThu, 5: fri }, exceptions: [] };
}

export function calendarStandard(id = "cal-std", tenantId = TENANT): Calendar {
  const day: TimeInterval[] = [{ start: H(9), end: H(17) }];
  return { id, tenantId, name: "Estándar 09–17", timeZone: TZ, weekDays: { 1: day, 2: day, 3: day, 4: day, 5: day }, exceptions: [] };
}

export function resource(id: string, name: string, calendarId: string, extra: Partial<Resource> = {}): Resource {
  return { id, tenantId: TENANT, name, kind: "internal", calendarId, ...extra };
}

export function project(id: string, name: string, startAt: string, extra: Partial<Project> = {}): Project {
  return { id, tenantId: TENANT, name, timeZone: TZ, startAt, ...extra };
}

export function task(id: string, projectId: string, name: string, workHours: number, extra: Partial<Task> = {}): Task {
  return { id, tenantId: TENANT, projectId, kind: "task", name, workMinutes: Math.round(workHours * 60), order: 0, ...extra };
}

export function milestone(id: string, projectId: string, name: string, extra: Partial<Task> = {}): Task {
  return { id, tenantId: TENANT, projectId, kind: "milestone", name, workMinutes: 0, order: 0, ...extra };
}

export function summary(id: string, projectId: string, name: string, extra: Partial<Task> = {}): Task {
  return { id, tenantId: TENANT, projectId, kind: "summary", name, workMinutes: 0, order: 0, ...extra };
}

export function assign(id: string, taskId: string, resourceId: string, workHours: number, percent = 100): Assignment {
  return { id, tenantId: TENANT, taskId, resourceId, workMinutes: Math.round(workHours * 60), mode: { kind: "percent", percent } };
}

export function fs(id: string, predecessorId: string, successorId: string, lagMinutes = 0): Dependency {
  return { id, tenantId: TENANT, predecessorId, successorId, type: "FS", lagMinutes };
}

export function allocation(id: string, projectId: string, resourceId: string, from: string, to: string, percent: number): AllocationPeriod {
  return { id, tenantId: TENANT, projectId, resourceId, from, to, mode: { kind: "percent", percent } };
}

export function emptyInput(tenantId = TENANT): ScheduleInput {
  return { tenantId, calendars: [], resources: [], absences: [], projects: [], allocations: [], tasks: [], dependencies: [], assignments: [] };
}

/** Escenario AC-02: 20 HH al 50 % desde el lunes 09:00 con calendario AC-01. */
export function scenarioAc02(): ScheduleInput {
  const input = emptyInput();
  input.calendars.push(calendarAc01());
  input.resources.push(resource("r1", "Ana (AP)", "cal-ac01", { profile: "analista_programador" }));
  input.projects.push(project("p1", "Proyecto 1", `${MONDAY}T09:00`));
  input.tasks.push(task("t1", "p1", "Desarrollo módulo", 20));
  input.assignments.push(assign("a1", "t1", "r1", 20, 50));
  return input;
}

/** Escenario AC-06: programación ∥ web → QA → certificación (cliente) → entrega (hito). */
export function scenarioAc06(): ScheduleInput {
  const input = emptyInput();
  input.calendars.push(calendarStandard());
  input.resources.push(
    resource("dev1", "Ana (AP)", "cal-std", { profile: "analista_programador" }),
    resource("dev2", "Beto (AW)", "cal-std", { profile: "analista_web" }),
    resource("qa1", "Carla (QA)", "cal-std", { profile: "qa" }),
    resource("cli1", "Cliente", "cal-std", { kind: "external", profile: "cliente" }),
  );
  input.projects.push(project("p1", "Portal", `${MONDAY}T09:00`));
  input.tasks.push(
    summary("s0", "p1", "Portal", { order: 0 }),
    task("prog", "p1", "Programación", 16, { parentId: "s0", order: 1 }),
    task("web", "p1", "Web", 16, { parentId: "s0", order: 2 }),
    task("qa", "p1", "QA", 8, { parentId: "s0", order: 3 }),
    task("cert", "p1", "Certificación cliente", 8, { parentId: "s0", order: 4 }),
    milestone("entrega", "p1", "Entrega", { parentId: "s0", order: 5 }),
  );
  input.assignments.push(assign("a-prog", "prog", "dev1", 16), assign("a-web", "web", "dev2", 16), assign("a-qa", "qa", "qa1", 8), assign("a-cert", "cert", "cli1", 8));
  input.dependencies.push(fs("d1", "prog", "qa"), fs("d2", "web", "qa"), fs("d3", "qa", "cert"), fs("d4", "cert", "entrega"));
  return input;
}
