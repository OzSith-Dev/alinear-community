/**
 * What one person has to do in a plan, and the message that tells them. Pure: the same figures feed the lead's
 * progress screen, the person's own page and the email the lead sends.
 */

import type { ScheduleResult } from "@alinear/scheduling";
import { shortDate, type Lang, type T } from "./i18n.ts";
import { hoursText, type Plan } from "./model.ts";

export type MemberState = "overdue" | "active" | "upcoming" | "done";

export interface MemberTask {
  taskId: string; projectId: string; projectName: string; name: string;
  start: string | null; finish: string | null;
  /** Hours of the task that are this person's. */
  plannedMinutes: number;
  /** Hours this person has in the time log for the task. */
  loggedMinutes: number;
  percent: number;
  state: MemberState;
}

const ORDER: Record<MemberState, number> = { overdue: 0, active: 1, upcoming: 2, done: 3 };
export const STATE_KEY = { overdue: "stOverdue", active: "stActive", upcoming: "stUpcoming", done: "stDone" } as const;

/** The tasks assigned to a person, the late ones first. A task is late when its finish date has passed and it is not done. */
export function memberTasks(plan: Plan, result: ScheduleResult, resourceId: string, today: string): MemberTask[] {
  const out: MemberTask[] = [];
  for (const a of plan.input.assignments) {
    if (a.resourceId !== resourceId) continue;
    const task = plan.input.tasks.find((t) => t.id === a.taskId);
    if (!task || task.kind !== "task") continue;
    const s = result.tasks[task.id];
    const start = s?.start?.slice(0, 10) ?? null;
    const finish = s?.finish?.slice(0, 10) ?? null;
    const percent = task.percentComplete ?? 0;
    const state: MemberState = percent >= 100 ? "done" : finish && finish < today ? "overdue" : start && start <= today ? "active" : "upcoming";
    let logged = 0;
    for (const e of plan.timeLog ?? []) if (e.taskId === task.id && e.resourceId === resourceId) logged += e.minutes;
    out.push({
      taskId: task.id, projectId: task.projectId, projectName: plan.input.projects.find((p) => p.id === task.projectId)?.name ?? "",
      name: task.name, start, finish, plannedMinutes: a.workMinutes, loggedMinutes: logged, percent, state,
    });
  }
  return out.sort((x, y) => ORDER[x.state] - ORDER[y.state] || (x.start ?? "9").localeCompare(y.start ?? "9") || x.name.localeCompare(y.name));
}

/** The email for one person: their late, current and coming tasks, and the link to report on them when there is one. */
export function digest(plan: Plan, result: ScheduleResult, resourceId: string, today: string, t: T, lang: Lang, link: string | null): { subject: string; body: string } {
  const person = plan.input.resources.find((r) => r.id === resourceId);
  const tasks = memberTasks(plan, result, resourceId, today).filter((x) => x.state !== "done");
  const lines: string[] = [t("digestHello", { name: person?.name ?? "" }), ""];
  if (!tasks.length) lines.push(t("digestNone"), "");
  for (const state of ["overdue", "active", "upcoming"] as const) {
    const group = tasks.filter((x) => x.state === state);
    if (!group.length) continue;
    lines.push(`${t(STATE_KEY[state])}:`);
    for (const x of group) {
      lines.push(`- ${x.name || t("taskNamePlaceholder")} (${x.projectName}): ${shortDate(lang, x.start)} – ${shortDate(lang, x.finish)}, ${hoursText(x.plannedMinutes)} h, ${x.percent}%`);
    }
    lines.push("");
  }
  if (link) lines.push(t("digestLink"), link);
  return { subject: t("digestSubject", { plan: plan.name }), body: lines.join("\n").trim() };
}

export const mailto = (to: string, subject: string, body: string): string => `mailto:${encodeURIComponent(to)}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
