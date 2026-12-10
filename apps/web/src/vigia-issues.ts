/**
 * Vigía on a row of the sheet: for something that does not hold together (a person asked for more than their day
 * because tasks overlap, a start that cannot be kept), the ways out that really work. Each one is tried on a copy of
 * the plan and kept only when nobody ends up more over capacity than before. Nothing is applied until the lead says so.
 */
import type { ScheduleResult } from "@alinear/scheduling";
import { addDependency, awayBetween, compute, rebalance, resequence, setStart, type Issue, type Plan } from "./model.ts";
import { overload, overloadWorse } from "./vigia-gains.ts";

export type Fix =
  /** One task waits for the other to finish. */
  | { kind: "after"; taskId: string; afterId: string }
  /** The person splits their day between the tasks that overlap. */
  | { kind: "share"; resourceId: string; parts: Array<{ taskId: string; percent: number }> }
  /** Somebody else takes the task. */
  | { kind: "handover"; taskId: string; fromId: string; toId: string }
  /** The start typed is taken off: the task goes where its links put it. */
  | { kind: "free_start"; taskId: string };

export interface Way {
  fix: Fix;
  /** End of the project of the row, before and after. */
  end: { from: string | null; to: string | null };
  /** False when the person is still asked for too much on those days, only less. */
  cleared: boolean;
}

const endOf = (plan: Plan, r: ScheduleResult, projectId: string): string | null => {
  let end: string | null = null;
  for (const t of plan.input.tasks) { if (t.projectId !== projectId) continue; const f = r.tasks[t.id]?.finish ?? null; if (f && (!end || f > end)) end = f; }
  return end;
};

/** Minutes a person is asked beyond their day between two dates, over every project. */
function excess(r: ScheduleResult, resourceId: string, from: string, to: string): number {
  let n = 0;
  for (const c of r.conflicts) if (c.code === "demand_overflow" && c.scope === "resource" && c.resourceId === resourceId && c.date >= from && c.date <= to) n += c.excessMinutes;
  return n;
}

/** Applies a way out to the plan. False when the plan has changed and it no longer fits. */
export function applyFix(plan: Plan, fix: Fix): boolean {
  const task = (id: string) => plan.input.tasks.find((t) => t.id === id);
  if (fix.kind === "free_start") return setStart(plan, fix.taskId, null);
  if (fix.kind === "after") {
    const between = (d: { predecessorId: string; successorId: string }) => (d.predecessorId === fix.afterId && d.successorId === fix.taskId) || (d.predecessorId === fix.taskId && d.successorId === fix.afterId);
    const gone = new Set(plan.input.dependencies.filter(between).map((d) => d.id));
    const kept = plan.input.dependencies;
    plan.input.dependencies = kept.filter((d) => !gone.has(d.id));
    if (addDependency(plan, fix.afterId, fix.taskId) !== null || !plan.input.dependencies.some((d) => d.predecessorId === fix.afterId && d.successorId === fix.taskId)) { plan.input.dependencies = kept; return false; }
    if (plan.queue) plan.queue.auto = plan.queue.auto.filter((id) => !gone.has(id));
    resequence(plan);
    return true;
  }
  if (fix.kind === "share") {
    let done = false;
    for (const p of fix.parts) {
      const a = plan.input.assignments.find((x) => x.taskId === p.taskId && x.resourceId === fix.resourceId);
      if (!a) return false;
      a.mode = { kind: "percent", percent: p.percent };
      done = true;
    }
    return done;
  }
  const a = plan.input.assignments.find((x) => x.taskId === fix.taskId && x.resourceId === fix.fromId);
  if (!a || !task(fix.taskId) || !plan.input.resources.some((r) => r.id === fix.toId) || plan.input.assignments.some((x) => x.taskId === fix.taskId && x.resourceId === fix.toId)) return false;
  a.resourceId = fix.toId;
  resequence(plan);
  return true;
}

/** The ways out of an issue that hold, best first: the ones that clear it, then the earliest end of the project. */
export function waysOut(plan: Plan, issue: Issue): Way[] {
  if (issue.kind === "unplaced") return [];
  const task = plan.input.tasks.find((t) => t.id === issue.taskId);
  if (!task) return [];
  const before = compute(plan).result;
  const load = overload(before);
  const from = endOf(plan, before, task.projectId);
  const fixes: Fix[] = [];
  if (issue.kind === "start_pushed") fixes.push({ kind: "free_start", taskId: issue.taskId });
  else if (issue.kind === "away") {
    // Somebody who is there on those days takes the task: of the same profile, when the person has one.
    const mine = plan.input.resources.find((r) => r.id === issue.resourceId)?.profile;
    for (const r of plan.input.resources) {
      if (r.id === issue.resourceId || (mine && r.profile !== mine) || plan.input.assignments.some((a) => a.taskId === issue.taskId && a.resourceId === r.id)) continue;
      fixes.push({ kind: "handover", taskId: issue.taskId, fromId: issue.resourceId, toId: r.id });
    }
  } else {
    const open = (id: string) => { const t = plan.input.tasks.find((x) => x.id === id); return !!t && t.kind === "task" && (t.percentComplete ?? 0) < 100; };
    for (const other of issue.otherIds) {
      if (plan.input.tasks.find((t) => t.id === other)?.projectId !== task.projectId) continue;
      if (open(issue.taskId)) fixes.push({ kind: "after", taskId: issue.taskId, afterId: other });
      if (open(other)) fixes.push({ kind: "after", taskId: other, afterId: issue.taskId });
    }
    const all = [issue.taskId, ...issue.otherIds].filter(open);
    const percent = Math.floor(100 / Math.max(2, all.length));
    const parts = all.filter((id) => plan.input.assignments.some((a) => a.taskId === id && a.resourceId === issue.resourceId && (a.mode.kind !== "percent" || a.mode.percent > percent))).map((taskId) => ({ taskId, percent }));
    if (parts.length) fixes.push({ kind: "share", resourceId: issue.resourceId, parts });
    if (open(issue.taskId)) {
      const mine = plan.input.resources.find((r) => r.id === issue.resourceId)?.profile;
      for (const r of plan.input.resources) {
        if (r.id === issue.resourceId || (mine && r.profile !== mine)) continue;
        fixes.push({ kind: "handover", taskId: issue.taskId, fromId: issue.resourceId, toId: r.id });
      }
    }
  }
  const out: Way[] = [];
  for (const fix of fixes) {
    const copy = structuredClone(plan);
    if (!applyFix(copy, fix)) continue;
    rebalance(copy);
    const after = compute(copy).result;
    if (issue.kind === "away" && fix.kind === "handover") {
      const s = after.tasks[issue.taskId];
      if (!s?.start || !s.finish || awayBetween(copy, fix.toId, s.start.slice(0, 10), s.finish.slice(0, 10)).length) continue;
    }
    if (overloadWorse(load, overload(after))) continue;
    let cleared = true;
    if (issue.kind === "overlap") {
      // The days move with the fix, so the person is looked at over the whole stretch the tasks now take.
      const ids = [issue.taskId, ...issue.otherIds];
      const was = excess(before, issue.resourceId, "0000", "9999"), now = excess(after, issue.resourceId, "0000", "9999");
      if (now >= was) continue;
      const days = new Set(ids.flatMap((id) => Object.values(after.assignments).filter((a) => a.taskId === id && a.resourceId === issue.resourceId).flatMap((a) => a.distribution.map((d) => d.date))));
      cleared = !after.conflicts.some((c) => c.code === "demand_overflow" && c.scope === "resource" && c.resourceId === issue.resourceId && days.has(c.date) && c.taskIds.some((id) => ids.includes(id)));
    }
    out.push({ fix, end: { from, to: endOf(copy, after, task.projectId) }, cleared });
  }
  return out.sort((a, b) => Number(b.cleared) - Number(a.cleared) || (a.end.to ?? "").localeCompare(b.end.to ?? "")).slice(0, 6);
}
