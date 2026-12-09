import { describe, expect, it } from "vitest";
import {
  CALENDAR_ID, addDependency, addPerson, addTask, calendarOf, capacityOf, compute, emptyPlan, indent, isPlan, moveTaskTo, pasteTasks, peopleText, personCalendarId,
  removePerson, rowsOf, setCapacity, setPeople, setSettings, setWorkMinutes,
} from "./model.ts";

const MONDAY = "2026-10-19";

function basic() {
  const plan = emptyPlan("Test", MONDAY);
  const pid = plan.input.projects[0]!.id;
  const a = addTask(plan, pid, null, "A")!;
  const b = addTask(plan, pid, a, "B")!;
  const c = addTask(plan, pid, b, "C")!;
  return { plan, pid, a, b, c };
}
const names = (plan: ReturnType<typeof emptyPlan>, pid: string) => rowsOf(plan.input, pid).map((r) => `${"  ".repeat(r.depth)}${r.task.name}`);

describe("capacity per person", () => {
  it("a part-time person takes longer for the same hours, and the full week removes the exception", () => {
    const { plan, a } = basic();
    setWorkMinutes(plan, a, 16 * 60);
    setPeople(plan, a, "Ana");
    const ana = plan.input.resources[0]!.id;
    // 9-18 with an hour of lunch, short Friday: 16 h take Monday and Tuesday.
    expect(compute(plan).result.tasks[a]!.finish!.slice(0, 10)).toBe("2026-10-20");

    expect(setCapacity(plan, ana, { minutesPerDay: 4 * 60 })).toBe(true);
    expect(plan.input.resources[0]!.calendarId).toBe(personCalendarId(ana));
    expect(calendarOf(plan, ana).weekDays[1]).toEqual([{ start: 540, end: 780 }]);
    expect(compute(plan).result.tasks[a]!.finish!.slice(0, 10)).toBe("2026-10-22");

    // Monday, Wednesday and Friday only, four hours each: Mon, Wed, Fri, then Monday again.
    expect(setCapacity(plan, ana, { days: [5, 1, 3, 9] })).toBe(true);
    expect(capacityOf(plan, ana)).toEqual({ days: [1, 3, 5], minutesPerDay: 240 });
    expect(compute(plan).result.tasks[a]!.finish!.slice(0, 10)).toBe("2026-10-26");
    expect(isPlan(JSON.parse(JSON.stringify(plan)))).toBe(true);

    expect(setCapacity(plan, ana, { days: [] })).toBe(false);
    expect(setCapacity(plan, ana, { days: [1, 2, 3, 4, 5], minutesPerDay: null })).toBe(true);
    expect(plan.capacity).toBeUndefined();
    expect(plan.input.calendars.length).toBe(1);
    expect(plan.input.resources[0]!.calendarId).toBe(CALENDAR_ID);
  });

  it("follows the plan's working week and disappears with the person", () => {
    const { plan } = basic();
    const ana = addPerson(plan, "Ana")!;
    setCapacity(plan, ana, { minutesPerDay: 6 * 60 });
    setSettings(plan, { dayStart: 8 * 60 });
    // 8-13 and 14-18 trimmed to six hours: the morning and the first hour of the afternoon.
    expect(calendarOf(plan, ana).weekDays[2]).toEqual([{ start: 480, end: 780 }, { start: 840, end: 900 }]);
    removePerson(plan, ana);
    expect(plan.capacity).toBeUndefined();
    expect(plan.input.calendars.map((c) => c.id)).toEqual([CALENDAR_ID]);
    expect(compute(plan).result.ok).toBe(true);
  });
});

describe("moving and pasting rows", () => {
  it("drops a row before, after or inside another one and keeps sections in sync", () => {
    const { plan, pid, a, b, c } = basic();
    expect(moveTaskTo(plan, c, a, "before")).toBe(true);
    expect(names(plan, pid)).toEqual(["C", "A", "B"]);
    expect(moveTaskTo(plan, b, c, "inside")).toBe(true);
    expect(names(plan, pid)).toEqual(["C", "  B", "A"]);
    expect(plan.input.tasks.find((t) => t.id === c)!.kind).toBe("summary");
    expect(moveTaskTo(plan, a, b, "after")).toBe(true);
    expect(names(plan, pid)).toEqual(["C", "  B", "  A"]);
    // A section cannot go into its own subtasks, nor a row onto itself.
    expect(moveTaskTo(plan, c, a, "after")).toBe(false);
    expect(moveTaskTo(plan, a, a, "before")).toBe(false);
    expect(moveTaskTo(plan, a, c, "after")).toBe(true);
    expect(moveTaskTo(plan, b, a, "after")).toBe(true);
    expect(names(plan, pid)).toEqual(["C", "A", "B"]);
    expect(plan.input.tasks.find((t) => t.id === c)!.kind).toBe("task");
    expect(rowsOf(plan.input, pid).map((r) => r.task.order)).toEqual([0, 1, 2]);
  });

  it("a link to a section is dropped when the task moves inside it", () => {
    const { plan, a, b, c } = basic();
    indent(plan, b);
    expect(addDependency(plan, a, c)).toBeNull();
    expect(moveTaskTo(plan, c, b, "after")).toBe(true);
    expect(plan.input.dependencies.length).toBe(0);
  });

  it("pastes rows copied from a spreadsheet: name, hours and people", () => {
    const { plan, pid, a } = basic();
    const n = pasteTasks(plan, pid, a, "Design\t12\tAna 50%, Beto\r\nBuild\t1,5\n\n  \nTest\n");
    expect(n).toBe(3);
    expect(names(plan, pid)).toEqual(["A", "Design", "Build", "Test", "B", "C"]);
    const design = plan.input.tasks.find((t) => t.name === "Design")!;
    expect(design.workMinutes).toBe(720);
    expect(peopleText(plan, design.id)).toBe("Ana 50%, Beto");
    expect(plan.input.tasks.find((t) => t.name === "Build")!.workMinutes).toBe(90);
    expect(plan.input.resources.map((r) => r.name)).toEqual(["Ana", "Beto"]);
  });
});

describe("links drawn on the chart", () => {
  it("adds a finish-to-start link once and refuses circles and own sections", () => {
    const { plan, a, b, c } = basic();
    expect(addDependency(plan, a, b)).toBeNull();
    expect(addDependency(plan, a, b)).toBeNull();
    expect(plan.input.dependencies.length).toBe(1);
    expect(addDependency(plan, b, c)).toBeNull();
    expect(addDependency(plan, c, a)).toBe("cycle");
    expect(addDependency(plan, a, a)).toBe("self");
    indent(plan, c);
    expect(addDependency(plan, c, b)).toBe("own_summary");
    expect(addDependency(plan, a, b)).toBe("own_summary");
  });
});
