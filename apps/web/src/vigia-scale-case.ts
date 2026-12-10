/**
 * The largest plan this edition holds, with invented data: 3 projects, 198 rows, 20 people shared by all of them and
 * 12 promised dates. For measuring Vigía and for the browser test that the screen stays usable while it works.
 */
import { addAbsence, addCommitment, addPerson, addProfile, addProject, emptyPlan, setProfile, setRemaining, updateProject, type Plan } from "./model.ts";
import { fill, type Line } from "./sample.ts";
import { endOfDay } from "./vigia.ts";

export const SCALE_NOW = "2027-01-12T09:00";
// The most a plan of this edition holds: 3 projects, 200 rows, 20 people (see the MAX_ constants of the model).
const PROJECTS = 3, SECTIONS = 6, TASKS = 10, PEOPLE = 20, PROFILES = 5;

/** 3 projects of 6 phases with 10 tasks each (180 tasks, 198 rows), 20 people in 5 profiles shared by all projects, 12 promised dates. */
export function bigPlan(): Plan {
  const plan = emptyPlan("Scale", "2027-01-04");
  const people: string[] = [];
  for (let i = 0; i < PEOPLE; i++) people.push(addPerson(plan, `Person ${i + 1}`)!);
  const profiles = Array.from({ length: PROFILES }, (_, i) => addProfile(plan, `Profile ${i + 1}`)!);
  people.forEach((id, i) => setProfile(plan, id, profiles[i % PROFILES]!));
  for (let i = 0; i < PEOPLE; i += 5) addAbsence(plan, people[i]!, "2027-01-20", "2027-01-22");
  for (let p = 0; p < PROJECTS; p++) {
    const id = p === 0 ? plan.input.projects[0]!.id : addProject(plan, `Project ${p + 1}`, "2027-01-04")!;
    if (p === 0) updateProject(plan, id, { name: "Project 1" });
    const lines: Line[] = [];
    for (let s = 0; s < SECTIONS; s++) {
      lines.push({ name: `P${p + 1} phase ${s + 1}` });
      for (let t = 0; t < TASKS; t++) {
        const n = p * 7 + s * 3 + t;
        lines.push({ name: `P${p + 1}.${s + 1}.${t + 1}`, hours: 4 + (n % 5) * 4, people: `Person ${(n % PEOPLE) + 1}`, child: true, ...(s === 0 && t < 2 ? { done: 100 } : {}) });
      }
    }
    fill(plan, id, lines);
  }
  // Four promised dates per project, on its phases 2 to 5, from this week to four weeks out; the first of each project protected.
  plan.input.projects.forEach((p, i) => {
    for (let k = 2; k <= 5; k++) {
      const phase = plan.input.tasks.find((t) => t.projectId === p.id && t.name === `P${i + 1} phase ${k}`)!;
      addCommitment(plan, phase.id, endOfDay(plan, ["2027-01-14", "2027-01-19", "2027-01-26", "2027-02-05"][k - 2]!), k === 2);
    }
  });
  plan.demoNow = SCALE_NOW;
  return plan;
}

/** Cold: what Vigía remembered from an earlier call is forgotten first, so each figure is a first run. */
