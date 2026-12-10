/**
 * Vigía: can a promised date still be kept, and until when is there a way out?
 *
 * Everything here is pure and works on copies. It reuses the scheduling engine for what the engine knows (calendars,
 * absences, dependencies, where the rest of the plan sits day by day) and adds the one thing the engine never does on
 * its own: adding up, person by person, the hours still to do before a date against the hours that person really has
 * free before it. The engine reports over-allocation and never levels; Vigía does not level either. It measures the
 * gap, tries the options on a copy and says until when each one works. The lead decides.
 *
 * Rules that always hold, so no option can break them:
 *  - no overtime: capacity is the working calendar of each person, minus absences;
 *  - nothing else moves: the rest of the plan (every task outside the commitment) stays where it is planned, which
 *    is what keeps a protected commitment intact; `protectedIntact` proves it for a simulated option;
 *  - a protected commitment has first call on its people: when it is the one assessed, only the work of other
 *    protected commitments counts as taken. Everything else waits for it, not the other way round.
 *
 * Limits of this first version, stated rather than hidden: the capacity check treats the tasks of a commitment as
 * work the assigned person can do in any order inside the window (dependencies are checked separately, with the
 * engine), and the rest of a person's day is taken from the start of the day, as the engine distributes it.
 */

import {
  addDays, calendarIntervalsOn, intersectIntervals, lagRule, normalizeIntervals, resourceIntervalsOn, subtractIntervals, schedule, splitLocalDateTime, makeLocalDateTime,
  type ScheduleInput, type ScheduleResult, type Task, type TimeInterval,
} from "@alinear/scheduling";
import { TENANT, calendarOf, markStart, rebalance, resequence, startKind, type Commitment, type Plan } from "./model.ts";

// ------------------------------------------------------------------ what is left to do

/**
 * Hours still to do on a task, or null when nobody can tell reliably:
 *  - an estimate given by a person counts while no hours were logged after it;
 *  - without an estimate, an untouched task still has all its hours and a task at 100 % has none;
 *  - anything else (started, no estimate; or hours logged after the estimate) needs an update.
 * Logged hours are never subtracted from the plan to guess what is left.
 */
export function remainingOf(plan: Plan, task: Task): number | null {
  if (task.kind !== "task") return 0;
  const est = plan.remaining?.[task.id];
  const lastEntry = (plan.timeLog ?? []).filter((e) => e.taskId === task.id).reduce<string | null>((m, e) => (m === null || e.date > m ? e.date : m), null);
  if (est) return lastEntry !== null && lastEntry > est.asOf ? null : Math.max(0, Math.round(est.minutes));
  const pct = task.percentComplete ?? 0;
  if (pct >= 100) return 0;
  if (pct === 0 && lastEntry === null) return task.workMinutes;
  return null;
}

export interface Forecast {
  /** The plan from `now` on: only what is left, never earlier than now nor than where it was planned. */
  input: ScheduleInput;
  result: ScheduleResult;
  /** Minutes left by task id (leaf tasks still open). */
  remaining: Map<string, number>;
  /** Minutes left of each person on each task: `${taskId}|${resourceId}`. */
  shares: Map<string, number>;
  /** Tasks whose remaining hours are a guess because they need an update. */
  stale: Set<string>;
}

/** Shares `minutes` between the people of a task in the proportion of their planned hours, in whole minutes. */
function split(minutes: number, weights: number[]): number[] {
  const total = weights.reduce((n, w) => n + w, 0);
  const out = weights.map((w) => (total > 0 ? Math.floor((minutes * w) / total) : Math.floor(minutes / weights.length)));
  if (out.length) out[0]! += minutes - out.reduce((n, w) => n + w, 0);
  return out;
}

/** Builds and schedules the plan as it stands at `now` (a local date-time), on a copy. */
export function forecast(plan: Plan, now: string): Forecast {
  const planned = schedule(plan.input);
  const src = plan.input;
  const remaining = new Map<string, number>();
  const stale = new Set<string>();
  for (const t of src.tasks) {
    if (t.kind !== "task") continue;
    let rem = remainingOf(plan, t);
    if (rem === null) { stale.add(t.id); rem = Math.round((t.workMinutes * (100 - (t.percentComplete ?? 0))) / 100); }
    if (rem > 0) remaining.set(t.id, rem);
  }
  // A section stays while something under it is still open; a milestone stays until it is marked as reached.
  const children = new Map<string, Task[]>();
  for (const t of src.tasks) if (t.parentId) (children.get(t.parentId) ?? children.set(t.parentId, []).get(t.parentId)!).push(t);
  const open = (t: Task): boolean => (t.kind === "task" ? remaining.has(t.id) : t.kind === "milestone" ? (t.percentComplete ?? 0) < 100 : (children.get(t.id) ?? []).some(open));
  const kept = new Set(src.tasks.filter(open).map((t) => t.id));

  const shares = new Map<string, number>();
  const tasks: Task[] = [];
  const assignments: ScheduleInput["assignments"] = [];
  for (const t of src.tasks) {
    if (!kept.has(t.id)) continue;
    if (t.kind !== "task") { tasks.push({ ...t }); continue; }
    const { actualStart: _s, actualFinish: _f, ...rest } = t;
    const was = planned.tasks[t.id]?.start ?? null;
    const floor = [now, was, t.startNoEarlierThan].filter((x): x is string => !!x).sort().pop()!;
    const rem = remaining.get(t.id)!;
    tasks.push({ ...rest, workMinutes: rem, startNoEarlierThan: floor });
    const mine = src.assignments.filter((a) => a.taskId === t.id);
    split(rem, mine.map((a) => a.workMinutes)).forEach((m, i) => {
      const a = mine[i]!;
      shares.set(`${t.id}|${a.resourceId}`, (shares.get(`${t.id}|${a.resourceId}`) ?? 0) + m);
      if (m > 0) assignments.push({ ...a, workMinutes: m });
    });
  }
  const input: ScheduleInput = {
    ...src, tasks, assignments,
    dependencies: src.dependencies.filter((d) => kept.has(d.predecessorId) && kept.has(d.successorId)),
  };
  return { input, result: schedule(input), remaining, shares, stale };
}

// ------------------------------------------------------------------ scope of a commitment

/**
 * The leaf tasks a commitment answers for: the task itself, everything under a section, or, for a milestone, the
 * tasks it waits for (followed back through the links).
 */
export function scopeLeaves(plan: Plan, taskId: string): string[] {
  const byId = new Map(plan.input.tasks.map((t) => [t.id, t] as const));
  const out = new Set<string>();
  const seen = new Set<string>();
  const visit = (id: string, back: boolean): void => {
    if (seen.has(`${id}${back ? "<" : ""}`)) return;
    seen.add(`${id}${back ? "<" : ""}`);
    const t = byId.get(id);
    if (!t) return;
    if (t.kind === "task") out.add(id);
    if (t.kind === "summary") for (const c of plan.input.tasks) if (c.parentId === id) visit(c.id, back);
    if (t.kind === "milestone" || back) for (const d of plan.input.dependencies) if (d.successorId === id) visit(d.predecessorId, true);
  };
  visit(taskId, false);
  return [...out];
}

// ------------------------------------------------------------------ free time of a person

interface Free {
  /** Free working intervals of a person on a date, after the rest of the plan took its part of the day. */
  on: (resourceId: string, date: string) => TimeInterval[];
}

const total = (ivs: TimeInterval[]): number => ivs.reduce((n, iv) => n + iv.end - iv.start, 0);

function dropFirst(ivs: TimeInterval[], minutes: number): TimeInterval[] {
  const out: TimeInterval[] = [];
  let left = minutes;
  for (const iv of ivs) {
    const len = iv.end - iv.start;
    if (left >= len) { left -= len; continue; }
    out.push({ start: iv.start + left, end: iv.end });
    left = 0;
  }
  return out;
}

/** The first `minutes` of a day's working intervals from `from` (a minute of the day) on. */
function takeFrom(ivs: TimeInterval[], from: number, minutes: number): TimeInterval[] {
  const out: TimeInterval[] = [];
  let left = minutes;
  for (const iv of ivs) {
    if (left <= 0) break;
    const start = Math.max(iv.start, from);
    if (start >= iv.end) continue;
    const end = Math.min(iv.end, start + left);
    out.push({ start, end });
    left -= end - start;
  }
  return out;
}

/**
 * Free time once the tasks outside `scope` have their planned part of each day; with `only`, just those tasks do.
 * Each part sits where the engine lays it out: from the start of the assignment on its first day, from the start of
 * the day on the others. Work booked twice over the same hours (the engine never levels) still takes its minutes, from
 * the earliest hours left that day.
 */
function freeTime(plan: Plan, fc: Forecast, scope: Set<string>, now: string, only: Set<string> | null = null): Free {
  const busy = new Map<string, Array<{ from: number; minutes: number }>>();
  for (const a of Object.values(fc.result.assignments)) {
    if (scope.has(a.taskId) || (only && !only.has(a.taskId))) continue;
    const first = a.start ? splitLocalDateTime(a.start) : null;
    for (const d of a.distribution) {
      const key = `${a.resourceId}|${d.date}`;
      (busy.get(key) ?? busy.set(key, []).get(key)!).push({ from: first && first.date === d.date ? first.minuteOfDay : 0, minutes: d.minutes });
    }
  }
  const start = splitLocalDateTime(now);
  const cache = new Map<string, TimeInterval[]>();
  return {
    on: (resourceId, date) => {
      const key = `${resourceId}|${date}`;
      let ivs = cache.get(key);
      if (!ivs) {
        if (date < start.date) ivs = [];
        else {
          const absences = plan.input.absences.filter((x) => x.resourceId === resourceId);
          const day = resourceIntervalsOn(calendarOf(plan, resourceId), absences, date);
          const parts = busy.get(key) ?? [];
          const taken = normalizeIntervals(parts.flatMap((b) => takeFrom(day, b.from, b.minutes)));
          const twice = parts.reduce((n, b) => n + b.minutes, 0) - total(taken);
          ivs = subtractIntervals(day, taken);
          // What is left of today starts now.
          if (date === start.date) ivs = intersectIntervals(ivs, [{ start: start.minuteOfDay, end: 1440 }]);
          if (twice > 0) ivs = dropFirst(ivs, twice);
        }
        cache.set(key, ivs);
      }
      return ivs;
    },
  };
}

const clip = (ivs: TimeInterval[], date: string, from: { date: string; minuteOfDay: number }, to: { date: string; minuteOfDay: number }): TimeInterval[] => {
  const lo = date === from.date ? from.minuteOfDay : 0;
  const hi = date === to.date ? to.minuteOfDay : 1440;
  return lo >= hi ? [] : intersectIntervals(ivs, [{ start: lo, end: hi }]);
};

function freeBetween(free: Free, resourceId: string, from: string, to: string): number {
  const a = splitLocalDateTime(from), b = splitLocalDateTime(to);
  let n = 0;
  for (let d = a.date; d <= b.date; d = addDays(d, 1)) n += total(clip(free.on(resourceId, d), d, a, b));
  return n;
}

const HORIZON_DAYS = 370;

/** When a person finishes `minutes` of work using only their free time from `from` on. */
function earliestFinish(free: Free, resourceId: string, from: string, minutes: number): string | null {
  if (minutes <= 0) return from;
  const a = splitLocalDateTime(from);
  let left = minutes;
  for (let d = a.date, i = 0; i < HORIZON_DAYS; d = addDays(d, 1), i++) {
    for (const iv of clip(free.on(resourceId, d), d, a, { date: "9999-12-31", minuteOfDay: 1440 })) {
      const len = iv.end - iv.start;
      if (left <= len) return makeLocalDateTime(d, iv.start + left);
      left -= len;
    }
  }
  return null;
}

/** The last moment a person can start `minutes` of work and still end by `to`, using only their free time. */
function latestStart(free: Free, resourceId: string, from: string, to: string, minutes: number): string | null {
  const a = splitLocalDateTime(from), b = splitLocalDateTime(to);
  let left = minutes;
  for (let d = b.date; d >= a.date; d = addDays(d, -1)) {
    const ivs = clip(free.on(resourceId, d), d, a, b);
    for (let i = ivs.length - 1; i >= 0; i--) {
      const iv = ivs[i]!;
      const len = iv.end - iv.start;
      if (left <= len) return makeLocalDateTime(d, iv.end - left);
      left -= len;
    }
  }
  return null;
}

// ------------------------------------------------------------------ assessment

export interface PersonLoad { resourceId: string; needMinutes: number; freeMinutes: number; gapMinutes: number }

export type Option =
  /** Keep the plan as it is and tell the client the first date that works. */
  | { kind: "accept_date"; finish: string; keepsPromise: false }
  /**
   * Hand one task over to a person who can do it and has the time. `decideBy` is the last block at which this very
   * option was checked to keep the date with the plan as it is recorded now (see `window`). `decideByOnPlan` is an
   * estimate, not a guarantee: the last moment the taker still has the hours, if the rest of the work goes on as
   * planned and is recorded.
   */
  | { kind: "reassign"; taskId: string; fromId: string; toId: string; minutes: number; started: boolean; decideBy: string; decideByOnPlan: string; window: DecisionWindow | null; finish: string; keepsPromise: true }
  /**
   * Add a person who can do the work, to take `minutes` of what is left from the one who is short: whole tasks
   * (`all`) and, where needed, part of one. It may keep the promised date or only bring the end closer (`finish`),
   * when the helper has less time than the gap.
   */
  | { kind: "share"; fromId: string; toId: string; parts: SharePart[]; minutes: number; started: boolean; decideBy: string; decideByOnPlan: string; window: DecisionWindow | null; finish: string; keepsPromise: boolean }
  /**
   * Plan again around the person who is short: their tasks go one after another (protected commitments first, then by
   * promised date), everything that waits for them follows, and the promised dates that no longer hold move to
   * where the work really ends. A protected commitment of someone else's card keeps its date.
   */
  | { kind: "replan"; resourceId: string; moves: ReplanMove[]; shifts: ReplanShift[]; projects: ReplanProject[]; finish: string; keepsPromise: boolean };

/** Why an option stops keeping the date at the first block where it no longer does. */
export type WindowClose =
  /** The clock moved and nothing was recorded: the person who is short has fewer free hours, and the gap outgrew the option. */
  | "no_progress"
  /** The person who would take the work no longer has the hours before the date. */
  | "taker_time"
  /** The links, or a protected commitment, no longer allow it. */
  | "links"
  | "other";

/**
 * Until when an option was checked to work. Each block is a full assessment of the plan exactly as it is recorded
 * (same hours left, same people, same dates) with only the clock moved: no progress is assumed in between.
 */
export interface DecisionWindow {
  /** Minutes between the blocks checked. */
  stepMinutes: number;
  /** Last block at which the very same option still kept the promised date. */
  verifiedUntil: string;
  /** First block at which it no longer did; null when it held at every block checked up to the promised date. */
  failsAt: string | null;
  closedBy: WindowClose | null;
  /** True when the check stopped at its budget of blocks while the option still held: it works at least until `verifiedUntil`. */
  atLeast: boolean;
  /** Blocks assessed, the one of `now` included. */
  blocks: number;
}

/** What a commitment is missing before anything reliable can be said about it. */
export interface Missing {
  taskId: string;
  /** "estimate": hours left unknown. "owner": hours left and nobody to do them. "unplaced": the engine could not place it. */
  kind: "estimate" | "owner" | "unplaced";
  /** Who the answer depends on: the people on the task (empty when it has no owner). */
  resourceIds: string[];
  /** Since when: the last day hours were logged on it, or the day of its last estimate; null when neither exists. */
  since: string | null;
}

export interface SharePart { taskId: string; minutes: number; all: boolean }
/** A task that starts later once a person's work is put in a row. */
export interface ReplanMove { taskId: string; from: string | null; to: string }
/** A promised date that follows the new plan. */
export interface ReplanShift { commitmentId: string; from: string; to: string }
/** Where a project ended by the links alone, and where it ends once nobody is asked for two things at once. */
export interface ReplanProject { projectId: string; from: string | null; to: string | null }

export type Assessment =
  | { status: "done"; commitmentId: string }
  | { status: "needs_update"; commitmentId: string; taskIds: string[]; missing: Missing[] }
  | {
      status: "on_track" | "at_risk";
      commitmentId: string;
      promised: string;
      needMinutes: number;
      freeMinutes: number;
      /** Hours that do not fit before the promised date, person by person. */
      gapMinutes: number;
      people: PersonLoad[];
      /** Where the links alone put the end, before looking at who is free. */
      linkedFinish: string | null;
      /** First date that works without changing anything else. */
      firstViable: string | null;
      options: Option[];
      /** False when no option keeps the promised date under the rules. */
      canKeepPromise: boolean;
      /** Protected commitments checked as untouched by every option offered. */
      protectedIds: string[];
    };

const later = (a: string | null, b: string | null): string | null => (a === null ? b : b === null ? a : a > b ? a : b);

/**
 * The earliest moment each task of a set can start, when that is later than now: a start kept on it (a must or a
 * flexible start: the forecast keeps both, and only a simulation that moves it frees the hours before it), or a link
 * typed in the plan, finish to start or start to start, from a predecessor as forecast, with its delay applied by the
 * engine's own rule. Links that touch a section count for each task under it, as in the engine. The links of the
 * automatic order are left out, because a way out of Vigía may undo them; so are links that end on a finish.
 */
function startFloors(plan: Plan, fc: Forecast, leaves: string[], now: string): Map<string, string> {
  const inSet = new Set(leaves);
  const auto = new Set(plan.queue?.auto ?? []);
  const out = new Map<string, string>();
  const raise = (id: string, at: string | null | undefined): void => { if (at && at > now && at > (out.get(id) ?? "")) out.set(id, at); };
  for (const t of plan.input.tasks) if (inSet.has(t.id)) raise(t.id, t.startNoEarlierThan);
  const kids = new Map<string, string[]>();
  for (const t of fc.input.tasks) if (t.parentId) (kids.get(t.parentId) ?? kids.set(t.parentId, []).get(t.parentId)!).push(t.id);
  const leavesOf = (id: string): string[] => (kids.has(id) ? kids.get(id)!.flatMap(leavesOf) : [id]);
  const lag = lagRule(fc.input);
  for (const d of fc.input.dependencies) {
    if (auto.has(d.id) || (d.type !== "FS" && d.type !== "SS")) continue;
    const succ = leavesOf(d.successorId).filter((id) => inSet.has(id));
    if (!succ.length) continue;
    for (const p of leavesOf(d.predecessorId)) {
      const at = d.type === "FS" ? fc.result.tasks[p]?.finish : fc.result.tasks[p]?.start;
      if (!at) continue;
      for (const id of succ) raise(id, lag(id, d.lagMinutes, at));
    }
  }
  return out;
}

/** Work of one person that can start at `from` (now, or the floor of its task). */
interface Batch { from: string; minutes: number }

/** Every moment after which some of the work is still to come: now and each later floor. */
const thresholds = (batches: Batch[], now: string): string[] => [...new Set([now, ...batches.map((b) => b.from)])].sort();

/**
 * What of the work a person can do by `to` with their free time, when each batch can only begin at its floor: the
 * least, over every threshold T, of the free time from T on plus the work that could begin before T. Without floors
 * it is their free time from now on, as before.
 */
function usableBy(free: Free, resourceId: string, batches: Batch[], now: string, to: string): number {
  return Math.min(...thresholds(batches, now).map((at) => freeBetween(free, resourceId, at, to) + batches.filter((b) => b.from < at).reduce((n, b) => n + b.minutes, 0)));
}

/** When a person ends all of the batches with their free time: the latest, over every threshold, of ending what can only begin there. */
function finishOf(free: Free, resourceId: string, batches: Batch[], now: string): string | null {
  let out: string | null = now;
  for (const at of thresholds(batches, now)) {
    const end = earliestFinish(free, resourceId, at, batches.filter((b) => b.from >= at).reduce((n, b) => n + b.minutes, 0));
    if (end === null) return null;
    out = later(out, end);
  }
  return out;
}

/** The work of each person on a set of tasks, by floor. */
function batchesOf(plan: Plan, fc: Forecast, leaves: string[], now: string, moved?: { taskId: string; fromId: string; toId: string }): Map<string, Batch[]> {
  const floors = startFloors(plan, fc, leaves, now);
  const out = new Map<string, Batch[]>();
  for (const id of leaves) {
    for (const a of plan.input.assignments) {
      if (a.taskId !== id) continue;
      const m = fc.shares.get(`${id}|${a.resourceId}`) ?? 0;
      if (m <= 0) continue;
      const who = moved && moved.taskId === id && moved.fromId === a.resourceId ? moved.toId : a.resourceId;
      (out.get(who) ?? out.set(who, []).get(who)!).push({ from: floors.get(id) ?? now, minutes: m });
    }
  }
  return out;
}

function loads(plan: Plan, fc: Forecast, leaves: string[], free: Free, now: string, promised: string, moved?: { taskId: string; fromId: string; toId: string }): Map<string, PersonLoad> {
  const out = new Map<string, PersonLoad>();
  for (const [resourceId, batches] of batchesOf(plan, fc, leaves, now, moved)) {
    const needMinutes = batches.reduce((n, b) => n + b.minutes, 0);
    // Hours before the work can start do not count for it.
    const freeMinutes = usableBy(free, resourceId, batches, now, promised);
    out.set(resourceId, { resourceId, needMinutes, freeMinutes, gapMinutes: Math.max(0, needMinutes - freeMinutes) });
  }
  return out;
}

/** The part of a forecast that belongs to a set of tasks, to compare before and after a simulated option. */
function footprint(fc: Forecast, leaves: string[]): string {
  const ids = new Set(leaves);
  return JSON.stringify({
    tasks: leaves.map((id) => [id, fc.result.tasks[id]?.start ?? null, fc.result.tasks[id]?.finish ?? null]),
    work: Object.values(fc.result.assignments).filter((a) => ids.has(a.taskId)).map((a) => [a.taskId, a.resourceId, a.distribution]).sort(),
  });
}

/** True when the forecast of every protected commitment (other than `exceptId`) is the same in both plans. */
export function protectedIntact(before: Plan, after: Plan, now: string, exceptId?: string, known: { before?: Forecast; after?: Forecast } = {}): boolean {
  // The forecasts may be handed in when the caller already worked them out at this very clock: same result, less work.
  const a = known.before ?? forecast(before, now), b = known.after ?? forecast(after, now);
  return (before.commitments ?? []).filter((c) => c.protected && c.id !== exceptId).every((c) => {
    const leaves = scopeLeaves(before, c.taskId);
    const still = (after.commitments ?? []).find((x) => x.id === c.id);
    return !!still && still.promised === c.promised && footprint(a, leaves) === footprint(b, leaves);
  });
}

// ------------------------------------------------------------------ planning again around one person

const projectEnd = (result: ScheduleResult, tasks: Task[], projectId: string): string | null =>
  tasks.filter((t) => t.projectId === projectId).map((t) => result.tasks[t.id]?.finish ?? null).reduce(later, null);

/**
 * Puts the open tasks of one person in a row, on a copy of the forecast, and reads what that does to every promised
 * date and to the end of each project. Order: what a protected commitment needs, then by promised date, then the
 * rest as it was planned; a task goes no later than anything that waits for it. Null when nothing would move.
 */
function replan(plan: Plan, fc: Forecast, resourceId: string, commitment: Commitment, now: string): Option | null {
  const commitments = [...(plan.commitments ?? []).filter((c) => c.id !== commitment.id), commitment];
  // What each task is needed for: [0 protected | 1 promised | 2 nothing, promised date].
  const rank = new Map<string, [number, string]>();
  const better = (a: [number, string], b: [number, string]): boolean => a[0] < b[0] || (a[0] === b[0] && a[1] < b[1]);
  for (const c of commitments) {
    const r: [number, string] = [c.protected ? 0 : 1, c.promised];
    for (const id of scopeLeaves(plan, c.taskId)) { const old = rank.get(id); if (!old || better(r, old)) rank.set(id, r); }
  }
  // A task inherits the urgency of whatever waits for it, straight or through a section.
  const kids = new Map<string, string[]>();
  for (const t of fc.input.tasks) if (t.parentId) (kids.get(t.parentId) ?? kids.set(t.parentId, []).get(t.parentId)!).push(t.id);
  const leavesOf = (id: string): string[] => { const k = kids.get(id); return k ? k.flatMap(leavesOf) : [id]; };
  const next = new Map<string, string[]>();
  for (const d of fc.input.dependencies) for (const a of leavesOf(d.predecessorId)) for (const b of leavesOf(d.successorId)) (next.get(a) ?? next.set(a, []).get(a)!).push(b);
  const memo = new Map<string, [number, string]>();
  const urgency = (id: string, path: Set<string>): [number, string] => {
    const done = memo.get(id);
    if (done) return done;
    let best: [number, string] = rank.get(id) ?? [2, ""];
    if (!path.has(id)) {
      path.add(id);
      for (const s of next.get(id) ?? []) { const u = urgency(s, path); if (better(u, best)) best = u; }
      path.delete(id);
    }
    memo.set(id, best);
    return best;
  };

  const mine = fc.input.assignments.filter((a) => a.resourceId === resourceId && fc.remaining.has(a.taskId)).map((a) => a.taskId);
  if (mine.length < 2) return null;
  const startOf = (id: string): string => fc.result.tasks[id]?.start ?? "9999";
  const order = [...new Set(mine)].sort((a, b) => {
    const ua = urgency(a, new Set()), ub = urgency(b, new Set());
    return ua[0] - ub[0] || ua[1].localeCompare(ub[1]) || startOf(a).localeCompare(startOf(b));
  });

  const input: ScheduleInput = { ...fc.input, tasks: fc.input.tasks.map((t) => ({ ...t })) };
  const byId = new Map(input.tasks.map((t) => [t.id, t] as const));
  let cursor = now;
  let result = fc.result;
  for (const id of order) {
    const t = byId.get(id)!;
    if (!t.startNoEarlierThan || t.startNoEarlierThan < cursor) t.startNoEarlierThan = cursor;
    result = schedule(input);
    const done = Object.values(result.assignments).find((a) => a.taskId === id && a.resourceId === resourceId)?.finish ?? result.tasks[id]?.finish ?? null;
    if (done && done > cursor) cursor = done;
  }
  const moves: ReplanMove[] = [];
  for (const id of order) {
    const from = fc.result.tasks[id]?.start ?? null, to = result.tasks[id]?.start ?? null;
    if (to && (!from || to > from)) moves.push({ taskId: id, from, to });
  }
  if (!moves.length) return null;

  const endOf = (r: ScheduleResult, c: Commitment): string | null => r.tasks[c.taskId]?.finish ?? scopeLeaves(plan, c.taskId).map((id) => r.tasks[id]?.finish ?? null).reduce(later, null);
  const shifts: ReplanShift[] = [];
  for (const c of commitments) {
    const to = endOf(result, c);
    // Someone else's protected date is not moved by this card; it keeps reading as it reads today.
    if (to && to > c.promised && (!c.protected || c.id === commitment.id)) shifts.push({ commitmentId: c.id, from: c.promised, to });
  }
  const projects: ReplanProject[] = plan.input.projects
    .map((p) => ({ projectId: p.id, from: projectEnd(fc.result, fc.input.tasks, p.id), to: projectEnd(result, input.tasks, p.id) }))
    .filter((p) => p.from !== p.to);
  const finish = endOf(result, commitment) ?? commitment.promised;
  return { kind: "replan", resourceId, moves, shifts, projects, finish, keepsPromise: finish <= commitment.promised };
}

/** Returns a copy of the plan with the option applied. The plan given is never changed. */
export function applyOption(plan: Plan, commitmentId: string, option: Option): Plan {
  const next = structuredClone(plan);
  if (option.kind === "accept_date") {
    const c = next.commitments?.find((x) => x.id === commitmentId);
    if (c) c.promised = option.finish;
  } else if (option.kind === "replan") {
    // A start Vigía puts on a task to line work up is a wait that can be lifted again; a start that was a must stays one.
    for (const m of option.moves) { const t = next.input.tasks.find((x) => x.id === m.taskId); if (t) { t.startNoEarlierThan = m.to; if (startKind(next, t.id) !== "must") markStart(next, t.id, "flexible"); } }
    for (const s of option.shifts) { const c = next.commitments?.find((x) => x.id === s.commitmentId); if (c) c.promised = s.to; }
  } else if (option.kind === "reassign") {
    for (const a of next.input.assignments) if (a.taskId === option.taskId && a.resourceId === option.fromId) a.resourceId = option.toId;
  } else {
    for (const part of option.parts) {
      const mine = next.input.assignments.filter((a) => a.taskId === part.taskId);
      const from = mine.find((a) => a.resourceId === option.fromId);
      if (!from || mine.some((a) => a.resourceId === option.toId)) continue;
      if (part.all) { from.resourceId = option.toId; continue; }
      // The hours left are shared in the proportion of the planned hours, so the helper gets the planned hours that
      // stand for `minutes` of what is left, and the person who was short keeps the rest.
      const t = next.input.tasks.find((x) => x.id === part.taskId);
      if (!t || from.workMinutes < 2) continue;
      const planned = mine.reduce((n, a) => n + a.workMinutes, 0);
      const left = remainingOf(next, t) ?? Math.round((t.workMinutes * (100 - (t.percentComplete ?? 0))) / 100);
      const fromLeft = planned > 0 ? (left * from.workMinutes) / planned : 0;
      const moved = Math.min(from.workMinutes - 1, Math.max(1, fromLeft > 0 ? Math.round((from.workMinutes * part.minutes) / fromLeft) : 0));
      from.workMinutes -= moved;
      // This split is the way out itself: it stays as worked out, whoever is free.
      next.keptSplit = [...new Set([...(next.keptSplit ?? []), part.taskId])];
      next.input.assignments.push({ id: `a${next.seq++}`, tenantId: TENANT, taskId: part.taskId, resourceId: option.toId, workMinutes: moved, mode: { ...from.mode } });
    }
  }
  // Work that changed hands leaves one person's row of tasks and joins the other's: it can now run next to it.
  if (option.kind === "reassign" || option.kind === "share") { resequence(next); rebalance(next); }
  return next;
}

/**
 * What stops a reliable answer for a set of tasks: hours left that nobody can tell, hours left with nobody to do
 * them, or work the engine could not place. With any of these, "on time" would be a guess.
 */
export function missingOf(plan: Plan, fc: Forecast, leaves: string[]): Missing[] {
  const out: Missing[] = [];
  for (const id of leaves) {
    const on = plan.input.assignments.filter((a) => a.taskId === id).map((a) => a.resourceId);
    const logged = (plan.timeLog ?? []).filter((e) => e.taskId === id).reduce<string | null>((m, e) => (m === null || e.date > m ? e.date : m), null);
    const since = logged ?? plan.remaining?.[id]?.asOf ?? null;
    if (fc.stale.has(id)) { out.push({ taskId: id, kind: "estimate", resourceIds: on, since }); continue; }
    if (!fc.remaining.has(id)) continue;
    const shared = on.reduce((n, r) => n + (fc.shares.get(`${id}|${r}`) ?? 0), 0);
    if (shared <= 0) out.push({ taskId: id, kind: "owner", resourceIds: [], since });
    else if (!fc.result.tasks[id]?.finish) out.push({ taskId: id, kind: "unplaced", resourceIds: on, since });
  }
  return out;
}

/** Minutes between the blocks at which an option is checked again, and how many blocks are checked at most. */
export const WINDOW_STEP = 60;
export const WINDOW_BLOCKS = 24;

/**
 * The instants at which options are checked again after `now`: every whole hour in which somebody of the plan is
 * at work, up to `until`. Hours when nobody works change nothing and are skipped.
 */
export function decisionBlocks(plan: Plan, now: string, until: string, max = WINDOW_BLOCKS): { blocks: string[]; complete: boolean } {
  const blocks: string[] = [];
  const start = splitLocalDateTime(now);
  const absences = new Map<string, ScheduleInput["absences"]>();
  for (const r of plan.input.resources) absences.set(r.id, plan.input.absences.filter((x) => x.resourceId === r.id));
  for (let date = start.date, i = 0; i < 62; date = addDays(date, 1), i++) {
    const day = plan.input.resources.map((r) => resourceIntervalsOn(calendarOf(plan, r.id), absences.get(r.id)!, date));
    for (let m = 0; m < 1440; m += WINDOW_STEP) {
      const at = makeLocalDateTime(date, m);
      if (at <= now) continue;
      if (at > until) return { blocks, complete: true };
      if (!day.some((ivs) => ivs.some((iv) => iv.start <= m && m < iv.end))) continue;
      if (blocks.length >= max) return { blocks, complete: false };
      blocks.push(at);
    }
  }
  return { blocks, complete: false };
}

/**
 * Checks, block by block, until when each option that keeps the date is still offered with the plan as recorded.
 * It stops at the first block where an option is gone: a later block where it would work again is never announced.
 */
function verifyWindows(plan: Plan, commitment: Commitment, now: string, options: Option[]): void {
  type Timed = Extract<Option, { kind: "reassign" | "share" }>;
  const pending = options.filter((o): o is Timed => (o.kind === "reassign" || o.kind === "share") && o.keepsPromise);
  for (const o of pending) o.window = { stepMinutes: WINDOW_STEP, verifiedUntil: now, failsAt: null, closedBy: null, atLeast: false, blocks: 1 };
  if (!pending.length) return;
  const { blocks, complete } = decisionBlocks(plan, now, commitment.promised);
  let open = [...pending];
  for (const at of blocks) {
    if (!open.length) break;
    // Only the options still open are looked for: the same answer for them, without trying every other way out.
    const a = assessAt(plan, commitment, at, false, open.length === 1 ? open[0]! : null);
    const still: Timed[] = [];
    for (const o of open) {
      const w = o.window!;
      w.blocks++;
      // The very same option: same work, same people, same hours. A bigger hand-over under the same name is another option.
      const same = sameOption(a, o);
      if (same && (same.kind === "reassign" || same.kind === "share") && same.minutes === o.minutes) { w.verifiedUntil = at; still.push(o); continue; }
      w.failsAt = at;
      if (a.status !== "at_risk") w.closedBy = "other";
      else if (a.gapMinutes > o.minutes) w.closedBy = "no_progress";
      else if (at > o.decideByOnPlan) w.closedBy = "taker_time";
      else w.closedBy = "links";
    }
    open = still;
  }
  for (const o of open) o.window!.atLeast = !complete;
  for (const o of pending) o.decideBy = o.window!.verifiedUntil;
}

/**
 * Assesses one commitment at `now` (local date-time of the plan). The commitment does not have to be saved in the
 * plan, which is how "can I promise this date?" is answered without touching anything.
 */
export function assess(plan: Plan, commitment: Commitment, now: string, windows = true): Assessment {
  const key = memoKey(plan, commitment, now, windows);
  const hit = memo.get(key);
  if (hit) return structuredClone(hit);
  const out = assessAt(plan, commitment, now, windows, null);
  { memo.set(key, structuredClone(out)); if (memo.size > MEMO_SIZE) memo.delete(memo.keys().next().value!); }
  return out;
}

/**
 * The last assessments with their windows, by the plan exactly as it is, the commitment and the clock: the screen,
 * the notices and the suggestions ask the same question several times in a row, and each answer costs a full check.
 */
const memo = new Map<string, Assessment>();
const MEMO_SIZE = 64;
/** Forgets the assessments kept: for measuring a cold run. */
export function clearAssessMemo(): void { memo.clear(); }
function memoKey(plan: Plan, commitment: Commitment, now: string, windows: boolean): string {
  const text = JSON.stringify(plan);
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return `${(h >>> 0).toString(36)}|${text.length}|${JSON.stringify(commitment)}|${now}|${windows ? "w" : ""}`;
}

/** The option a block of a window is checked for, or null to look for every option. */
type Only = Extract<Option, { kind: "reassign" | "share" }> | null;

function assessAt(plan: Plan, commitment: Commitment, now: string, windows: boolean, only: Only, statusOnly = false): Assessment {
  const commitmentId = commitment.id;
  const fc = forecast(plan, now);
  const leaves = scopeLeaves(plan, commitment.taskId);
  const openLeaves = leaves.filter((id) => fc.remaining.has(id));
  const missing = missingOf(plan, fc, leaves);
  if (missing.length) return { status: "needs_update", commitmentId, taskIds: missing.map((m) => m.taskId), missing };
  const target = plan.input.tasks.find((t) => t.id === commitment.taskId);
  if (!openLeaves.length && !(target?.kind === "milestone" && (target.percentComplete ?? 0) < 100)) return { status: "done", commitmentId };

  const promised = commitment.promised;
  const scope = new Set(leaves);
  // A protected commitment goes first: only other protected work is in its way.
  const ahead = commitment.protected
    ? new Set((plan.commitments ?? []).filter((c) => c.protected && c.id !== commitmentId).flatMap((c) => scopeLeaves(plan, c.taskId)))
    : null;
  const free = freeTime(plan, fc, scope, now, ahead);
  const people = [...loads(plan, fc, openLeaves, free, now, promised).values()];
  const gapMinutes = people.reduce((n, p) => n + p.gapMinutes, 0);
  const linkedFinish = fc.result.tasks[commitment.taskId]?.finish ?? openLeaves.map((id) => fc.result.tasks[id]?.finish ?? null).reduce(later, null);
  const batches = batchesOf(plan, fc, openLeaves, now);
  const byCapacity = people.map((p) => finishOf(free, p.resourceId, batches.get(p.resourceId) ?? [], now));
  const firstViable = byCapacity.includes(null) ? null : later(byCapacity.reduce(later, null), linkedFinish);
  const late = linkedFinish !== null && linkedFinish > promised;
  /** When each person ends the commitment's work on a changed copy of the plan, with the free time left there. */
  const endsOn = (trial: Plan, tf: Forecast): Array<string | null> => {
    const there = freeTime(trial, tf, scope, now, ahead);
    return [...batchesOf(trial, tf, openLeaves, now)].map(([r, work]) => finishOf(there, r, work, now));
  };
  const protectedIds = (plan.commitments ?? []).filter((c) => c.protected && c.id !== commitmentId).map((c) => c.id);

  const base = { commitmentId, promised, needMinutes: people.reduce((n, p) => n + p.needMinutes, 0), freeMinutes: people.reduce((n, p) => n + p.freeMinutes, 0), gapMinutes, people, linkedFinish, firstViable, protectedIds };
  if (gapMinutes === 0 && !late) return { status: "on_track", ...base, options: [], canKeepPromise: true };
  // Asked only whether it is at risk: the ways out, which cost the most, are not looked for.
  if (statusOnly) return { status: "at_risk", ...base, options: [], canKeepPromise: false };

  const options: Option[] = [];
  const resources = new Map(plan.input.resources.map((r) => [r.id, r] as const));
  if (gapMinutes > 0) {
    for (const p of people.filter((x) => x.gapMinutes > 0)) {
      const profile = resources.get(p.resourceId)?.profile;
      if (!profile) continue;
      for (const taskId of openLeaves) {
        const minutes = fc.shares.get(`${taskId}|${p.resourceId}`) ?? 0;
        if (minutes <= 0) continue;
        const onTask = new Set(plan.input.assignments.filter((a) => a.taskId === taskId).map((a) => a.resourceId));
        for (const c of plan.input.resources) {
          // Apt: same profile. Available: checked below against their own free time.
          if (c.id === p.resourceId || c.profile !== profile || onTask.has(c.id)) continue;
          if (only && (only.kind !== "reassign" || only.taskId !== taskId || only.fromId !== p.resourceId || only.toId !== c.id)) continue;
          const moved = { taskId, fromId: p.resourceId, toId: c.id };
          const after = loads(plan, fc, openLeaves, free, now, promised, moved);
          if ([...after.values()].some((x) => x.gapMinutes > 0)) continue;
          const taker = after.get(c.id)!;
          const decideByOnPlan = latestStart(free, c.id, now, promised, taker.needMinutes);
          if (decideByOnPlan === null) continue;
          // The engine has the last word on the links: on a copy with the task handed over, it must be able to
          // start by then, the commitment must end in time, and every protected commitment must read the same.
          const option: Option = { kind: "reassign", ...moved, minutes, started: (plan.input.tasks.find((t) => t.id === taskId)?.percentComplete ?? 0) > 0 || (plan.timeLog ?? []).some((e) => e.taskId === taskId), decideBy: now, decideByOnPlan, window: null, finish: promised, keepsPromise: true };
          const trial = applyOption(plan, commitmentId, option);
          const tf = forecast(trial, now);
          const canStart = tf.result.tasks[taskId]?.start ?? null;
          const linked = tf.result.tasks[commitment.taskId]?.finish ?? null;
          if (canStart === null || canStart > decideByOnPlan || (linked !== null && linked > promised)) continue;
          if (!protectedIntact(plan, trial, now, commitmentId, { before: fc, after: tf })) continue;
          // Read again on the plan as handed over: its links (and their delays, on whatever calendar the engine
          // measures them) say when each part can start there, and the work it moves elsewhere (another project
          // that follows the task) takes the hours where it lands. The card shows that plan, or nothing.
          const ends = endsOn(trial, tf);
          if (ends.includes(null) || ends.some((x) => x! > promised)) continue;
          option.finish = later(ends.reduce(later, null), linked) ?? promised;
          options.push(option);
        }
      }
    }
  }
  // Adding someone: a person with the same profile takes hours from whoever is short, whole tasks first and part
  // of one where needed. Left out when it would be exactly handing one task over, which is already offered.
  let closer: Option | null = null;
  if (gapMinutes > 0) {
    const handed = new Set(options.map((o) => (o.kind === "reassign" ? `${o.taskId}|${o.toId}` : "")));
    const needOf = new Map(people.map((x) => [x.resourceId, x.needMinutes] as const));
    const touched = (taskId: string): boolean => (plan.input.tasks.find((t) => t.id === taskId)?.percentComplete ?? 0) > 0 || (plan.timeLog ?? []).some((e) => e.taskId === taskId);
    for (const p of people.filter((x) => x.gapMinutes > 0)) {
      const profile = resources.get(p.resourceId)?.profile;
      if (!profile) continue;
      for (const c of plan.input.resources) {
        if (c.id === p.resourceId || c.profile !== profile) continue;
        if (only && (only.kind !== "share" || only.fromId !== p.resourceId || only.toId !== c.id)) continue;
        // What the helper can take: their free time before the date, less what this commitment already asks of them.
        const own = needOf.get(c.id) ?? 0;
        let left = Math.min(p.gapMinutes, freeBetween(free, c.id, now, promised) - own);
        if (left <= 0) continue;
        // Untouched tasks first: nothing to hand over mid-way.
        const mine = openLeaves
          .map((taskId) => ({ taskId, share: fc.shares.get(`${taskId}|${p.resourceId}`) ?? 0 }))
          .filter((x) => x.share > 0 && !plan.input.assignments.some((a) => a.taskId === x.taskId && a.resourceId === c.id))
          .sort((a, b) => Number(touched(a.taskId)) - Number(touched(b.taskId)));
        const parts: SharePart[] = [];
        for (const x of mine) {
          if (left <= 0) break;
          const minutes = Math.min(x.share, left);
          parts.push({ taskId: x.taskId, minutes, all: minutes === x.share });
          left -= minutes;
        }
        if (!parts.length || (parts.length === 1 && parts[0]!.all && handed.has(`${parts[0]!.taskId}|${c.id}`))) continue;
        const minutes = parts.reduce((n, x) => n + x.minutes, 0);
        const decideByOnPlan = latestStart(free, c.id, now, promised, own + minutes);
        if (decideByOnPlan === null) continue;
        const option: Option = { kind: "share", fromId: p.resourceId, toId: c.id, parts, minutes, started: parts.some((x) => touched(x.taskId)), decideBy: now, decideByOnPlan, window: null, finish: promised, keepsPromise: minutes === gapMinutes };
        const trial = applyOption(plan, commitmentId, option);
        const tf = forecast(trial, now);
        // The helper must be able to start on something by then; the engine and the protected commitments have the last word.
        const canStart = parts.map((x) => tf.result.tasks[x.taskId]?.start ?? null).filter((x): x is string => x !== null).sort()[0] ?? null;
        const linked = tf.result.tasks[commitment.taskId]?.finish ?? null;
        if (canStart === null || canStart > decideByOnPlan || !protectedIntact(plan, trial, now, commitmentId, { before: fc, after: tf })) continue;
        // Everyone's work as shared, each part no earlier than its task can start, on the plan as shared.
        const ends = endsOn(trial, tf);
        if (ends.includes(null)) continue;
        option.finish = later(ends.reduce(later, null), linked) ?? promised;
        if (option.finish > promised) option.keepsPromise = false;
        if (option.keepsPromise) options.push(option);
        // Not enough to keep the date, but it ends sooner than leaving the plan alone: the best of these is shown.
        else if ((firstViable === null || option.finish < firstViable) && (!closer || option.finish < closer.finish)) closer = option;
      }
    }
  }
  // Untouched tasks first (nothing to hand over mid-way), then the option that leaves the most time to decide.
  options.sort((a, b) => ((a.kind === "reassign" || a.kind === "share") && (b.kind === "reassign" || b.kind === "share") ? Number(a.started) - Number(b.started) || b.decideByOnPlan.localeCompare(a.decideByOnPlan) || a.minutes - b.minutes : 0));
  // Planning again around whoever is short: it keeps the date only when the work pushed back was not promised.
  const short = people.find((x) => x.gapMinutes > 0);
  const again = short && !only ? replan(plan, fc, short.resourceId, commitment, now) : null;
  if (again?.keepsPromise) options.push(again);
  const canKeepPromise = options.length > 0;
  if (windows) verifyWindows(plan, commitment, now, options);
  if (closer) options.push(closer);
  if (again && !again.keepsPromise) options.push(again);
  if (firstViable !== null) options.push({ kind: "accept_date", finish: firstViable, keepsPromise: false });
  return { status: "at_risk", ...base, options, canKeepPromise };
}

/**
 * Only the status of each commitment (on track, at risk, needs an update, done), without looking for ways out: what
 * a count of notices or a check that nothing new is put at risk needs. The figures of each card are the same.
 */
export function statusAll(plan: Plan, now: string): Assessment[] {
  return (plan.commitments ?? []).map((c) => assessAt(plan, c, now, false, null, true));
}

/** "Can I promise this date?": the same assessment for a date that is not saved anywhere. */
export function canPromise(plan: Plan, taskId: string, promised: string, now: string): Assessment {
  return assess(plan, { id: "ask", name: "", taskId, promised, protected: false }, now);
}

/** Every commitment of the plan, in the order they were made. */
export function assessAll(plan: Plan, now: string, windows = true): Assessment[] {
  return (plan.commitments ?? []).map((c) => assess(plan, c, now, windows));
}

/** The end of the working day of the plan on a date: what "by Friday" means. A day off ends when a full day would. */
export function endOfDay(plan: Plan, date: string): string {
  const cal = plan.input.calendars[0];
  const ivs = cal ? calendarIntervalsOn(cal, date) : [];
  return makeLocalDateTime(date, ivs.length ? ivs[ivs.length - 1]!.end : plan.settings.dayEnd);
}

/** The same option in a fresh assessment, or null when it is no longer offered: what approving checks before applying. */
export function sameOption(a: Assessment, option: Option): Option | null {
  if (a.status !== "at_risk") return null;
  const tasks = (o: Option): string => (o.kind === "reassign" ? o.taskId : o.kind === "share" ? o.parts.map((x) => `${x.taskId}${x.all ? "" : "~"}`).join() : "");
  if (option.kind === "replan") return a.options.find((o) => o.kind === "replan" && o.resourceId === option.resourceId && JSON.stringify([o.moves, o.shifts]) === JSON.stringify([option.moves, option.shifts])) ?? null;
  return a.options.find((o) => ((o.kind === "reassign" || o.kind === "share") && (option.kind === "reassign" || option.kind === "share")
    ? o.kind === option.kind && tasks(o) === tasks(option) && o.fromId === option.fromId && o.toId === option.toId && o.keepsPromise === option.keepsPromise
    : o.kind === "accept_date" && option.kind === "accept_date" && o.finish === option.finish)) ?? null;
}

/** How far an end may drift between showing an option and approving it before it has to be looked at again. */
const DRIFT_MINUTES = 60;

/**
 * True when what would be applied now differs in substance from what the lead saw: other hours handed over, an end
 * more than an hour away, the promised date no longer kept, or other tasks and dates moved.
 */
export function changedMaterially(seen: Option, fresh: Option): boolean {
  if (seen.kind !== fresh.kind || seen.keepsPromise !== fresh.keepsPromise) return true;
  const apart = Math.abs(Date.parse(`${seen.finish}:00Z`) - Date.parse(`${fresh.finish}:00Z`)) / 60_000;
  if (apart > DRIFT_MINUTES) return true;
  if ((seen.kind === "reassign" || seen.kind === "share") && (fresh.kind === "reassign" || fresh.kind === "share")) return seen.minutes !== fresh.minutes;
  return false;
}

export type Approval = "applied" | "gone" | "changed";

/**
 * Approves an option on the plan given (a draft the caller owns): the commitment is assessed again on that very plan
 * at the clock given, and the option is applied only if it is still offered and is in substance what was seen.
 * "gone": no longer offered. "changed": still offered under the same name, but with other hours or another end, so
 * the lead has to look at it again. In both cases the plan is left untouched.
 */
export function approve(plan: Plan, commitmentId: string, option: Option, now: string): Approval {
  const c = plan.commitments?.find((x) => x.id === commitmentId);
  if (!c) return "gone";
  // Only the option seen is looked for again, on the plan as it is at this moment and at the clock given.
  const fresh = sameOption(assessAt(plan, c, now, false, option.kind === "reassign" || option.kind === "share" ? option : null), option);
  if (!fresh) return "gone";
  if (changedMaterially(option, fresh)) return "changed";
  const next = applyOption(plan, commitmentId, fresh);
  plan.input.assignments = next.input.assignments;
  plan.input.dependencies = next.input.dependencies;
  if (next.queue) plan.queue = next.queue;
  if (next.keptSplit) plan.keptSplit = next.keptSplit;
  if (next.startKinds) plan.startKinds = next.startKinds;
  plan.input.tasks = next.input.tasks;
  plan.seq = next.seq;
  if (next.commitments) plan.commitments = next.commitments;
  return "applied";
}

/** `approve` as a yes or no. */
export function approveOption(plan: Plan, commitmentId: string, option: Option, now: string): boolean {
  return approve(plan, commitmentId, option, now) === "applied";
}
