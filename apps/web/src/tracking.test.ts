import { describe, expect, it } from "vitest";
import { addTimeEntry, compute, overloads, removeTask, rowsOf, setProgress } from "./model.ts";
import { samplePlan } from "./sample.ts";
import { applySolution, clearBaseline, setBaseline, slipDays, suggest, tracking } from "./tracking.ts";

describe("tracking", () => {
  it("earned value in hours: expected from the schedule, earned from progress, actual from the time log", () => {
    const plan = samplePlan("2026-12-09");
    const result = compute(plan).result;
    const tr = tracking(plan, result, "2026-12-09");
    expect(tr.total.planned).toBe(plan.input.tasks.filter((t) => t.kind === "task").reduce((n, t) => n + t.workMinutes, 0));
    expect(tr.total.expected).toBeGreaterThan(0);
    expect(tr.total.expected).toBeLessThan(tr.total.planned);
    expect(tr.projects.reduce((n, p) => n + p.earned, 0)).toBeCloseTo(tr.total.earned);
    expect(tr.total.efficiency).toBeNull();
    // Nothing is expected before the plan starts, everything after it ends.
    expect(tracking(plan, result, "2020-01-01").total.expected).toBe(0);
    expect(tracking(plan, result, "2030-01-01").total.expected).toBe(tr.total.planned);
    const leaf = plan.input.tasks.find((t) => t.kind === "task" && (t.percentComplete ?? 0) === 100)!;
    const who = plan.input.assignments.find((a) => a.taskId === leaf.id)!.resourceId;
    addTimeEntry(plan, { date: "2026-12-01", taskId: leaf.id, resourceId: who, minutes: leaf.workMinutes * 2 > 1440 ? 1440 : leaf.workMinutes * 2 });
    expect(tracking(plan, result, "2026-12-09").total.actual).toBeGreaterThan(0);
    expect(tracking(plan, result, "2026-11-30").total.actual).toBe(0);
    // A task that should be done and is not shows up as late; finishing it removes it.
    const late = tracking(plan, result, "2030-01-01").late;
    expect(late.length).toBeGreaterThan(0);
    expect(late[0]!.overdue).toBe(true);
    for (const t of plan.input.tasks) if (t.kind === "task") setProgress(plan, t.id, 100);
    const done = tracking(plan, compute(plan).result, "2030-01-01");
    expect(done.late).toEqual([]);
    expect(done.total.spi).toBe(1);
  });

  it("baseline: remembers the dates and measures the slip when the plan changes", () => {
    const plan = samplePlan("2026-12-09");
    const pid = plan.input.projects[0]!.id;
    setBaseline(plan, "2026-12-09");
    const last = rowsOf(plan.input, pid).at(-1)!.task.id;
    expect(slipDays(plan, compute(plan).result, last)).toBe(0);
    const big = plan.input.tasks.find((t) => t.projectId === pid && t.kind === "task" && t.workMinutes >= 40 * 60)!;
    big.workMinutes += 80 * 60;
    plan.input.assignments.filter((a) => a.taskId === big.id).forEach((a) => { a.workMinutes += 80 * 60; });
    expect(slipDays(plan, compute(plan).result, big.id)!).toBeGreaterThan(0);
    removeTask(plan, big.id);
    expect(slipDays(plan, compute(plan).result, big.id)).toBeNull();
    clearBaseline(plan);
    expect(plan.baseline).toBeUndefined();
  });

  it("suggestions lower the hours over capacity, leave the plan untouched and can be applied", () => {
    const plan = samplePlan("2026-12-09");
    const before = overloads(plan.input, compute(plan).result.conflicts);
    const excess = before.reduce((n, o) => n + o.excessMinutes, 0);
    const snapshot = JSON.stringify(plan);
    const options = suggest(plan, before[0]!);
    expect(JSON.stringify(plan)).toBe(snapshot);
    expect(options.length).toBeGreaterThan(0);
    for (const o of options) expect(o.excessMinutes).toBeLessThan(excess);
    expect(applySolution(plan, options[0]!.solution)).toBe(true);
    const after = overloads(plan.input, compute(plan).result.conflicts);
    expect(after.reduce((n, o) => n + o.excessMinutes, 0)).toBe(options[0]!.excessMinutes);
    expect(after.length).toBe(options[0]!.conflicts);
  });
});

import { planSheets } from "./export.ts";
import { buildXlsx } from "./xlsx.ts";
import { translator } from "./i18n.ts";

describe("excel export", () => {
  it("builds a workbook with one row per task and a valid ZIP envelope", () => {
    const plan = samplePlan("2026-12-09");
    plan.input.tasks[1]!.name = '=HYPERLINK("x") & <b>';
    const sheets = planSheets(plan, compute(plan).result, translator("en"));
    expect(sheets.map((s) => s.name)).toEqual(["Tasks", "Team", "Hours", "Conflicts"]);
    expect(sheets[0]!.rows.length).toBe(plan.input.tasks.length + 1);
    expect(sheets[3]!.rows.length).toBeGreaterThan(1);
    const bytes = buildXlsx(sheets);
    const text = new TextDecoder().decode(bytes);
    expect(Array.from(bytes.slice(0, 4))).toEqual([0x50, 0x4b, 0x03, 0x04]);
    expect(text).toContain("xl/worksheets/sheet4.xml");
    // Text is stored as an inline string, escaped, never as a formula.
    expect(text).toContain("=HYPERLINK(&quot;x&quot;) &amp; &lt;b&gt;");
    expect(text).not.toContain("<f>");
    const end = new DataView(bytes.buffer, bytes.length - 22);
    expect(end.getUint32(0, true)).toBe(0x06054b50);
    expect(end.getUint16(10, true)).toBe(9);
  });
});
