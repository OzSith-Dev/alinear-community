/**
 * A plan drafted by a language model (Amazon Bedrock, called by the server in apps/api). The model's answer is
 * untrusted text: `sanitizeDraft` keeps only what fits this shape and these limits, on the server before it is
 * returned and again in the browser, and `planFromDraft` builds the plan with the same functions the grid uses.
 */

import { addPerson, emptyPlan, updateProject, type Plan } from "./model.ts";
import { fill, type Line } from "./sample.ts";

export interface DraftTask { name: string; phase: string; hours: number; who: string; after: number[] }
export interface Draft { project: string; people: string[]; tasks: DraftTask[] }

export const PROMPT_MIN = 12;
export const PROMPT_MAX = 600;
export const DRAFT_MAX_TASKS = 40;
export const DRAFT_MAX_PEOPLE = 12;

const clean = (v: unknown, max: number): string =>
  (typeof v === "string" ? v : "").replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim().slice(0, max).trim();
/** People are written into the "who" cell, where commas, semicolons and percent signs have a meaning. */
const person = (v: unknown): string => clean(clean(v, 60).replace(/[,;%]/g, " "), 60);

/** The JSON object inside a model answer, with or without a code fence or words around it. */
export function extractJson(text: string): unknown {
  const from = text.indexOf("{");
  const to = text.lastIndexOf("}");
  if (from < 0 || to <= from) return null;
  try { return JSON.parse(text.slice(from, to + 1)); } catch { return null; }
}

export function sanitizeDraft(x: unknown): Draft | null {
  if (!x || typeof x !== "object") return null;
  const raw = x as { project?: unknown; people?: unknown; tasks?: unknown; weeks?: unknown };
  if (!Array.isArray(raw.tasks)) return null;

  const people: string[] = [];
  const known = (name: string) => people.find((p) => p.toLowerCase() === name.toLowerCase());
  for (const p of Array.isArray(raw.people) ? raw.people : []) {
    const name = person(p);
    if (name && !known(name) && people.length < DRAFT_MAX_PEOPLE) people.push(name);
  }

  const tasks: DraftTask[] = [];
  /** The number the model gave a task (or its position) → its index in `tasks`. */
  const index = new Map<number, number>();
  raw.tasks.forEach((item: unknown, i: number) => {
    if (tasks.length >= DRAFT_MAX_TASKS || !item || typeof item !== "object") return;
    const t = item as { n?: unknown; name?: unknown; phase?: unknown; hours?: unknown; who?: unknown; after?: unknown };
    const name = clean(t.name, 100);
    if (!name) return;
    const hours = typeof t.hours === "number" && Number.isFinite(t.hours) ? Math.min(400, Math.max(1, Math.round(t.hours))) : 8;
    let who = person(t.who);
    if (who) {
      const match = known(who);
      if (match) who = match;
      else if (people.length < DRAFT_MAX_PEOPLE) people.push(who);
      else who = "";
    }
    const after: number[] = [];
    for (const a of Array.isArray(t.after) ? t.after : []) {
      const earlier = typeof a === "number" ? index.get(a) : undefined;
      if (earlier !== undefined && !after.includes(earlier) && after.length < 6) after.push(earlier);
    }
    const n = typeof t.n === "number" && Number.isInteger(t.n) && !index.has(t.n) ? t.n : i + 1;
    if (!index.has(n)) index.set(n, tasks.length);
    tasks.push({ name, phase: clean(t.phase, 60), hours, who, after });
  });
  if (tasks.length < 2) return null;
  fitToWeeks(tasks, people.length, raw.weeks);
  return { project: clean(raw.project, 80), people, tasks };
}

/** Hours a person can be expected to put into one project in a week, and the most a week holds. */
const WEEK_HOURS = 22;
const WEEK_MAX = 30;

/**
 * Small models are poor at arithmetic: asked for six weeks of work for four people they answer with two. When the
 * request gave a duration, the hours are scaled so the total fits it; the proportions between tasks stay the model's.
 */
function fitToWeeks(tasks: DraftTask[], people: number, weeks: unknown): void {
  if (typeof weeks !== "number" || !Number.isFinite(weeks) || weeks < 1 || weeks > 104 || people < 1) return;
  const total = tasks.reduce((n, t) => n + t.hours, 0);
  const target = people * weeks * WEEK_HOURS;
  if (total >= target * 0.7 && total <= people * weeks * WEEK_MAX) return;
  for (const t of tasks) {
    const h = (t.hours * target) / total;
    t.hours = Math.min(400, Math.max(1, h >= 10 ? Math.round(h / 2) * 2 : Math.round(h)));
  }
}

export interface DraftRow { row: number; name: string; phase: boolean; hours: number | null; who: string; after: number[] }

/** The draft as the rows the plan will have: one summary row per phase, its tasks inside, "after" as row numbers. */
export function draftRows(draft: Draft): DraftRow[] {
  const phases: string[] = [];
  for (const t of draft.tasks) if (!phases.includes(t.phase)) phases.push(t.phase);
  // Tasks without a phase go first, so they stay at the top level instead of falling inside the previous phase.
  phases.sort((a, b) => Number(a !== "") - Number(b !== ""));
  const rows: DraftRow[] = [];
  const rowOf = new Map<number, number>();
  for (const phase of phases) {
    if (phase) rows.push({ row: rows.length + 1, name: phase, phase: true, hours: null, who: "", after: [] });
    draft.tasks.forEach((t, i) => {
      if (t.phase !== phase) return;
      rowOf.set(i, rows.length + 1);
      rows.push({ row: rows.length + 1, name: t.name, phase: false, hours: t.hours, who: t.who, after: t.after });
    });
  }
  for (const r of rows) r.after = r.after.flatMap((i) => (rowOf.has(i) ? [rowOf.get(i)!] : [])).sort((a, b) => a - b);
  return rows;
}

export function planFromDraft(draft: Draft, today: string, fallbackName: string): Plan {
  const name = draft.project || fallbackName;
  const plan = emptyPlan(name, today);
  const project = plan.input.projects[0]!.id;
  updateProject(plan, project, { name });
  for (const p of draft.people) addPerson(plan, p);
  let inPhase = false;
  const lines: Line[] = draftRows(draft).map((r) => {
    if (r.phase) { inPhase = true; return { name: r.name }; }
    return { name: r.name, hours: r.hours ?? 0, people: r.who, after: r.after, child: inPhase };
  });
  fill(plan, project, lines);
  return plan;
}
