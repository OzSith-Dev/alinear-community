/**
 * Motor determinista de planificación (fase 0).
 *
 * Calcula fechas propuestas y distribución diaria de HH para tareas de trabajo fijo con
 * dependencias FS, SS, FF y SF con desfases, acumula resúmenes y detecta conflictos de reserva, demanda,
 * ausencia y falta de disponibilidad. **Nunca nivela ni reasigna**: solo informa.
 */

import { type Calendar, type TimeInterval, totalMinutes, validateCalendar } from "./calendar.ts";
import { type LocalDate, type LocalDateTime, addDays, compareLocal, localToUtcMs, maxLocal, toIsoUtc } from "./dates.ts";
import {
  advanceWorkingMinutes,
  distributeWork,
  effectiveIntervalsOn,
  modeCapacity,
  resourceIntervalsOn,
  subtractElapsedMinutes,
  validateMode,
} from "./capacity.ts";
import type {
  Absence,
  Assignment,
  AssignmentSchedule,
  Conflict,
  DayWork,
  Dependency,
  EngineError,
  EngineWarning,
  Project,
  Resource,
  ScheduleInput,
  ScheduleResult,
  Task,
  TaskKind,
  TaskSchedule,
} from "./types.ts";

const DEFAULT_LOOKAHEAD_DAYS = 730;
const MAX_RESERVATION_SCAN_DAYS = 2000;

interface Ctx {
  input: ScheduleInput;
  calendars: Map<string, Calendar>;
  resources: Map<string, Resource>;
  projects: Map<string, Project>;
  tasks: Map<string, Task>;
  absencesByResource: Map<string, Absence[]>;
  assignmentsByTask: Map<string, Assignment[]>;
  children: Map<string, Task[]>;
  effectiveKind: Map<string, TaskKind>;
  errors: EngineError[];
  warnings: EngineWarning[];
  conflicts: Conflict[];
  intradayPolicy: "uniform_from_start";
  maxLookaheadDays: number;
}

function indexBy<T extends { id: string }>(items: T[]): Map<string, T> {
  const m = new Map<string, T>();
  for (const it of items) m.set(it.id, it);
  return m;
}

function groupBy<T>(items: T[], key: (t: T) => string): Map<string, T[]> {
  const m = new Map<string, T[]>();
  for (const it of items) {
    const k = key(it);
    const arr = m.get(k);
    if (arr) arr.push(it);
    else m.set(k, [it]);
  }
  return m;
}

// ---------------------------------------------------------------------------
// Validación

function validate(ctx: Ctx): void {
  const { input, errors } = ctx;
  const all: Array<{ id: string; tenantId: string }> = [
    ...input.calendars,
    ...input.resources,
    ...input.absences,
    ...input.projects,
    ...input.allocations,
    ...input.tasks,
    ...input.dependencies,
    ...input.assignments,
  ];
  for (const e of all) {
    if (e.tenantId !== input.tenantId) {
      errors.push({
        code: "tenant_mismatch",
        message: `La entidad '${e.id}' pertenece a otra empresa ('${e.tenantId}' ≠ '${input.tenantId}')`,
        entityIds: [e.id],
      });
    }
  }
  for (const cal of input.calendars) {
    try {
      validateCalendar(cal);
    } catch (err) {
      errors.push({ code: "invalid_calendar", message: (err as Error).message, entityIds: [cal.id] });
    }
  }
  for (const r of input.resources) {
    if (!ctx.calendars.has(r.calendarId)) {
      errors.push({
        code: "missing_calendar",
        message: `El recurso '${r.id}' referencia el calendario inexistente '${r.calendarId}'`,
        entityIds: [r.id, r.calendarId],
      });
    }
  }
  for (const p of input.projects) {
    if (p.calendarId && !ctx.calendars.has(p.calendarId)) {
      errors.push({
        code: "missing_calendar",
        message: `El proyecto '${p.id}' referencia el calendario inexistente '${p.calendarId}'`,
        entityIds: [p.id, p.calendarId],
      });
    }
  }
  for (const t of input.tasks) {
    if (!ctx.projects.has(t.projectId)) {
      errors.push({ code: "missing_project", message: `La tarea '${t.id}' referencia el proyecto inexistente '${t.projectId}'`, entityIds: [t.id] });
    }
    if (t.parentId && !ctx.tasks.has(t.parentId)) {
      errors.push({ code: "missing_task", message: `La tarea '${t.id}' referencia el padre inexistente '${t.parentId}'`, entityIds: [t.id, t.parentId] });
    }
  }
  for (const a of input.assignments) {
    if (!ctx.tasks.has(a.taskId)) {
      errors.push({ code: "missing_task", message: `La asignación '${a.id}' referencia la tarea inexistente '${a.taskId}'`, entityIds: [a.id, a.taskId] });
    }
    if (!ctx.resources.has(a.resourceId)) {
      errors.push({ code: "missing_resource", message: `La asignación '${a.id}' referencia el recurso inexistente '${a.resourceId}'`, entityIds: [a.id, a.resourceId] });
    }
    const bad = validateMode(a.mode);
    if (bad) errors.push({ code: "invalid_mode", message: `Asignación '${a.id}': ${bad}`, entityIds: [a.id] });
  }
  for (const al of input.allocations) {
    if (!ctx.resources.has(al.resourceId)) {
      errors.push({ code: "missing_resource", message: `La reserva '${al.id}' referencia el recurso inexistente '${al.resourceId}'`, entityIds: [al.id] });
    }
    if (!ctx.projects.has(al.projectId)) {
      errors.push({ code: "missing_project", message: `La reserva '${al.id}' referencia el proyecto inexistente '${al.projectId}'`, entityIds: [al.id] });
    }
    const bad = validateMode(al.mode);
    if (bad) errors.push({ code: "invalid_mode", message: `Reserva '${al.id}': ${bad}`, entityIds: [al.id] });
  }
  for (const d of input.dependencies) {
    if (!ctx.tasks.has(d.predecessorId)) {
      errors.push({ code: "missing_predecessor", message: `La dependencia '${d.id}' referencia la predecesora inexistente '${d.predecessorId}'`, entityIds: [d.id, d.predecessorId] });
    }
    if (!ctx.tasks.has(d.successorId)) {
      errors.push({ code: "missing_successor", message: `La dependencia '${d.id}' referencia la sucesora inexistente '${d.successorId}'`, entityIds: [d.id, d.successorId] });
    }
  }
}

// ---------------------------------------------------------------------------
// Jerarquía y dependencias

function computeEffectiveKinds(ctx: Ctx): void {
  for (const t of ctx.input.tasks) {
    const hasChildren = (ctx.children.get(t.id) ?? []).length > 0;
    let kind: TaskKind = t.kind;
    if (hasChildren && kind !== "summary") {
      ctx.warnings.push({
        code: "task_with_children_treated_as_summary",
        message: `La tarea '${t.id}' tiene subtareas; se trata como resumen`,
        entityIds: [t.id],
      });
      kind = "summary";
    }
    ctx.effectiveKind.set(t.id, kind);
  }
}

function leafDescendants(ctx: Ctx, taskId: string): string[] {
  const out: string[] = [];
  const stack = [taskId];
  const seen = new Set<string>();
  while (stack.length) {
    const id = stack.pop() as string;
    if (seen.has(id)) continue;
    seen.add(id);
    if (ctx.effectiveKind.get(id) === "summary") {
      for (const c of ctx.children.get(id) ?? []) stack.push(c.id);
    } else {
      out.push(id);
    }
  }
  return out;
}

interface LeafDependency {
  dependencyId: string;
  predecessorId: string;
  successorId: string;
  type: Dependency["type"];
  lagMinutes: number;
}

/** Expande dependencias que tocan resúmenes a sus hojas (cada hoja de la predecesora con cada hoja de la sucesora, mismo tipo y desfase). */
function expandDependencies(ctx: Ctx): LeafDependency[] {
  const out: LeafDependency[] = [];
  const isAncestor = (a: string, b: string) => {
    for (let p = ctx.tasks.get(b)?.parentId; p; p = ctx.tasks.get(p)?.parentId) if (p === a) return true;
    return false;
  };
  for (const d of ctx.input.dependencies) {
    if (!ctx.tasks.has(d.predecessorId) || !ctx.tasks.has(d.successorId)) continue;
    if (isAncestor(d.predecessorId, d.successorId) || isAncestor(d.successorId, d.predecessorId)) {
      ctx.warnings.push({
        code: "dependency_on_own_summary_ignored",
        message: "Dependencia entre una tarea y su propia sección: se ignora (una tarea no puede depender de la sección que la contiene)",
        entityIds: [d.id, d.successorId, d.predecessorId],
      });
      continue;
    }
    for (const p of leafDescendants(ctx, d.predecessorId)) {
      for (const s of leafDescendants(ctx, d.successorId)) {
        out.push({ dependencyId: d.id, predecessorId: p, successorId: s, type: d.type, lagMinutes: d.lagMinutes });
      }
    }
  }
  return out;
}

function findCycle(leaves: string[], deps: LeafDependency[]): string[] | null {
  const succ = new Map<string, string[]>();
  for (const l of leaves) succ.set(l, []);
  for (const d of deps) succ.get(d.predecessorId)?.push(d.successorId);
  const WHITE = 0;
  const GRAY = 1;
  const BLACK = 2;
  const color = new Map<string, number>();
  const parent = new Map<string, string>();
  for (const l of leaves) color.set(l, WHITE);
  for (const root of leaves) {
    if (color.get(root) !== WHITE) continue;
    const stack: Array<[string, number]> = [[root, 0]];
    color.set(root, GRAY);
    while (stack.length) {
      const top = stack[stack.length - 1] as [string, number];
      const [node, idx] = top;
      const next = (succ.get(node) ?? [])[idx];
      if (next === undefined) {
        color.set(node, BLACK);
        stack.pop();
        continue;
      }
      top[1] = idx + 1;
      const c = color.get(next);
      if (c === GRAY) {
        const path = [next];
        let cur = node;
        while (cur !== next) {
          path.push(cur);
          cur = parent.get(cur) as string;
        }
        path.push(next);
        return path.reverse();
      }
      if (c === WHITE) {
        color.set(next, GRAY);
        parent.set(next, node);
        stack.push([next, 0]);
      }
    }
  }
  return null;
}

function topoOrder(leaves: string[], deps: LeafDependency[]): string[] {
  const indeg = new Map<string, number>();
  const succ = new Map<string, string[]>();
  for (const l of leaves) {
    indeg.set(l, 0);
    succ.set(l, []);
  }
  for (const d of deps) {
    succ.get(d.predecessorId)?.push(d.successorId);
    indeg.set(d.successorId, (indeg.get(d.successorId) ?? 0) + 1);
  }
  // Orden estable: por orden de entrada para desempatar.
  const pos = new Map(leaves.map((l, i) => [l, i] as const));
  const ready = leaves.filter((l) => (indeg.get(l) ?? 0) === 0);
  const out: string[] = [];
  while (ready.length) {
    ready.sort((a, b) => (pos.get(a) ?? 0) - (pos.get(b) ?? 0));
    const n = ready.shift() as string;
    out.push(n);
    for (const s of succ.get(n) ?? []) {
      const v = (indeg.get(s) ?? 0) - 1;
      indeg.set(s, v);
      if (v === 0) ready.push(s);
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Programación de hojas

function projectCalendarOf(ctx: Ctx, project: Project): Calendar | undefined {
  return project.calendarId ? ctx.calendars.get(project.calendarId) : undefined;
}

function effectiveFn(ctx: Ctx, resource: Resource, project: Project): (date: LocalDate) => TimeInterval[] {
  const rc = ctx.calendars.get(resource.calendarId);
  if (!rc) return () => [];
  const pc = resource.ownHours ? undefined : projectCalendarOf(ctx, project);
  const abs = ctx.absencesByResource.get(resource.id) ?? [];
  const cache = new Map<string, TimeInterval[]>();
  return (date) => {
    let v = cache.get(date);
    if (!v) {
      v = effectiveIntervalsOn(rc, pc, abs, date);
      cache.set(date, v);
    }
    return v;
  };
}

/** Calendario para medir desfases: el del proyecto, o el del primer recurso asignado a la sucesora. */
function lagCalendarFn(ctx: Ctx, task: Task): ((date: LocalDate) => TimeInterval[]) | null {
  const project = ctx.projects.get(task.projectId);
  if (!project) return null;
  const pc = projectCalendarOf(ctx, project);
  if (pc) return (date) => effectiveIntervalsOn(pc, undefined, [], date);
  const first = (ctx.assignmentsByTask.get(task.id) ?? [])[0];
  const res = first ? ctx.resources.get(first.resourceId) : undefined;
  const rc = res ? ctx.calendars.get(res.calendarId) : undefined;
  if (rc) return (date) => effectiveIntervalsOn(rc, undefined, [], date);
  return null;
}

/** Aplica un desfase a una fecha ancla: positivo en minutos laborables (calendario del proyecto o del recurso), negativo en minutos corridos. */
function applyLag(ctx: Ctx, task: Task, dep: LeafDependency, anchor: LocalDateTime): LocalDateTime | null {
  if (dep.lagMinutes > 0) {
    const calFn = lagCalendarFn(ctx, task);
    if (calFn) return advanceWorkingMinutes(anchor, dep.lagMinutes, calFn, ctx.maxLookaheadDays);
    ctx.warnings.push({
      code: "lag_without_calendar_elapsed",
      message: `Dependencia '${dep.dependencyId}': sin calendario para medir el desfase; se aplica en minutos corridos`,
      entityIds: [dep.dependencyId],
    });
    return subtractElapsedMinutes(anchor, -dep.lagMinutes);
  }
  if (dep.lagMinutes < 0) {
    ctx.warnings.push({
      code: "negative_lag_elapsed",
      message: `Dependencia '${dep.dependencyId}': desfase negativo aplicado en minutos corridos`,
      entityIds: [dep.dependencyId],
    });
    return subtractElapsedMinutes(anchor, -dep.lagMinutes);
  }
  return anchor;
}

/**
 * La regla de los desfases, fuera del motor: devuelve una función que mueve `anchor` según el desfase de un vínculo
 * hacia la tarea `successorId`, igual que al programar (laborables con el calendario del proyecto o del primer
 * recurso de la sucesora; negativos en minutos corridos). Null si la tarea no está o no hay capacidad.
 */
export function lagRule(input: ScheduleInput): (successorId: string, lagMinutes: number, anchor: LocalDateTime) => LocalDateTime | null {
  const ctx = {
    input,
    calendars: indexBy(input.calendars),
    resources: indexBy(input.resources),
    projects: indexBy(input.projects),
    tasks: indexBy(input.tasks),
    assignmentsByTask: groupBy(input.assignments, (a) => a.taskId),
    warnings: [] as EngineWarning[],
    maxLookaheadDays: input.options?.maxLookaheadDays ?? DEFAULT_LOOKAHEAD_DAYS,
  } as unknown as Ctx;
  return (successorId, lagMinutes, anchor) => {
    const task = ctx.tasks.get(successorId);
    if (!task) return null;
    return applyLag(ctx, task, { dependencyId: "", predecessorId: "", successorId, type: "FS", lagMinutes }, anchor);
  };
}

/** Diferencia en minutos corridos entre dos fechas locales (b − a). */
function elapsedBetween(a: LocalDateTime, b: LocalDateTime): number {
  return Math.round((Date.parse(`${b}:00Z`) - Date.parse(`${a}:00Z`)) / 60_000);
}

const minuteOfDay = (dt: LocalDateTime) => Number(dt.slice(11, 13)) * 60 + Number(dt.slice(14, 16));

/** Minutos laborables entre a y b (0 si b ≤ a). El fin de una jornada y el inicio de la siguiente quedan a 0 minutos. */
function workingMinutesBetween(a: LocalDateTime, b: LocalDateTime, calFn: (date: LocalDate) => TimeInterval[], maxDays: number): number {
  if (compareLocal(b, a) <= 0) return 0;
  const first = a.slice(0, 10);
  const last = b.slice(0, 10);
  let total = 0;
  let date = first;
  for (let i = 0; i <= maxDays && compareLocal(date, last) <= 0; i++, date = addDays(date, 1)) {
    const lo = date === first ? minuteOfDay(a) : 0;
    const hi = date === last ? minuteOfDay(b) : 1440;
    for (const iv of calFn(date)) total += Math.max(0, Math.min(iv.end, hi) - Math.max(iv.start, lo));
  }
  return total;
}

const MAX_FINISH_ITERATIONS = 40;

/**
 * Tipos de dependencia (como Project):
 * - FS: la sucesora empieza después del fin de la predecesora (+ desfase).
 * - SS: la sucesora empieza después del inicio de la predecesora (+ desfase).
 * - FF: la sucesora termina después del fin de la predecesora (+ desfase).
 * - SF: la sucesora termina después del inicio de la predecesora (+ desfase).
 * Las restricciones de fin se cumplen atrasando el inicio (nunca acortando el trabajo): se recalcula hasta que el fin
 * quede en o después del mínimo exigido.
 */
function scheduleLeaf(
  ctx: Ctx,
  task: Task,
  incoming: LeafDependency[],
  tasksOut: Record<string, TaskSchedule>,
  assignmentsOut: Record<string, AssignmentSchedule>,
): void {
  const project = ctx.projects.get(task.projectId) as Project;
  const kind = ctx.effectiveKind.get(task.id) as TaskKind;
  const blockedBy: string[] = [];
  let earliest: LocalDateTime = project.startAt;
  let minFinish: LocalDateTime | null = null;
  if (task.startNoEarlierThan) earliest = maxLocal(earliest, task.startNoEarlierThan);
  // Inicio real: lo ocurrido manda (como en Project, las fechas reales prevalecen sobre los vínculos).
  if (task.actualStart) earliest = task.actualStart;

  for (const dep of task.actualStart ? [] : incoming) {
    const pred = tasksOut[dep.predecessorId];
    if (!pred || !pred.scheduled || !pred.finish || !pred.start) {
      blockedBy.push(dep.predecessorId);
      continue;
    }
    const anchor = dep.type === "FS" || dep.type === "FF" ? pred.finish : pred.start;
    const candidate = applyLag(ctx, task, dep, anchor);
    if (candidate === null) {
      blockedBy.push(dep.dependencyId);
      continue;
    }
    if (dep.type === "FS" || dep.type === "SS") earliest = maxLocal(earliest, candidate);
    else minFinish = minFinish ? maxLocal(minFinish, candidate) : candidate;
  }

  const base: TaskSchedule = {
    taskId: task.id,
    projectId: task.projectId,
    kind,
    scheduled: false,
    start: null,
    finish: null,
    startUtc: null,
    finishUtc: null,
    workMinutes: 0,
    workByResourceKind: { internal: 0, external: 0 },
    blockedBy,
  };

  if (blockedBy.length) {
    tasksOut[task.id] = base;
    return;
  }

  const assignments = ctx.assignmentsByTask.get(task.id) ?? [];

  if (kind === "milestone") {
    if (task.workMinutes > 0 || assignments.some((a) => a.workMinutes > 0)) {
      ctx.warnings.push({ code: "milestone_work_ignored", message: `El hito '${task.id}' declara HH; se ignoran (hito = 0 HH)`, entityIds: [task.id] });
    }
    const at = minFinish ? maxLocal(earliest, minFinish) : earliest;
    tasksOut[task.id] = withUtc(ctx, { ...base, scheduled: true, start: at, finish: at }, project);
    return;
  }

  // Programa la tarea desde `from`; devuelve el resultado sin escribirlo.
  const place = (from: LocalDateTime) => {
    if (assignments.length === 0) {
      const pc = projectCalendarOf(ctx, project);
      if (!pc || task.workMinutes === 0) return { ts: { ...base, scheduled: true, start: from, finish: from, workMinutes: task.workMinutes }, asg: [] as AssignmentSchedule[], noCap: [] as Conflict[] };
      const r = distributeWork({
        startAt: from,
        workMinutes: task.workMinutes,
        mode: { kind: "percent", percent: 100 },
        effectiveOn: (d) => effectiveIntervalsOn(pc, undefined, [], d),
        intradayPolicy: ctx.intradayPolicy,
        maxLookaheadDays: ctx.maxLookaheadDays,
      });
      return { ts: { ...base, scheduled: r.scheduled, start: r.start, finish: r.finish, workMinutes: task.workMinutes }, asg: [] as AssignmentSchedule[], noCap: [] as Conflict[] };
    }
    let start: LocalDateTime | null = null;
    let finish: LocalDateTime | null = null;
    let scheduled = true;
    let work = 0;
    const byKind = { internal: 0, external: 0 };
    const asg: AssignmentSchedule[] = [];
    const noCap: Conflict[] = [];
    for (const a of assignments) {
      const resource = ctx.resources.get(a.resourceId) as Resource;
      const r = distributeWork({
        startAt: from,
        workMinutes: a.workMinutes,
        mode: a.mode,
        effectiveOn: effectiveFn(ctx, resource, project),
        intradayPolicy: ctx.intradayPolicy,
        maxLookaheadDays: ctx.maxLookaheadDays,
      });
      asg.push({ assignmentId: a.id, taskId: task.id, resourceId: a.resourceId, projectId: task.projectId, scheduled: r.scheduled, start: r.start, finish: r.finish, workMinutes: a.workMinutes, distribution: r.distribution });
      work += a.workMinutes;
      byKind[resource.kind] += a.workMinutes;
      if (!r.scheduled) {
        scheduled = false;
        noCap.push({ code: "no_availability", resourceId: a.resourceId, projectId: task.projectId, taskId: task.id, assignmentId: a.id, fromDate: r.noCapacityFrom ?? from.slice(0, 10), lookaheadDays: ctx.maxLookaheadDays });
        continue;
      }
      if (r.start && (start === null || compareLocal(r.start, start) < 0)) start = r.start;
      if (r.finish && (finish === null || compareLocal(r.finish, finish) > 0)) finish = r.finish;
    }
    return { ts: { ...base, scheduled, start: scheduled ? start : null, finish: scheduled ? finish : null, workMinutes: work, workByResourceKind: byKind }, asg, noCap };
  };

  // Inicio y fin reales: lo ocurrido manda. Las HH de cada recurso se reparten en ese período según el calendario del
  // proyecto (o, sin él, del recurso); la capacidad del recurso queda informada para detectar sobrecargas.
  if (task.actualStart && task.actualFinish && compareLocal(task.actualFinish, task.actualStart) >= 0) {
    const s = task.actualStart;
    const f = task.actualFinish;
    const pc = projectCalendarOf(ctx, project);
    const windowOn = (cal: Calendar | undefined, date: LocalDate) => {
      if (!cal) return 0;
      const lo = date === s.slice(0, 10) ? minuteOfDay(s) : 0;
      const hi = date === f.slice(0, 10) ? minuteOfDay(f) : 1440;
      return effectiveIntervalsOn(cal, undefined, [], date).reduce((acc, iv) => acc + Math.max(0, Math.min(iv.end, hi) - Math.max(iv.start, lo)), 0);
    };
    const days: LocalDate[] = [];
    for (let d = s.slice(0, 10); compareLocal(d, f.slice(0, 10)) <= 0 && days.length <= ctx.maxLookaheadDays; d = addDays(d, 1)) days.push(d);
    let work = 0;
    const byKind = { internal: 0, external: 0 };
    for (const a of assignments) {
      const resource = ctx.resources.get(a.resourceId) as Resource;
      const cal = (resource.ownHours ? undefined : pc) ?? ctx.calendars.get(resource.calendarId);
      const weights = days.map((d) => windowOn(cal, d));
      const total = weights.reduce((x, y) => x + y, 0);
      const eff = effectiveFn(ctx, resource, project);
      const distribution: DayWork[] = [];
      let acc = 0;
      days.forEach((d, i) => {
        const share = total > 0 ? (i === days.length - 1 ? a.workMinutes - acc : Math.floor((a.workMinutes * weights[i]!) / total)) : i === 0 ? a.workMinutes : 0;
        acc += share;
        if (share > 0) distribution.push({ date: d, minutes: share, capacityMinutes: modeCapacity(eff(d), a.mode) });
      });
      assignmentsOut[a.id] = { assignmentId: a.id, taskId: task.id, resourceId: a.resourceId, projectId: task.projectId, scheduled: true, start: s, finish: f, workMinutes: a.workMinutes, distribution };
      work += a.workMinutes;
      byKind[resource.kind] += a.workMinutes;
    }
    tasksOut[task.id] = withUtc(ctx, { ...base, scheduled: true, start: s, finish: f, workMinutes: assignments.length ? work : task.workMinutes, workByResourceKind: byKind }, project);
    return;
  }

  if (assignments.length === 0) {
    ctx.warnings.push({ code: "no_assignment", message: `La tarea '${task.id}' no tiene recursos asignados; fechas calculadas sobre el calendario del proyecto`, entityIds: [task.id] });
  }

  let from = earliest;
  let res = place(from);
  // Restricción de fin (FF/SF): atrasar el inicio lo que falte, medido en minutos laborables del calendario de la tarea
  // (sin calendario, en minutos corridos), hasta que el fin quede en o después del mínimo.
  const calFn = minFinish ? lagCalendarFn(ctx, task) : null;
  for (let i = 0; minFinish && res.ts.scheduled && res.ts.finish && i < MAX_FINISH_ITERATIONS; i++) {
    if (calFn) {
      const gap = workingMinutesBetween(res.ts.finish, minFinish, calFn, ctx.maxLookaheadDays);
      if (gap <= 0) break;
      const next = advanceWorkingMinutes(from, gap, calFn, ctx.maxLookaheadDays);
      if (!next || compareLocal(next, from) <= 0) break;
      from = next;
    } else {
      if (compareLocal(res.ts.finish, minFinish) >= 0) break;
      from = subtractElapsedMinutes(from, -Math.max(1, elapsedBetween(res.ts.finish, minFinish)));
    }
    res = place(from);
  }
  for (const a of res.asg) assignmentsOut[a.assignmentId] = a;
  ctx.conflicts.push(...res.noCap);
  tasksOut[task.id] = withUtc(ctx, res.ts, project);
}

function withUtc(_ctx: Ctx, ts: TaskSchedule, project: Project): TaskSchedule {
  return {
    ...ts,
    startUtc: ts.start ? toIsoUtc(localToUtcMs(ts.start, project.timeZone)) : null,
    finishUtc: ts.finish ? toIsoUtc(localToUtcMs(ts.finish, project.timeZone)) : null,
  };
}

// ---------------------------------------------------------------------------
// Acumulados de resúmenes

function rollupSummaries(ctx: Ctx, tasksOut: Record<string, TaskSchedule>): void {
  const summaries = ctx.input.tasks.filter((t) => ctx.effectiveKind.get(t.id) === "summary");
  // Procesar de más profundo a más superficial.
  const depth = (t: Task): number => {
    let d = 0;
    let cur: Task | undefined = t;
    while (cur?.parentId) {
      d++;
      cur = ctx.tasks.get(cur.parentId);
    }
    return d;
  };
  summaries.sort((a, b) => depth(b) - depth(a));
  for (const s of summaries) {
    const project = ctx.projects.get(s.projectId) as Project;
    const kids = (ctx.children.get(s.id) ?? []).map((k) => tasksOut[k.id]).filter((x): x is TaskSchedule => !!x);
    if ((ctx.assignmentsByTask.get(s.id) ?? []).length > 0) {
      ctx.warnings.push({ code: "summary_assignment_ignored", message: `El resumen '${s.id}' tiene asignaciones directas; se ignoran para no duplicar esfuerzo`, entityIds: [s.id] });
    }
    let start: LocalDateTime | null = null;
    let finish: LocalDateTime | null = null;
    let work = 0;
    const byKind = { internal: 0, external: 0 };
    let scheduled = kids.length > 0;
    const blockedBy: string[] = [];
    for (const k of kids) {
      work += k.workMinutes;
      byKind.internal += k.workByResourceKind.internal;
      byKind.external += k.workByResourceKind.external;
      if (!k.scheduled) {
        scheduled = false;
        blockedBy.push(k.taskId);
        continue;
      }
      if (k.start && (start === null || compareLocal(k.start, start) < 0)) start = k.start;
      if (k.finish && (finish === null || compareLocal(k.finish, finish) > 0)) finish = k.finish;
    }
    tasksOut[s.id] = withUtc(
      ctx,
      {
        taskId: s.id,
        projectId: s.projectId,
        kind: "summary",
        scheduled,
        start: scheduled ? start : null,
        finish: scheduled ? finish : null,
        startUtc: null,
        finishUtc: null,
        workMinutes: work,
        workByResourceKind: byKind,
        blockedBy,
      },
      project,
    );
  }
}

// ---------------------------------------------------------------------------
// Conflictos

function detectReservationOverflow(ctx: Ctx): void {
  const byResource = groupBy(ctx.input.allocations, (a) => a.resourceId);
  for (const [resourceId, allocs] of byResource) {
    const resource = ctx.resources.get(resourceId);
    const cal = resource ? ctx.calendars.get(resource.calendarId) : undefined;
    if (!resource || !cal) continue;
    const abs = ctx.absencesByResource.get(resourceId) ?? [];
    let from = allocs[0]?.from as LocalDate;
    let to = allocs[0]?.to as LocalDate;
    for (const a of allocs) {
      if (compareLocal(a.from, from) < 0) from = a.from;
      if (compareLocal(a.to, to) > 0) to = a.to;
    }
    let date = from;
    for (let i = 0; i < MAX_RESERVATION_SCAN_DAYS && compareLocal(date, to) <= 0; i++, date = addDays(date, 1)) {
      const base = resourceIntervalsOn(cal, abs, date);
      const capacity = totalMinutes(base);
      if (capacity === 0) continue;
      let reserved = 0;
      const projectIds: string[] = [];
      for (const a of allocs) {
        if (compareLocal(date, a.from) < 0 || compareLocal(date, a.to) > 0) continue;
        reserved += modeCapacity(base, a.mode);
        if (!projectIds.includes(a.projectId)) projectIds.push(a.projectId);
      }
      if (reserved > capacity) {
        ctx.conflicts.push({ code: "reservation_overflow", resourceId, date, capacityMinutes: capacity, reservedMinutes: reserved, excessMinutes: reserved - capacity, projectIds });
      }
    }
  }
}

function detectDemandOverflow(ctx: Ctx, assignmentsOut: Record<string, AssignmentSchedule>): void {
  // (recurso, proyecto, fecha) → demanda
  const perProject = new Map<string, { resourceId: string; projectId: string; date: LocalDate; demand: number; taskIds: string[] }>();
  const perResource = new Map<string, { resourceId: string; date: LocalDate; demand: number; taskIds: string[] }>();
  for (const as of Object.values(assignmentsOut)) {
    for (const d of as.distribution) {
      const kp = `${as.resourceId}|${as.projectId}|${d.date}`;
      const ep = perProject.get(kp) ?? { resourceId: as.resourceId, projectId: as.projectId, date: d.date, demand: 0, taskIds: [] };
      ep.demand += d.minutes;
      if (!ep.taskIds.includes(as.taskId)) ep.taskIds.push(as.taskId);
      perProject.set(kp, ep);
      const kr = `${as.resourceId}|${d.date}`;
      const er = perResource.get(kr) ?? { resourceId: as.resourceId, date: d.date, demand: 0, taskIds: [] };
      er.demand += d.minutes;
      if (!er.taskIds.includes(as.taskId)) er.taskIds.push(as.taskId);
      perResource.set(kr, er);
    }
  }
  const allocsByResProj = groupBy(ctx.input.allocations, (a) => `${a.resourceId}|${a.projectId}`);

  for (const e of perProject.values()) {
    const resource = ctx.resources.get(e.resourceId);
    const cal = resource ? ctx.calendars.get(resource.calendarId) : undefined;
    if (!resource || !cal) continue;
    const abs = ctx.absencesByResource.get(e.resourceId) ?? [];
    const base = resourceIntervalsOn(cal, abs, e.date);
    const allocs = (allocsByResProj.get(`${e.resourceId}|${e.projectId}`) ?? []).filter(
      (a) => compareLocal(e.date, a.from) >= 0 && compareLocal(e.date, a.to) <= 0,
    );
    // Sin reserva explícita: la capacidad del proyecto es la jornada efectiva completa.
    const reserved = allocs.length ? allocs.reduce((s, a) => s + modeCapacity(base, a.mode), 0) : totalMinutes(base);
    if (e.demand > reserved) {
      ctx.conflicts.push({ code: "demand_overflow", scope: "project", resourceId: e.resourceId, projectId: e.projectId, date: e.date, capacityMinutes: reserved, demandMinutes: e.demand, excessMinutes: e.demand - reserved, taskIds: e.taskIds });
    }
  }
  for (const e of perResource.values()) {
    const resource = ctx.resources.get(e.resourceId);
    const cal = resource ? ctx.calendars.get(resource.calendarId) : undefined;
    if (!resource || !cal) continue;
    const abs = ctx.absencesByResource.get(e.resourceId) ?? [];
    const capacity = totalMinutes(resourceIntervalsOn(cal, abs, e.date));
    if (e.demand > capacity) {
      ctx.conflicts.push({ code: "demand_overflow", scope: "resource", resourceId: e.resourceId, projectId: null, date: e.date, capacityMinutes: capacity, demandMinutes: e.demand, excessMinutes: e.demand - capacity, taskIds: e.taskIds });
    }
  }
}

function detectAbsenceImpact(ctx: Ctx, assignmentsOut: Record<string, AssignmentSchedule>): void {
  for (const as of Object.values(assignmentsOut)) {
    if (!as.start || !as.finish) continue;
    const abs = ctx.absencesByResource.get(as.resourceId) ?? [];
    if (!abs.length) continue;
    const resource = ctx.resources.get(as.resourceId) as Resource;
    const cal = ctx.calendars.get(resource.calendarId) as Calendar;
    const project = ctx.projects.get(as.projectId) as Project;
    const pc = resource.ownHours ? undefined : projectCalendarOf(ctx, project);
    const startDate = as.start.slice(0, 10);
    const finishDate = as.finish.slice(0, 10);
    for (let date = startDate; compareLocal(date, finishDate) <= 0; date = addDays(date, 1)) {
      const hit = abs.some((ab) => compareLocal(date, ab.from) >= 0 && compareLocal(date, ab.to) <= 0);
      if (!hit) continue;
      const without = totalMinutes(effectiveIntervalsOn(cal, pc, [], date));
      const withAbs = totalMinutes(effectiveIntervalsOn(cal, pc, abs, date));
      const lost = without - withAbs;
      if (lost <= 0) continue;
      const alternatives = ctx.input.resources
        .filter((r) => r.id !== resource.id && r.profile !== undefined && r.profile === resource.profile)
        .filter((r) => !(ctx.absencesByResource.get(r.id) ?? []).some((ab) => compareLocal(date, ab.from) >= 0 && compareLocal(date, ab.to) <= 0))
        .map((r) => r.id);
      ctx.conflicts.push({ code: "absence_impact", resourceId: resource.id, projectId: as.projectId, taskId: as.taskId, assignmentId: as.assignmentId, date, lostMinutes: lost, alternativeResourceIds: alternatives });
    }
  }
}

// ---------------------------------------------------------------------------
// Entrada principal

export function schedule(input: ScheduleInput): ScheduleResult {
  const ctx: Ctx = {
    input,
    calendars: indexBy(input.calendars),
    resources: indexBy(input.resources),
    projects: indexBy(input.projects),
    tasks: indexBy(input.tasks),
    absencesByResource: groupBy(input.absences, (a) => a.resourceId),
    assignmentsByTask: groupBy(input.assignments, (a) => a.taskId),
    children: new Map(),
    effectiveKind: new Map(),
    errors: [],
    warnings: [],
    conflicts: [],
    intradayPolicy: input.options?.intradayPolicy ?? "uniform_from_start",
    maxLookaheadDays: input.options?.maxLookaheadDays ?? DEFAULT_LOOKAHEAD_DAYS,
  };
  const sortedTasks = [...input.tasks].sort((a, b) => a.order - b.order);
  for (const t of sortedTasks) {
    if (t.parentId) {
      const arr = ctx.children.get(t.parentId);
      if (arr) arr.push(t);
      else ctx.children.set(t.parentId, [t]);
    }
  }

  validate(ctx);
  if (ctx.errors.length) {
    return { ok: false, errors: ctx.errors, warnings: ctx.warnings, tasks: {}, assignments: {}, conflicts: [] };
  }

  computeEffectiveKinds(ctx);
  const leaves = sortedTasks.filter((t) => ctx.effectiveKind.get(t.id) !== "summary").map((t) => t.id);
  const deps = expandDependencies(ctx);

  const cycle = findCycle(leaves, deps);
  if (cycle) {
    ctx.errors.push({
      code: "dependency_cycle",
      message: `Ciclo de dependencias: ${cycle.join(" → ")}`,
      entityIds: [...new Set(cycle)],
      path: cycle,
    });
    return { ok: false, errors: ctx.errors, warnings: ctx.warnings, tasks: {}, assignments: {}, conflicts: [] };
  }

  const order = topoOrder(leaves, deps);
  const incomingByTask = groupBy(deps, (d) => d.successorId);
  const tasksOut: Record<string, TaskSchedule> = {};
  const assignmentsOut: Record<string, AssignmentSchedule> = {};

  for (const id of order) {
    const task = ctx.tasks.get(id) as Task;
    scheduleLeaf(ctx, task, incomingByTask.get(id) ?? [], tasksOut, assignmentsOut);
  }
  rollupSummaries(ctx, tasksOut);

  detectReservationOverflow(ctx);
  detectDemandOverflow(ctx, assignmentsOut);
  detectAbsenceImpact(ctx, assignmentsOut);

  return { ok: true, errors: [], warnings: ctx.warnings, tasks: tasksOut, assignments: assignmentsOut, conflicts: ctx.conflicts };
}
