import { describe, expect, it } from "vitest";
import { translator } from "./i18n.ts";
import { addAbsence, addTask, applyReport, compute, emptyPlan, isPlan, removePerson, setEmail, setPeople, setProgress, setWorkMinutes, timeReport } from "./model.ts";
import { digest, mailto, memberTasks } from "./team.ts";

const MONDAY = "2026-10-19";

function team() {
  const plan = emptyPlan("Launch", MONDAY);
  delete plan.queue;   // this test is about work that overlaps
  const pid = plan.input.projects[0]!.id;
  const a = addTask(plan, pid, null, "Design")!;
  const b = addTask(plan, pid, a, "Build")!;
  const c = addTask(plan, pid, b, "Docs")!;
  for (const [id, hours, who] of [[a, 8, "Ana"], [b, 16, "Ana, Beto"], [c, 8, "Beto"]] as const) { setWorkMinutes(plan, id, hours * 60); setPeople(plan, id, who); }
  const ana = plan.input.resources.find((r) => r.name === "Ana")!.id;
  return { plan, a, b, c, ana };
}

describe("a person's tasks", () => {
  it("lists only their tasks, the late ones first, with their own share of the hours", () => {
    const { plan, a, b, ana } = team();
    setProgress(plan, a, 100);
    // Design and Build both start on Monday; on Thursday Build (16 h shared by two) is past its finish date.
    const tasks = memberTasks(plan, compute(plan).result, ana, "2026-10-22");
    expect(tasks.map((x) => [x.name, x.state, x.plannedMinutes])).toEqual([["Build", "overdue", 480], ["Design", "done", 480]]);
    expect(memberTasks(plan, compute(plan).result, ana, "2026-10-19").find((x) => x.taskId === b)!.state).toBe("active");
    expect(memberTasks(plan, compute(plan).result, ana, "2026-10-01").find((x) => x.taskId === b)!.state).toBe("upcoming");
  });

  it("writes the notice with the open tasks and the personal link, and nothing about other people", () => {
    const { plan, ana } = team();
    const m = digest(plan, compute(plan).result, ana, "2026-10-19", translator("en"), "en", "https://example.test/?member=abc");
    expect(m.subject).toBe("Launch: your tasks");
    expect(m.body).toContain("Hi Ana,");
    expect(m.body).toContain("In progress:");
    expect(m.body).toContain("- Build (Project 1)");
    expect(m.body).not.toContain("Docs");
    expect(m.body.endsWith("https://example.test/?member=abc")).toBe(true);
    expect(mailto("ana@acme.test", m.subject, "a b\nc")).toBe("mailto:ana%40acme.test?subject=Launch%3A%20your%20tasks&body=a%20b%0Ac");
  });
});

describe("contacts, reasons and reports", () => {
  it("keeps a valid email per person and forgets it with the person", () => {
    const { plan, ana } = team();
    expect(setEmail(plan, ana, " Ana@Acme.Test ")).toBe(true);
    expect(plan.contacts).toEqual({ [ana]: "ana@acme.test" });
    expect(setEmail(plan, ana, "not an address")).toBe(false);
    expect(setEmail(plan, "nobody", "x@y.zz")).toBe(false);
    expect(isPlan(JSON.parse(JSON.stringify(plan)))).toBe(true);
    removePerson(plan, ana);
    expect(plan.contacts).toBeUndefined();
  });

  it("stores the reason of time off without changing the schedule", () => {
    const { plan, ana } = team();
    const before = JSON.stringify(compute(plan).result.tasks);
    expect(addAbsence(plan, ana, "2027-03-01", "2027-03-05", "  Holidays ")).toBe(true);
    expect(addAbsence(plan, ana, "2027-04-01", "2027-04-01")).toBe(true);
    expect(plan.input.absences.map((x) => x.reason)).toEqual(["Holidays", undefined]);
    expect(JSON.stringify(compute(plan).result.tasks)).toBe(before);
  });

  it("takes a report into the plan: hours to the time log, progress to the task", () => {
    const { plan, a, ana } = team();
    expect(applyReport(plan, { taskId: a, resourceId: ana, minutes: 150, percent: 40, date: "2026-10-19", note: "first screen" }, "2026-10-20")).toBeNull();
    expect(applyReport(plan, { taskId: a, resourceId: ana, minutes: 0, percent: 60, date: null, note: "" }, "2026-10-20")).toBeNull();
    expect(applyReport(plan, { taskId: "gone", resourceId: ana, minutes: 60, percent: null, date: null, note: "" }, "2026-10-20")).toBe("task");
    expect(timeReport(plan).loggedMinutes).toBe(150);
    expect(plan.timeLog![0]).toMatchObject({ date: "2026-10-19", note: "first screen", minutes: 150 });
    expect(plan.input.tasks.find((t) => t.id === a)!.percentComplete).toBe(60);
  });
});
