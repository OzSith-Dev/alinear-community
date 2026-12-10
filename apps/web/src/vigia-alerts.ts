/**
 * Vigía's notices: what to tell the lead about each promised date, and what to change in the inbox so that the same
 * news is never told twice. Pure, shared by the browser (after a save) and the server (the scheduled check).
 */

import type { Plan } from "./model.ts";
import { assessAll } from "./vigia.ts";

export type AlertStatus = "at_risk" | "no_way" | "needs_update";

export interface AlertDetail {
  /** What was promised, by name, and when. */
  name: string;
  promised: string;
  gapMinutes: number;
  /**
   * Last block at which the recommended option was checked to work with the plan as recorded; null when there is
   * none. Checked, not estimated: see `DecisionWindow`.
   */
  decideBy: string | null;
  /** First block at which it was checked not to work any more; null when it held at every block checked. */
  failsAt?: string | null;
  /** An estimate, not a guarantee: until when it would work if the rest of the work goes on as planned and is recorded. */
  decideEstimate?: string | null;
  firstViable: string | null;
  /** The recommended option, in names: hand `task` over from one person to another. */
  option: { task: string; from: string; to: string; minutes: number; /** The person is added to the task instead of taking it whole. */ share?: boolean } | null;
  /** Tasks that need a fresh estimate (status needs_update). */
  tasks: string[];
  /** The clock the assessment was made at (local date-time of the plan). */
  at: string;
}

export interface AlertDraft { commitmentId: string; status: AlertStatus; fingerprint: string; detail: AlertDetail }
export interface StoredAlert { commitmentId: string; status: string; fingerprint: string; detail?: unknown }

/** The notices a plan deserves at `now`: one per commitment at risk or waiting for an estimate, none for the rest. */
export function alertsFor(plan: Plan, now: string): AlertDraft[] {
  const person = new Map(plan.input.resources.map((r) => [r.id, r.name] as const));
  const task = new Map(plan.input.tasks.map((t) => [t.id, t.name] as const));
  const out: AlertDraft[] = [];
  for (const a of assessAll(plan, now)) {
    const c = plan.commitments!.find((x) => x.id === a.commitmentId)!;
    const name = (task.get(c.taskId) || c.name || "—").slice(0, 200);
    if (a.status === "needs_update") {
      const tasks = a.taskIds.map((id) => (task.get(id) ?? "—").slice(0, 120)).slice(0, 10);
      out.push({ commitmentId: c.id, status: "needs_update", fingerprint: ["needs_update", c.promised, ...a.taskIds].join("|").slice(0, 300),
        detail: { name, promised: c.promised, gapMinutes: 0, decideBy: null, firstViable: null, option: null, tasks, at: now } });
    } else if (a.status === "at_risk") {
      const best = a.options.find((o) => o.keepsPromise);
      const first = best && (best.kind === "reassign" || best.kind === "share") ? best : undefined;
      const names = first ? (first.kind === "share" ? first.parts.map((x) => x.taskId) : [first.taskId]).map((id) => task.get(id) ?? "—").join(", ") : "";
      const option = first ? { task: names.slice(0, 120), from: person.get(first.fromId) ?? "?", to: person.get(first.toId) ?? "?", minutes: first.minutes, ...(first.kind === "share" ? { share: true } : {}) } : null;
      const status: AlertStatus = a.canKeepPromise ? "at_risk" : "no_way";
      // The hours of the gap are left out on purpose: they drift as the clock moves, and drift is not news.
      const fingerprint = [status, c.promised, first ? (first.kind === "share" ? `${first.parts.map((x) => x.taskId).join("+")}+${first.toId}` : `${first.taskId}>${first.toId}`) : "-"].join("|").slice(0, 300);
      out.push({ commitmentId: c.id, status, fingerprint,
        detail: { name, promised: c.promised, gapMinutes: a.gapMinutes, decideBy: first ? first.decideBy : null, failsAt: first?.window?.failsAt ?? null, decideEstimate: first ? first.decideByOnPlan : null, firstViable: a.firstViable, option, tasks: [], at: now } });
    }
  }
  return out;
}

export interface AlertChanges {
  /** Commitments that had no notice. */
  insert: AlertDraft[];
  /** Notices whose news changed: shown as new again. */
  renew: AlertDraft[];
  /** Same news, figures moved (the gap, the clock): updated quietly, still read if it was read. */
  refresh: AlertDraft[];
  /** Commitments back on track, finished or gone. */
  remove: string[];
}

/** What to write so the inbox matches `fresh`. Running it again on the result changes nothing. */
export function diffAlerts(stored: StoredAlert[], fresh: AlertDraft[]): AlertChanges {
  const old = new Map(stored.map((s) => [s.commitmentId, s] as const));
  const out: AlertChanges = { insert: [], renew: [], refresh: [], remove: [] };
  const sameFigures = (a: unknown, b: AlertDetail): boolean => {
    const x = (a && typeof a === "object" ? a : {}) as Partial<AlertDetail>;
    return x.gapMinutes === b.gapMinutes && x.decideBy === b.decideBy && x.firstViable === b.firstViable && x.name === b.name;
  };
  for (const f of fresh) {
    const s = old.get(f.commitmentId);
    if (!s) out.insert.push(f);
    else if (s.fingerprint !== f.fingerprint) out.renew.push(f);
    else if (!sameFigures(s.detail, f.detail)) out.refresh.push(f);
  }
  const alive = new Set(fresh.map((f) => f.commitmentId));
  for (const s of stored) if (!alive.has(s.commitmentId)) out.remove.push(s.commitmentId);
  return out;
}

export const hasChanges = (c: AlertChanges): boolean => c.insert.length + c.renew.length + c.refresh.length + c.remove.length > 0;
