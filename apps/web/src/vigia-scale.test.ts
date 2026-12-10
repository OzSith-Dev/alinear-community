/**
 * How long Vigía takes on a plan of a size a small company would really have. Invented data. The figures are printed
 * (run with `npx vitest run apps/web/src/vigia-scale.test.ts --silent=false`); the bounds asserted are loose on
 * purpose, so the test says "this got ten times slower", not "this machine is busy".
 */
import { describe, expect, it } from "vitest";
import { schedule } from "@alinear/scheduling";
import { addAbsence, addCommitment, addPerson, addProfile, addProject, emptyPlan, setProfile, setRemaining, updateProject, type Plan } from "./model.ts";
import { fill, type Line } from "./sample.ts";
import { assess, assessAll, clearAssessMemo, endOfDay, forecast } from "./vigia.ts";
import { alertsFor } from "./vigia-alerts.ts";
import { gainHolds, gains } from "./vigia-gains.ts";

const NOW = "2027-01-12T09:00";
// The most a plan of this edition holds: 3 projects, 200 rows, 20 people (see the MAX_ constants of the model).
const PROJECTS = 3, SECTIONS = 6, TASKS = 10, PEOPLE = 20, PROFILES = 5;

/** 3 projects of 6 phases with 10 tasks each (180 tasks, 198 rows), 20 people in 5 profiles shared by all projects, 12 promised dates. */
export function bigPlan(): Plan {
  const plan = emptyPlan("Scale", "2027-01-04");
  const people: string[] = [];
  for (let i = 0; i < PEOPLE; i++) people.push(addPerson(plan, `Person ${i + 1}`)!);
  const profiles = Array.from({ length: PROFILES }, (_, i) => addProfile(plan, `Profile ${i + 1}`)!);
  people.forEach((id, i) => setProfile(plan, id, profiles[i % PROFILES]!));
  for (let i = 0; i < PEOPLE; i += 5) addAbsence(plan, people[i]!, "2027-01-20", "2027-01-22");
  for (let p = 0; p < PROJECTS; p++) {
    const id = p === 0 ? plan.input.projects[0]!.id : addProject(plan, `Project ${p + 1}`, "2027-01-04")!;
    if (p === 0) updateProject(plan, id, { name: "Project 1" });
    const lines: Line[] = [];
    for (let s = 0; s < SECTIONS; s++) {
      lines.push({ name: `P${p + 1} phase ${s + 1}` });
      for (let t = 0; t < TASKS; t++) {
        const n = p * 7 + s * 3 + t;
        lines.push({ name: `P${p + 1}.${s + 1}.${t + 1}`, hours: 4 + (n % 5) * 4, people: `Person ${(n % PEOPLE) + 1}`, child: true, ...(s === 0 && t < 2 ? { done: 100 } : {}) });
      }
    }
    fill(plan, id, lines);
  }
  // Four promised dates per project, on its phases 2 to 5, from this week to four weeks out; the first of each project protected.
  plan.input.projects.forEach((p, i) => {
    for (let k = 2; k <= 5; k++) {
      const phase = plan.input.tasks.find((t) => t.projectId === p.id && t.name === `P${i + 1} phase ${k}`)!;
      addCommitment(plan, phase.id, endOfDay(plan, ["2027-01-14", "2027-01-19", "2027-01-26", "2027-02-05"][k - 2]!), k === 2);
    }
  });
  return plan;
}

/** Cold: what Vigía remembered from an earlier call is forgotten first, so each figure is a first run. */
const time = <T,>(fn: () => T): { ms: number; value: T } => { clearAssessMemo(); const t = performance.now(); const value = fn(); return { ms: Math.round((performance.now() - t) * 10) / 10, value }; };

describe("Vigía on a large plan", () => {
  it("VS-01 measures one run of each thing the screen and the hourly check do", () => {
    const plan = bigPlan();
    const size = { projects: plan.input.projects.length, rows: plan.input.tasks.length, tasks: plan.input.tasks.filter((t) => t.kind === "task").length, people: plan.input.resources.length, assignments: plan.input.assignments.length, links: plan.input.dependencies.length, commitments: plan.commitments!.length, kB: Math.round(JSON.stringify(plan).length / 1024) };
    schedule(plan.input);   // warm up
    const engine = time(() => schedule(plan.input));
    const fc = time(() => forecast(plan, NOW));
    const plain = time(() => plan.commitments!.map((c) => assess(plan, c, NOW, false)));
    const all = time(() => assessAll(plan, NOW));
    const slowest = plan.commitments!.map((c) => time(() => assess(plan, c, NOW))).reduce((a, b) => (b.ms > a.ms ? b : a));
    const windows = all.value.flatMap((a) => (a.status === "at_risk" ? a.options : [])).flatMap((o) => ((o.kind === "reassign" || o.kind === "share") && o.window ? [o.window] : []));
    const better = time(() => gains(plan, NOW));
    // What the Vigía tab does when it opens: every card with its windows, then the suggestions reusing those answers.
    const screen = time(() => { const assessed = assessAll(plan, NOW); return gains(plan, NOW, assessed); });
    const holds = time(() => gainHolds(plan, NOW));
    const alerts = time(() => alertsFor(plan, NOW));
    console.log("SCALE size", JSON.stringify(size));
    console.log("SCALE ms", JSON.stringify({ engine: engine.ms, forecast: fc.ms, assessAllNoWindows: plain.ms, assessAllWithWindows: all.ms, slowestCommitment: slowest.ms, gains: better.ms, vigiaTab: screen.ms, gainHolds: holds.ms, alertsFor: alerts.ms }));
    console.log("SCALE missing", JSON.stringify(all.value.flatMap((a) => (a.status === "needs_update" ? a.missing.slice(0, 2) : []))).slice(0, 400));
    console.log("SCALE result", JSON.stringify({ status: all.value.map((a) => a.status), windows: windows.map((w) => ({ blocks: w.blocks, atLeast: w.atLeast, failsAt: w.failsAt })), gains: better.value.length, holds: holds.value.map((h) => h.reason) }));
    expect(size.tasks).toBe(PROJECTS * SECTIONS * TASKS);
    expect(all.ms).toBeLessThan(60_000);
    expect(better.ms).toBeLessThan(60_000);
  }, 180_000);
});
