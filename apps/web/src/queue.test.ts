import { describe, expect, it } from "vitest";
import { addPerson, addProfile, compute, emptyPlan, linkSource, moveTask, predecessorsText, removeTask, resequence, rowsOf, setPeople, setPredecessors, setProfile, setQueue, type Plan } from "./model.ts";
import { fill } from "./sample.ts";
import { approveOption, assess } from "./vigia.ts";
import { applyGain, gains } from "./vigia-gains.ts";

const MONDAY = "2027-01-11", NOW = "2027-01-11T09:00";

/** Ana: Design then Build; Beto: Tests. Ana and Beto share a profile. */
function team(): { plan: Plan; p: string; design: string; build: string; tests: string; ana: string; beto: string } {
  const plan = emptyPlan("Plan", MONDAY);
  const ana = addPerson(plan, "Ana")!, beto = addPerson(plan, "Beto")!;
  const dev = addProfile(plan, "Developer")!;
  setProfile(plan, ana, dev); setProfile(plan, beto, dev);
  const p = plan.input.projects[0]!.id;
  fill(plan, p, [{ name: "Design", hours: 16, people: "Ana" }, { name: "Build", hours: 16, people: "Ana" }, { name: "Tests", hours: 8, people: "Beto" }]);
  const id = (name: string) => plan.input.tasks.find((t) => t.name === name)!.id;
  return { plan, p, design: id("Design"), build: id("Build"), tests: id("Tests"), ana, beto };
}
const after = (plan: Plan, p: string, id: string, es = false) => predecessorsText(plan, id, rowsOf(plan.input, p), es);
const type = (plan: Plan, p: string, id: string, text: string) => setPredecessors(plan, id, text, rowsOf(plan.input, p));
const start = (plan: Plan, id: string) => compute(plan).result.tasks[id]!.start;
const finish = (plan: Plan, id: string) => compute(plan).result.tasks[id]!.finish;

describe("one task after another, person by person", () => {
  it("Q-01 by default a task waits for the previous row of the same person, and other people start at once", () => {
    const { plan, p, design, build, tests } = team();
    expect(after(plan, p, design)).toBe("");
    expect(after(plan, p, build)).toBe("1");
    expect(after(plan, p, tests)).toBe("");
    expect(linkSource(plan, build)).toBe("auto");
    expect(start(plan, design)).toBe("2027-01-11T09:00");
    expect(start(plan, build)).toBe("2027-01-13T09:00");      // after two days of design
    expect(start(plan, tests)).toBe("2027-01-11T09:00");      // Beto, in parallel
    expect(compute(plan).result.conflicts.filter((c) => c.code === "demand_overflow")).toEqual([]);
  });

  it("Q-02 giving the task to another person moves it to that person's order: it runs in parallel with the first", () => {
    const { plan, p, design, build, tests } = team();
    setPeople(plan, build, "Beto");
    expect(after(plan, p, build)).toBe("");
    expect(start(plan, build)).toBe("2027-01-11T09:00");      // next to Ana's design
    expect(after(plan, p, tests)).toBe("2");                   // Beto's next row waits for it
    expect(start(plan, tests)).toBe("2027-01-13T09:00");
    // Moving a row changes the order of the person's work, and the links follow.
    const again = team();
    moveTask(again.plan, again.build, -1);
    resequence(again.plan);
    expect(after(again.plan, again.p, again.design)).toBe("1");
    expect(after(again.plan, again.p, again.build)).toBe("");
    expect(design).toBe(again.design);
  });

  it("Q-03 predecessors are written as in Project: row, kind of link and lag, in English or Spanish", () => {
    const { plan, p, design, build } = team();
    expect(type(plan, p, build, "1SS")).toBeNull();
    expect(after(plan, p, build)).toBe("1SS");
    expect(after(plan, p, build, true)).toBe("1CC");
    expect(start(plan, build)).toBe(start(plan, design));     // start together
    expect(linkSource(plan, build)).toBe("manual");
    expect(type(plan, p, build, "1FC+1d")).toBeNull();        // Spanish for finish-to-start
    expect(after(plan, p, build)).toBe("1FS+1d");
    expect(plan.input.dependencies.find((d) => d.successorId === build)).toMatchObject({ type: "FS", lagMinutes: 480 });
    expect(start(plan, build)).toBe("2027-01-14T09:00");      // a working day after the design ends on Tuesday
    expect(type(plan, p, build, "1FS-4h")).toBeNull();
    expect(after(plan, p, build)).toBe("1FS-4h");
    expect(type(plan, p, build, "1FF")).toBeNull();
    expect(finish(plan, build)! >= finish(plan, design)!).toBe(true);
    expect(type(plan, p, build, "1 3")).toBeNull();
    expect(after(plan, p, build)).toBe("1, 3");
    // What is not understood changes nothing.
    const frozen = JSON.stringify(plan);
    expect(type(plan, p, build, "1XX")).toBe("bad_link");
    expect(type(plan, p, build, "1FS+2years")).toBe("bad_link");
    expect(type(plan, p, build, "9")).toBe("unknown_row");
    expect(type(plan, p, build, "2")).toBe("self");
    expect(JSON.stringify(plan)).toBe(frozen);
  });

  it("Q-04 clearing the predecessors frees the task to run in parallel, typed links are kept, and “auto” goes back", () => {
    const { plan, p, design, build, tests } = team();
    expect(type(plan, p, build, "")).toBeNull();
    expect(after(plan, p, build)).toBe("");
    expect(start(plan, build)).toBe("2027-01-11T09:00");
    setPeople(plan, tests, "Ana");                              // another change elsewhere does not bring the link back
    expect(after(plan, p, build)).toBe("");
    expect(after(plan, p, tests)).toBe("2");
    expect(type(plan, p, build, "auto")).toBeNull();
    expect(after(plan, p, build)).toBe("1");
    expect(linkSource(plan, build)).toBe("auto");
    // Off: the automatic links go, the typed ones stay; a plan without the order is never touched.
    expect(type(plan, p, tests, "1")).toBeNull();
    setQueue(plan, false);
    expect(after(plan, p, build)).toBe("");
    expect(after(plan, p, tests)).toBe("1");
    const links = JSON.stringify(plan.input.dependencies);
    resequence(plan);
    setPeople(plan, design, "Ana");
    expect(JSON.stringify(plan.input.dependencies)).toBe(links);
    setQueue(plan, true);
    expect(after(plan, p, build)).toBe("1");
  });

  it("Q-05 Vigía hands a task that waits its turn to someone free: it runs in parallel and the promised date holds", () => {
    const { plan, design, build, ana, beto } = team();
    setPeople(plan, plan.input.tasks.find((t) => t.name === "Tests")!.id, "");
    plan.commitments = [{ id: "c1", name: "Build", taskId: build, promised: "2027-01-13T18:00", protected: false }];
    const a = assess(plan, plan.commitments[0]!, NOW);
    if (a.status !== "at_risk") throw new Error(a.status);
    expect(a.gapMinutes).toBe(8 * 60);                          // 16 h of build, 8 h free before Wednesday evening
    const hand = a.options.find((o) => o.kind === "reassign")!;
    expect(hand).toMatchObject({ taskId: build, fromId: ana, toId: beto, keepsPromise: true });
    expect(approveOption(plan, "c1", hand, NOW)).toBe(true);
    expect(plan.input.dependencies.some((d) => d.predecessorId === design && d.successorId === build)).toBe(false);
    expect(start(plan, build)).toBe("2027-01-11T09:00");
    expect(assess(plan, plan.commitments[0]!, NOW).status).toBe("on_track");
  });

  it("Q-06 Vigía suggests working in parallel when it ends the project sooner, and applying it is checked again", () => {
    const { plan, p, design, build, ana, beto } = team();
    // The tests are taken out: with hours and nobody on them, the end of the project would be a guess (see VA-V4).
    removeTask(plan, plan.input.tasks.find((t) => t.name === "Tests")!.id);
    expect(finish(plan, build)).toBe("2027-01-14T18:00");
    const side = gains(plan, NOW).find((g) => g.kind === "parallel" && g.taskId === build)!;
    expect(side).toMatchObject({ projectId: p, fromId: ana, toId: beto, from: "2027-01-14T18:00", to: "2027-01-12T18:00", addedMinutes: 16 * 60, start: { from: "2027-01-13T09:00", to: "2027-01-11T09:00" } });
    const stale = structuredClone(plan);
    setPeople(stale, design, "Ana, Beto");                      // Beto is no longer free
    expect(applyGain(stale, side, NOW)).toBe(false);
    expect(applyGain(plan, side, NOW)).toBe(true);
    expect(finish(plan, build)).toBe("2027-01-12T18:00");
    expect(after(plan, p, build)).toBe("");
    expect(compute(plan).result.conflicts.filter((c) => c.code === "demand_overflow")).toEqual([]);
  });
});
