/** Shared geometry for the Gantt and the team load: a range of calendar days and where a local date-time falls in it. */

import { addDays, splitLocalDateTime, toEpochDay, type ScheduleResult } from "@alinear/scheduling";

export interface Range { start: string; days: number }

/** Range that covers the scheduled tasks (all, or those of one project) plus some air on both sides. */
export function rangeOf(result: ScheduleResult, anchors: string[], projectId?: string): Range {
  let min: string | null = null;
  let max: string | null = null;
  const see = (d: string | null | undefined) => {
    if (!d) return;
    const date = d.slice(0, 10);
    if (!min || date < min) min = date;
    if (!max || date > max) max = date;
  };
  for (const a of anchors) see(a);
  for (const t of Object.values(result.tasks)) {
    if (projectId && t.projectId !== projectId) continue;
    see(t.start);
    see(t.finish);
  }
  const first = addDays(min ?? "2026-01-05", -3);
  const days = Math.max(45, toEpochDay(max ?? first) - toEpochDay(first) + 15);
  return { start: first, days: Math.min(days, 730) };
}

/** Horizontal position in pixels of a local date-time; the time of day counts as a fraction of the day. */
export function xOf(range: Range, dayWidth: number, dt: string): number {
  const { date, minuteOfDay } = dt.length > 10 ? splitLocalDateTime(dt) : { date: dt, minuteOfDay: 0 };
  return (toEpochDay(date) - toEpochDay(range.start) + minuteOfDay / 1440) * dayWidth;
}

export function daysOf(range: Range): string[] {
  return Array.from({ length: range.days }, (_, i) => addDays(range.start, i));
}

/** Today as a local date in the browser's time zone. */
export function todayLocal(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/**
 * The day a calendar should open on: the start of the work when it has not begun, today while it is under way, and
 * its last day once it is over. Dates are local (`YYYY-MM-DD`); `finish` is null for a plan with nothing scheduled.
 */
export function focusDate(start: string | null, finish: string | null, today: string): string {
  if (start && start > today) return start;
  if (finish && finish < today) return finish;
  return today;
}
