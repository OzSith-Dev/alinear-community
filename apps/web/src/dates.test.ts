import { describe, expect, it } from "vitest";
import {
  addPerson, addProfile, addProject, availabilityOf, compute, durationDays, emptyPlan, issuesOf, overloads, parseStamp, rowsOf, setDuration, setFinish,
  setPeople, setPredecessors, setProfile, setStart, type Plan,
} from "./model.ts";
import { fill } from "./sample.ts";

const MONDAY = "2027-01-11";

/** Ana: Design then Build (two days each); Beto: Tests (one day). */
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
const task = (plan: Plan, id: string) => plan.input.tasks.find((t) => t.id === id)!;
const placed = (plan: Plan, id: string) => compute(plan).result.tasks[id]!;
const issues = (plan: Plan) => { const { result } = compute(plan); return issuesOf(plan, result, overloads(plan.input, result.conflicts)); };

describe("duration, start and finish typed in the sheet", () => {
  it("D-01 a duration typed sets the hours of the task, and the dates of what follows move with it", () => {
    const { plan, design, build } = team();
    expect(setDuration(plan, design, "3")).toBe(true);
    expect(task(plan, design).workMinutes).toBe(3 * 480);
    expect(placed(plan, design).finish).toBe("2027-01-13T18:00");
    expect(placed(plan, build).start).toBe("2027-01-14T09:00");
    expect(setDuration(plan, design, "12h")).toBe(true);
    expect(task(plan, design).workMinutes).toBe(720);
    expect(setDuration(plan, design, "2,5 d")).toBe(true);
    expect(task(plan, design).workMinutes).toBe(1200);
    expect(setDuration(plan, design, "soon")).toBe(false);
    expect(setDuration(plan, design, "0")).toBe(false);
    expect(task(plan, design).workMinutes).toBe(1200);
    // Half a person for two days is one day of work.
    setPeople(plan, design, "Ana 50%");
    expect(setDuration(plan, design, "2d")).toBe(true);
    expect(task(plan, design).workMinutes).toBe(480);
  });

  it("D-02 dates are read as they are shown, with or without the time", () => {
    const { plan } = team();
    expect(parseStamp(plan, "13-01-2027", "start")).toBe("2027-01-13T09:00");
    expect(parseStamp(plan, "13-01-2027", "finish")).toBe("2027-01-13T18:00");
    expect(parseStamp(plan, "15-01-2027", "finish")).toBe("2027-01-15T16:00");   // Friday is a short day
    expect(parseStamp(plan, "13/1/2027 14:30", "start")).toBe("2027-01-13T14:30");
    expect(parseStamp(plan, "2027-01-13", "start")).toBe("2027-01-13T09:00");
    expect(parseStamp(plan, "31-02-2027", "start")).toBeNull();
    expect(parseStamp(plan, "13-01-2027 25:00", "start")).toBeNull();
    expect(parseStamp(plan, "next week", "start")).toBeNull();
  });

  it("D-03 a start typed holds the task until then, and taking it off returns the task to its place", () => {
    const { plan, tests } = team();
    expect(setStart(plan, tests, "2027-01-13T09:00")).toBe(true);
    expect(placed(plan, tests).start).toBe("2027-01-13T09:00");
    expect(issues(plan)).toEqual([]);
    expect(setStart(plan, tests, null)).toBe(true);
    expect(placed(plan, tests).start).toBe("2027-01-11T09:00");
  });

  it("D-04 a finish typed sets the hours that fit from the start, and one before the start is refused", () => {
    const { plan, design } = team();
    const start = placed(plan, design).start!;
    expect(setFinish(plan, design, start, "2027-01-12T13:00")).toBeNull();
    expect(task(plan, design).workMinutes).toBe(720);
    expect(placed(plan, design).finish).toBe("2027-01-12T13:00");
    expect(setFinish(plan, design, start, "2027-01-08T18:00")).toBe("before_start");
    expect(setFinish(plan, design, start, start)).toBe("before_start");
    expect(task(plan, design).workMinutes).toBe(720);
  });
});

describe("what does not hold together is reported, row by row", () => {
  it("D-05 a start that its predecessor does not allow is reported with the date it really gets", () => {
    const { plan, build } = team();
    setStart(plan, build, "2027-01-11T09:00");                 // Build waits for Design, which ends on Tuesday
    expect(issues(plan)).toEqual([{ kind: "start_pushed", taskId: build, typed: "2027-01-11T09:00", actual: "2027-01-13T09:00" }]);
    // A start on a Saturday simply begins on Monday: no working time is lost, so nothing is reported.
    const other = team();
    setStart(other.plan, other.tests, "2027-01-16T09:00");
    expect(placed(other.plan, other.tests).start).toBe("2027-01-18T09:00");
    expect(issues(other.plan)).toEqual([]);
  });

  it("D-06 a link that puts two tasks of one person on the same days is reported on both rows", () => {
    const { plan, p, design, build, ana } = team();
    expect(issues(plan)).toEqual([]);
    expect(setPredecessors(plan, build, "1SS", rowsOf(plan.input, p))).toBeNull();
    const found = issues(plan).filter((i) => i.kind === "overlap");
    expect(found.map((i) => i.taskId).sort()).toEqual([design, build].sort());
    for (const i of found) {
      if (i.kind !== "overlap") continue;
      expect(i.resourceId).toBe(ana);
      expect(i.otherIds).toEqual([i.taskId === design ? build : design]);
      expect(i.from).toBe("2027-01-11");
      expect(i.to).toBe("2027-01-12");
      expect(i.excessMinutes).toBe(960);
    }
  });

  it("D-07 the hours a person has over the days of the project, and the share the project takes", () => {
    const { plan, p, ana, beto } = team();                     // the project runs Monday to Thursday: 32 h each
    const { result } = compute(plan);
    expect(availabilityOf(plan, result, ana, p)).toEqual({ capacityMinutes: 1920, projectMinutes: 1920, otherMinutes: 0, freeMinutes: 0, percent: 100 });
    expect(availabilityOf(plan, result, beto, p)).toEqual({ capacityMinutes: 1920, projectMinutes: 480, otherMinutes: 0, freeMinutes: 1440, percent: 25 });
    // Work in another project on those days takes from what is free, not from the share of this one.
    const other = addProject(plan, "Other", MONDAY)!;
    fill(plan, other, [{ name: "Audit", hours: 8, people: "Beto" }]);
    const again = compute(plan).result;
    expect(availabilityOf(plan, again, beto, p)).toEqual({ capacityMinutes: 1920, projectMinutes: 480, otherMinutes: 480, freeMinutes: 960, percent: 25 });
  });
});

describe("a person can give part of their day to a task", () => {
  it("D-08 with half the day the task takes twice as long, and the dates of what follows move with it", () => {
    const { plan, design, build, ana } = team();
    expect(placed(plan, design).finish).toBe("2027-01-12T18:00");
    setPeople(plan, design, "Ana 50%");
    expect(task(plan, design).workMinutes).toBe(960);          // the hours of work stay
    expect(placed(plan, design).finish).toBe("2027-01-14T18:00");
    expect(placed(plan, build).start).toBe("2027-01-15T09:00");
    // Two tasks at half a day each fit side by side without asking the person for more than their day.
    const side = team();
    setPeople(side.plan, side.design, "Ana 50%"); setPeople(side.plan, side.build, "Ana 50%");
    setPredecessors(side.plan, side.build, "1SS", rowsOf(side.plan.input, side.p));
    expect(placed(side.plan, side.build).start).toBe("2027-01-11T09:00");
    expect(issues(side.plan)).toEqual([]);
    expect(ana).toBe(side.ana);
  });
});

describe("duration is the working days from start to finish, and a duration typed gives that same figure back", () => {
  it("D-09 a short Friday counts as the day it is, and a day that starts in the afternoon ends the next afternoon", () => {
    const { plan, design, build } = team();
    expect(durationDays(plan, "2027-01-11T09:00", "2027-01-12T18:00")).toBe(2);
    expect(durationDays(plan, "2027-01-15T09:00", "2027-01-15T16:00")).toBe(1);          // Friday, six hours
    expect(durationDays(plan, "2027-01-13T14:00", "2027-01-14T14:00")).toBe(1);
    expect(durationDays(plan, "2027-01-11T09:00", "2027-01-11T13:00")).toBe(0.5);
    // Five days from Monday are the week, with its short Friday: 38 hours, not 40.
    expect(setDuration(plan, design, "5", "2027-01-11T09:00")).toBe(true);
    expect(task(plan, design).workMinutes).toBe(38 * 60);
    const d = placed(plan, design);
    expect(d.finish).toBe("2027-01-15T16:00");
    expect(durationDays(plan, d.start!, d.finish!)).toBe(5);
    // One day typed on a task that starts on Friday is that Friday.
    const b = placed(plan, build);
    expect(setDuration(plan, build, "1", b.start)).toBe(true);
    const after = placed(plan, build);
    expect(durationDays(plan, after.start!, after.finish!)).toBe(1);
  });
});
