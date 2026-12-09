import { describe, expect, it } from "vitest";
import { addPerson, addProject, addTask, emptyPlan, setEmail, setPeople, setWorkMinutes } from "../../web/src/model.ts";
import { buildNotice, oneLine, usablePlan, validEmail } from "./mail.ts";

function planWith(taskName: string) {
  const plan = emptyPlan("Launch", "2026-10-19");
  const project = plan.input.projects[0]?.id ?? addProject(plan, "P", "2026-10-19")!;
  const person = addPerson(plan, "Ana Rojas")!;
  setEmail(plan, person, "ana@example.com");
  const task = addTask(plan, project, null, taskName)!;
  setWorkMinutes(plan, task, 16 * 60);
  setPeople(plan, task, "Ana Rojas");
  return { plan, person };
}

describe("notice by email", () => {
  it("lists the person's open tasks and the link to report on them", () => {
    const { plan, person } = planWith("Write the manual");
    const n = buildNotice(plan, person, "2026-10-19", "en", "https://app.example/?member=abc", "Carla Soto");
    if ("error" in n) throw new Error(n.error);
    expect(n.to).toBe("ana@example.com");
    expect(n.subject).toContain("Launch");
    expect(n.text).toContain("Write the manual");
    expect(n.text).toContain("https://app.example/?member=abc");
    expect(n.text).toContain("Carla Soto");
    expect(n.html).toContain("Write the manual");
    expect(n.html).toContain('href="https://app.example/?member=abc"');
  });

  it("writes the notice in Spanish when asked", () => {
    const { plan, person } = planWith("Escribir el manual");
    const n = buildNotice(plan, person, "2026-10-19", "es", null, "Carla");
    if ("error" in n) throw new Error(n.error);
    expect(n.text).toContain("Hola Ana Rojas");
    expect(n.html).not.toContain("<a href");
  });

  it("never lets text typed in a plan become markup or a second header", () => {
    const { plan, person } = planWith('<img src=x onerror=alert(1)> & "quotes"');
    plan.name = "Launch\r\nBcc: someone@example.com";
    const n = buildNotice(plan, person, "2026-10-19", "en", null, "<b>Eve</b>");
    if ("error" in n) throw new Error(n.error);
    expect(n.html).not.toContain("<img");
    expect(n.html).not.toContain("<b>Eve");
    expect(n.html).toContain("&lt;img");
    expect(n.subject).not.toMatch(/[\r\n]/);
  });

  it("answers no_email for a person without an address and no_person for a stranger", () => {
    const { plan, person } = planWith("Task");
    delete plan.contacts![person];
    expect(buildNotice(plan, person, "2026-10-19", "en", null, "C")).toEqual({ error: "no_email" });
    expect(buildNotice(plan, "nobody", "2026-10-19", "en", null, "C")).toEqual({ error: "no_person" });
  });

  it("accepts only plain addresses and plans of the app's shape", () => {
    expect(validEmail("ana@example.com")).toBe(true);
    for (const bad of ["ana", "ana@example", "a b@example.com", "ana@example.com,eve@example.com", "ana@example.com\nBcc: x@y.cl", "<ana@example.com>", 7]) expect(validEmail(bad)).toBe(false);
    expect(oneLine("a\r\nb\tc", 10)).toBe("a b c");
    expect(usablePlan({ schema: 1 })).toBe(false);
    expect(usablePlan(planWith("T").plan)).toBe(true);
  });
});
