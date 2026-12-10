import { describe, expect, it } from "vitest";
import { addAbsence, addDependency, addPerson, addProfile, addProject, emptyPlan, setProfile, updateProject, type Plan } from "./model.ts";
import { fill } from "./sample.ts";
import { assessAll, forecast, protectedIntact } from "./vigia.ts";
import { applyGain, gains, overload, overloadWorse, type Gain } from "./vigia-gains.ts";
import { GAINS_CASE, gainsCase } from "./vigia-gains-case.ts";

type Add = Extract<Gain, { kind: "add" }>;
type Reorder = Extract<Gain, { kind: "reorder" }>;
const now = GAINS_CASE.now;
const H = 60;
const adds = (g: Gain[]): Add[] => g.filter((x): x is Add => x.kind === "add");
const reorders = (g: Gain[]): Reorder[] => g.filter((x): x is Reorder => x.kind === "reorder");
const task = (plan: Plan, id: string) => plan.input.tasks.find((t) => t.id === id)!;
const finish = (plan: Plan, id: string) => forecast(plan, now).result.tasks[id]?.finish ?? null;

describe("Vigía: suggestions to deliver sooner", () => {
  it("GA-01 A ends on Friday; adding a person or reordering both end it on Thursday, B's protected date is untouched, and reordering is recommended because it asks for no extra hours", () => {
    const { plan, ids } = gainsCase();
    const frozen = JSON.stringify(plan);
    expect(finish(plan, ids.build)).toBe("2027-01-15T16:00");                       // Friday
    const found = gains(plan, now);
    expect(JSON.stringify(plan)).toBe(frozen);
    expect(found.map((g) => g.kind)).toEqual(["reorder", "add"]);
    const [again] = reorders(found), [more] = adds(found);
    // Same team: Ana starts the build on Tuesday, when the data model is done, instead of Wednesday.
    expect(again).toMatchObject({ projectId: ids.a, from: "2027-01-15T16:00", to: "2027-01-14T16:00", gainedMinutes: 8 * H, addedMinutes: 0, recommended: "capacity",
      moves: [{ taskId: ids.build, resourceIds: [ids.ana], from: "2027-01-13T09:00", to: "2027-01-12T09:00" }] });
    // One more person: Beto takes half of the build from Wednesday.
    expect(more).toMatchObject({ projectId: ids.a, taskId: ids.build, resourceId: ids.beto, from: "2027-01-15T16:00", to: "2027-01-14T12:00", addedMinutes: 11 * H, recommended: null });
    // Both say what happens to the other promised date, and which protected ones were checked.
    for (const g of found) {
      expect(g.impacts).toEqual([{ commitmentId: ids.commitmentA, from: "2027-01-15T16:00", to: g.to }]);
      expect(g.protectedIds).toEqual([ids.commitmentB]);
    }
    for (const g of found) {
      const draft = structuredClone(plan);
      expect(applyGain(draft, g, now)).toBe(true);
      expect(finish(draft, ids.build)).toBe(g.to);
      expect(protectedIntact(plan, draft, now)).toBe(true);
      expect(finish(draft, ids.inventory)).toBe(GAINS_CASE.promisedB);
      expect(assessAll(draft, now).map((a) => a.status)).toEqual(["on_track", "on_track"]);
      expect([...overload(forecast(draft, now).result)]).toEqual([]);
      expect(draft.input.dependencies).toEqual(plan.input.dependencies);
    }
  });

  it("GA-02 a link between tasks is never loosened: the build goes no earlier than the task it waits for", () => {
    // The data model now takes two days and the build is linked to it: Wednesday is the first day it can start.
    const { plan, ids } = gainsCase();
    task(plan, ids.model).workMinutes = 16 * H;
    plan.input.assignments.find((a) => a.taskId === ids.model)!.workMinutes = 16 * H;
    expect(addDependency(plan, ids.model, ids.build)).toBeNull();
    expect(reorders(gains(plan, now))).toEqual([]);
    // With a one-day model, the link lets it start on Tuesday and no sooner, and the link is still there once applied.
    const short = gainsCase();
    expect(addDependency(short.plan, short.ids.model, short.ids.build)).toBeNull();
    const [again] = reorders(gains(short.plan, now));
    expect(again!.moves).toMatchObject([{ taskId: short.ids.build, to: "2027-01-12T09:00" }]);
    const links = JSON.stringify(short.plan.input.dependencies);
    expect(applyGain(short.plan, again!, now)).toBe(true);
    expect(JSON.stringify(short.plan.input.dependencies)).toBe(links);
    const r = forecast(short.plan, now).result;
    expect(r.tasks[short.ids.build]!.start! >= r.tasks[short.ids.model]!.finish!).toBe(true);
  });

  it("GA-03 a task that could start earlier is not suggested when the project would end on the same date", () => {
    const { plan, ids } = gainsCase();
    // Carla's guide runs to the end of the short Friday whatever the build does.
    fill(plan, ids.a, [{ name: "Guía", hours: 38, people: "Carla" }]);
    const guide = plan.input.tasks.find((t) => t.name === "Guía")!.id;
    expect(finish(plan, guide)).toBe("2027-01-15T16:00");
    expect(gains(plan, now).filter((g) => g.projectId === ids.a)).toEqual([]);
  });

  it("GA-04 overload that moves to another day, or grows on the same one, rejects a suggestion even with the same number of overloaded days", () => {
    // Ana: three days of data model, then a wait until Friday for a six-hour build. In B she has Thursday and Friday taken.
    const plan = emptyPlan("p", GAINS_CASE.monday);
    const ana = addPerson(plan, "Ana Rojas")!;
    const a = plan.input.projects[0]!.id;
    updateProject(plan, a, { name: "A" });
    fill(plan, a, [{ name: "Model", hours: 24, people: "Ana" }, { name: "Build", hours: 6, people: "Ana" }]);
    const b = addProject(plan, "B", GAINS_CASE.monday)!;
    fill(plan, b, [{ name: "Support", hours: 8, people: "Ana" }, { name: "Close", hours: 6, people: "Ana" }]);
    const id = (name: string) => plan.input.tasks.find((t) => t.name === name)!.id;
    task(plan, id("Build")).startNoEarlierThan = "2027-01-15T09:00";
    task(plan, id("Support")).startNoEarlierThan = "2027-01-14T09:00";
    task(plan, id("Close")).startNoEarlierThan = "2027-01-15T09:00";
    const before = overload(forecast(plan, now).result);
    expect([...before]).toEqual([[`resource||${ana}|2027-01-15`, 6 * H]]);       // Friday is a 6 h day
    // Thursday would end project A a day sooner, with one overloaded day as before: but it is another day.
    const thursday = structuredClone(plan);
    task(thursday, id("Build")).startNoEarlierThan = "2027-01-14T09:00";
    const after = overload(forecast(thursday, now).result);
    expect(finish(thursday, id("Build"))! < finish(plan, id("Build"))!).toBe(true);
    expect([...after]).toEqual([[`resource||${ana}|2027-01-14`, 6 * H]]);
    expect(after.size).toBe(before.size);
    expect(overloadWorse(before, after)).toBe(true);
    expect(gains(plan, now)).toEqual([]);
    // The same day, by more.
    expect(overloadWorse(new Map([["k", 60]]), new Map([["k", 61]]))).toBe(true);
    expect(overloadWorse(new Map([["k", 60]]), new Map([["k", 60]]))).toBe(false);
    expect(overloadWorse(new Map([["k", 60], ["j", 30]]), new Map([["k", 20]]))).toBe(false);
  });

  it("GA-05 a suggestion worked out before a later edit is not applied, and the plan is left alone", () => {
    const { plan, ids } = gainsCase();
    const [again] = reorders(gains(plan, now)), [more] = adds(gains(plan, now));
    // Someone records that Ana is away on Tuesday: the build cannot start then.
    addAbsence(plan, ids.ana, "2027-01-12", "2027-01-12");
    let frozen = JSON.stringify(plan);
    expect(applyGain(plan, again!, now)).toBe(false);
    expect(JSON.stringify(plan)).toBe(frozen);
    // And that Beto is away from Wednesday: he can no longer help.
    addAbsence(plan, ids.beto, "2027-01-13", "2027-01-15");
    frozen = JSON.stringify(plan);
    expect(applyGain(plan, more!, now)).toBe(false);
    expect(JSON.stringify(plan)).toBe(frozen);
  });

  it("GA-06 work already begun is not moved, and a protected commitment is not touched even to end it sooner", () => {
    const begun = gainsCase();
    task(begun.plan, begun.ids.build).percentComplete = 10;
    expect(reorders(gains(begun.plan, now))).toEqual([]);
    const kept = gainsCase();
    kept.plan.commitments!.find((c) => c.id === kept.ids.commitmentA)!.protected = true;
    expect(gains(kept.plan, now)).toEqual([]);
  });

  it("GA-07 a helper is not suggested when their own promised work takes the days the help would need", () => {
    // Beto's inventory is promised for Tuesday, unprotected, and now starts on Wednesday: helping Ana would take his days.
    const { plan, ids } = gainsCase();
    const c = plan.commitments!.find((x) => x.id === ids.commitmentB)!;
    c.protected = false; c.promised = "2027-01-14T18:00";
    task(plan, ids.inventory).startNoEarlierThan = "2027-01-13T09:00";
    expect(assessAll(plan, now).map((a) => a.status)).toEqual(["on_track", "on_track"]);
    expect(adds(gains(plan, now)).filter((g) => g.resourceId === ids.beto && g.taskId === ids.build)).toEqual([]);
  });
});
