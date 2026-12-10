/**
 * How long Vigía takes on a plan of a size a small company would really have. Invented data. The figures are printed
 * (run with `npx vitest run apps/web/src/vigia-scale.test.ts --silent=false`); the bounds asserted are loose on
 * purpose, so the test says "this got ten times slower", not "this machine is busy".
 */
import { describe, expect, it } from "vitest";
import { schedule } from "@alinear/scheduling";
import { approve, assess, assessAll, clearAssessMemo, forecast } from "./vigia.ts";
import { bigPlan, SCALE_NOW as NOW } from "./vigia-scale-case.ts";
import { alertsFor } from "./vigia-alerts.ts";
import { gainHolds, gains } from "./vigia-gains.ts";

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
    // What runs on the main thread at a click: the option seen is checked again on the plan as it is, then applied.
    const seen = all.value.flatMap((a) => (a.status === "at_risk" ? a.options.filter((o) => o.kind === "reassign" || o.kind === "share").map((o) => ({ id: a.commitmentId, o })) : []))[0];
    const click = seen ? time(() => approve(structuredClone(plan), seen.id, seen.o, NOW)) : null;
    console.log("SCALE click", JSON.stringify(click && { ms: click.ms, result: click.value }));
    console.log("SCALE size", JSON.stringify(size));
    console.log("SCALE ms", JSON.stringify({ engine: engine.ms, forecast: fc.ms, assessAllNoWindows: plain.ms, assessAllWithWindows: all.ms, slowestCommitment: slowest.ms, gains: better.ms, vigiaTab: screen.ms, gainHolds: holds.ms, alertsFor: alerts.ms }));
    console.log("SCALE missing", JSON.stringify(all.value.flatMap((a) => (a.status === "needs_update" ? a.missing.slice(0, 2) : []))).slice(0, 400));
    console.log("SCALE result", JSON.stringify({ status: all.value.map((a) => a.status), windows: windows.map((w) => ({ blocks: w.blocks, atLeast: w.atLeast, failsAt: w.failsAt })), gains: better.value.length, holds: holds.value.map((h) => h.reason) }));
    expect(size.tasks).toBe(180);
    expect(all.ms).toBeLessThan(60_000);
    expect(better.ms).toBeLessThan(60_000);
  }, 180_000);
});
