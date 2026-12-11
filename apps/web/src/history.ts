/**
 * History of a plan: what changed between two saved versions of the document, in words a person can read. Pure: the
 * difference is worked out from the two documents, so nothing has to be recorded while the user edits, and undo, paste
 * or a report taken from the team are covered the same way.
 *
 * A change is stored as a kind plus plain values (names, hours, dates), never as a sentence, so the history reads in
 * the language of whoever opens it.
 */

import { hoursText, peopleText, planStats, rowsOf, type Plan } from "./model.ts";

export type ChangeKind =
  | "plan_renamed"
  | "project_added" | "project_removed" | "project_renamed" | "project_start"
  | "task_added" | "task_removed" | "task_renamed" | "task_hours" | "task_progress" | "task_people" | "task_after"
  | "task_moved" | "task_milestone" | "task_dates" | "tasks_reordered"
  | "person_added" | "person_removed" | "person_renamed" | "person_capacity" | "person_email" | "person_profile" | "reserve_set"
  | "absence_added" | "absence_removed"
  | "time_logged" | "time_removed"
  | "settings" | "baseline_set" | "baseline_cleared"
  | "commitment_added" | "commitment_removed" | "commitment_date" | "remaining_set"
  | "question_added" | "question_removed";

/** `what` is the thing changed (a task, a person…); `from` and `to` its value before and after, when it has one. */
export interface Change { k: ChangeKind; what: string; from?: string; to?: string }

/** Where the plan stood after a save: enough to draw how it evolved. */
export interface Snapshot { finish: string | null; conflicts: number; workMinutes: number; progress: number }

export interface HistoryEvent {
  id: string;
  /** Who saved it. Empty for a plan kept in this browser, without an account. */
  actor: string;
  at: string;
  changes: Change[];
  /** Changes left out of `changes` because one save carried more than MAX_CHANGES. */
  more: number;
  after: Snapshot;
}

export const MAX_CHANGES = 40;
const cut = (s: string, n = 120): string => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const day = (dt: string | undefined): string => (dt ?? "").slice(0, 10);

function byId<X extends { id: string }>(list: X[]): Map<string, X> {
  return new Map(list.map((x) => [x.id, x]));
}

function predecessors(plan: Plan, taskId: string, names: Map<string, { name: string }>): string {
  return plan.input.dependencies.filter((d) => d.successorId === taskId).map((d) => names.get(d.predecessorId)?.name ?? "?").sort().join(", ");
}

/** Every difference between two versions of a plan, in a stable order: plan, projects, tasks, team, hours, settings. */
export function diffPlans(a: Plan, b: Plan): Change[] {
  const out: Change[] = [];
  const add = (k: ChangeKind, what: string, from?: string, to?: string) => {
    out.push({ k, what: cut(what || "—"), ...(from !== undefined ? { from: cut(from) } : {}), ...(to !== undefined ? { to: cut(to) } : {}) });
  };
  if (a.name !== b.name) add("plan_renamed", b.name, a.name, b.name);

  const pa = byId(a.input.projects), pb = byId(b.input.projects);
  for (const p of b.input.projects) {
    const old = pa.get(p.id);
    if (!old) { add("project_added", p.name); continue; }
    if (old.name !== p.name) add("project_renamed", p.name, old.name, p.name);
    if (day(old.startAt) !== day(p.startAt)) add("project_start", p.name, day(old.startAt), day(p.startAt));
  }
  for (const p of a.input.projects) if (!pb.has(p.id)) add("project_removed", p.name);

  const ta = byId(a.input.tasks), tb = byId(b.input.tasks);
  for (const t of b.input.tasks) {
    // A task of a project that is new is part of "project added", not a line of its own… unless the project existed.
    const old = ta.get(t.id);
    if (!old) { if (pa.has(t.projectId)) add("task_added", t.name); continue; }
    if (old.name !== t.name) add("task_renamed", t.name, old.name, t.name);
    if ((old.kind === "milestone") !== (t.kind === "milestone")) add("task_milestone", t.name, undefined, t.kind === "milestone" ? "on" : "off");
    if (t.kind === "task" && old.kind === "task" && old.workMinutes !== t.workMinutes) add("task_hours", t.name, hoursText(old.workMinutes), hoursText(t.workMinutes));
    if ((old.percentComplete ?? 0) !== (t.percentComplete ?? 0)) add("task_progress", t.name, String(old.percentComplete ?? 0), String(t.percentComplete ?? 0));
    const before = peopleText(a, t.id), after = peopleText(b, t.id);
    if (before !== after) add("task_people", t.name, before, after);
    const depsA = predecessors(a, t.id, ta), depsB = predecessors(b, t.id, tb);
    if (depsA !== depsB) add("task_after", t.name, depsA, depsB);
    if ((old.parentId ?? "") !== (t.parentId ?? "")) add("task_moved", t.name, old.parentId ? ta.get(old.parentId)?.name ?? "" : "", t.parentId ? tb.get(t.parentId)?.name ?? "" : "");
    if (old.startNoEarlierThan !== t.startNoEarlierThan || old.actualStart !== t.actualStart || old.actualFinish !== t.actualFinish) {
      add("task_dates", t.name, day(old.actualStart ?? old.startNoEarlierThan), day(t.actualStart ?? t.startNoEarlierThan));
    }
  }
  for (const t of a.input.tasks) if (!tb.has(t.id) && pb.has(t.projectId)) add("task_removed", t.name);

  // Same tasks, same parents, another order: one line per project instead of one per task.
  for (const p of b.input.projects) {
    if (!pa.has(p.id)) continue;
    const seqA = rowsOf(a.input, p.id).map((r) => r.task.id).filter((id) => tb.has(id));
    const seqB = rowsOf(b.input, p.id).map((r) => r.task.id).filter((id) => ta.has(id));
    const reparented = seqB.some((id) => (ta.get(id)?.parentId ?? "") !== (tb.get(id)?.parentId ?? ""));
    if (!reparented && seqA.join() !== seqB.join()) add("tasks_reordered", p.name);
  }

  const ra = byId(a.input.resources), rb = byId(b.input.resources);
  for (const r of b.input.resources) {
    const old = ra.get(r.id);
    if (!old) { add("person_added", r.name); continue; }
    if (old.name !== r.name) add("person_renamed", r.name, old.name, r.name);
    if (JSON.stringify([a.capacity?.[r.id] ?? null, a.schedules?.[r.id] ?? null]) !== JSON.stringify([b.capacity?.[r.id] ?? null, b.schedules?.[r.id] ?? null])) add("person_capacity", r.name);
    if ((old.profile ?? "") !== (r.profile ?? "")) add("person_profile", r.name, a.profiles?.find((f) => f.id === old.profile)?.name ?? "", b.profiles?.find((f) => f.id === r.profile)?.name ?? "");
    for (const p of b.input.projects) {
      const before = a.reserves?.[p.id]?.[r.id] ?? 0, after = b.reserves?.[p.id]?.[r.id] ?? 0;
      if (before !== after) add("reserve_set", `${r.name} · ${p.name}`, before ? hoursText(before) : "", after ? hoursText(after) : "");
    }
    // The address itself is not copied into the history.
    if ((a.contacts?.[r.id] ?? "") !== (b.contacts?.[r.id] ?? "")) add("person_email", r.name);
  }
  for (const r of a.input.resources) if (!rb.has(r.id)) add("person_removed", r.name);

  const aa = byId(a.input.absences), ab = byId(b.input.absences);
  for (const x of b.input.absences) if (!aa.has(x.id)) add("absence_added", rb.get(x.resourceId)?.name ?? "?", x.from, x.to);
  for (const x of a.input.absences) if (!ab.has(x.id) && rb.has(x.resourceId)) add("absence_removed", ra.get(x.resourceId)?.name ?? "?", x.from, x.to);

  const la = byId(a.timeLog ?? []), lb = byId(b.timeLog ?? []);
  for (const e of b.timeLog ?? []) if (!la.has(e.id)) add("time_logged", tb.get(e.taskId)?.name ?? "?", rb.get(e.resourceId)?.name ?? "?", hoursText(e.minutes));
  for (const e of a.timeLog ?? []) if (!lb.has(e.id) && tb.has(e.taskId)) add("time_removed", ta.get(e.taskId)?.name ?? "?", ra.get(e.resourceId)?.name ?? "?", hoursText(e.minutes));

  const ca = byId(a.commitments ?? []), cb = byId(b.commitments ?? []);
  for (const c of b.commitments ?? []) {
    const old = ca.get(c.id);
    if (!old) add("commitment_added", tb.get(c.taskId)?.name ?? c.name, undefined, c.promised.slice(0, 10));
    else if (old.promised !== c.promised) add("commitment_date", tb.get(c.taskId)?.name ?? c.name, old.promised.slice(0, 10), c.promised.slice(0, 10));
  }
  for (const c of a.commitments ?? []) if (!cb.has(c.id) && tb.has(c.taskId)) add("commitment_removed", ta.get(c.taskId)?.name ?? c.name);
  // A question reads as the task it waits for; one that goes with its task or its promised date is not told twice.
  const qa = byId(a.questions ?? []), qb = byId(b.questions ?? []);
  for (const q of b.questions ?? []) if (!qa.has(q.id)) add("question_added", tb.get(q.taskId)?.name ?? "?", undefined, q.threshold.slice(0, 10));
  for (const q of a.questions ?? []) if (!qb.has(q.id) && tb.has(q.taskId) && cb.has(q.commitmentId)) add("question_removed", ta.get(q.taskId)?.name ?? "?");
  for (const [id, est] of Object.entries(b.remaining ?? {})) {
    const old = a.remaining?.[id];
    if (tb.has(id) && (!old || old.minutes !== est.minutes)) add("remaining_set", tb.get(id)!.name, old ? hoursText(old.minutes) : "", hoursText(est.minutes));
  }

  if (JSON.stringify([a.settings, a.shifts ?? [], a.profiles ?? []]) !== JSON.stringify([b.settings, b.shifts ?? [], b.profiles ?? []])) add("settings", "");
  if (JSON.stringify(a.baseline ?? null) !== JSON.stringify(b.baseline ?? null)) {
    if (b.baseline) add("baseline_set", "", undefined, b.baseline.takenOn); else add("baseline_cleared", "");
  }
  return out;
}

export function snapshot(plan: Plan): Snapshot {
  const s = planStats(plan);
  return { finish: s.finish ? s.finish.slice(0, 10) : null, conflicts: s.conflicts, workMinutes: s.workMinutes, progress: s.progress };
}

/** The entry to record for a save, or null when the two versions read the same. */
export function describeSave(before: Plan, after: Plan): Pick<HistoryEvent, "changes" | "more" | "after"> | null {
  const all = diffPlans(before, after);
  if (!all.length) return null;
  return { changes: all.slice(0, MAX_CHANGES), more: Math.max(0, all.length - MAX_CHANGES), after: snapshot(after) };
}

const KINDS = new Set<string>([
  "plan_renamed", "project_added", "project_removed", "project_renamed", "project_start", "task_added", "task_removed", "task_renamed",
  "task_hours", "task_progress", "task_people", "task_after", "task_moved", "task_milestone", "task_dates", "tasks_reordered", "person_added",
  "person_removed", "person_renamed", "person_capacity", "person_email", "absence_added", "absence_removed", "time_logged", "time_removed",
  "settings", "baseline_set", "baseline_cleared", "commitment_added", "commitment_removed", "commitment_date", "remaining_set", "question_added", "question_removed",
]);

/** Reads changes back from storage, dropping anything this version does not know how to show. */
export function readChanges(x: unknown): Change[] {
  if (!Array.isArray(x)) return [];
  const out: Change[] = [];
  for (const c of x as Array<Record<string, unknown>>) {
    if (!c || typeof c !== "object" || typeof c.k !== "string" || !KINDS.has(c.k) || typeof c.what !== "string") continue;
    out.push({ k: c.k as ChangeKind, what: c.what, ...(typeof c.from === "string" ? { from: c.from } : {}), ...(typeof c.to === "string" ? { to: c.to } : {}) });
  }
  return out;
}

export function readSnapshot(x: unknown): Snapshot {
  const s = (x && typeof x === "object" ? x : {}) as Record<string, unknown>;
  const n = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : 0);
  return { finish: typeof s.finish === "string" ? s.finish : null, conflicts: n(s.conflicts), workMinutes: n(s.workMinutes), progress: n(s.progress) };
}

// ------------------------------------------------------------------ plan kept in this browser

const LOCAL_KEY = "alinear.history";
const LOCAL_LIMIT = 150;

export function loadLocalHistory(): HistoryEvent[] {
  try {
    const raw = JSON.parse(localStorage.getItem(LOCAL_KEY) ?? "[]") as unknown;
    if (!Array.isArray(raw)) return [];
    return (raw as Array<Record<string, unknown>>).flatMap((e) => (e && typeof e.id === "string" && typeof e.at === "string"
      ? [{ id: e.id, actor: "", at: e.at, changes: readChanges(e.changes), more: typeof e.more === "number" ? e.more : 0, after: readSnapshot(e.after) }] : []));
  } catch {
    return [];
  }
}

/** Newest first. */
export function pushLocalHistory(e: Pick<HistoryEvent, "changes" | "more" | "after">): void {
  try {
    const next: HistoryEvent[] = [{ id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`, actor: "", at: new Date().toISOString(), ...e }, ...loadLocalHistory()].slice(0, LOCAL_LIMIT);
    localStorage.setItem(LOCAL_KEY, JSON.stringify(next));
  } catch { /* storage full or blocked: the plan itself is what matters */ }
}
