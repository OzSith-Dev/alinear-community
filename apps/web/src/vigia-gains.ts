/**
 * Vigía's suggestions to deliver sooner: where adding a person who is free and has the right profile to a task would
 * bring the end of a project forward, and by how much. Pure, on copies: nothing changes until the lead applies one.
 *
 * A suggestion is kept only when the person added is not asked, on any day, for more than they already were, and no
 * promised date that holds today is put at risk by it.
 */

import { calendarIntervalsOn, type ScheduleResult } from "@alinear/scheduling";
import { addToTask, type Plan } from "./model.ts";
import { assessAll, forecast } from "./vigia.ts";

export interface Gain {
  projectId: string;
  taskId: string;
  /** The person to add; they share a profile with someone already on the task. */
  resourceId: string;
  /** End of the project today and with the person added (local date-times). */
  from: string;
  to: string;
}

/** How many trial plans are scheduled at most; big plans get suggestions for their largest tasks first. */
const MAX_TRIALS = 60;
const PER_PROJECT = 3;

const overloadDays = (r: ScheduleResult, resourceId: string): number =>
  r.conflicts.filter((c) => c.code === "demand_overflow" && c.scope === "resource" && c.resourceId === resourceId).length;

function projectEnd(r: ScheduleResult, ids: string[]): string | null {
  let end: string | null = null;
  for (const id of ids) { const f = r.tasks[id]?.finish ?? null; if (f && (!end || f > end)) end = f; }
  return end;
}

/** Working minutes of the plan's calendar between two local date-times: what "3 h sooner" is measured in. */
export function workingMinutes(plan: Plan, from: string, to: string): number {
  const cal = plan.input.calendars[0];
  if (!cal || to <= from) return 0;
  const minute = (dt: string): number => Number(dt.slice(11, 13)) * 60 + Number(dt.slice(14, 16));
  let total = 0;
  const day = new Date(`${from.slice(0, 10)}T00:00:00Z`);
  for (let i = 0; i < 400; i++) {
    const date = day.toISOString().slice(0, 10);
    if (date > to.slice(0, 10)) break;
    const lo = date === from.slice(0, 10) ? minute(from) : 0, hi = date === to.slice(0, 10) ? minute(to) : 1440;
    for (const iv of calendarIntervalsOn(cal, date)) total += Math.max(0, Math.min(iv.end, hi) - Math.max(iv.start, lo));
    day.setUTCDate(day.getUTCDate() + 1);
  }
  return total;
}

/** The best additions for each project still open at `now`, the one that gains the most first. */
export function gains(plan: Plan, now: string): Gain[] {
  const fc = forecast(plan, now);
  const profileOf = new Map(plan.input.resources.map((r) => [r.id, r.profile] as const));
  const out: Gain[] = [];
  let trials = 0;
  let risky: Set<string> | null = null;
  const atRisk = (p: Plan): Set<string> => new Set(assessAll(p, now).filter((a) => a.status === "at_risk").map((a) => a.commitmentId));
  const harmless = (g: Gain): boolean => {
    if (!plan.commitments?.length) return true;
    risky ??= atRisk(plan);
    const trial = structuredClone(plan);
    addToTask(trial, g.taskId, g.resourceId);
    return [...atRisk(trial)].every((id) => risky!.has(id));
  };
  for (const p of plan.input.projects) {
    const ids = fc.input.tasks.filter((t) => t.projectId === p.id).map((t) => t.id);
    const from = projectEnd(fc.result, ids);
    if (!from || from <= now) continue;
    const open = fc.input.tasks.filter((t) => t.projectId === p.id && t.kind === "task" && fc.remaining.has(t.id)).sort((a, b) => (fc.remaining.get(b.id) ?? 0) - (fc.remaining.get(a.id) ?? 0));
    const found: Gain[] = [];
    for (const t of open) {
      const on = plan.input.assignments.filter((a) => a.taskId === t.id).map((a) => a.resourceId);
      const wanted = new Set(on.map((id) => profileOf.get(id)).filter((x): x is string => !!x));
      if (!wanted.size) continue;
      let best: Gain | null = null;
      for (const c of plan.input.resources) {
        if (!c.profile || !wanted.has(c.profile) || on.includes(c.id)) continue;
        if (trials++ >= MAX_TRIALS) break;
        const trial = structuredClone(plan);
        if (!addToTask(trial, t.id, c.id)) continue;
        const tf = forecast(trial, now);
        const to = projectEnd(tf.result, ids);
        // Free means free: the person added must not end up with more overloaded days than before.
        if (!to || to >= from || overloadDays(tf.result, c.id) > overloadDays(fc.result, c.id)) continue;
        if (!best || to < best.to) best = { projectId: p.id, taskId: t.id, resourceId: c.id, from, to };
      }
      if (best) found.push(best);
    }
    let kept = 0;
    for (const g of found.sort((a, b) => a.to.localeCompare(b.to))) {
      if (kept >= PER_PROJECT) break;
      if (harmless(g)) { out.push(g); kept++; }
    }
  }
  return out;
}

/** Applies a suggestion on the plan given if it still gains time; false, leaving the plan alone, when it does not. */
export function applyGain(plan: Plan, gain: Gain, now: string): boolean {
  if (!gains(plan, now).some((g) => g.taskId === gain.taskId && g.resourceId === gain.resourceId)) return false;
  return addToTask(plan, gain.taskId, gain.resourceId);
}
