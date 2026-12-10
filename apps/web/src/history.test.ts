import { describe, expect, it } from "vitest";
import { describeSave, diffPlans, readChanges, MAX_CHANGES } from "./history.ts";
import { addPerson, addTask, removeTask, renameTask, setPeople, setProgress, setWorkMinutes, type Plan } from "./model.ts";
import { samplePlan } from "./sample.ts";

const base = (): Plan => samplePlan("2026-12-09", "en");
const change = (fn: (p: Plan) => void): { a: Plan; b: Plan } => { const a = base(); const b = structuredClone(a); fn(b); return { a, b }; };
const leaf = (p: Plan) => p.input.tasks.find((t) => t.kind === "task")!;

describe("history of a plan", () => {
  it("reads two equal versions as no change", () => {
    const a = base();
    expect(diffPlans(a, structuredClone(a))).toEqual([]);
    expect(describeSave(a, structuredClone(a))).toBeNull();
  });

  it("names the plan, the task and the values before and after", () => {
    const { a, b } = change((p) => {
      p.name = "Renamed";
      const t = leaf(p);
      setWorkMinutes(p, t.id, t.workMinutes + 120);
      setProgress(p, t.id, 50);
      renameTask(p, t.id, "Another name");
    });
    const kinds = diffPlans(a, b).map((c) => c.k);
    expect(kinds).toEqual(expect.arrayContaining(["plan_renamed", "task_renamed", "task_hours", "task_progress"]));
    const hours = diffPlans(a, b).find((c) => c.k === "task_hours")!;
    expect(hours.what).toBe("Another name");
    expect(Number(hours.to) - Number(hours.from)).toBe(2);
    expect(diffPlans(a, b).find((c) => c.k === "plan_renamed")).toMatchObject({ from: a.name, to: "Renamed" });
  });

  it("tells who was put on a task and who joined the team", () => {
    const { a, b } = change((p) => { addPerson(p, "Zoe"); setPeople(p, leaf(p).id, "Zoe"); });
    const d = diffPlans(a, b);
    expect(d.find((c) => c.k === "person_added")?.what).toBe("Zoe");
    expect(d.find((c) => c.k === "task_people")?.to).toBe("Zoe");
  });

  it("tells added and removed tasks apart and does not call that a reorder", () => {
    const { a, b } = change((p) => { const id = addTask(p, p.input.projects[0]!.id, null, "Brand new")!; expect(id).toBeTruthy(); removeTask(p, leaf(p).id); });
    const d = diffPlans(a, b);
    expect(d.some((c) => c.k === "task_added" && c.what === "Brand new")).toBe(true);
    expect(d.some((c) => c.k === "task_removed")).toBe(true);
    expect(d.some((c) => c.k === "tasks_reordered")).toBe(false);
  });

  it("never copies an email address into the history", () => {
    const { a, b } = change((p) => { p.contacts = { ...(p.contacts ?? {}), [p.input.resources[0]!.id]: "someone@example.com" }; });
    const d = diffPlans(a, b);
    expect(d.map((c) => c.k)).toEqual(["person_email"]);
    expect(JSON.stringify(d)).not.toContain("example.com");
  });

  it("caps what one save records and keeps where the plan stood", () => {
    const { a, b } = change((p) => { for (let i = 0; i < MAX_CHANGES + 5; i++) addTask(p, p.input.projects[0]!.id, null, `T${i}`); });
    const e = describeSave(a, b)!;
    expect(e.changes).toHaveLength(MAX_CHANGES);
    expect(e.more).toBe(5);
    expect(e.after.finish).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it("drops stored changes it does not know", () => {
    expect(readChanges([{ k: "task_added", what: "A" }, { k: "nope", what: "B" }, null, { k: "task_hours", what: "C", from: "1", to: 2 }]))
      .toEqual([{ k: "task_added", what: "A" }, { k: "task_hours", what: "C", from: "1" }]);
  });
});
