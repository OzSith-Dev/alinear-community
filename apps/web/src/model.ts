/**
 * Plan document and its pure operations. A plan holds up to MAX_PROJECTS projects that share one team and one working
 * calendar, so the engine can report over-allocation across projects. Nothing here touches the DOM or the network.
 *
 * Domain rules kept from the engine: work is integer minutes, dates are local (`YYYY-MM-DD`), and conflicts are
 * reported, never fixed automatically.
 */

import {
  addDays, calendarIntervalsOn, chileHolidayExceptions, isLocalDate, makeLocalDateTime, resourceIntervalsOn, schedule,
  type Assignment, type Calendar, type Conflict, type DependencyType, type ScheduleInput, type ScheduleResult, type Task, type TimeInterval, type Weekday,
} from "@alinear/scheduling";

export const MAX_PROJECTS = 3;
export const MAX_TASKS = 200;
export const MAX_PEOPLE = 20;
export const MAX_TIME_ENTRIES = 1000;
export const MAX_SHIFTS = 12;
export const MAX_PROFILES = 20;
/** Stretches of work in one day (a split day has two, or three with a second pause). */
export const MAX_RANGES = 3;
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

/** A stretch of working time counted from the day's midnight. An end past 1440 runs into the next day (night shifts). */
export interface Range { start: number; end: number }

/** A named timetable for one day, kept with the plan and given to people day by day. */
export interface Shift { id: string; name: string; ranges: Range[] }

/** What a person does on one weekday: the plan's hours (PLAN_HOURS), a shift (its id) or their own ranges. */
export type DayRule = string | Range[];
export const PLAN_HOURS = "plan";

/** A person's own week, by ISO weekday. A weekday left out is a day off. */
export interface PersonSchedule {
  days: Partial<Record<Weekday, DayRule>>;
  /** Works on public holidays too (rotating shifts). */
  holidays?: boolean;
}

/** A role in the team ("QA analyst"), to say what each person is in the plan for. */
export interface Profile { id: string; name: string }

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
  /** Part-time people, by resource id. Written by earlier versions; `schedules` replaces it person by person. */
  capacity?: Record<string, PersonCapacity>;
  /** Timetables that can be given to people. */
  shifts?: Shift[];
  /** People who do not simply follow the plan's week, by resource id. */
  schedules?: Record<string, PersonSchedule>;
  /** Roles of the team; a person's role is `Resource.profile`. */
  profiles?: Profile[];
  /** Hours a day (in minutes) set aside for a project, by project id and resource id. */
  reserves?: Record<string, Record<string, number>>;
  /** Dates promised to someone, watched by Vigía (see vigia.ts). */
  commitments?: Commitment[];
  /** Hours still to do on a task as estimated by a person on a date, by task id. Never derived from logged hours. */
  remaining?: Record<string, RemainingEstimate>;
  /**
   * Present when each person does one task after another: a task waits, by default, for the previous row of the
   * same project given to the same person. `auto` holds the ids of the links made that way; `manual` the tasks whose
   * predecessors were typed by hand, which the automatic order leaves alone.
   */
  queue?: { auto: string[]; manual: string[] };
  /** Tasks whose hours were split among their people on purpose (a way out of Vigía): they are not shared again by who is there. */
  keptSplit?: string[];
  /**
   * What a start kept on a task means, by task id. "must": not before that date, whatever happens (an access, an
   * approval, a supplier). "flexible": a wait somebody chose, which may be lifted to end sooner. A kept start with
   * no entry here has no known origin and is treated as a must until somebody says otherwise.
   */
  startKinds?: Record<string, StartKind>;
  /** Answers the plan is still waiting for, each tied to a promised date (see vigia-question.ts). */
  questions?: PlanQuestion[];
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

/**
 * Something the plan waits for and nobody on the team decides: whether `taskId` (a task or a milestone, such as a
 * client's approval) can start by `threshold` or only later. Vigía tries both answers on copies of the plan and asks
 * only when they lead to different recommendations for the commitment. All dates are local date-times of the plan.
 */
export interface PlanQuestion {
  id: string;
  /** The promised date the answer may change. */
  commitmentId: string;
  /** What is awaited: its earliest start is what each answer sets, on a copy. */
  taskId: string;
  /** "Before": it happens by this moment at the latest. */
  threshold: string;
  /** "After": the moment it is simulated at when it does not happen by the threshold (the next real chance). */
  otherwise: string;
  /** The question as it is put to the lead; without it, it is worded from the name of the task. */
  text?: string;
}

export type StartKind = "must" | "flexible";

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
    const own = plan.schedules?.[r.id];
    if (own) {
      const week: Record<number, TimeInterval[]> = {};
      const put = (d: number, start: number, end: number) => { if (end > start) (week[d] ??= []).push({ start, end }); };
      for (const d of WEEK) {
        for (const g of resolveRule(plan, base, d, own.days[d])) {
          put(d, g.start, Math.min(g.end, DAY));
          // The part after midnight belongs to the next day.
          if (g.end > DAY) put(d === 7 ? 1 : d + 1, 0, g.end - DAY);
        }
      }
      const weekDays: Calendar["weekDays"] = {};
      for (const d of WEEK) if (week[d]?.length) (weekDays as Record<number, TimeInterval[]>)[d] = merge(week[d]!);
      r.calendarId = personCalendarId(r.id);
      // Own hours count even outside the plan's week, so the project's window must not cut them.
      r.ownHours = true;
      out.push({ ...base, id: r.calendarId, name: r.name, weekDays, exceptions: own.holidays ? [] : base.exceptions });
      continue;
    }
    delete r.ownHours;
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

// ------------------------------------------------------------------ own hours and shifts

const DAY = 24 * 60;
export const WEEK: Weekday[] = [1, 2, 3, 4, 5, 6, 7];

const merge = (ivs: TimeInterval[]): TimeInterval[] => {
  const out: TimeInterval[] = [];
  for (const iv of [...ivs].sort((a, b) => a.start - b.start)) {
    const last = out[out.length - 1];
    if (last && iv.start <= last.end) last.end = Math.max(last.end, iv.end); else out.push({ start: iv.start, end: iv.end });
  }
  return out;
};

/** Ranges in order, merged where they touch; null when one is not a stretch of at most a day starting inside the day. */
export function cleanRanges(ranges: Range[]): Range[] | null {
  if (!Array.isArray(ranges) || !ranges.length) return null;
  for (const g of ranges) {
    if (!Number.isInteger(g?.start) || !Number.isInteger(g?.end) || g.start < 0 || g.start >= DAY || g.end <= g.start || g.end > g.start + DAY) return null;
  }
  const out = merge(ranges);
  // Together they cannot be longer than a day, or a night shift would run into its own start.
  if (out.length > MAX_RANGES || out[out.length - 1]!.end > out[0]!.start + DAY) return null;
  return out;
}

export const rangeMinutes = (ranges: Range[]): number => ranges.reduce((s, g) => s + g.end - g.start, 0);

function resolveRule(plan: Plan, base: Calendar, d: Weekday, rule: DayRule | undefined): Range[] {
  if (rule === undefined) return [];
  if (rule === PLAN_HOURS) return (base.weekDays as Record<number, TimeInterval[] | undefined>)[d] ?? [];
  if (typeof rule === "string") return plan.shifts?.find((s) => s.id === rule)?.ranges ?? [];
  return rule;
}

const baseCalendar = (plan: Plan): Calendar => plan.input.calendars.find((c) => c.id === CALENDAR_ID) ?? buildCalendar(plan.settings, Number((plan.input.projects[0]?.startAt ?? "2026").slice(0, 4)));

/** The week a person works by: their own, or the one that follows from the plan's week (and an earlier part-time setting). */
export function scheduleOf(plan: Plan, resourceId: string): PersonSchedule {
  const own = plan.schedules?.[resourceId];
  if (own) return own;
  const base = baseCalendar(plan);
  const cap = plan.capacity?.[resourceId];
  const days: PersonSchedule["days"] = {};
  for (const d of WEEK) {
    const ivs = (base.weekDays as Record<number, TimeInterval[] | undefined>)[d];
    if (!ivs?.length) continue;
    if (!cap) days[d] = PLAN_HOURS;
    else if (cap.days.includes(d)) days[d] = cap.minutesPerDay ? trim(ivs, cap.minutesPerDay) : PLAN_HOURS;
  }
  return { days };
}

/** The ranges of each weekday as the person works them (a night shift is shown whole on the day it starts). */
export function weekOf(plan: Plan, resourceId: string): Record<Weekday, Range[]> {
  const s = scheduleOf(plan, resourceId);
  const base = baseCalendar(plan);
  const out = {} as Record<Weekday, Range[]>;
  for (const d of WEEK) out[d] = resolveRule(plan, base, d, s.days[d]);
  return out;
}

export const weekMinutes = (plan: Plan, resourceId: string): number => Object.values(weekOf(plan, resourceId)).reduce((s, g) => s + rangeMinutes(g), 0);

const prune = <K extends "schedules" | "reserves" | "capacity" | "contacts">(plan: Plan, key: K): void => {
  if (plan[key] && !Object.keys(plan[key]!).length) delete plan[key];
};

/**
 * Sets a person's week. Rules that make no sense are refused as a whole. A week that is just the plan's week removes
 * the exception, so the person follows the plan again when its hours change.
 */
export function setSchedule(plan: Plan, resourceId: string, next: PersonSchedule): boolean {
  if (!plan.input.resources.some((r) => r.id === resourceId)) return false;
  const base = baseCalendar(plan);
  const days: PersonSchedule["days"] = {};
  for (const d of WEEK) {
    const rule = next.days[d];
    if (rule === undefined) continue;
    if (typeof rule === "string") {
      if (rule !== PLAN_HOURS && !plan.shifts?.some((s) => s.id === rule)) return false;
      if (resolveRule(plan, base, d, rule).length) days[d] = rule;
    } else {
      const clean = cleanRanges(rule);
      if (!clean) return false;
      days[d] = clean;
    }
  }
  if (!Object.keys(days).length) return false;
  const plain = !next.holidays && WEEK.every((d) => {
    const has = !!(base.weekDays as Record<number, TimeInterval[] | undefined>)[d]?.length;
    return has ? days[d] === PLAN_HOURS : days[d] === undefined;
  });
  const all = { ...(plan.schedules ?? {}) };
  if (plain) delete all[resourceId]; else all[resourceId] = next.holidays ? { days, holidays: true } : { days };
  plan.schedules = all;
  prune(plan, "schedules");
  if (plan.capacity?.[resourceId]) { const { [resourceId]: _old, ...rest } = plan.capacity; plan.capacity = rest; prune(plan, "capacity"); }
  syncCalendars(plan);
  return true;
}

/** One weekday of a person: a rule, or null for a day off. */
export function setDayRule(plan: Plan, resourceId: string, d: Weekday, rule: DayRule | null): boolean {
  const cur = scheduleOf(plan, resourceId);
  const days = { ...cur.days };
  if (rule === null) delete days[d]; else days[d] = rule;
  return setSchedule(plan, resourceId, { ...cur, days });
}

export function addShift(plan: Plan, name: string, ranges: Range[]): string | null {
  const clean = cleanRanges(ranges);
  const label = name.trim().slice(0, 40);
  if (!clean || !label || (plan.shifts?.length ?? 0) >= MAX_SHIFTS) return null;
  const id = nextId(plan, "s");
  plan.shifts = [...(plan.shifts ?? []), { id, name: label, ranges: clean }];
  return id;
}

/** Changes a shift for everyone who has it. */
export function updateShift(plan: Plan, id: string, patch: { name?: string; ranges?: Range[] }): boolean {
  const s = plan.shifts?.find((x) => x.id === id);
  if (!s) return false;
  if (patch.ranges) { const clean = cleanRanges(patch.ranges); if (!clean) return false; s.ranges = clean; }
  if (patch.name !== undefined && patch.name.trim()) s.name = patch.name.trim().slice(0, 40);
  syncCalendars(plan);
  return true;
}

/** Removes a shift; whoever had it keeps the same hours as their own. */
export function removeShift(plan: Plan, id: string): void {
  const s = plan.shifts?.find((x) => x.id === id);
  if (!s) return;
  for (const own of Object.values(plan.schedules ?? {})) {
    for (const d of WEEK) if (own.days[d] === id) own.days[d] = s.ranges.map((g) => ({ ...g }));
  }
  plan.shifts = plan.shifts!.filter((x) => x.id !== id);
  if (!plan.shifts.length) delete plan.shifts;
  syncCalendars(plan);
}

// ------------------------------------------------------------------ profiles

export function addProfile(plan: Plan, name: string): string | null {
  const label = name.trim().slice(0, 60);
  if (!label || (plan.profiles?.length ?? 0) >= MAX_PROFILES || plan.profiles?.some((p) => p.name.toLowerCase() === label.toLowerCase())) return null;
  const id = nextId(plan, "f");
  plan.profiles = [...(plan.profiles ?? []), { id, name: label }];
  return id;
}

export function renameProfile(plan: Plan, id: string, name: string): void {
  const p = plan.profiles?.find((x) => x.id === id);
  if (p && name.trim()) p.name = name.trim().slice(0, 60);
}

export function removeProfile(plan: Plan, id: string): void {
  if (!plan.profiles) return;
  plan.profiles = plan.profiles.filter((p) => p.id !== id);
  if (!plan.profiles.length) delete plan.profiles;
  for (const r of plan.input.resources) if (r.profile === id) delete r.profile;
}

/** Gives a person a profile of the plan; null takes it away. */
export function setProfile(plan: Plan, resourceId: string, profileId: string | null): boolean {
  const r = plan.input.resources.find((x) => x.id === resourceId);
  if (!r || (profileId !== null && !plan.profiles?.some((p) => p.id === profileId))) return false;
  if (profileId === null) delete r.profile; else r.profile = profileId;
  return true;
}

export const profileName = (plan: Plan, resourceId: string): string => {
  const id = plan.input.resources.find((r) => r.id === resourceId)?.profile;
  return plan.profiles?.find((p) => p.id === id)?.name ?? "";
};

// ------------------------------------------------------------------ hours set aside for a project

const RESERVE_DAYS = 5 * 365;

/** Rebuilds the engine's reservations from `reserves`: each one runs from the start of its project. */
export function syncReserves(plan: Plan): void {
  plan.input.allocations = [];
  for (const p of plan.input.projects) {
    const from = p.startAt.slice(0, 10);
    for (const [resourceId, minutesPerDay] of Object.entries(plan.reserves?.[p.id] ?? {})) {
      if (!plan.input.resources.some((r) => r.id === resourceId)) continue;
      plan.input.allocations.push({ id: `al-${p.id}-${resourceId}`, tenantId: TENANT, projectId: p.id, resourceId, from, to: addDays(from, RESERVE_DAYS), mode: { kind: "hours_per_day", minutesPerDay } });
    }
  }
}

export const reserveOf = (plan: Plan, projectId: string, resourceId: string): number | null => plan.reserves?.[projectId]?.[resourceId] ?? null;

/** Hours a day of a person set aside for a project; null or 0 removes the reservation (the whole day is then available). */
export function setReserve(plan: Plan, projectId: string, resourceId: string, minutes: number | null): boolean {
  if (!plan.input.projects.some((p) => p.id === projectId) || !plan.input.resources.some((r) => r.id === resourceId)) return false;
  if (minutes !== null && (!Number.isInteger(minutes) || minutes < 0 || minutes > DAY)) return false;
  const all = { ...(plan.reserves ?? {}) };
  const own = { ...(all[projectId] ?? {}) };
  if (minutes) own[resourceId] = minutes; else delete own[resourceId];
  if (Object.keys(own).length) all[projectId] = own; else delete all[projectId];
  plan.reserves = all;
  prune(plan, "reserves");
  syncReserves(plan);
  return true;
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
    schema: 1, name, settings: { ...DEFAULT_SETTINGS }, seq: 1, queue: { auto: [], manual: [] },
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
  if (patch.startDate && isLocalDate(patch.startDate)) { p.startAt = startTime(plan, patch.startDate); syncReserves(plan); }
}

export function removeProject(plan: Plan, id: string): void {
  if (plan.input.projects.length <= 1) return;
  const gone = new Set(plan.input.tasks.filter((t) => t.projectId === id).map((t) => t.id));
  plan.input.projects = plan.input.projects.filter((p) => p.id !== id);
  if (plan.reserves?.[id]) { const { [id]: _gone, ...rest } = plan.reserves; plan.reserves = rest; prune(plan, "reserves"); }
  syncReserves(plan);
  dropTasks(plan, gone);
}

function dropTasks(plan: Plan, gone: Set<string>): void {
  plan.input.tasks = plan.input.tasks.filter((t) => !gone.has(t.id));
  plan.input.assignments = plan.input.assignments.filter((a) => !gone.has(a.taskId));
  plan.input.dependencies = plan.input.dependencies.filter((d) => !gone.has(d.predecessorId) && !gone.has(d.successorId));
  if (plan.timeLog) plan.timeLog = plan.timeLog.filter((e) => !gone.has(e.taskId));
  if (plan.commitments) { plan.commitments = plan.commitments.filter((c) => !gone.has(c.taskId)); if (!plan.commitments.length) delete plan.commitments; }
  if (plan.remaining) { for (const id of gone) delete plan.remaining[id]; if (!Object.keys(plan.remaining).length) delete plan.remaining; }
  pruneQuestions(plan);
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
  pruneQuestions(plan);
}

// ------------------------------------------------------------------ questions (Vigía)

export const MAX_QUESTIONS = 20;
export const MAX_QUESTION_TEXT = 200;

/** What the lead fills in to add a question; the moments are local date-times of the plan ("2027-01-12T14:00"). */
export interface QuestionDraft { commitmentId: string; taskId: string; threshold: string; otherwise: string; text?: string }

export type QuestionError =
  /** No such promised date in the plan. */
  | "commitment"
  /** No such task or milestone, it is a section, or it is already done. */
  | "task"
  /** The first moment is missing or is not a date and time. */
  | "threshold"
  /** The second moment is missing or is not a date and time. */
  | "otherwise"
  /** The second moment is not later than the first. */
  | "order"
  /** The wording is longer than MAX_QUESTION_TEXT. */
  | "text"
  /** That promised date already has a question about that task. */
  | "duplicate"
  | "limit";

const isLocalDateTime = (x: unknown): x is string => typeof x === "string" && /^\d{4}-\d{2}-\d{2}T([01]\d|2[0-3]):[0-5]\d$/.test(x) && isLocalDate(x.slice(0, 10));

/** The tasks and milestones a question can wait for: still to be done, and not a section. */
export function awaitable(plan: Plan): Task[] {
  return plan.input.tasks.filter((t) => t.kind !== "summary" && (t.percentComplete ?? 0) < 100);
}

/** Why a question cannot be added as it is filled in, or null when it can. The first thing wrong, in the order of the form. */
export function questionError(plan: Plan, draft: QuestionDraft): QuestionError | null {
  if (!plan.commitments?.some((c) => c.id === draft.commitmentId)) return "commitment";
  if (!awaitable(plan).some((t) => t.id === draft.taskId)) return "task";
  if ((draft.text ?? "").trim().length > MAX_QUESTION_TEXT) return "text";
  if (!isLocalDateTime(draft.threshold)) return "threshold";
  if (!isLocalDateTime(draft.otherwise)) return "otherwise";
  if (draft.otherwise <= draft.threshold) return "order";
  if (plan.questions?.some((q) => q.commitmentId === draft.commitmentId && q.taskId === draft.taskId)) return "duplicate";
  if ((plan.questions?.length ?? 0) >= MAX_QUESTIONS) return "limit";
  return null;
}

/** Adds a question to the plan. Returns its id, or null when `questionError` says it cannot be added. */
export function addQuestion(plan: Plan, draft: QuestionDraft): string | null {
  if (questionError(plan, draft) !== null) return null;
  const id = nextId(plan, "q");
  const text = (draft.text ?? "").trim();
  (plan.questions ??= []).push({ id, commitmentId: draft.commitmentId, taskId: draft.taskId, threshold: draft.threshold, otherwise: draft.otherwise, ...(text ? { text } : {}) });
  return id;
}

export function removeQuestion(plan: Plan, id: string): boolean {
  const before = plan.questions?.length ?? 0;
  if (!plan.questions) return false;
  plan.questions = plan.questions.filter((q) => q.id !== id);
  const removed = plan.questions.length < before;
  if (!plan.questions.length) delete plan.questions;
  return removed;
}

/** Drops the questions left without their promised date or without the task they wait for. */
function pruneQuestions(plan: Plan): void {
  if (!plan.questions) return;
  const tasks = new Set(plan.input.tasks.map((t) => t.id)), kept = new Set((plan.commitments ?? []).map((c) => c.id));
  plan.questions = plan.questions.filter((q) => tasks.has(q.taskId) && kept.has(q.commitmentId));
  if (!plan.questions.length) delete plan.questions;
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

// ------------------------------------------------------------------ duration and dates typed by hand

/** Working minutes of the plan's calendar between two local date-times. */
export function workingMinutes(plan: Plan, from: string, to: string): number {
  const cal = plan.input.calendars[0];
  if (!cal || to <= from) return 0;
  const minute = (dt: string): number => Number(dt.slice(11, 13)) * 60 + Number(dt.slice(14, 16));
  let total = 0;
  const day = new Date(`${from.slice(0, 10)}T00:00:00Z`);
  for (let i = 0; i < 1500; i++) {
    const date = day.toISOString().slice(0, 10);
    if (date > to.slice(0, 10)) break;
    const lo = date === from.slice(0, 10) ? minute(from) : 0, hi = date === to.slice(0, 10) ? minute(to) : 1440;
    for (const iv of calendarIntervalsOn(cal, date)) total += Math.max(0, Math.min(iv.end, hi) - Math.max(iv.start, lo));
    day.setUTCDate(day.getUTCDate() + 1);
  }
  return total;
}

/**
 * Working days between two moments, each day counted by the share of it that is used: a whole short Friday is one
 * day, from Wednesday 16:00 to Thursday 16:00 is one day too.
 */
export function durationDays(plan: Plan, from: string, to: string): number {
  const cal = plan.input.calendars[0];
  if (!cal || to <= from) return 0;
  const minute = (dt: string): number => Number(dt.slice(11, 13)) * 60 + Number(dt.slice(14, 16));
  let days = 0;
  for (let date = from.slice(0, 10), i = 0; date <= to.slice(0, 10) && i < 3000; date = addDays(date, 1), i++) {
    const ivs = calendarIntervalsOn(cal, date);
    const whole = ivs.reduce((n, iv) => n + iv.end - iv.start, 0);
    if (!whole) continue;
    const lo = date === from.slice(0, 10) ? minute(from) : 0, hi = date === to.slice(0, 10) ? minute(to) : 1440;
    days += ivs.reduce((n, iv) => n + Math.max(0, Math.min(iv.end, hi) - Math.max(iv.start, lo)), 0) / whole;
  }
  return days;
}

/** The working minutes that a number of working days holds counted from a moment: the other way round of durationDays. */
export function minutesForDays(plan: Plan, from: string, days: number): number {
  const cal = plan.input.calendars[0];
  if (!cal) return Math.round(days * dayMinutes(plan));
  const minute = Number(from.slice(11, 13)) * 60 + Number(from.slice(14, 16));
  let left = days, total = 0;
  for (let date = from.slice(0, 10), i = 0; left > 1e-9 && i < 3000; date = addDays(date, 1), i++) {
    const ivs = calendarIntervalsOn(cal, date);
    const whole = ivs.reduce((n, iv) => n + iv.end - iv.start, 0);
    if (!whole) continue;
    const here = ivs.reduce((n, iv) => n + Math.max(0, iv.end - Math.max(iv.start, i === 0 ? minute : 0)), 0);
    const take = Math.min(here, left * whole);
    total += take;
    left -= take / whole;
  }
  return Math.round(total);
}

/** How many full days of work a day of the task is: the shares of its people added up (Ana and Beto 50% = 1.5); 1 with nobody on it. */
export function unitsOf(plan: Plan, taskId: string): number {
  const mine = plan.input.assignments.filter((a) => a.taskId === taskId);
  if (!mine.length) return 1;
  return mine.reduce((n, a) => n + (a.mode.kind === "percent" ? a.mode.percent : 100), 0) / 100;
}

/**
 * Reads a date typed in the sheet: "13-01-2027", "13-01-2027 09:00", "13/1/2027" or "2027-01-13". Without a time, a
 * start is the beginning of that working day and a finish its end. Null when it is not a date.
 */
export function parseStamp(plan: Plan, text: string, edge: "start" | "finish"): string | null {
  const v = text.trim();
  const a = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})(?:[ T]+(\d{1,2}):(\d{2}))?$/.exec(v);
  const b = a ? null : /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[ T]+(\d{1,2}):(\d{2}))?$/.exec(v);
  if (!a && !b) return null;
  const [y, m, d] = a ? [a[3]!, a[2]!, a[1]!] : [b![1]!, b![2]!, b![3]!];
  const date = `${y}-${m.padStart(2, "0")}-${d.padStart(2, "0")}`;
  if (!isLocalDate(date)) return null;
  const hh = (a ?? b)![4], mm = (a ?? b)![5];
  if (hh !== undefined && mm !== undefined) {
    const minutes = Number(hh) * 60 + Number(mm);
    return minutes < 24 * 60 && Number(mm) < 60 ? makeLocalDateTime(date, minutes) : null;
  }
  const cal = plan.input.calendars[0];
  const ivs = cal ? calendarIntervalsOn(cal, date) : [];
  return makeLocalDateTime(date, edge === "start" ? ivs[0]?.start ?? plan.settings.dayStart : ivs[ivs.length - 1]?.end ?? plan.settings.dayEnd);
}

/**
 * Sets the duration of a task, as in Project with its people fixed: the hours of work follow (days × the working
 * day × the shares of its people), and the engine works out the finish. "3", "3d", "2,5 d" or "12h".
 */
export function setDuration(plan: Plan, taskId: string, text: string, start?: string | null): boolean {
  const t = find(plan, taskId);
  const m = /^(\d+(?:[.,]\d+)?)\s*([a-zA-Zíá]*)$/.exec(text.trim());
  if (!t || t.kind !== "task" || !m) return false;
  const n = Number(m[1]!.replace(",", "."));
  const unit = (m[2] || "d").toLowerCase();
  const per = unit.startsWith("d") ? dayMinutes(plan) : unit.startsWith("h") ? 60 : null;
  if (per === null || !(n > 0)) return false;
  // From the start the task has, the days are the days of the calendar: a short Friday counts as the day it is.
  const span = start && unit.startsWith("d") ? minutesForDays(plan, start, n) : n * per;
  setWorkMinutes(plan, taskId, Math.round(span * unitsOf(plan, taskId)));
  return true;
}

/**
 * A start typed by hand: the task goes no earlier than it. Null takes the date off and leaves the task to its links.
 * A typed start is a must unless it is said to be a wait that can be lifted; a start typed again keeps what it was.
 */
export function setStart(plan: Plan, taskId: string, start: string | null, kind?: StartKind): boolean {
  const t = find(plan, taskId);
  if (!t || t.kind === "summary") return false;
  if (start === null) { delete t.startNoEarlierThan; markStart(plan, taskId, null); return true; }
  t.startNoEarlierThan = start;
  markStart(plan, taskId, kind ?? plan.startKinds?.[taskId] ?? "must");
  return true;
}

/** What the start kept on a task means: "must", "flexible", or "unknown" when nobody ever said (kept as a must). */
export function startKind(plan: Plan, taskId: string): StartKind | "unknown" | null {
  const t = find(plan, taskId);
  if (!t?.startNoEarlierThan) return null;
  return plan.startKinds?.[taskId] ?? "unknown";
}

/** Says what the start kept on a task means; null forgets it. False when the task keeps no start. */
export function markStart(plan: Plan, taskId: string, kind: StartKind | null): boolean {
  const t = find(plan, taskId);
  if (kind === null || !t?.startNoEarlierThan) {
    if (plan.startKinds) { delete plan.startKinds[taskId]; if (!Object.keys(plan.startKinds).length) delete plan.startKinds; }
    return kind === null;
  }
  plan.startKinds = { ...(plan.startKinds ?? {}), [taskId]: kind };
  return true;
}

/** A finish typed by hand: the hours of the task become what fits between its start and that moment. */
export function setFinish(plan: Plan, taskId: string, start: string, finish: string): "before_start" | "not_task" | null {
  const t = find(plan, taskId);
  if (!t || t.kind !== "task") return "not_task";
  const minutes = workingMinutes(plan, start, finish);
  if (minutes <= 0) return "before_start";
  setWorkMinutes(plan, taskId, Math.round(minutes * unitsOf(plan, taskId)));
  return null;
}

/** What a person has, and what is taken, over the days a project runs. All in minutes. */
export interface Availability {
  /** Hours the person works from the first to the last day of the project: their calendar less their time off. */
  capacityMinutes: number;
  /** Planned for them in this project, and in the other projects on those same days. */
  projectMinutes: number;
  otherMinutes: number;
  freeMinutes: number;
  /** Share of their hours that this project takes, 0 to 100 (it can pass 100 when they are asked for too much). */
  percent: number;
}

/** A person's hours over the span of a project: from its start to its last planned day (four weeks when nothing is planned yet). */
export function availabilityOf(plan: Plan, result: ScheduleResult, resourceId: string, projectId: string): Availability {
  const project = plan.input.projects.find((p) => p.id === projectId);
  const zero = { capacityMinutes: 0, projectMinutes: 0, otherMinutes: 0, freeMinutes: 0, percent: 0 };
  if (!project) return zero;
  const from = project.startAt.slice(0, 10);
  const mine = new Set(plan.input.tasks.filter((t) => t.projectId === projectId).map((t) => t.id));
  let to = "";
  for (const id of mine) { const f = result.tasks[id]?.finish?.slice(0, 10); if (f && f > to) to = f; }
  if (!to || to < from) to = addDays(from, 27);
  const cal = calendarOf(plan, resourceId);
  const absences = plan.input.absences.filter((x) => x.resourceId === resourceId);
  let capacityMinutes = 0;
  for (let d = from, i = 0; d <= to && i < 1500; d = addDays(d, 1), i++) for (const iv of resourceIntervalsOn(cal, absences, d)) capacityMinutes += iv.end - iv.start;
  let projectMinutes = 0, otherMinutes = 0;
  for (const a of Object.values(result.assignments)) {
    if (a.resourceId !== resourceId) continue;
    for (const day of a.distribution) {
      if (day.date < from || day.date > to) continue;
      if (mine.has(a.taskId)) projectMinutes += day.minutes; else otherMinutes += day.minutes;
    }
  }
  return { capacityMinutes, projectMinutes, otherMinutes, freeMinutes: Math.max(0, capacityMinutes - projectMinutes - otherMinutes), percent: capacityMinutes ? Math.round((projectMinutes / capacityMinutes) * 100) : 0 };
}

/**
 * The hours of a task among its people so that it ends as soon as it can: from its start, each one works the time
 * they have (their calendar less their time off, at their share) until the hours are done. Somebody on leave does
 * less and the others more, instead of the task waiting for them. Null when nobody has time.
 */
export function splitByAvailability(plan: Plan, taskId: string, start: string, workMinutes: number): Map<string, number> | null {
  const mine = plan.input.assignments.filter((a) => a.taskId === taskId);
  const got = mine.map(() => 0);
  const first = Number(start.slice(11, 13)) * 60 + Number(start.slice(14, 16));
  let left = workMinutes;
  for (let date = start.slice(0, 10), i = 0; left > 1e-6 && i < 1500; date = addDays(date, 1), i++) {
    const ivs = mine.map((a) => resourceIntervalsOn(calendarOf(plan, a.resourceId), plan.input.absences.filter((x) => x.resourceId === a.resourceId), date)
      .map((iv) => ({ start: Math.max(iv.start, i === 0 ? first : 0), end: iv.end })).filter((iv) => iv.end > iv.start));
    const cuts = [...new Set(ivs.flatMap((list) => list.flatMap((iv) => [iv.start, iv.end])))].sort((a, b) => a - b);
    for (let k = 0; k + 1 < cuts.length && left > 1e-6; k++) {
      const a = cuts[k]!, b = cuts[k + 1]!;
      const rate = mine.map((x, j) => (ivs[j]!.some((iv) => iv.start <= a && iv.end >= b) ? (x.mode.kind === "percent" ? x.mode.percent : 100) / 100 : 0));
      const all = rate.reduce((n, r) => n + r, 0) * (b - a);
      if (all <= 0) continue;
      const part = Math.min(1, left / all);
      rate.forEach((r, j) => { got[j]! += r * (b - a) * part; });
      left -= all * part;
    }
  }
  if (left > 1e-6) return null;
  // Whole minutes that add up to the hours of the task: what rounding leaves goes to whoever does the most.
  const whole = got.map((m) => Math.floor(m));
  whole[got.indexOf(Math.max(...got))]! += workMinutes - whole.reduce((n, m) => n + m, 0);
  return new Map(mine.map((a, j) => [a.id, whole[j]!] as const));
}

/**
 * Shares the hours of every task with several people by who is there to do them. Tasks already started keep the
 * split they have. A task moves when the one before it ends sooner, so it is worked out again until nothing changes.
 */
export function rebalance(plan: Plan): boolean {
  let changed = false;
  for (let pass = 0; pass < 5; pass++) {
    const { result } = compute(plan);
    let moved = false;
    for (const t of plan.input.tasks) {
      if (t.kind !== "task" || t.workMinutes <= 0 || t.actualStart || (t.percentComplete ?? 0) > 0 || plan.keptSplit?.includes(t.id)) continue;
      const mine = plan.input.assignments.filter((a) => a.taskId === t.id);
      const start = result.tasks[t.id]?.start;
      if (mine.length < 2 || !start || mine.some((a) => a.mode.kind !== "percent")) continue;
      const split = splitByAvailability(plan, t.id, start, t.workMinutes);
      if (!split) continue;
      for (const a of mine) { const m = split.get(a.id)!; if (a.workMinutes !== m) { a.workMinutes = m; moved = true; } }
    }
    if (!moved) break;
    changed = true;
  }
  return changed;
}

/** Something in the plan that does not hold together, on one row. */
export type Issue =
  /** The start typed cannot be kept: the links, the start of the project or a day off put the task later. */
  | { kind: "start_pushed"; taskId: string; typed: string; actual: string }
  /** A person is asked for more than their day because this task runs at the same time as others. */
  | { kind: "overlap"; taskId: string; resourceId: string; otherIds: string[]; from: string; to: string; excessMinutes: number }
  /** Somebody on the task is off (leave, holidays) on days the task runs. Their part is done by the others or waits for them. */
  | { kind: "away"; taskId: string; resourceId: string; from: string; to: string; reason: string }
  /** Hours and people, but the engine could not place it (nobody available, or it waits for something unplaced). */
  | { kind: "unplaced"; taskId: string };

/** The last day a moment belongs to: midnight is the end of the day before. */
const lastDay = (dt: string): string => (dt.slice(11, 16) === "00:00" ? addDays(dt.slice(0, 10), -1) : dt.slice(0, 10));

/** The whole days a person is off between two dates, that would otherwise be working days for them. */
export function awayBetween(plan: Plan, resourceId: string, from: string, to: string): Array<{ from: string; to: string; reason?: string }> {
  const cal = calendarOf(plan, resourceId);
  return plan.input.absences.filter((x) => x.resourceId === resourceId && !x.intervals && x.from <= to && x.to >= from)
    .map((x) => ({ from: x.from < from ? from : x.from, to: x.to > to ? to : x.to, ...(x.reason ? { reason: x.reason } : {}) }))
    .filter((x) => { for (let d = x.from, i = 0; d <= x.to && i < 400; d = addDays(d, 1), i++) if (calendarIntervalsOn(cal, d).length) return true; return false; });
}

/** Every issue of the plan as it stands, row by row. Reported, never fixed: the lead decides. */
export function issuesOf(plan: Plan, result: ScheduleResult, over: Overload[]): Issue[] {
  const out: Issue[] = [];
  for (const t of plan.input.tasks) {
    const s = result.tasks[t.id];
    if (t.kind === "task" && t.workMinutes > 0 && s && !s.scheduled) out.push({ kind: "unplaced", taskId: t.id });
    // A start that only skips a night or a weekend is kept; one that loses working time is not.
    if (t.startNoEarlierThan && !t.actualStart && s?.start && s.start > t.startNoEarlierThan && workingMinutes(plan, t.startNoEarlierThan, s.start) > 0) {
      out.push({ kind: "start_pushed", taskId: t.id, typed: t.startNoEarlierThan, actual: s.start });
    }
    if (t.kind === "task" && (t.percentComplete ?? 0) < 100 && s?.start && s.finish) {
      for (const a of plan.input.assignments) {
        if (a.taskId !== t.id) continue;
        for (const x of awayBetween(plan, a.resourceId, s.start.slice(0, 10), lastDay(s.finish))) out.push({ kind: "away", taskId: t.id, resourceId: a.resourceId, from: x.from, to: x.to, reason: x.reason ?? "" });
      }
    }
  }
  for (const o of over) for (const id of o.taskIds) {
    out.push({ kind: "overlap", taskId: id, resourceId: o.resourceId, otherIds: o.taskIds.filter((x) => x !== id), from: o.from, to: o.to, excessMinutes: o.excessMinutes });
  }
  return out;
}

/** Adds a person to a task at full dedication; the hours of the task are shared again between everyone on it. */
export function addToTask(plan: Plan, taskId: string, resourceId: string): boolean {
  const t = find(plan, taskId);
  if (!t || t.kind !== "task" || !plan.input.resources.some((r) => r.id === resourceId) || plan.input.assignments.some((a) => a.taskId === taskId && a.resourceId === resourceId)) return false;
  plan.input.assignments.push({ id: nextId(plan, "a"), tenantId: TENANT, taskId, resourceId, workMinutes: 0, mode: { kind: "percent", percent: 100 } });
  shareWork(plan, t);
  resequence(plan);
  rebalance(plan);
  return true;
}

function shareWork(plan: Plan, t: Task): void {
  // The hours or the people of the task were changed by hand: a split kept on purpose no longer stands.
  if (plan.keptSplit) plan.keptSplit = plan.keptSplit.filter((id) => id !== t.id);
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
  resequence(plan);
}

// ------------------------------------------------------------------ predecessors

// Written as in Microsoft Project: the row number, the kind of link when it is not finish-to-start, and a lag.
// "3" · "3SS" (start together) · "3FS+2d" (two working days after it ends) · "4FF-4h". In Spanish: FC, CC, FF, CF.

const LINK_IN: Record<string, DependencyType> = { FS: "FS", SS: "SS", FF: "FF", SF: "SF", FC: "FS", CC: "SS", CF: "SF" };
const LINK_ES: Record<DependencyType, string> = { FS: "FC", SS: "CC", FF: "FF", SF: "CF" };

/** Working minutes of a full day of the plan: what "1d" of lag means. */
export function dayMinutes(plan: Plan): number {
  const s = plan.settings;
  const rest = s.breakEnd > s.breakStart && s.breakStart > s.dayStart && s.breakEnd < s.dayEnd ? s.breakEnd - s.breakStart : 0;
  return Math.max(60, s.dayEnd - s.dayStart - rest);
}

function lagText(plan: Plan, minutes: number): string {
  if (!minutes) return "";
  const m = Math.abs(minutes), day = dayMinutes(plan);
  return `${minutes > 0 ? "+" : "-"}${m % day === 0 ? `${m / day}d` : m % 60 === 0 ? `${m / 60}h` : `${m}m`}`;
}

export function predecessorsText(plan: Plan, taskId: string, rows: Row[], es = false): string {
  const number = new Map(rows.map((r) => [r.task.id, r.number] as const));
  return plan.input.dependencies
    .filter((d) => d.successorId === taskId && number.has(d.predecessorId))
    .sort((x, y) => number.get(x.predecessorId)! - number.get(y.predecessorId)!)
    .map((d) => `${number.get(d.predecessorId)}${d.type !== "FS" || d.lagMinutes ? (es ? LINK_ES[d.type] : d.type) : ""}${lagText(plan, d.lagMinutes)}`)
    .join(", ");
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

export type PredecessorError = "unknown_row" | "self" | "cycle" | "own_summary" | "bad_link";

interface LinkSpec { id: string; type: DependencyType; lagMinutes: number }

function parseLinks(plan: Plan, taskId: string, text: string, rows: Row[]): LinkSpec[] | PredecessorError {
  const byNumber = new Map(rows.map((r) => [r.number, r.task.id] as const));
  const day = dayMinutes(plan);
  const out: LinkSpec[] = [];
  // Plain numbers may be separated by spaces; a link with a kind or a lag is one piece between commas.
  const parts = text.split(/[,;]/).flatMap((p) => (/[a-zA-Z+-]/.test(p) ? [p] : p.split(/\s+/))).map((p) => p.trim()).filter(Boolean);
  for (const part of parts) {
    const m = /^(\d+)\s*([a-zA-Z]{2})?\s*(?:([+-])\s*(\d+(?:[.,]\d+)?)\s*([a-zA-Zíá]*))?$/.exec(part);
    if (!m) return "bad_link";
    const type = m[2] ? LINK_IN[m[2].toUpperCase()] : "FS";
    if (!type) return "bad_link";
    let lagMinutes = 0;
    if (m[3]) {
      const unit = (m[5] || "d").toLowerCase();
      const per = unit.startsWith("d") ? day : unit.startsWith("h") ? 60 : unit.startsWith("m") ? 1 : unit.startsWith("w") || unit.startsWith("s") ? day * 5 : null;
      if (per === null) return "bad_link";
      lagMinutes = Math.round(Number(m[4]!.replace(",", ".")) * per) * (m[3] === "-" ? -1 : 1);
    }
    const id = byNumber.get(Number(m[1]));
    if (!id) return "unknown_row";
    if (id === taskId) return "self";
    if (descendants(plan, taskId).includes(id) || descendants(plan, id).includes(taskId)) return "own_summary";
    if (!out.some((x) => x.id === id)) out.push({ id, type, lagMinutes });
  }
  return out;
}

/**
 * Sets what a task waits for, from the text of the predecessors column. Returns the reason when nothing is changed.
 * Where each person does one task after another, typing here takes the task out of the automatic order (it keeps
 * exactly what was typed, or nothing: free to run next to other work); "auto" puts it back.
 */
export function setPredecessors(plan: Plan, taskId: string, text: string, rows: Row[]): PredecessorError | null {
  const kept = plan.input.dependencies.filter((d) => d.successorId !== taskId);
  if (plan.queue && /^auto/i.test(text.trim())) {
    plan.input.dependencies = kept;
    plan.queue.manual = plan.queue.manual.filter((id) => id !== taskId);
    resequence(plan);
    return null;
  }
  const specs = parseLinks(plan, taskId, text, rows);
  if (typeof specs === "string") return specs;
  const now = plan.input.dependencies.filter((d) => d.successorId === taskId);
  if (now.length === specs.length && specs.every((x) => now.some((d) => d.predecessorId === x.id && d.type === x.type && d.lagMinutes === x.lagMinutes))) return null;
  const trial: Plan = { ...plan, input: { ...plan.input, dependencies: kept } };
  const added: Array<[string, string]> = [];
  for (const x of specs) {
    if (reaches(trial, taskId, x.id, added)) return "cycle";
    added.push([x.id, taskId]);
  }
  plan.input.dependencies = [...kept, ...specs.map((x) => ({ id: nextId(plan, "d"), tenantId: TENANT, predecessorId: x.id, successorId: taskId, type: x.type, lagMinutes: x.lagMinutes }))];
  if (plan.queue) {
    if (!plan.queue.manual.includes(taskId)) plan.queue.manual.push(taskId);
    resequence(plan);
  }
  return null;
}

// ------------------------------------------------------------------ one task after another, person by person

/**
 * Rebuilds the automatic links of a plan whose people do one task at a time: in each project, every task waits for
 * the previous row given to the same person. Links typed or drawn by hand are never touched, and a task whose
 * predecessors were typed by hand gets none. Giving a task to someone else moves it to that person's row of work, so
 * it runs next to what the first person is doing. Does nothing in a plan without the automatic order.
 */
export function resequence(plan: Plan): void {
  const q = plan.queue;
  if (!q) return;
  const old = new Map(plan.input.dependencies.filter((d) => q.auto.includes(d.id)).map((d) => [`${d.predecessorId}>${d.successorId}`, d.id] as const));
  plan.input.dependencies = plan.input.dependencies.filter((d) => !q.auto.includes(d.id));
  const alive = new Set(plan.input.tasks.map((t) => t.id));
  q.manual = q.manual.filter((id) => alive.has(id));
  const auto: string[] = [];
  for (const p of plan.input.projects) {
    const last = new Map<string, string>();
    for (const r of rowsOf(plan.input, p.id)) {
      if (r.task.kind !== "task" || r.hasChildren) continue;
      const people = plan.input.assignments.filter((a) => a.taskId === r.task.id).map((a) => a.resourceId);
      if (!q.manual.includes(r.task.id)) {
        for (const prev of new Set(people.map((id) => last.get(id)).filter((x): x is string => !!x))) {
          if (plan.input.dependencies.some((d) => d.predecessorId === prev && d.successorId === r.task.id) || reaches(plan, r.task.id, prev, [])) continue;
          const id = old.get(`${prev}>${r.task.id}`) ?? nextId(plan, "d");
          plan.input.dependencies.push({ id, tenantId: TENANT, predecessorId: prev, successorId: r.task.id, type: "FS", lagMinutes: 0 });
          auto.push(id);
        }
      }
      for (const id of people) last.set(id, r.task.id);
    }
  }
  q.auto = auto;
}

/** Turns the automatic order on or off. Off removes the links it made and keeps the ones typed or drawn by hand. */
export function setQueue(plan: Plan, on: boolean): void {
  if (on) { plan.queue ??= { auto: [], manual: [] }; resequence(plan); return; }
  if (!plan.queue) return;
  const auto = new Set(plan.queue.auto);
  plan.input.dependencies = plan.input.dependencies.filter((d) => !auto.has(d.id));
  delete plan.queue;
}

/** "auto": every link of the task was made by the automatic order; "manual": its predecessors were typed by hand. */
export function linkSource(plan: Plan, taskId: string): "auto" | "manual" | null {
  if (!plan.queue) return null;
  if (plan.queue.manual.includes(taskId)) return "manual";
  const mine = plan.input.dependencies.filter((d) => d.successorId === taskId);
  return mine.length > 0 && mine.every((d) => plan.queue!.auto.includes(d.id)) ? "auto" : null;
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
  if (plan.schedules?.[id]) { const { [id]: _own, ...rest } = plan.schedules; plan.schedules = rest; prune(plan, "schedules"); syncCalendars(plan); }
  if (plan.reserves) {
    for (const pid of Object.keys(plan.reserves)) { delete plan.reserves[pid]![id]; if (!Object.keys(plan.reserves[pid]!).length) delete plan.reserves[pid]; }
    prune(plan, "reserves");
    syncReserves(plan);
  }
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
  syncReserves(plan);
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

/** The plan's own hours on a weekday; empty on a day the plan does not work. */
export const planRanges = (plan: Plan, d: Weekday): Range[] => resolveRule(plan, baseCalendar(plan), d, PLAN_HOURS);
