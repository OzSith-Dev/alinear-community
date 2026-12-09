/** The plan as an Excel workbook: tasks with their dates, team, logged hours and over-allocations. */

import type { ScheduleResult } from "@alinear/scheduling";
import type { T } from "./i18n.ts";
import { overloads, peopleText, predecessorsText, rowsOf, type Plan } from "./model.ts";
import { buildXlsx, type XlsxCell, type XlsxSheet } from "./xlsx.ts";

const hours = (minutes: number) => Math.round((minutes / 60) * 100) / 100;
const dateTime = (v: string | null | undefined) => (v ? v.replace("T", " ") : "");

export function planSheets(plan: Plan, result: ScheduleResult, t: T): XlsxSheet[] {
  const tasks: XlsxCell[][] = [[t("project"), "#", t("xlsLevel"), t("colTask"), t("colHours"), t("colPeople"), t("colAfter"), t("colStart"), t("colFinish"), t("colDone"), t("trBaseline")]];
  for (const p of plan.input.projects) {
    const rows = rowsOf(plan.input, p.id);
    for (const r of rows) {
      const s = result.tasks[r.task.id];
      tasks.push([p.name, r.number, r.depth + 1, `${"  ".repeat(r.depth)}${r.task.name}`, hours(s?.workMinutes ?? r.task.workMinutes), peopleText(plan, r.task.id), predecessorsText(plan, r.task.id, rows),
        dateTime(s?.start), dateTime(s?.finish), r.task.kind === "summary" ? null : r.task.percentComplete ?? 0, dateTime(plan.baseline?.tasks[r.task.id]?.finish)]);
    }
  }
  const person = new Map(plan.input.resources.map((r) => [r.id, r.name] as const));
  const taskOf = new Map(plan.input.tasks.map((x) => [x.id, x] as const));
  const project = new Map(plan.input.projects.map((p) => [p.id, p.name] as const));

  const assigned = new Map<string, number>();
  for (const a of plan.input.assignments) assigned.set(a.resourceId, (assigned.get(a.resourceId) ?? 0) + (a.workMinutes ?? 0));
  const logged = new Map<string, number>();
  for (const e of plan.timeLog ?? []) logged.set(e.resourceId, (logged.get(e.resourceId) ?? 0) + e.minutes);
  const team: XlsxCell[][] = [[t("timePerson"), t("timePlanned"), t("timeLogged")], ...plan.input.resources.map((r) => [r.name, hours(assigned.get(r.id) ?? 0), hours(logged.get(r.id) ?? 0)])];

  const log: XlsxCell[][] = [[t("timeDate"), t("project"), t("timeTask"), t("timePerson"), t("timeHours"), t("timeOvertimeCheck"), t("timeNote")]];
  for (const e of [...(plan.timeLog ?? [])].sort((a, b) => a.date.localeCompare(b.date))) {
    const x = taskOf.get(e.taskId);
    log.push([e.date, project.get(x?.projectId ?? "") ?? "", x?.name ?? "", person.get(e.resourceId) ?? "", hours(e.minutes), e.overtime ? 1 : 0, e.note]);
  }

  const conflicts: XlsxCell[][] = [[t("timePerson"), t("from"), t("to"), t("xlsDays"), t("xlsExcess"), t("tasks")]];
  for (const o of overloads(plan.input, result.conflicts)) conflicts.push([person.get(o.resourceId) ?? "", o.from, o.to, o.days, hours(o.excessMinutes), o.taskIds.map((id) => taskOf.get(id)?.name ?? "").join("; ")]);

  return [
    { name: t("xlsTasks"), rows: tasks, widths: [24, 5, 6, 44, 8, 26, 10, 17, 17, 8, 17] },
    { name: t("xlsTeam"), rows: team, widths: [26, 14, 14] },
    { name: t("xlsHours"), rows: log, widths: [12, 24, 36, 22, 8, 10, 40] },
    { name: t("xlsConflicts"), rows: conflicts, widths: [22, 12, 12, 12, 20, 70] },
  ];
}

/** Builds the workbook and hands it to the browser as a download. */
export function downloadPlan(plan: Plan, result: ScheduleResult, t: T): void {
  const bytes = buildXlsx(planSheets(plan, result, t));
  const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = `${plan.name.replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-|-$/g, "") || "plan"}.xlsx`;
  a.click();
  URL.revokeObjectURL(url);
}
