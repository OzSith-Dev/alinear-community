import { describe, expect, it } from "vitest";
import { draftRows, extractJson, planFromDraft, sanitizeDraft } from "./draft.ts";
import { compute, peopleText, rowsOf } from "./model.ts";

const answer = "```json\n" + JSON.stringify({
  project: "ERP to the cloud",
  people: ["Ana", "Beto"],
  tasks: [
    { n: 1, name: "Requirements", phase: "Analysis", hours: 16, who: "Ana", after: [] },
    { n: 2, name: "Architecture", phase: "Analysis", hours: 20, who: "Beto", after: [] },
    { n: 3, name: "Build", phase: "Build", hours: 40, who: "Beto", after: [1, 2] },
    { n: 4, name: "Testing", phase: "Build", hours: 24, who: "ana", after: [3, 9, 4] },
  ],
}) + "\n```";

describe("a plan drafted by the model", () => {
  it("is read from a fenced answer and becomes a plan the engine schedules", () => {
    const draft = sanitizeDraft(extractJson(answer))!;
    expect(draft.tasks).toHaveLength(4);
    expect(draft.tasks[3]).toMatchObject({ who: "Ana", after: [2] }); // own number and unknown numbers are dropped
    expect(draftRows(draft).map((r) => [r.row, r.name, r.after])).toEqual([
      [1, "Analysis", []], [2, "Requirements", []], [3, "Architecture", []], [4, "Build", []], [5, "Build", [2, 3]], [6, "Testing", [5]],
    ]);
    const plan = planFromDraft(draft, "2026-12-14", "New plan");
    expect(plan.name).toBe("ERP to the cloud");
    expect(plan.input.resources.map((r) => r.name)).toEqual(["Ana", "Beto"]);
    const rows = rowsOf(plan.input, plan.input.projects[0]!.id);
    expect(rows).toHaveLength(6);
    expect(rows[0]!.task.kind).toBe("summary");
    expect(peopleText(plan, rows[5]!.task.id)).toBe("Ana");
    expect(plan.input.dependencies).toHaveLength(3);
    expect(compute(plan).result.ok).toBe(true);
  });

  it("scales the hours to the duration the request gave, and leaves them alone without one", () => {
    const tasks = [{ name: "A", hours: 10, who: "Ana" }, { name: "B", hours: 30, who: "Beto" }];
    const total = (d: { tasks: Array<{ hours: number }> }) => d.tasks.reduce((n, t) => n + t.hours, 0);
    expect(total(sanitizeDraft({ people: ["Ana", "Beto"], tasks })!)).toBe(40);
    expect(total(sanitizeDraft({ weeks: 0, people: ["Ana", "Beto"], tasks })!)).toBe(40);
    const fitted = sanitizeDraft({ weeks: 4, people: ["Ana", "Beto"], tasks })!;
    expect(fitted.tasks.map((t) => t.hours)).toEqual([44, 132]); // 2 people x 4 weeks x 22 h, same proportions
    const tooMuch = sanitizeDraft({ weeks: 1, people: ["Ana", "Beto"], tasks: [{ name: "A", hours: 80 }, { name: "B", hours: 80 }] })!;
    expect(total(tooMuch)).toBe(44);
    const fine = sanitizeDraft({ weeks: 1, people: ["Ana", "Beto"], tasks: [{ name: "A", hours: 20 }, { name: "B", hours: 20 }] })!;
    expect(total(fine)).toBe(40);
  });

  it("keeps only what fits the shape and the limits", () => {
    expect(sanitizeDraft(null)).toBeNull();
    expect(sanitizeDraft({ tasks: "x" })).toBeNull();
    expect(sanitizeDraft({ tasks: [{ name: "Only one", hours: 3 }] })).toBeNull();
    expect(extractJson("no json here")).toBeNull();
    const d = sanitizeDraft({
      project: "x".repeat(300), people: ["Ana, 50%", 7, "ANA 50"],
      tasks: [
        { name: " A\nline ", hours: 1e9, who: "Zoe; 20%", after: [2] },
        { name: "", hours: 5 }, "junk",
        { name: "B", hours: "many", who: "Ana 50", after: [1] },
        ...Array.from({ length: 60 }, (_, i) => ({ name: `T${i}`, hours: -4 })),
      ],
    })!;
    expect(d.project).toHaveLength(80);
    expect(d.people).toEqual(["Ana 50", "Zoe 20"]);
    expect(d.tasks).toHaveLength(40);
    expect(d.tasks[0]).toEqual({ name: "A line", phase: "", hours: 400, who: "Zoe 20", after: [] }); // cannot wait for a later task
    expect(d.tasks[1]).toMatchObject({ name: "B", hours: 8, who: "Ana 50", after: [0] });
    expect(d.tasks[2]!.hours).toBe(1);
    expect(compute(planFromDraft(d, "2026-12-14", "New plan")).result.ok).toBe(true);
  });
});
