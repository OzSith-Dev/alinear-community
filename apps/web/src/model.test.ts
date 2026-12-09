import { describe, expect, it } from "vitest";
import {
  MAX_PROJECTS, MAX_TASKS, addPerson, addProject, addTask, compute, conflictedTasks, emptyPlan, indent, isPlan, moveTask, outdent, overloads, parseHours, parsePeople,
  peopleText, predecessorsText, removePerson, removeTask, rowsOf, setPeople, setPredecessors, setSettings, setWorkMinutes,
  planStats, addTaskInside, addTimeEntry, removeTimeEntry, timeReport,
} from "./model.ts";
import { mondayOf, samplePlan } from "./sample.ts";

const MONDAY = "2026-10-12";

function basic() {
  const plan = emptyPlan("Test", MONDAY);
  const pid = plan.input.projects[0]!.id;
  const a = addTask(plan, pid, null, "A")!;
  const b = addTask(plan, pid, a, "B")!;
  const c = addTask(plan, pid, b, "C")!;
  return { plan, pid, a, b, c };
}

describe("plan model", () => {
  it("keeps rows in tree order and numbers them", () => {
    const { plan, pid, a, b, c } = basic();
    expect(indent(plan, b)).toBe(true);
    expect(indent(plan, c)).toBe(true);
    const rows = rowsOf(plan.input, pid);
    expect(rows.map((r) => [r.task.name, r.depth, r.number])).toEqual([["A", 0, 1], ["B", 1, 2], ["C", 1, 3]]);
    expect(plan.input.tasks.find((t) => t.id === a)!.kind).toBe("summary");
    expect(outdent(plan, b)).toBe(true);
    expect(outdent(plan, c)).toBe(true);
    // Each one lands right after its former section, so the visual order of what was below is kept.
    expect(rowsOf(plan.input, pid).map((r) => [r.task.name, r.depth])).toEqual([["A", 0], ["C", 0], ["B", 0]]);
    expect(plan.input.tasks.find((t) => t.id === a)!.kind).toBe("task");
  });

  it("a task that becomes a section loses its own hours and people", () => {
    const { plan, a, b } = basic();
    setWorkMinutes(plan, a, 480);
    setPeople(plan, a, "Ana");
    indent(plan, b);
    expect(plan.input.tasks.find((t) => t.id === a)!.workMinutes).toBe(0);
    expect(plan.input.assignments.filter((x) => x.taskId === a)).toHaveLength(0);
  });

  it("parses people and shares the hours between them in whole minutes", () => {
    expect(parsePeople("Ana 50%, beto ; ana")).toEqual([{ name: "Ana", percent: 50 }, { name: "beto", percent: 100 }]);
    const { plan, a } = basic();
    addPerson(plan, "Ana Rojas");
    setWorkMinutes(plan, a, 100);
    setPeople(plan, a, "ana 50%, Beto, Carla");
    expect(plan.input.resources.map((r) => r.name)).toEqual(["Ana Rojas", "Beto", "Carla"]);
    expect(peopleText(plan, a)).toBe("Ana Rojas 50%, Beto, Carla");
    const mine = plan.input.assignments.filter((x) => x.taskId === a);
    expect(mine.map((x) => x.workMinutes)).toEqual([34, 33, 33]);
    expect(mine.reduce((s, x) => s + x.workMinutes, 0)).toBe(100);
  });

  it("removing a person re-shares the hours among the rest", () => {
    const { plan, a } = basic();
    setWorkMinutes(plan, a, 120);
    setPeople(plan, a, "Ana, Beto");
    removePerson(plan, plan.input.resources[0]!.id);
    expect(plan.input.assignments.map((x) => x.workMinutes)).toEqual([120]);
  });

  it("rejects predecessors that are unknown, the task itself or a cycle", () => {
    const { plan, pid, a, b, c } = basic();
    const rows = () => rowsOf(plan.input, pid);
    expect(setPredecessors(plan, b, "1", rows())).toBeNull();
    expect(setPredecessors(plan, c, "2", rows())).toBeNull();
    expect(predecessorsText(plan, c, rows())).toBe("2");
    expect(setPredecessors(plan, a, "3", rows())).toBe("cycle");
    expect(setPredecessors(plan, a, "1", rows())).toBe("self");
    expect(setPredecessors(plan, a, "9", rows())).toBe("unknown_row");
    expect(plan.input.dependencies).toHaveLength(2);
    expect(setPredecessors(plan, c, "", rows())).toBeNull();
    expect(plan.input.dependencies).toHaveLength(1);
  });

  it("removing a task removes its children, links and assignments", () => {
    const { plan, pid, a, b, c } = basic();
    indent(plan, b);
    setPeople(plan, b, "Ana");
    setPredecessors(plan, c, "2", rowsOf(plan.input, pid));
    removeTask(plan, a);
    expect(plan.input.tasks.map((t) => t.name)).toEqual(["C"]);
    expect(plan.input.assignments).toHaveLength(0);
    expect(plan.input.dependencies).toHaveLength(0);
  });

  it("moves a task among its siblings", () => {
    const { plan, pid, c } = basic();
    expect(moveTask(plan, c, -1)).toBe(true);
    expect(rowsOf(plan.input, pid).map((r) => r.task.name)).toEqual(["A", "C", "B"]);
    expect(moveTask(plan, c, -1)).toBe(true);
    expect(moveTask(plan, c, -1)).toBe(false);
  });

  it("enforces the limits of the edition", () => {
    const { plan, pid } = basic();
    while (plan.input.projects.length < MAX_PROJECTS) expect(addProject(plan, "P", MONDAY)).not.toBeNull();
    expect(addProject(plan, "extra", MONDAY)).toBeNull();
    while (plan.input.tasks.length < MAX_TASKS) addTask(plan, pid);
    expect(addTask(plan, pid)).toBeNull();
  });

  it("parses hours", () => {
    expect(parseHours("24")).toBe(1440);
    expect(parseHours("1,5h")).toBe(90);
    expect(parseHours("")).toBe(0);
    expect(parseHours("abc")).toBeNull();
  });

  it("schedules with the plan calendar: 40 h at full time take five working days", () => {
    const { plan, a } = basic();
    setSettings(plan, { fridayEnd: 18 * 60, holidays: "none" });
    setWorkMinutes(plan, a, 40 * 60);
    setPeople(plan, a, "Ana");
    const { result } = compute(plan);
    expect(result.ok).toBe(true);
    expect(result.tasks[a]!.start).toBe(`${MONDAY}T09:00`);
    expect(result.tasks[a]!.finish).toBe("2026-10-16T18:00");
  });

  it("reports the same person asked for more than a day in two projects, as one period", () => {
    const plan = emptyPlan("Two projects", MONDAY);
    setSettings(plan, { holidays: "none" });
    const p1 = plan.input.projects[0]!.id;
    const p2 = addProject(plan, "Second", MONDAY)!;
    const t1 = addTask(plan, p1, null, "One")!;
    const t2 = addTask(plan, p2, null, "Two")!;
    for (const t of [t1, t2]) { setWorkMinutes(plan, t, 16 * 60); setPeople(plan, t, "Ana"); }
    const { result } = compute(plan);
    const list = overloads(plan.input, result.conflicts);
    expect(list).toHaveLength(1);
    expect(list[0]!.projectIds.sort()).toEqual([p1, p2].sort());
    expect(list[0]!.from).toBe(MONDAY);
    expect(list[0]!.days).toBe(2);
    expect(list[0]!.excessMinutes).toBe(16 * 60);
    expect(conflictedTasks(list)).toEqual(new Set([t1, t2]));
  });

  it("the sample plan is valid, shows a conflict across projects and survives a JSON round trip", () => {
    expect(mondayOf("2026-12-09")).toBe("2026-12-07");
    const plan = samplePlan("2026-12-09");
    const { result } = compute(plan);
    expect(result.ok).toBe(true);
    expect(plan.input.projects).toHaveLength(2);
    const list = overloads(plan.input, result.conflicts);
    expect(list.some((o) => o.projectIds.length === 2)).toBe(true);
    const copy: unknown = JSON.parse(JSON.stringify(plan));
    expect(isPlan(copy)).toBe(true);
    expect(compute(copy as typeof plan).result.tasks).toEqual(result.tasks);
    expect(isPlan({ schema: 2 })).toBe(false);
  });
});

describe("planStats", () => {
  it("summarizes the sample plan: work, weighted progress, conflicts and unassigned tasks", () => {
    const plan = samplePlan("2026-12-09");
    const s = planStats(plan);
    expect(s.projects).toBe(2);
    expect(s.people).toBe(4);
    expect(s.workMinutes).toBe(plan.input.tasks.filter((t) => t.kind === "task").reduce((n, t) => n + t.workMinutes, 0));
    expect(s.progress).toBeGreaterThan(0);
    expect(s.progress).toBeLessThan(100);
    expect(s.conflicts).toBeGreaterThan(0);
    expect(s.unassigned).toBe(0);
    expect(s.start! < s.finish!).toBe(true);
    const id = addTask(plan, plan.input.projects[0]!.id, null, "Nobody")!;
    setWorkMinutes(plan, id, 480);
    expect(planStats(plan).unassigned).toBe(1);
  });
});

describe("addTaskInside", () => {
  it("adds the task as the first subtask and turns a plain task into a section", () => {
    const plan = emptyPlan("p", "2026-12-07");
    const pid = plan.input.projects[0]!.id;
    const a = addTask(plan, pid, null, "A")!;
    const b = addTask(plan, pid, a, "B")!;
    const c1 = addTaskInside(plan, a, "first")!;
    const c2 = addTaskInside(plan, a, "newer")!;
    expect(rowsOf(plan.input, pid).map((r) => `${r.depth}:${r.task.name}`)).toEqual(["0:A", "1:newer", "1:first", "0:B"]);
    expect(plan.input.tasks.find((t) => t.id === a)!.kind).toBe("summary");
    expect([b, c1, c2].every(Boolean)).toBe(true);
  });
});

describe("time log", () => {
  it("logs hours on tasks only, reports them against the plan and forgets them with the task or the person", () => {
    const plan = samplePlan("2026-12-09");
    const pid = plan.input.projects[0]!.id;
    const rows = rowsOf(plan.input, pid);
    const leaf = rows.find((r) => r.task.kind === "task")!.task;
    const section = rows.find((r) => r.task.kind === "summary")!.task;
    const who = plan.input.assignments.find((a) => a.taskId === leaf.id)!.resourceId;
    expect(addTimeEntry(plan, { date: "2026-12-09", taskId: section.id, resourceId: who, minutes: 60 })).toBe("task");
    expect(addTimeEntry(plan, { date: "2026-12-09", taskId: leaf.id, resourceId: "nobody", minutes: 60 })).toBe("person");
    expect(addTimeEntry(plan, { date: "2026-12-09", taskId: leaf.id, resourceId: who, minutes: 0 })).toBe("hours");
    expect(addTimeEntry(plan, { date: "09-12-2026", taskId: leaf.id, resourceId: who, minutes: 60 })).toBe("date");
    expect(addTimeEntry(plan, { date: "2026-12-09", taskId: leaf.id, resourceId: who, minutes: 150, note: " review " })).toBeNull();
    expect(addTimeEntry(plan, { date: "2026-12-10", taskId: leaf.id, resourceId: who, minutes: 90, overtime: true })).toBeNull();
    const before = JSON.stringify(compute(plan).result.tasks);
    const r = timeReport(plan, pid);
    expect(r.loggedMinutes).toBe(240);
    expect(r.overtimeMinutes).toBe(90);
    expect(r.byTask).toEqual([{ taskId: leaf.id, projectId: pid, planned: leaf.workMinutes, logged: 240 }]);
    expect(r.byPerson.find((p) => p.resourceId === who)!.logged).toBe(240);
    expect(timeReport(plan, plan.input.projects[1]!.id).loggedMinutes).toBe(0);
    expect(JSON.stringify(compute(plan).result.tasks)).toBe(before);
    expect(isPlan(JSON.parse(JSON.stringify(plan)))).toBe(true);
    removeTimeEntry(plan, plan.timeLog![0]!.id);
    expect(plan.timeLog!.length).toBe(1);
    removePerson(plan, who);
    expect(plan.timeLog!.length).toBe(0);
    const other = plan.input.resources[0]!.id;
    addTimeEntry(plan, { date: "2026-12-09", taskId: leaf.id, resourceId: other, minutes: 60 });
    removeTask(plan, leaf.id);
    expect(plan.timeLog!.length).toBe(0);
  });
});
