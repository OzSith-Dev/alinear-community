/**
 * Tracking: baseline, earned value in hours and suggested ways out of an over-allocation. Everything here is derived
 * from the plan; nothing is stored except the baseline snapshot.
 */

import { toEpochDay, type ScheduleResult } from "@alinear/scheduling";
import { compute, overloads, rowsOf, setPeople, setPredecessors, predecessorsText, type Overload, type Plan } from "./model.ts";

// ------------------------------------------------------------------ baseline

/** Stores the current dates as the committed ones. */
export function setBaseline(plan: Plan, today: string, result: ScheduleResult = compute(plan).result): void {
  const tasks: Record<string, { start: string; finish: string }> = {};
  for (const [id, s] of Object.entries(result.tasks)) if (s.start && s.finish) tasks[id] = { start: s.start, finish: s.finish };
  plan.baseline = { takenOn: today, tasks };
}

export function clearBaseline(plan: Plan): void {
  delete plan.baseline;
}

/** Calendar days the task now finishes after (positive) or before (negative) its baseline; null without one. */
export function slipDays(plan: Plan, result: ScheduleResult, taskId: string): number | null {
  const base = plan.baseline?.tasks[taskId];
  const now = result.tasks[taskId]?.finish;
  if (!base || !now) return null;
  return toEpochDay(now.slice(0, 10)) - toEpochDay(base.finish.slice(0, 10));
}

// ------------------------------------------------------------------ earned value (in hours)

export interface Earned {
  /** Hours of the tasks. */
  planned: number;
  /** Hours the plan expected to be done by the status date. */
  expected: number;
  /** Hours earned: each task's hours times its progress. */
  earned: number;
  /** Hours logged up to the status date. */
  actual: number;
  /** earned / expected; null when nothing was expected yet. Under 1 means behind schedule. */
  spi: number | null;
  /** earned / actual; null without logged hours. Under 1 means the work is taking more hours than planned. */
  efficiency: number | null;
  finish: string | null;
  baselineFinish: string | null;
}

export interface LateTask { taskId: string; projectId: string; finish: string | null; expectedPct: number; pct: number; overdue: boolean }
export interface Tracking { total: Earned; projects: Array<Earned & { projectId: string }>; late: LateTask[] }

const ratio = (a: number, b: number): number | null => (b > 0 ? Math.round((a / b) * 100) / 100 : null);

export function tracking(plan: Plan, result: ScheduleResult, statusDate: string): Tracking {
  const expectedOf = new Map<string, number>();
  for (const a of Object.values(result.assignments)) {
    let m = 0;
    for (const d of a.distribution) if (d.date <= statusDate) m += d.minutes;
    expectedOf.set(a.taskId, (expectedOf.get(a.taskId) ?? 0) + m);
  }
  const actualOf = new Map<string, number>();
  for (const e of plan.timeLog ?? []) if (e.date <= statusDate) actualOf.set(e.taskId, (actualOf.get(e.taskId) ?? 0) + e.minutes);

  const empty = (): Earned => ({ planned: 0, expected: 0, earned: 0, actual: 0, spi: null, efficiency: null, finish: null, baselineFinish: null });
  const total = empty();
  const per = new Map<string, Earned & { projectId: string }>(plan.input.projects.map((p) => [p.id, { ...empty(), projectId: p.id }]));
  const late: LateTask[] = [];

  for (const t of plan.input.tasks) {
    const s = result.tasks[t.id];
    const p = per.get(t.projectId);
    if (!p) continue;
    const base = plan.baseline?.tasks[t.id]?.finish ?? null;
    for (const acc of [total, p]) {
      if (s?.finish && (!acc.finish || s.finish > acc.finish)) acc.finish = s.finish;
      if (base && (!acc.baselineFinish || base > acc.baselineFinish)) acc.baselineFinish = base;
    }
    if (t.kind !== "task") continue;
    const pct = t.percentComplete ?? 0;
    const expected = Math.min(t.workMinutes, expectedOf.get(t.id) ?? 0);
    const earned = (t.workMinutes * pct) / 100;
    for (const acc of [total, p]) { acc.planned += t.workMinutes; acc.expected += expected; acc.earned += earned; acc.actual += actualOf.get(t.id) ?? 0; }
    const expectedPct = t.workMinutes > 0 ? Math.round((expected / t.workMinutes) * 100) : 0;
    const overdue = !!s?.finish && s.finish.slice(0, 10) < statusDate && pct < 100;
    if (t.workMinutes > 0 && pct < 100 && (overdue || expectedPct - pct >= 10)) late.push({ taskId: t.id, projectId: t.projectId, finish: s?.finish ?? null, expectedPct, pct, overdue });
  }
  for (const acc of [total, ...per.values()]) { acc.spi = ratio(acc.earned, acc.expected); acc.efficiency = ratio(acc.earned, acc.actual); }
  late.sort((a, b) => Number(b.overdue) - Number(a.overdue) || (b.expectedPct - b.pct) - (a.expectedPct - a.pct));
  return { total, projects: [...per.values()], late };
}

// ------------------------------------------------------------------ ways out of an over-allocation

export type Solution =
  | { kind: "wait"; taskId: string; afterId: string }
  | { kind: "share"; taskId: string; resourceId: string; percent: number }
  | { kind: "handover"; taskId: string; fromId: string; toId: string };

export interface Outcome {
  solution: Solution;
  /** Over-allocations and hours over capacity in the whole plan after applying it. */
  conflicts: number; excessMinutes: number;
  /** Calendar days the plan ends later (positive) or earlier. */
  finishDelta: number;
}

function planFinish(result: ScheduleResult): string | null {
  let f: string | null = null;
  for (const s of Object.values(result.tasks)) if (s.finish && (!f || s.finish > f)) f = s.finish;
  return f;
}

/** Applies a solution to the plan. Returns false when it cannot be applied (a circular wait, for instance). */
export function applySolution(plan: Plan, s: Solution): boolean {
  const task = plan.input.tasks.find((t) => t.id === s.taskId);
  if (!task) return false;
  if (s.kind === "wait") {
    const rows = rowsOf(plan.input, task.projectId);
    const n = rows.find((r) => r.task.id === s.afterId)?.number;
    if (n === undefined) return false;
    const current = predecessorsText(plan, s.taskId, rows);
    return setPredecessors(plan, s.taskId, current ? `${current}, ${n}` : String(n), rows) === null;
  }
  const name = (id: string) => plan.input.resources.find((r) => r.id === id)?.name;
  const mine = plan.input.assignments.filter((a) => a.taskId === s.taskId);
  const pct = (a: (typeof mine)[number]) => (a.mode.kind === "percent" ? a.mode.percent : 100);
  if (s.kind === "share") {
    if (!mine.some((a) => a.resourceId === s.resourceId)) return false;
    setPeople(plan, s.taskId, mine.map((a) => `${name(a.resourceId)} ${a.resourceId === s.resourceId ? s.percent : pct(a)}%`).join(", "));
    return true;
  }
  if (!name(s.toId) || !mine.some((a) => a.resourceId === s.fromId) || mine.some((a) => a.resourceId === s.toId)) return false;
  setPeople(plan, s.taskId, mine.map((a) => `${name(a.resourceId === s.fromId ? s.toId : a.resourceId)} ${pct(a)}%`).join(", "));
  return true;
}

/**
 * Tries the usual ways out of one over-allocation on a copy of the plan and reports what each would do. Nothing is
 * applied: the person in charge picks one, or none. Only options that lower the hours over capacity are returned.
 */
export function suggest(plan: Plan, o: Overload, limit = 4): Outcome[] {
  const base = compute(plan).result;
  const before = overloads(plan.input, base.conflicts).reduce((n, x) => n + x.excessMinutes, 0);
  const baseFinish = planFinish(base);
  const tasks = o.taskIds.map((id) => plan.input.tasks.find((t) => t.id === id)).filter((t): t is NonNullable<typeof t> => !!t && (t.percentComplete ?? 0) < 100);
  const candidates: Solution[] = [];
  for (const a of tasks) for (const b of tasks) if (a.id !== b.id && a.projectId === b.projectId) candidates.push({ kind: "wait", taskId: a.id, afterId: b.id });
  for (const t of tasks) {
    const mine = plan.input.assignments.find((a) => a.taskId === t.id && a.resourceId === o.resourceId);
    if (!mine) continue;
    if ((mine.mode.kind === "percent" ? mine.mode.percent : 100) > 50) candidates.push({ kind: "share", taskId: t.id, resourceId: o.resourceId, percent: 50 });
    for (const r of plan.input.resources) if (r.id !== o.resourceId) candidates.push({ kind: "handover", taskId: t.id, fromId: o.resourceId, toId: r.id });
  }
  const out: Outcome[] = [];
  for (const solution of candidates) {
    const trial = structuredClone(plan);
    if (!applySolution(trial, solution)) continue;
    const r = compute(trial).result;
    if (!r.ok) continue;
    const list = overloads(trial.input, r.conflicts);
    const excessMinutes = list.reduce((n, x) => n + x.excessMinutes, 0);
    if (excessMinutes >= before) continue;
    const f = planFinish(r);
    out.push({ solution, conflicts: list.length, excessMinutes, finishDelta: f && baseFinish ? toEpochDay(f.slice(0, 10)) - toEpochDay(baseFinish.slice(0, 10)) : 0 });
  }
  out.sort((a, b) => a.excessMinutes - b.excessMinutes || a.finishDelta - b.finishDelta);
  // One handover per task is enough: keep the best person for each.
  const seen = new Set<string>();
  return out.filter((x) => { const k = `${x.solution.kind}:${x.solution.taskId}${x.solution.kind === "wait" ? `:${x.solution.afterId}` : ""}`; if (seen.has(k)) return false; seen.add(k); return true; }).slice(0, limit);
}


