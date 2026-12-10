/**
 * Plan document and its pure operations. A plan holds up to MAX_PROJECTS projects that share one team and one working
 * calendar, so the engine can report over-allocation across projects. Nothing here touches the DOM or the network.
 *
 * Domain rules kept from the engine: work is integer minutes, dates are local (`YYYY-MM-DD`), and conflicts are
 * reported, never fixed automatically.
 */

import {
  addDays, chileHolidayExceptions, isLocalDate, schedule,
  type Assignment, type Calendar, type Conflict, type ScheduleInput, type ScheduleResult, type Task, type TimeInterval,
} from "@alinear/scheduling";

export const MAX_PROJECTS = 3;
export const MAX_TASKS = 200;
export const MAX_PEOPLE = 20;
export const MAX_TIME_ENTRIES = 1000;
export const TENANT = "plan";
export const CALENDAR_ID = "cal";

/** Working week shared by the whole plan. Minutes of the day. */
export interface WorkSettings {
  dayStart: number;
  dayEnd: number;
  /** Lunch break; equal values mean no break. */
  breakStart: number;
  breakEnd: number;
  /** Friday closing time (short Fridays). Same as dayEnd for a regular Friday. */
  fridayEnd: number;
  /** Public holidays applied to the calendar. */
  holidays: "CL" | "none";
}

/** Hours actually worked by one person on one task on one day. Separate from the plan: logging time never moves it. */
export interface TimeEntry { id: string; date: string; taskId: string; resourceId: string; minutes: number; note: string; overtime: boolean }

/** Own working days (ISO weekdays inside the plan's week) and hours per day of one person; absent = the full week. */
export interface PersonCapacity { days: number[]; minutesPerDay: number | null }

/** A snapshot of the dates of every scheduled task on the day it was taken. */
export interface Baseline { takenOn: string; tasks: Record<string, { start: string; finish: string }> }

export interface Plan {
  schema: 1;
  name: string;
  settings: WorkSettings;
  input: ScheduleInput;
  /** Dates committed at some point, to compare the current plan against. */
  baseline?: Baseline;
  /** Time log; absent in plans saved before it existed. */
  timeLog?: TimeEntry[];
  /** Email of each person, by resource id, to write to them. Never sent to visitors of a shared or personal link. */
  contacts?: Record<string, string>;
  /** Part-time people, by resource id. */
  capacity?: Record<string, PersonCapacity>;
  /** Dates promised to someone, watched by Vigía (see vigia.ts). */
  commitments?: Commitment[];
  /** Hours still to do on a task as estimated by a person on a date, by task id. Never derived from logged hours. */
  remaining?: Record<string, RemainingEstimate>;
  /** A fixed "now" (local date-time) for a demonstration plan; absent in real plans, which use the clock. */
  demoNow?: string;
  /** Counter for new ids. */
  seq: number;
}

/** A date promised for a task, a section or a milestone. `promised` is a local date-time of the plan. */
export interface Commitment {
  id: string;
  name: string;
  taskId: string;
  promised: string;
  /** A protected commitment is never moved by an option proposed for another one. */
  protected: boolean;
}

export interface RemainingEstimate { minutes: number; asOf: string }

export const DEFAULT_SETTINGS: WorkSettings = { dayStart: 9 * 60, dayEnd: 18 * 60, breakStart: 13 * 60, breakEnd: 14 * 60, fridayEnd: 16 * 60, holidays: "CL" };

const clip = (ivs: TimeInterval[], end: number): TimeInterval[] => ivs.filter((iv) => iv.start < end).map((iv) => ({ start: iv.start, end: Math.min(iv.end, end) }));

/** Builds the plan calendar from the settings; holidays cover the years around `year`. */
export function buildCalendar(s: WorkSettings, year: number): Calendar {
  const hasBreak = s.breakEnd > s.breakStart && s.breakStart > s.dayStart && s.breakEnd < s.dayEnd;
  const day: TimeInterval[] = hasBreak ? [{ start: s.dayStart, end: s.breakStart }, { start: s.breakEnd, end: s.dayEnd }] : [{ start: s.dayStart, end: s.dayEnd }];
  const friday = s.fridayEnd > s.dayStart && s.fridayEnd < s.dayEnd ? clip(day, s.fridayEnd) : day;
  return {
    id: CALENDAR_ID, tenantId: TENANT, name: "Working week", timeZone: "America/Santiago",
    weekDays: { 1: day, 2: day, 3: day, 4: day, 5: friday },
    exceptions: s.holidays === "CL" ? chileHolidayExceptions(year - 1, year + 3) : [],
  };
}

const trim = (ivs: TimeInterval[], minutes: number): TimeInterval[] => {
  const out: TimeInterval[] = [];
  let left = minutes;
  for (const iv of ivs) {
    if (left <= 0) break;
    const len = Math.min(iv.end - iv.start, left);
    out.push({ start: iv.start, end: iv.start + len });
    left -= len;
  }
  return out;
};

export const personCalendarId = (resourceId: string): string => `cal-${resourceId}`;
const FULL_WEEK = [1, 2, 3, 4, 5];

/**
 * Rebuilds the calendars from the settings: the plan's week, plus one calendar for each part-time person. A person's
 * calendar is always inside the plan's week (the engine intersects both), so it can only take time away.
 */
export function syncCalendars(plan: Plan): void {
  const year = Number((plan.input.projects[0]?.startAt ?? "2026").slice(0, 4));
  const base = buildCalendar(plan.settings, year);
  const out: Calendar[] = [base];
  for (const r of plan.input.resources) {
    const c = plan.capacity?.[r.id];
    if (!c) { r.calendarId = CALENDAR_ID; continue; }
    const weekDays: Calendar["weekDays"] = {};
    for (const d of c.days) {
      const ivs = (base.weekDays as Record<number, TimeInterval[] | undefined>)[d];
      if (ivs) (weekDays as Record<number, TimeInterval[]>)[d] = c.minutesPerDay ? trim(ivs, c.minutesPerDay) : ivs;
    }
    r.calendarId = personCalendarId(r.id);
    out.push({ ...base, id: r.calendarId, name: r.name, weekDays });
  }
  plan.input.calendars = out;
}

export function capacityOf(plan: Plan, resourceId: string): PersonCapacity {
  return plan.capacity?.[resourceId] ?? { days: FULL_WEEK, minutesPerDay: null };
}

/** The calendar a person works by: their own when part-time, otherwise the plan's. */
export function calendarOf(plan: Plan, resourceId: string): Calendar {
  const id = plan.input.resources.find((r) => r.id === resourceId)?.calendarId;
  return plan.input.calendars.find((c) => c.id === id) ?? plan.input.calendars[0]!;
}

/** Sets the working days and the hours per day of a person. The full week with no cap removes the exception. */
export function setCapacity(plan: Plan, resourceId: string, patch: Partial<PersonCapacity>): boolean {
  if (!plan.input.resources.some((r) => r.id === resourceId)) return false;
  const next = { ...capacityOf(plan, resourceId), ...patch };
  const days = FULL_WEEK.filter((d) => next.days.includes(d));
  if (!days.length) return false;
  const cap = next.minutesPerDay && next.minutesPerDay > 0 ? Math.min(24 * 60, Math.round(next.minutesPerDay)) : null;
  const all = { ...(plan.capacity ?? {}) };
  if (days.length === FULL_WEEK.length && cap === null) delete all[resourceId]; else all[resourceId] = { days, minutesPerDay: cap };
  if (Object.keys(all).length) plan.capacity = all; else delete plan.capacity;
  syncCalendars(plan);
  return true;
}

export function emptyPlan(name: string, startDate: string): Plan {
  const plan: Plan = {
    schema: 1, name, settings: { ...DEFAULT_SETTINGS }, seq: 1,
    input: { tenantId: TENANT, calendars: [], resources: [], absences: [], projects: [], allocations: [], tasks: [], dependencies: [], assignments: [] },
  };
  addProject(plan, "Project 1", startDate);
  syncCalendars(plan);
  return plan;
}

/** Accepts only documents this version understands; anything else is rejected instead of half-loaded. */
export function isPlan(x: unknown): x is Plan {
  const p = x as Plan | null;
  return !!p && p.schema === 1 && typeof p.name === "string" && !!p.input && Array.isArray(p.input.tasks) && Array.isArray(p.input.projects) && typeof p.seq === "number";
}

const nextId = (plan: Plan, prefix: string): string => `${prefix}${plan.seq++}`;
const startTime = (plan: Plan, date: string): string => `${date}T${String(Math.floor(plan.settings.dayStart / 60)).padStart(2, "0")}:${String(plan.settings.dayStart % 60).padStart(2, "0")}`;

// ------------------------------------------------------------------ rows

export interface Row {
  task: Task;
  depth: number;
  /** 1-based number inside its project; what the predecessors column refers to. */
  number: number;
  hasChildren: boolean;
}

export function rowsOf(input: ScheduleInput, projectId: string): Row[] {
  const byParent = new Map<string, Task[]>();
  for (const t of input.tasks) {
    if (t.projectId !== projectId) continue;
    const k = t.parentId ?? "";
    (byParent.get(k) ?? byParent.set(k, []).get(k)!).push(t);
  }
  for (const list of byParent.values()) list.sort((a, b) => a.order - b.order);
  const rows: Row[] = [];
  const walk = (parent: string, depth: number) => {
    for (const task of byParent.get(parent) ?? []) {
      rows.push({ task, depth, number: rows.length + 1, hasChildren: (byParent.get(task.id)?.length ?? 0) > 0 });
      walk(task.id, depth + 1);
    }
  };
  walk("", 0);
  return rows;
}

const siblings = (plan: Plan, t: Pick<Task, "projectId" | "parentId">): Task[] =>
  plan.input.tasks.filter((x) => x.projectId === t.projectId && (x.parentId ?? "") === (t.parentId ?? "")).sort((a, b) => a.order - b.order);
const renumber = (list: Task[]): void => { list.forEach((t, i) => { t.order = i; }); };
const childrenOf = (plan: Plan, id: string): Task[] => plan.input.tasks.filter((t) => t.parentId === id);
const find = (plan: Plan, id: string): Task | undefined => plan.input.tasks.find((t) => t.id === id);

function descendants(plan: Plan, id: string): string[] {
  const out: string[] = [];
  const walk = (p: string) => { for (const c of childrenOf(plan, p)) { out.push(c.id); walk(c.id); } };
  walk(id);
  return out;
}

/** A task that gains children becomes a summary (its own hours and people no longer apply); one that loses them goes back. */
function syncKind(plan: Plan, id: string | undefined): void {
  if (!id) return;
  const t = find(plan, id);
  if (!t) return;
  const has = childrenOf(plan, id).length > 0;
  if (has && t.kind !== "summary") {
    t.kind = "summary";
    t.workMinutes = 0;
    plan.input.assignments = plan.input.assignments.filter((a) => a.taskId !== id);
  } else if (!has && t.kind === "summary") t.kind = "task";
}

// ------------------------------------------------------------------ projects

export function addProject(plan: Plan, name: string, startDate: string): string | null {
  if (plan.input.projects.length >= MAX_PROJECTS) return null;
  const id = nextId(plan, "p");
  plan.input.projects.push({ id, tenantId: TENANT, name, timeZone: "America/Santiago", startAt: startTime(plan, startDate), calendarId: CALENDAR_ID });
  return id;
}

export function updateProject(plan: Plan, id: string, patch: { name?: string; startDate?: string }): void {
  const p = plan.input.projects.find((x) => x.id === id);
  if (!p) return;
  if (patch.name !== undefined && patch.name.trim()) p.name = patch.name.trim();
  if (patch.startDate && isLocalDate(patch.startDate)) p.startAt = startTime(plan, patch.startDate);
}

export function removeProject(plan: Plan, id: string): void {
  if (plan.input.projects.length <= 1) return;
  const gone = new Set(plan.input.tasks.filter((t) => t.projectId === id).map((t) => t.id));
  plan.input.projects = plan.input.projects.filter((p) => p.id !== id);
  dropTasks(plan, gone);
}

function dropTasks(plan: Plan, gone: Set<string>): void {
  plan.input.tasks = plan.input.tasks.filter((t) => !gone.has(t.id));
  plan.input.assignments = plan.input.assignments.filter((a) => !gone.has(a.taskId));
  plan.input.dependencies = plan.input.dependencies.filter((d) => !gone.has(d.predecessorId) && !gone.has(d.successorId));
  if (plan.timeLog) plan.timeLog = plan.timeLog.filter((e) => !gone.has(e.taskId));
  if (plan.commitments) { plan.commitments = plan.commitments.filter((c) => !gone.has(c.taskId)); if (!plan.commitments.length) delete plan.commitments; }
  if (plan.remaining) { for (const id of gone) delete plan.remaining[id]; if (!Object.keys(plan.remaining).length) delete plan.remaining; }
}

// ------------------------------------------------------------------ commitments (Vigía)

export const MAX_COMMITMENTS = 20;

/** Promises a date for a task, a section or a milestone. Returns the id, or null when it cannot be added. */
export function addCommitment(plan: Plan, taskId: string, promised: string, isProtected: boolean): string | null {
  const t = find(plan, taskId);
  if (!t || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(promised) || (plan.commitments?.length ?? 0) >= MAX_COMMITMENTS) return null;
  const id = nextId(plan, "c");
  (plan.commitments ??= []).push({ id, name: t.name, taskId, promised, protected: isProtected });
  return id;
}

export function removeCommitment(plan: Plan, id: string): void {
  if (!plan.commitments) return;
  plan.commitments = plan.commitments.filter((c) => c.id !== id);
  if (!plan.commitments.length) delete plan.commitments;
}

/** The hours a person says are left on a task, on a date. A negative or missing value removes the estimate. */
export function setRemaining(plan: Plan, taskId: string, minutes: number | null, asOf: string): boolean {
  const t = find(plan, taskId);
  if (!t || t.kind !== "task" || !isLocalDate(asOf)) return false;
  if (minutes === null || minutes < 0 || !Number.isFinite(minutes)) {
    if (plan.remaining) { delete plan.remaining[taskId]; if (!Object.keys(plan.remaining).length) delete plan.remaining; }
    return true;
  }
  (plan.remaining ??= {})[taskId] = { minutes: Math.min(Math.round(minutes), 100000), asOf };
  return true;
}

// ------------------------------------------------------------------ tasks

/** Adds a task after `afterId` (as its sibling) or at the end of the project. Returns null at the plan limit. */
export function addTask(plan: Plan, projectId: string, afterId?: string | null, name = ""): string | null {
  if (plan.input.tasks.length >= MAX_TASKS) return null;
  const after = afterId ? find(plan, afterId) : undefined;
  const id = nextId(plan, "t");
  const task: Task = { id, tenantId: TENANT, projectId, kind: "task", name, workMinutes: 0, order: 0, ...(after?.parentId ? { parentId: after.parentId } : {}) };
  const list = siblings(plan, task);
  const at = after ? list.findIndex((t) => t.id === after.id) + 1 : list.length;
  plan.input.tasks.push(task);
  list.splice(at, 0, task);
  renumber(list);
  return id;
}

/** Adds a task as the first subtask of `parentId`, which becomes (or stays) a section. Returns null at the plan limit. */
export function addTaskInside(plan: Plan, parentId: string, name = ""): string | null {
  const parent = find(plan, parentId);
  if (!parent || parent.kind === "milestone" || plan.input.tasks.length >= MAX_TASKS) return null;
  const id = nextId(plan, "t");
  const task: Task = { id, tenantId: TENANT, projectId: parent.projectId, kind: "task", name, workMinutes: 0, order: 0, parentId };
  const list = siblings(plan, task);
  plan.input.tasks.push(task);
  list.unshift(task);
  renumber(list);
  syncKind(plan, parentId);
  dropOwnSummaryLinks(plan);
  return id;
}

export function removeTask(plan: Plan, id: string): void {
  const t = find(plan, id);
  if (!t) return;
  dropTasks(plan, new Set([id, ...descendants(plan, id)]));
  renumber(siblings(plan, t));
  syncKind(plan, t.parentId);
}

export function renameTask(plan: Plan, id: string, name: string): void {
  const t = find(plan, id);
  if (t) t.name = name.slice(0, 200);
}

/** Estimated person-hours of a task. With people assigned, the hours are shared between them in the same proportion. */
export function setWorkMinutes(plan: Plan, id: string, minutes: number): void {
  const t = find(plan, id);
  if (!t || t.kind !== "task") return;
  t.workMinutes = Math.max(0, Math.round(minutes));
  shareWork(plan, t);
}

function shareWork(plan: Plan, t: Task): void {
  const mine = plan.input.assignments.filter((a) => a.taskId === t.id);
  if (!mine.length) return;
  const each = Math.floor(t.workMinutes / mine.length);
  mine.forEach((a, i) => { a.workMinutes = i === 0 ? t.workMinutes - each * (mine.length - 1) : each; });
}

export function setProgress(plan: Plan, id: string, percent: number): void {
  const t = find(plan, id);
  if (t && t.kind !== "summary") t.percentComplete = Math.min(100, Math.max(0, Math.round(percent)));
}

export function setMilestone(plan: Plan, id: string, on: boolean): void {
  const t = find(plan, id);
  if (!t || t.kind === "summary") return;
  t.kind = on ? "milestone" : "task";
  if (on) { t.workMinutes = 0; plan.input.assignments = plan.input.assignments.filter((a) => a.taskId !== id); }
}

/** Makes the task a child of the row above it at the same level. */
export function indent(plan: Plan, id: string): boolean {
  const t = find(plan, id);
  if (!t) return false;
  const list = siblings(plan, t);
  const i = list.findIndex((x) => x.id === id);
  const above = list[i - 1];
  if (!above || above.kind === "milestone") return false;
  const oldParent = t.parentId;
  t.parentId = above.id;
  t.order = childrenOf(plan, above.id).length;
  renumber(siblings(plan, t));
  renumber(list.filter((x) => x.id !== id));
  syncKind(plan, above.id);
  syncKind(plan, oldParent);
  dropOwnSummaryLinks(plan);
  return true;
}

/** Moves the task one level up, right after its former parent. */
export function outdent(plan: Plan, id: string): boolean {
  const t = find(plan, id);
  const parent = t?.parentId ? find(plan, t.parentId) : undefined;
  if (!t || !parent) return false;
  if (parent.parentId) t.parentId = parent.parentId; else delete t.parentId;
  const list = siblings(plan, t).filter((x) => x.id !== id);
  list.splice(list.findIndex((x) => x.id === parent.id) + 1, 0, t);
  renumber(list);
  renumber(childrenOf(plan, parent.id).sort((a, b) => a.order - b.order));
  syncKind(plan, parent.id);
  return true;
}

/** Moves a task (with its children) up or down among its siblings. */
export function moveTask(plan: Plan, id: string, delta: -1 | 1): boolean {
  const t = find(plan, id);
  if (!t) return false;
  const list = siblings(plan, t);
  const i = list.findIndex((x) => x.id === id);
  const j = i + delta;
  if (j < 0 || j >= list.length) return false;
  [list[i], list[j]] = [list[j]!, list[i]!];
  renumber(list);
  return true;
}

export type DropWhere = "before" | "after" | "inside";

/**
 * Moves a task (with its children) next to another one of the same project: before it, after it, or inside it as its
 * first subtask. A task cannot be dropped into itself or its own subtasks.
 */
export function moveTaskTo(plan: Plan, id: string, targetId: string, where: DropWhere): boolean {
  const t = find(plan, id);
  const target = find(plan, targetId);
  if (!t || !target || id === targetId || t.projectId !== target.projectId) return false;
  if (descendants(plan, id).includes(targetId)) return false;
  if (where === "inside" && target.kind === "milestone") return false;
  const oldParent = t.parentId;
  const oldList = siblings(plan, t).filter((x) => x.id !== id);
  const newParent = where === "inside" ? target.id : target.parentId;
  if (newParent) t.parentId = newParent; else delete t.parentId;
  const list = siblings(plan, t).filter((x) => x.id !== id);
  const at = where === "inside" ? 0 : list.findIndex((x) => x.id === targetId) + (where === "after" ? 1 : 0);
  list.splice(at, 0, t);
  renumber(oldList);
  renumber(list);
  syncKind(plan, oldParent);
  syncKind(plan, newParent);
  dropOwnSummaryLinks(plan);
  return true;
}

/**
 * Adds one task per line of text copied from a spreadsheet: name, then optionally hours and people in the next
 * columns. Returns how many were added (it stops at the plan limit).
 */
export function pasteTasks(plan: Plan, projectId: string, afterId: string | null, text: string): number {
  let after = afterId;
  let n = 0;
  for (const line of text.split(/\r?\n/)) {
    const cells = line.split("\t");
    const name = cells[0]?.trim();
    if (!name) continue;
    const id = addTask(plan, projectId, after, name.slice(0, 200));
    if (!id) break;
    const minutes = cells[1] !== undefined ? parseHours(cells[1]) : null;
    if (minutes) setWorkMinutes(plan, id, minutes);
    if (cells[2]?.trim()) setPeople(plan, id, cells[2]);
    after = id;
    n++;
  }
  return n;
}

/** A task cannot depend on the summary that contains it (or the other way round). */
function dropOwnSummaryLinks(plan: Plan): void {
  const ancestors = (id: string): Set<string> => {
    const out = new Set<string>();
    for (let p = find(plan, id)?.parentId; p; p = find(plan, p)?.parentId) out.add(p);
    return out;
  };
  plan.input.dependencies = plan.input.dependencies.filter((d) => !ancestors(d.predecessorId).has(d.successorId) && !ancestors(d.successorId).has(d.predecessorId));
}

// ------------------------------------------------------------------ people on a task

export interface ParsedPerson { name: string; percent: number }

/** "Ana 50%, Beto" → [{Ana, 50}, {Beto, 100}]. Percent is the share of the person's working day. */
export function parsePeople(text: string): ParsedPerson[] {
  const out: ParsedPerson[] = [];
  for (const part of text.split(/[,;]/)) {
    const m = /^\s*(.*?)\s*(?:(\d{1,3})\s*%)?\s*$/.exec(part);
    const name = m?.[1]?.trim();
    if (!name) continue;
    const percent = Math.min(100, Math.max(1, Number(m?.[2] ?? 100) || 100));
    if (!out.some((p) => p.name.toLowerCase() === name.toLowerCase())) out.push({ name, percent });
  }
  return out;
}

export function peopleText(plan: Plan, taskId: string): string {
  return plan.input.assignments.filter((a) => a.taskId === taskId).map((a) => {
    const name = plan.input.resources.find((r) => r.id === a.resourceId)?.name ?? "?";
    const pct = a.mode.kind === "percent" ? a.mode.percent : 100;
    return pct === 100 ? name : `${name} ${pct}%`;
  }).join(", ");
}

/** Sets who works on a task. A name matches an existing person by its start; an unknown name adds that person to the team. */
export function setPeople(plan: Plan, taskId: string, text: string): void {
  const t = find(plan, taskId);
  if (!t || t.kind !== "task") return;
  const next: Assignment[] = [];
  for (const p of parsePeople(text)) {
    const key = p.name.toLowerCase();
    let res = plan.input.resources.find((r) => r.name.toLowerCase() === key) ?? plan.input.resources.find((r) => r.name.toLowerCase().startsWith(key));
    if (!res) {
      const rid = addPerson(plan, p.name);
      if (!rid) continue;
      res = plan.input.resources.find((r) => r.id === rid)!;
    }
    if (next.some((a) => a.resourceId === res!.id)) continue;
    const old = plan.input.assignments.find((a) => a.taskId === taskId && a.resourceId === res!.id);
    next.push({ id: old?.id ?? nextId(plan, "a"), tenantId: TENANT, taskId, resourceId: res.id, workMinutes: 0, mode: { kind: "percent", percent: p.percent } });
  }
  plan.input.assignments = [...plan.input.assignments.filter((a) => a.taskId !== taskId), ...next];
  shareWork(plan, t);
}

// ------------------------------------------------------------------ predecessors

export function predecessorsText(plan: Plan, taskId: string, rows: Row[]): string {
  const number = new Map(rows.map((r) => [r.task.id, r.number] as const));
  return plan.input.dependencies.filter((d) => d.successorId === taskId).map((d) => number.get(d.predecessorId)).filter((n): n is number => n !== undefined).sort((a, b) => a - b).join(", ");
}

function reaches(plan: Plan, from: string, target: string, extra: Array<[string, string]>): boolean {
  const next = new Map<string, string[]>();
  const link = (a: string, b: string) => { (next.get(a) ?? next.set(a, []).get(a)!).push(b); };
  for (const d of plan.input.dependencies) link(d.predecessorId, d.successorId);
  for (const [a, b] of extra) link(a, b);
  const seen = new Set<string>();
  const stack = [from];
  while (stack.length) {
    const x = stack.pop()!;
    if (x === target) return true;
    if (seen.has(x)) continue;
    seen.add(x);
    stack.push(...(next.get(x) ?? []));
  }
  return false;
}

export type PredecessorError = "unknown_row" | "self" | "cycle" | "own_summary";

/** "1, 3" → finish-to-start links from rows 1 and 3 of the same project. Returns the reason when nothing is changed. */
export function setPredecessors(plan: Plan, taskId: string, text: string, rows: Row[]): PredecessorError | null {
  const byNumber = new Map(rows.map((r) => [r.number, r.task.id] as const));
  const ids: string[] = [];
  for (const part of text.split(/[,;\s]+/).filter(Boolean)) {
    const id = byNumber.get(Number(part));
    if (!id) return "unknown_row";
    if (id === taskId) return "self";
    if (descendants(plan, taskId).includes(id) || descendants(plan, id).includes(taskId)) return "own_summary";
    if (!ids.includes(id)) ids.push(id);
  }
  const kept = plan.input.dependencies.filter((d) => d.successorId !== taskId);
  const trial: Plan = { ...plan, input: { ...plan.input, dependencies: kept } };
  const added: Array<[string, string]> = [];
  for (const id of ids) {
    if (reaches(trial, taskId, id, added)) return "cycle";
    added.push([id, taskId]);
  }
  plan.input.dependencies = [...kept, ...ids.map((id) => ({ id: nextId(plan, "d"), tenantId: TENANT, predecessorId: id, successorId: taskId, type: "FS" as const, lagMinutes: 0 }))];
  return null;
}

/** One more finish-to-start link, as drawn on the chart from one bar to another. */
export function addDependency(plan: Plan, predecessorId: string, successorId: string): PredecessorError | null {
  if (predecessorId === successorId) return "self";
  const a = find(plan, predecessorId);
  const b = find(plan, successorId);
  if (!a || !b || a.projectId !== b.projectId) return "unknown_row";
  if (b.kind === "summary" || descendants(plan, successorId).includes(predecessorId) || descendants(plan, predecessorId).includes(successorId)) return "own_summary";
  if (plan.input.dependencies.some((d) => d.predecessorId === predecessorId && d.successorId === successorId)) return null;
  if (reaches(plan, successorId, predecessorId, [])) return "cycle";
  plan.input.dependencies.push({ id: nextId(plan, "d"), tenantId: TENANT, predecessorId, successorId, type: "FS", lagMinutes: 0 });
  return null;
}

// ------------------------------------------------------------------ team

export function addPerson(plan: Plan, name: string): string | null {
  if (plan.input.resources.length >= MAX_PEOPLE || !name.trim()) return null;
  const id = nextId(plan, "r");
  plan.input.resources.push({ id, tenantId: TENANT, name: name.trim().slice(0, 80), kind: "internal", calendarId: CALENDAR_ID });
  return id;
}

export function renamePerson(plan: Plan, id: string, name: string): void {
  const r = plan.input.resources.find((x) => x.id === id);
  if (r && name.trim()) r.name = name.trim().slice(0, 80);
}

export function removePerson(plan: Plan, id: string): void {
  plan.input.resources = plan.input.resources.filter((r) => r.id !== id);
  plan.input.absences = plan.input.absences.filter((a) => a.resourceId !== id);
  if (plan.contacts?.[id]) { const { [id]: _mail, ...rest } = plan.contacts; if (Object.keys(rest).length) plan.contacts = rest; else delete plan.contacts; }
  if (plan.capacity?.[id]) { const { [id]: _gone, ...rest } = plan.capacity; if (Object.keys(rest).length) plan.capacity = rest; else delete plan.capacity; syncCalendars(plan); }
  if (plan.timeLog) plan.timeLog = plan.timeLog.filter((e) => e.resourceId !== id);
  const touched = new Set(plan.input.assignments.filter((a) => a.resourceId === id).map((a) => a.taskId));
  plan.input.assignments = plan.input.assignments.filter((a) => a.resourceId !== id);
  for (const taskId of touched) { const t = find(plan, taskId); if (t) shareWork(plan, t); }
}

export function addAbsence(plan: Plan, resourceId: string, from: string, to: string, reason = ""): boolean {
  if (!isLocalDate(from) || !isLocalDate(to) || from > to) return false;
  const why = reason.trim().slice(0, 80);
  plan.input.absences.push({ id: nextId(plan, "x"), tenantId: TENANT, resourceId, from, to, ...(why ? { reason: why } : {}) });
  return true;
}

/** Email of a person; an empty text removes it. Returns false for something that is not an address. */
export function setEmail(plan: Plan, resourceId: string, email: string): boolean {
  if (!plan.input.resources.some((r) => r.id === resourceId)) return false;
  const v = email.trim().toLowerCase();
  if (v && (v.length > 120 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v))) return false;
  const all = { ...(plan.contacts ?? {}) };
  if (v) all[resourceId] = v; else delete all[resourceId];
  if (Object.keys(all).length) plan.contacts = all; else delete plan.contacts;
  return true;
}

export function removeAbsence(plan: Plan, id: string): void {
  plan.input.absences = plan.input.absences.filter((a) => a.id !== id);
}

export function setSettings(plan: Plan, patch: Partial<WorkSettings>): void {
  plan.settings = { ...plan.settings, ...patch };
  syncCalendars(plan);
  // Project starts follow the opening time of the working day.
  for (const p of plan.input.projects) p.startAt = startTime(plan, p.startAt.slice(0, 10));
}

// ------------------------------------------------------------------ results

export interface Computed { result: ScheduleResult; elapsedMs: number }

export function compute(plan: Plan): Computed {
  const t0 = performance.now();
  const result = schedule(plan.input);
  return { result, elapsedMs: performance.now() - t0 };
}

/** One over-allocation, grouped over consecutive working days so it reads as a period and not as a list of dates. */
export interface Overload {
  resourceId: string;
  from: string;
  to: string;
  days: number;
  /** Hours asked beyond the person's capacity over the period, in minutes. */
  excessMinutes: number;
  /** Worst day: minutes asked and minutes available. */
  peakDemand: number;
  peakCapacity: number;
  taskIds: string[];
  projectIds: string[];
}

/**
 * Groups the engine's per-day demand conflicts by person. Only the resource-wide view is used: it already includes
 * every project of the plan. Days less than four calendar days apart (a weekend in between) join the same period.
 */
export function overloads(input: ScheduleInput, conflicts: Conflict[]): Overload[] {
  const projectOf = new Map(input.tasks.map((t) => [t.id, t.projectId] as const));
  const perPerson = new Map<string, Array<Extract<Conflict, { code: "demand_overflow" }>>>();
  for (const c of conflicts) {
    if (c.code !== "demand_overflow" || c.scope !== "resource") continue;
    (perPerson.get(c.resourceId) ?? perPerson.set(c.resourceId, []).get(c.resourceId)!).push(c);
  }
  const out: Overload[] = [];
  for (const [resourceId, list] of perPerson) {
    list.sort((a, b) => a.date.localeCompare(b.date));
    let cur: Overload | null = null;
    for (const c of list) {
      const same = cur && c.date <= addDays(cur.to, 3) && c.taskIds.some((id) => cur!.taskIds.includes(id));
      if (!cur || !same) {
        cur = { resourceId, from: c.date, to: c.date, days: 0, excessMinutes: 0, peakDemand: 0, peakCapacity: 0, taskIds: [], projectIds: [] };
        out.push(cur);
      }
      cur.to = c.date;
      cur.days++;
      cur.excessMinutes += c.excessMinutes;
      if (c.demandMinutes - c.capacityMinutes >= cur.peakDemand - cur.peakCapacity) { cur.peakDemand = c.demandMinutes; cur.peakCapacity = c.capacityMinutes; }
      for (const id of c.taskIds) {
        if (!cur.taskIds.includes(id)) cur.taskIds.push(id);
        const pid = projectOf.get(id);
        if (pid && !cur.projectIds.includes(pid)) cur.projectIds.push(pid);
      }
    }
  }
  return out.sort((a, b) => a.from.localeCompare(b.from) || b.excessMinutes - a.excessMinutes);
}

/** Tasks that take part in at least one over-allocation. */
export function conflictedTasks(list: Overload[]): Set<string> {
  return new Set(list.flatMap((o) => o.taskIds));
}

export const hoursText = (minutes: number): string => {
  const h = minutes / 60;
  return Number.isInteger(h) ? String(h) : h.toFixed(1);
};

/** "24", "24h", "1.5" or "1,5" → minutes; null when it is not a number. */
export function parseHours(v: string): number | null {
  const m = /^\s*(\d+(?:[.,]\d+)?)\s*h?\s*$/i.exec(v);
  if (!m) return v.trim() === "" ? 0 : null;
  return Math.round(Number(m[1]!.replace(",", ".")) * 60);
}

/** Figures of one plan for the list of plans: size, work, progress weighted by hours, dates and what needs attention. */
export interface PlanStats {
  projects: number; tasks: number; people: number;
  workMinutes: number;
  /** 0–100, weighted by the hours of each task. */
  progress: number;
  start: string | null; finish: string | null;
  conflicts: number;
  /** Tasks with hours and nobody assigned: they cannot be scheduled. */
  unassigned: number;
}

export function planStats(plan: Plan): PlanStats {
  const { result } = compute(plan);
  const leaves = plan.input.tasks.filter((t) => t.kind === "task");
  const assigned = new Set(plan.input.assignments.map((a) => a.taskId));
  let work = 0, done = 0, start: string | null = null, finish: string | null = null;
  for (const t of leaves) { work += t.workMinutes; done += t.workMinutes * (t.percentComplete ?? 0); }
  for (const s of Object.values(result.tasks)) {
    if (s.start && (!start || s.start < start)) start = s.start;
    if (s.finish && (!finish || s.finish > finish)) finish = s.finish;
  }
  return {
    projects: plan.input.projects.length, tasks: plan.input.tasks.filter((t) => t.kind !== "summary").length, people: plan.input.resources.length,
    workMinutes: work, progress: work > 0 ? Math.round(done / work) : 0, start, finish,
    conflicts: overloads(plan.input, result.conflicts).length,
    unassigned: leaves.filter((t) => t.workMinutes > 0 && !assigned.has(t.id)).length,
  };
}

// ------------------------------------------------------------------ time log

export type TimeEntryError = "task" | "person" | "date" | "hours" | "limit";

/** Logs worked time on a task (not on a section or a milestone). Up to 24 h per entry, in whole minutes. */
export function addTimeEntry(plan: Plan, e: { date: string; taskId: string; resourceId: string; minutes: number; note?: string; overtime?: boolean }): TimeEntryError | null {
  const task = find(plan, e.taskId);
  if (!task || task.kind !== "task") return "task";
  if (!plan.input.resources.some((r) => r.id === e.resourceId)) return "person";
  if (!isLocalDate(e.date)) return "date";
  if (!Number.isInteger(e.minutes) || e.minutes <= 0 || e.minutes > 24 * 60) return "hours";
  const log = (plan.timeLog ??= []);
  if (log.length >= MAX_TIME_ENTRIES) return "limit";
  log.push({ id: nextId(plan, "h"), date: e.date, taskId: e.taskId, resourceId: e.resourceId, minutes: e.minutes, note: (e.note ?? "").trim().slice(0, 200), overtime: e.overtime === true });
  return null;
}

/** What a person reported on one of their tasks: hours worked, the progress they see, or both. */
export interface Report { taskId: string; resourceId: string; minutes: number; percent: number | null; date: string | null; note: string }

/** Takes a report into the plan: the hours go to the time log and the progress to the task. The lead decides when. */
export function applyReport(plan: Plan, r: Report, today: string): TimeEntryError | null {
  const task = find(plan, r.taskId);
  if (!task || task.kind !== "task") return "task";
  if (r.minutes > 0) {
    const e = addTimeEntry(plan, { date: r.date ?? today, taskId: r.taskId, resourceId: r.resourceId, minutes: r.minutes, note: r.note });
    if (e) return e;
  }
  if (r.percent !== null) setProgress(plan, r.taskId, r.percent);
  return null;
}

export function removeTimeEntry(plan: Plan, id: string): void {
  if (plan.timeLog) plan.timeLog = plan.timeLog.filter((e) => e.id !== id);
}

export interface TimeReport {
  loggedMinutes: number; overtimeMinutes: number;
  /** Hours of the tasks of the plan (or of one project). */
  plannedMinutes: number;
  byPerson: Array<{ resourceId: string; planned: number; logged: number; overtime: number }>;
  /** Tasks with time logged, in plan order. */
  byTask: Array<{ taskId: string; projectId: string; planned: number; logged: number }>;
}

/** Worked hours against planned hours, for the whole plan or one project. Planned per person is their share of each task. */
export function timeReport(plan: Plan, projectId?: string): TimeReport {
  const tasks = plan.input.tasks.filter((t) => t.kind === "task" && (!projectId || t.projectId === projectId));
  const inScope = new Set(tasks.map((t) => t.id));
  const log = (plan.timeLog ?? []).filter((e) => inScope.has(e.taskId));
  const people = new Map<string, TimeReport["byPerson"][number]>(plan.input.resources.map((r) => [r.id, { resourceId: r.id, planned: 0, logged: 0, overtime: 0 }]));
  for (const a of plan.input.assignments) { const p = people.get(a.resourceId); if (p && inScope.has(a.taskId)) p.planned += a.workMinutes ?? 0; }
  const perTask = new Map<string, number>();
  let logged = 0, overtime = 0;
  for (const e of log) {
    logged += e.minutes;
    if (e.overtime) overtime += e.minutes;
    perTask.set(e.taskId, (perTask.get(e.taskId) ?? 0) + e.minutes);
    const p = people.get(e.resourceId);
    if (p) { p.logged += e.minutes; if (e.overtime) p.overtime += e.minutes; }
  }
  return {
    loggedMinutes: logged, overtimeMinutes: overtime, plannedMinutes: tasks.reduce((n, t) => n + t.workMinutes, 0),
    byPerson: [...people.values()].filter((p) => p.planned > 0 || p.logged > 0),
    byTask: tasks.filter((t) => perTask.has(t.id)).map((t) => ({ taskId: t.id, projectId: t.projectId, planned: t.workMinutes, logged: perTask.get(t.id)! })),
  };
}
