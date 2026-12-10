import { describe, expect, it } from "vitest";
import { addPerson, addProfile, compute, emptyPlan, issuesOf, overloads, rowsOf, setPredecessors, setProfile, setStart, type Issue, type Plan } from "./model.ts";
import { fill } from "./sample.ts";
import { applyFix, waysOut } from "./vigia-issues.ts";

const MONDAY = "2027-01-11";

/** Ana: Design and Build, two days each, typed to start together. Beto, of the same profile, has one day of Tests. */
function clash(): { plan: Plan; design: string; build: string; ana: string; beto: string } {
  const plan = emptyPlan("Plan", MONDAY);
  const ana = addPerson(plan, "Ana")!, beto = addPerson(plan, "Beto")!;
  const dev = addProfile(plan, "Developer")!;
  setProfile(plan, ana, dev); setProfile(plan, beto, dev);
  const p = plan.input.projects[0]!.id;
  fill(plan, p, [{ name: "Design", hours: 16, people: "Ana" }, { name: "Build", hours: 16, people: "Ana" }, { name: "Tests", hours: 8, people: "Beto" }]);
  const id = (name: string) => plan.input.tasks.find((t) => t.name === name)!.id;
  setPredecessors(plan, id("Build"), "1SS", rowsOf(plan.input, p));
  return { plan, design: id("Design"), build: id("Build"), ana, beto };
}
const issues = (plan: Plan): Issue[] => { const { result } = compute(plan); return issuesOf(plan, result, overloads(plan.input, result.conflicts)); };

describe("Vigía on a row: ways out of what does not hold together", () => {
  it("VI-01 for two tasks of one person at once it offers to put one after the other, split the day or hand one over", () => {
    const { plan, design, build, ana, beto } = clash();
    const issue = issues(plan).find((i) => i.kind === "overlap" && i.taskId === build)!;
    const ways = waysOut(plan, issue);
    expect(ways.every((w) => w.cleared)).toBe(true);
    expect(ways.map((w) => w.fix)).toEqual(expect.arrayContaining([
      { kind: "after", taskId: build, afterId: design },
      { kind: "after", taskId: design, afterId: build },
      { kind: "share", resourceId: ana, parts: [{ taskId: build, percent: 50 }, { taskId: design, percent: 50 }] },
      { kind: "handover", taskId: build, fromId: ana, toId: beto },
    ]));
    // Handing Build to Beto, after his day of tests, ends on Wednesday; the other ways end on Thursday. The earliest goes first.
    expect(ways[0]!.fix.kind).toBe("handover");
    expect(ways[0]!.end).toEqual({ from: "2027-01-12T18:00", to: "2027-01-13T18:00" });
    expect(ways.find((w) => w.fix.kind === "share")!.end.to).toBe("2027-01-14T18:00");
  });

  it("VI-02 every way out, once applied, leaves the plan without that conflict", () => {
    const base = clash();
    const issue = issues(base.plan).find((i) => i.kind === "overlap" && i.taskId === base.build)!;
    for (const way of waysOut(base.plan, issue)) {
      const { plan } = clash();
      expect(applyFix(plan, way.fix)).toBe(true);
      expect(issues(plan)).toEqual([]);
    }
  });

  it("VI-03 a way that would put somebody else over their day is not offered", () => {
    const { plan, build, beto } = clash();
    // Beto is taken for the whole week by another task: he cannot take Build without being asked for too much.
    const p = plan.input.projects[0]!.id;
    fill(plan, p, [{ name: "Audit", hours: 38, people: "Beto" }]);
    const audit = plan.input.tasks.find((t) => t.name === "Audit")!.id;
    setPredecessors(plan, audit, "", rowsOf(plan.input, p));
    setStart(plan, build, "2027-01-11T09:00");
    const issue = issues(plan).find((i) => i.kind === "overlap" && i.taskId === build);
    if (!issue) throw new Error("no overlap to solve");
    const ways = waysOut(plan, issue);
    expect(ways.some((w) => w.fix.kind === "handover" && w.fix.toId === beto)).toBe(false);
    expect(ways.some((w) => w.fix.kind === "after")).toBe(true);
  });

  it("VI-04 for a start that cannot be kept it offers to take the date off", () => {
    const { plan, build } = clash();
    setPredecessors(plan, build, "1", rowsOf(plan.input, plan.input.projects[0]!.id));
    setStart(plan, build, "2027-01-11T09:00");
    const issue = issues(plan).find((i) => i.kind === "start_pushed")!;
    const ways = waysOut(plan, issue);
    expect(ways.map((w) => w.fix)).toEqual([{ kind: "free_start", taskId: build }]);
    applyFix(plan, ways[0]!.fix);
    expect(issues(plan)).toEqual([]);
  });
});
