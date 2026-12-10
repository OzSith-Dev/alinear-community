import { describe, expect, it } from "vitest";
import { addPerson, setStart, addTask, compute, durationDays, emptyPlan, issuesOf, rebalance, rowsOf, setPeople, setProgress, setWorkMinutes, type Plan } from "./model.ts";
import { fill } from "./sample.ts";
import { vigiaCase } from "./vigia-case.ts";
import { applyFix, waysOut } from "./vigia-issues.ts";

const minutesOf = (plan: Plan, taskId: string, resourceId: string) => plan.input.assignments.find((a) => a.taskId === taskId && a.resourceId === resourceId)!.workMinutes;

describe("the hours of a task with several people go to whoever is there to do them", () => {
  it("B-01 two people at full time do eight hours in half a day", () => {
    const plan = emptyPlan("Plan", "2027-01-11");
    const ana = addPerson(plan, "Ana")!, beto = addPerson(plan, "Beto")!;
    const p = plan.input.projects[0]!.id;
    fill(plan, p, [{ name: "Delivery", hours: 8, people: "Ana, Beto" }]);
    const id = plan.input.tasks.find((t) => t.name === "Delivery")!.id;
    rebalance(plan);
    const s = compute(plan).result.tasks[id]!;
    expect([minutesOf(plan, id, ana), minutesOf(plan, id, beto)]).toEqual([240, 240]);
    expect(s.finish).toBe("2027-01-11T13:00");
    expect(durationDays(plan, s.start!, s.finish!)).toBe(0.5);
  });

  it("B-02 when one of them goes on leave the other does more, and the task does not wait for the one who is away", () => {
    // Vigía's case: Beto is off on Thursday 14 and Friday 15. The delivery starts on Wednesday at 16:00.
    const { plan, ids } = vigiaCase();
    const p = plan.input.projects[0]!.id;
    const rows = rowsOf(plan.input, p);
    const id = addTask(plan, p, rows[rows.length - 1]!.task.id, "Entrega")!;
    setPeople(plan, id, "Carla, Beto");
    setWorkMinutes(plan, id, 480);
    setStart(plan, id, "2027-01-13T16:00");
    const before = compute(plan).result.tasks[id]!;
    expect(before.start).toBe("2027-01-13T16:00");
    expect(before.finish).toBe("2027-01-18T11:00");            // in equal parts, Beto's last two hours wait for Monday
    expect(rebalance(plan)).toBe(true);
    const after = compute(plan).result.tasks[id]!;
    expect([minutesOf(plan, id, ids.carla), minutesOf(plan, id, ids.beto)]).toEqual([360, 120]);
    expect(after.finish).toBe("2027-01-14T13:00");             // two hours each on Wednesday, Carla's four on Thursday
    expect(durationDays(plan, after.start!, after.finish!)).toBe(0.75);
    expect(rebalance(plan)).toBe(false);                        // settled: nothing else moves
  });

  it("B-03 a share of the day counts, and a task already started keeps the split it has", () => {
    const plan = emptyPlan("Plan", "2027-01-11");
    const ana = addPerson(plan, "Ana")!, beto = addPerson(plan, "Beto")!;
    const p = plan.input.projects[0]!.id;
    fill(plan, p, [{ name: "Delivery", hours: 12, people: "Ana, Beto 50%" }, { name: "Started", hours: 12, people: "Ana, Beto 50%" }]);
    const [one, two] = ["Delivery", "Started"].map((n) => plan.input.tasks.find((t) => t.name === n)!.id) as [string, string];
    setProgress(plan, two, 30);
    rebalance(plan);
    expect([minutesOf(plan, one, ana), minutesOf(plan, one, beto)]).toEqual([480, 240]);   // one day: Ana eight hours, Beto four
    expect(compute(plan).result.tasks[one]!.finish).toBe("2027-01-11T18:00");
    expect([minutesOf(plan, two, ana), minutesOf(plan, two, beto)]).toEqual([360, 360]);
  });
});

describe("somebody who is off on the days of a task is reported", () => {
  it("B-04 the row says who is away and when, and Vigía offers somebody of the same profile who is there", () => {
    const { plan, ids } = vigiaCase();
    const p = plan.input.projects[0]!.id;
    const rows = rowsOf(plan.input, p);
    const id = addTask(plan, p, rows[rows.length - 1]!.task.id, "Entrega")!;
    setPeople(plan, id, "Beto");
    setWorkMinutes(plan, id, 480);
    setStart(plan, id, "2027-01-13T16:00");
    const { result } = compute(plan);
    const found = issuesOf(plan, result, []).filter((i) => i.taskId === id);
    expect(found).toEqual([{ kind: "away", taskId: id, resourceId: ids.beto, from: "2027-01-14", to: "2027-01-15", reason: expect.any(String) }]);
    for (const w of waysOut(plan, found[0]!)) {
      expect(w.fix.kind).toBe("handover");
      const copy = structuredClone(plan);
      applyFix(copy, w.fix);
      const again = compute(copy).result;
      expect(issuesOf(copy, again, []).filter((i) => i.taskId === id && i.kind === "away")).toEqual([]);
    }
    // A task that ends before the leave says nothing.
    setStart(plan, id, "2027-01-12T09:00");
    expect(issuesOf(plan, compute(plan).result, []).filter((i) => i.taskId === id)).toEqual([]);
  });
});

describe("a split made on purpose stays", () => {
  it("B-05 hours that Vigía split between two people are not shared again, until the task is changed by hand", () => {
    const plan = emptyPlan("Plan", "2027-01-11");
    const ana = addPerson(plan, "Ana")!, beto = addPerson(plan, "Beto")!;
    const p = plan.input.projects[0]!.id;
    fill(plan, p, [{ name: "Delivery", hours: 8, people: "Ana, Beto" }]);
    const id = plan.input.tasks.find((t) => t.name === "Delivery")!.id;
    const part = (who: string) => plan.input.assignments.find((a) => a.taskId === id && a.resourceId === who)!;
    part(ana).workMinutes = 420; part(beto).workMinutes = 60;
    plan.keptSplit = [id];
    expect(rebalance(plan)).toBe(false);
    expect([part(ana).workMinutes, part(beto).workMinutes]).toEqual([420, 60]);
    setWorkMinutes(plan, id, 600);                              // the lead changes the hours: the task is shared anew
    expect(plan.keptSplit).toEqual([]);
    rebalance(plan);
    expect([part(ana).workMinutes, part(beto).workMinutes]).toEqual([300, 300]);
  });
});
