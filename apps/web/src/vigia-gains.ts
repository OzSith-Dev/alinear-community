/**
 * Vigía's suggestions to deliver sooner, for each project still open. Two kinds, compared side by side:
 *
 * - "add": a person who is free and shares a profile with someone on a task joins it.
 * - "parallel": a whole task that waits its turn behind other work of the same person goes to a free person with the
 *   same profile, who does it next to that work. Where each person does one task after another, the task leaves the
 *   first person's row of work and joins the other's; links typed or drawn by hand stay as they are.
 * - "reorder": the same team, with work that was waiting for a date (not for another task) started earlier, next to
 *   or ahead of other work. Links between tasks are never removed or loosened: the only wait a suggestion lifts is a
 *   start date kept on the task itself, only when that start was said to be a wait that can be lifted (never a
 *   "not before" that stands for an access, an approval or a supplier, nor a date whose origin nobody knows), and
 *   only for work nobody has begun.
 *
 * Pure, on copies: nothing changes until the lead applies one. A suggestion is kept only when the end of the project
 * the engine works out is earlier, nobody is asked on any day for more than they already were (person by person and
 * day by day), every protected commitment reads exactly as before, and no promised date that holds today is put at
 * risk. Applying works the suggestions out again on the plan as it is then.
 */

import { addDays, type ScheduleResult } from "@alinear/scheduling";
import { addToTask, markStart, rebalance, resequence, startKind, workingMinutes, type Plan, type StartKind } from "./model.ts";
import { forecast, missingOf, protectedIntact, scopeLeaves, statusAll, type Assessment, type Forecast, type Missing } from "./vigia.ts";

/** A promised delivery whose work would end at another moment. Protected ones never appear: they are left as they are. */
export interface GainImpact { commitmentId: string; from: string | null; to: string | null }
/** A task that would start earlier: `to` becomes the start date kept on the task once applied. */
export interface GainMove { taskId: string; resourceIds: string[]; from: string; to: string }
/** Why an option is the recommended one of its project: it ends on an earlier day, or on the same day with less. */
export type GainReason = "sooner" | "capacity" | "changes";

interface GainBase {
  projectId: string;
  /** End of the project today and with the suggestion (local date-times), and the working time between them. */
  from: string;
  to: string;
  gainedMinutes: number;
  /** Hours asked of people who were not on the work: 0 when the same team does it. */
  addedMinutes: number;
  impacts: GainImpact[];
  /** Protected commitments checked as untouched. */
  protectedIds: string[];
  recommended: GainReason | null;
}
export type Gain =
  | (GainBase & { kind: "add"; taskId: string; resourceId: string })
  | (GainBase & { kind: "parallel"; taskId: string; fromId: string; toId: string; start: { from: string; to: string } })
  | (GainBase & { kind: "reorder"; moves: GainMove[] });

/**
 * Why a project gets no suggestion to end sooner. A suggestion compares against where the project ends today; when
 * that end cannot be trusted, an earlier one would be a gain over a date that was never going to happen.
 *  - "at_risk": a delivery promised in it does not fit: the ways to rescue it come first.
 *  - "needs_update": hours left unknown, or work with nobody on it.
 *  - "overloaded": somebody on it is asked for more than their day, so the end worked out from the links is not real.
 */
export interface GainHold {
  projectId: string;
  reason: "at_risk" | "needs_update" | "overloaded";
  commitmentIds: string[];
  missing: Missing[];
  resourceIds: string[];
  /** The conflict that stays open, for "overloaded": who is asked for how many minutes over their day, and when. */
  overloads: Overload[];
}
export interface Overload { resourceId: string; date: string; minutes: number }

/** A start kept on a task that is still ahead: what holds it, and whether a suggestion may lift it. */
export interface KeptStart { taskId: string; projectId: string; start: string; kind: StartKind | "unknown" }

/** How many trial plans are scheduled at most for each kind; big plans get suggestions for their largest tasks first. */
const MAX_TRIALS = 60;
const PER_PROJECT = 3;
/** How many days ahead a waiting task is tried on. */
const MAX_DAYS = 14;

/** Minutes over capacity by person and day (and by project, where hours were set aside for one). */
export function overload(r: ScheduleResult): Map<string, number> {
  const out = new Map<string, number>();
  for (const c of r.conflicts) {
    if (c.code !== "demand_overflow") continue;
    const key = `${c.scope}|${c.projectId ?? ""}|${c.resourceId}|${c.date}`;
    out.set(key, (out.get(key) ?? 0) + c.excessMinutes);
  }
  return out;
}

/** True when someone is over capacity on a day they were not, or by more than they were. Fewer days elsewhere do not make up for it. */
export function overloadWorse(before: Map<string, number>, after: Map<string, number>): boolean {
  for (const [key, minutes] of after) if (minutes > (before.get(key) ?? 0)) return true;
  return false;
}

function projectEnd(r: ScheduleResult, ids: string[]): string | null {
  let end: string | null = null;
  for (const id of ids) { const f = r.tasks[id]?.finish ?? null; if (f && (!end || f > end)) end = f; }
  return end;
}

export { workingMinutes };

/** Hands a whole task from one person to another, and lets the automatic order follow. */
function handOver(plan: Plan, taskId: string, fromId: string, toId: string): boolean {
  const mine = plan.input.assignments.filter((a) => a.taskId === taskId);
  const a = mine.find((x) => x.resourceId === fromId);
  if (!a || mine.some((x) => x.resourceId === toId) || !plan.input.resources.some((r) => r.id === toId)) return false;
  a.resourceId = toId;
  resequence(plan);
  rebalance(plan);
  return true;
}

const key = (g: Gain): string => (g.kind === "add" ? `add|${g.taskId}|${g.resourceId}` : g.kind === "parallel" ? `parallel|${g.taskId}|${g.fromId}|${g.toId}` : `reorder|${g.moves.map((m) => `${m.taskId}>${m.to}`).join()}`);

/**
 * The projects that get no suggestion at `now`, and why. `assessed` may be given when the commitments were already
 * assessed at that clock.
 */
export function gainHolds(plan: Plan, now: string, fc: Forecast = forecast(plan, now), assessed: Assessment[] = statusAll(plan, now)): GainHold[] {
  const out: GainHold[] = [];
  const projectOf = new Map(plan.input.tasks.map((t) => [t.id, t.projectId] as const));
  const over = new Set<string>();
  const days = new Map<string, Overload>();
  for (const c of fc.result.conflicts) {
    if (c.code !== "demand_overflow") continue;
    over.add(c.resourceId);
    // A person's whole day; the same day counted again inside one project is the same hours, not more.
    if (c.scope === "resource") days.set(`${c.resourceId}|${c.date}`, { resourceId: c.resourceId, date: c.date, minutes: c.excessMinutes });
  }
  const overloadsOf = (ids: string[]): Overload[] => [...days.values()].filter((d) => ids.includes(d.resourceId)).sort((a, b) => a.date.localeCompare(b.date) || a.resourceId.localeCompare(b.resourceId));
  for (const p of plan.input.projects) {
    const open = fc.input.tasks.filter((t) => t.projectId === p.id && t.kind === "task" && (fc.remaining.has(t.id) || fc.stale.has(t.id))).map((t) => t.id);
    if (!open.length) continue;
    const mine = (plan.commitments ?? []).filter((c) => scopeLeaves(plan, c.taskId).some((id) => projectOf.get(id) === p.id));
    const status = (id: string) => assessed.find((a) => a.commitmentId === id)?.status;
    const missing = missingOf(plan, fc, plan.input.tasks.filter((t) => t.projectId === p.id && t.kind === "task").map((t) => t.id));
    const risky = mine.filter((c) => status(c.id) === "at_risk").map((c) => c.id);
    const people = [...new Set(plan.input.assignments.filter((a) => open.includes(a.taskId)).map((a) => a.resourceId))].filter((id) => over.has(id));
    if (missing.length) out.push({ projectId: p.id, reason: "needs_update", commitmentIds: mine.filter((c) => status(c.id) === "needs_update").map((c) => c.id), missing, resourceIds: [], overloads: [] });
    else if (risky.length) out.push({ projectId: p.id, reason: "at_risk", commitmentIds: risky, missing: [], resourceIds: [], overloads: [] });
    else if (people.length) out.push({ projectId: p.id, reason: "overloaded", commitmentIds: [], missing: [], resourceIds: people, overloads: overloadsOf(people) });
  }
  return out;
}

/** The starts kept on tasks not begun that are still ahead at `now`, project by project: what a reorder may or may not lift. */
export function keptStarts(plan: Plan, now: string): KeptStart[] {
  return plan.input.tasks
    .filter((t) => t.kind === "task" && !!t.startNoEarlierThan && t.startNoEarlierThan > now && !t.actualStart && (t.percentComplete ?? 0) === 0 && !(plan.timeLog ?? []).some((e) => e.taskId === t.id))
    .map((t) => ({ taskId: t.id, projectId: t.projectId, start: t.startNoEarlierThan!, kind: startKind(plan, t.id) ?? "unknown" }));
}

/**
 * Every suggestion for each project still open at `now`, the recommended one of each project first. Projects whose
 * end today cannot be trusted get none: see `gainHolds`.
 */
export function gains(plan: Plan, now: string, assessed?: Assessment[], only?: Gain): Gain[] {
  const fc = forecast(plan, now);
  const base = overload(fc.result);
  const held = new Set(gainHolds(plan, now, fc, assessed).map((h) => h.projectId));
  const profileOf = new Map(plan.input.resources.map((r) => [r.id, r.profile] as const));
  const commitments = plan.commitments ?? [];
  const protectedIds = commitments.filter((c) => c.protected).map((c) => c.id);
  const endOf = (f: Forecast, taskId: string): string | null =>
    f.result.tasks[taskId]?.finish ?? scopeLeaves(plan, taskId).map((id) => f.result.tasks[id]?.finish ?? null).reduce((a: string | null, b) => (a === null ? b : b === null ? a : a > b ? a : b), null);
  let risky: Set<string> | null = null;
  const atRisk = (p: Plan): Set<string> => new Set(statusAll(p, now).filter((a) => a.status === "at_risk").map((a) => a.commitmentId));
  /** The checks that cost the most, kept for the candidates that already end sooner without overloading anyone. */
  const safe = (trial: Plan): boolean => {
    if (!commitments.length) return true;
    if (!protectedIntact(plan, trial, now, undefined, { before: fc })) return false;
    risky ??= assessed ? new Set(assessed.filter((a) => a.status === "at_risk").map((a) => a.commitmentId)) : atRisk(plan);
    return [...atRisk(trial)].every((id) => risky!.has(id));
  };
  const impactsOf = (tf: Forecast): GainImpact[] => commitments
    .filter((c) => !c.protected)
    .map((c) => ({ commitmentId: c.id, from: endOf(fc, c.taskId), to: endOf(tf, c.taskId) }))
    .filter((x) => x.from !== x.to);

  const out: Gain[] = [];
  let trials = 0;
  for (const p of plan.input.projects) {
    if (held.has(p.id) || (only && only.projectId !== p.id)) continue;
    const ids = fc.input.tasks.filter((t) => t.projectId === p.id).map((t) => t.id);
    const from = projectEnd(fc.result, ids);
    if (!from || from <= now) continue;
    const common = (tf: Forecast, to: string, addedMinutes: number): GainBase =>
      ({ projectId: p.id, from, to, gainedMinutes: workingMinutes(plan, to, from), addedMinutes, impacts: impactsOf(tf), protectedIds, recommended: null });
    const open = fc.input.tasks.filter((t) => t.projectId === p.id && t.kind === "task" && fc.remaining.has(t.id)).sort((a, b) => (fc.remaining.get(b.id) ?? 0) - (fc.remaining.get(a.id) ?? 0));

    // ---- add a person ----
    const found: Gain[] = [];
    for (const t of open) {
      if (only && (only.kind !== "add" || only.taskId !== t.id)) continue;
      const on = plan.input.assignments.filter((a) => a.taskId === t.id).map((a) => a.resourceId);
      const wanted = new Set(on.map((id) => profileOf.get(id)).filter((x): x is string => !!x));
      if (!wanted.size) continue;
      let best: { gain: Gain; trial: Plan } | null = null;
      for (const c of plan.input.resources) {
        if (!c.profile || !wanted.has(c.profile) || on.includes(c.id)) continue;
        if (trials++ >= MAX_TRIALS) break;
        const trial = structuredClone(plan);
        if (!addToTask(trial, t.id, c.id)) continue;
        const tf = forecast(trial, now);
        const to = projectEnd(tf.result, ids);
        if (!to || to >= from || overloadWorse(base, overload(tf.result))) continue;
        if (!best || to < best.gain.to) best = { trial, gain: { kind: "add", taskId: t.id, resourceId: c.id, ...common(tf, to, tf.shares.get(`${t.id}|${c.id}`) ?? 0) } };
      }
      if (best && safe(best.trial)) found.push(best.gain);
    }
    const options = found.sort((a, b) => a.to.localeCompare(b.to)).slice(0, PER_PROJECT);

    // ---- hand a whole task to someone free, to run next to the rest ----
    const begun = (id: string): boolean => { const t = plan.input.tasks.find((x) => x.id === id); return !t || (t.percentComplete ?? 0) > 0 || !!t.actualStart || (plan.timeLog ?? []).some((e) => e.taskId === id); };
    const side: Gain[] = [];
    for (const t of open) {
      if (begun(t.id) || (only && (only.kind !== "parallel" || only.taskId !== t.id))) continue;
      const on = plan.input.assignments.filter((a) => a.taskId === t.id).map((a) => a.resourceId);
      let best: { gain: Gain; trial: Plan } | null = null;
      for (const fromId of on) {
        const profile = profileOf.get(fromId);
        if (!profile) continue;
        for (const c of plan.input.resources) {
          if (c.profile !== profile || on.includes(c.id)) continue;
          if (trials++ >= MAX_TRIALS * 2) break;
          const trial = structuredClone(plan);
          if (!handOver(trial, t.id, fromId, c.id)) continue;
          const tf = forecast(trial, now);
          const to = projectEnd(tf.result, ids);
          const was = fc.result.tasks[t.id]?.start ?? null, start = tf.result.tasks[t.id]?.start ?? null;
          if (!to || to >= from || !was || !start || overloadWorse(base, overload(tf.result))) continue;
          if (!best || to < best.gain.to) best = { trial, gain: { kind: "parallel", taskId: t.id, fromId, toId: c.id, start: { from: was, to: start }, ...common(tf, to, tf.shares.get(`${t.id}|${c.id}`) ?? 0) } };
        }
      }
      if (best && safe(best.trial)) side.push(best.gain);
    }
    options.push(...side.sort((a, b) => a.to.localeCompare(b.to)).slice(0, PER_PROJECT));

    // ---- the same team, in another order ----
    const again = only && only.kind !== "reorder" ? null : reorder(plan, now, fc, base, p.id, ids, from);
    if (again && safe(again.trial)) options.push({ kind: "reorder", moves: again.moves, ...common(again.tf, again.to, 0) });

    // ---- which one ----
    const changes = (g: Gain): number => (g.kind === "reorder" ? g.moves.length : 1);
    const day = (g: Gain): string => g.to.slice(0, 10);
    options.sort((a, b) => day(a).localeCompare(day(b)) || a.addedMinutes - b.addedMinutes || changes(a) - changes(b) || a.to.localeCompare(b.to));
    const [first, second] = options;
    if (first && second) {
      first.recommended = day(first) < day(second) ? "sooner" : first.addedMinutes < second.addedMinutes ? "capacity" : changes(first) < changes(second) ? "changes" : null;
    }
    out.push(...options);
  }
  return out;
}

/**
 * Work of one project that waits for a date and could start earlier with the people it already has. Each waiting
 * task is tried on the days before its date, the earliest first, and stays where nobody ends up over capacity. Moves
 * that do not bring the end of the project forward are then taken back, so what is left is only what gains time.
 */
function reorder(plan: Plan, now: string, fc: Forecast, base: Map<string, number>, projectId: string, ids: string[], from: string): { trial: Plan; tf: Forecast; to: string; moves: GainMove[] } | null {
  const begun = (taskId: string): boolean => {
    const t = plan.input.tasks.find((x) => x.id === taskId);
    return !t || (t.percentComplete ?? 0) > 0 || !!t.actualStart || (plan.timeLog ?? []).some((e) => e.taskId === taskId);
  };
  // Waiting for a date: the start kept on the task is what holds it, it is still ahead, and somebody said it is a
  // wait that can be lifted. A start that is a must, or whose origin nobody knows, stays where it is.
  const waiting = plan.input.tasks
    .filter((t) => t.projectId === projectId && t.kind === "task" && fc.remaining.has(t.id) && !!t.startNoEarlierThan && t.startNoEarlierThan > now && startKind(plan, t.id) === "flexible" && !begun(t.id) && !!fc.result.tasks[t.id]?.start)
    .sort((a, b) => a.startNoEarlierThan!.localeCompare(b.startNoEarlierThan!));
  if (!waiting.length) return null;

  let trial = structuredClone(plan);
  let trials = 0;
  const moved: string[] = [];
  for (const w of waiting) {
    const was = fc.result.tasks[w.id]!.start!;
    for (let i = 0, date = now.slice(0, 10); i < MAX_DAYS && trials < MAX_TRIALS; i++, date = addDays(date, 1)) {
      const at = i === 0 ? now : `${date}T00:00`;
      if (at >= was) break;
      trials++;
      const next = structuredClone(trial);
      const t = next.input.tasks.find((x) => x.id === w.id)!;
      t.startNoEarlierThan = at;
      const tf = forecast(next, now);
      const start = tf.result.tasks[w.id]?.start ?? null;
      if (!start || start >= was || overloadWorse(base, overload(tf.result))) continue;
      t.startNoEarlierThan = start;
      trial = next;
      moved.push(w.id);
      break;
    }
  }
  if (!moved.length) return null;
  let tf = forecast(trial, now);
  let to = projectEnd(tf.result, ids);
  if (!to || to >= from) return null;
  // Take back what does not count: a task brought forward that leaves the end where it was is not a suggestion.
  for (const id of [...moved].reverse()) {
    const next = structuredClone(trial);
    next.input.tasks.find((x) => x.id === id)!.startNoEarlierThan = plan.input.tasks.find((x) => x.id === id)!.startNoEarlierThan!;
    const nf = forecast(next, now);
    if (projectEnd(nf.result, ids) !== to || overloadWorse(base, overload(nf.result))) continue;
    trial = next; tf = nf;
    moved.splice(moved.indexOf(id), 1);
  }
  if (!moved.length) return null;
  const moves: GainMove[] = moved.map((id) => ({
    taskId: id,
    resourceIds: plan.input.assignments.filter((a) => a.taskId === id).map((a) => a.resourceId),
    from: fc.result.tasks[id]!.start!,
    to: trial.input.tasks.find((x) => x.id === id)!.startNoEarlierThan!,
  }));
  return { trial, tf, to, moves };
}

/**
 * Applies a suggestion on the plan given (a draft the caller owns). The suggestions are worked out again on that very
 * plan and the change is made only if the same one is still there; false, leaving the plan alone, when it is not.
 */
export function applyGain(plan: Plan, gain: Gain, now: string): boolean {
  // Only the suggestion seen is worked out again, on the plan as it is at this moment.
  const fresh = gains(plan, now, undefined, gain).find((g) => key(g) === key(gain));
  if (!fresh) return false;
  if (fresh.kind === "add") return addToTask(plan, fresh.taskId, fresh.resourceId);
  if (fresh.kind === "parallel") return handOver(plan, fresh.taskId, fresh.fromId, fresh.toId);
  for (const m of fresh.moves) { const t = plan.input.tasks.find((x) => x.id === m.taskId); if (t) { t.startNoEarlierThan = m.to; markStart(plan, t.id, "flexible"); } }
  return true;
}
