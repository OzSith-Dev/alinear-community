/**
 * The case "the question that changes the plan" is shown with. Invented names, invented dates, a fixed clock.
 *
 * Tuesday 09:00. The delivery is promised for Friday at 16:00. Ana builds the screens and runs the acceptance tests,
 * but she cannot start until the client approves the design. If the approval arrives by Tuesday 14:00 she has exactly
 * the hours she needs. If it does not, the client's next review is on Wednesday at 14:00, and from there the hours no
 * longer fit: Beto, who shares her profile and is free, would have to take part of the build, or the delivery moves
 * to Monday. Nothing below is a rule: both outcomes come out of the calendar and the hours.
 *
 * `quiet` is the same plan with less work: it fits with either answer, so there is nothing to ask.
 */

import { addPerson, addProfile, emptyPlan, setProfile, setStart, updateProject, type Plan } from "./model.ts";
import { fill } from "./sample.ts";

export const QUESTION_CASE = {
  monday: "2027-01-11",
  /** Tuesday, at the start of the day. */
  now: "2027-01-12T09:00",
  /** Friday, at the end of the short day. */
  promised: "2027-01-15T16:00",
  /** "Before": the approval arrives by Tuesday 14:00. */
  threshold: "2027-01-12T14:00",
  /** "After": the client's next review, Wednesday 14:00. */
  otherwise: "2027-01-13T14:00",
} as const;

export interface QuestionCaseIds { ana: string; beto: string; carla: string; delivery: string; approval: string; build: string; acceptance: string; commitment: string; question: string }

/** `quiet`: 12 h of build and 4 h of tests instead of 20 h and 6 h, which fit with either answer. */
export function questionCase(lang: "en" | "es" = "es", quiet = false): { plan: Plan; ids: QuestionCaseIds } {
  const es = lang === "es";
  const n = {
    plan: es ? "Caso Vigía: la pregunta que cambia el plan" : "Lookout case: the question that changes the plan",
    project: es ? "Portal de clientes" : "Customer portal",
    delivery: es ? "Entrega del viernes" : "Friday delivery",
    approval: es ? "Aprobación del diseño por el cliente" : "Client approves the design",
    build: es ? "Construcción de pantallas" : "Screens build",
    acceptance: es ? "Pruebas de aceptación" : "Acceptance tests",
    developer: es ? "Analista Programador" : "Developer", designer: es ? "Diseñadora UX" : "UX designer",
    text: es ? "¿El cliente aprueba el diseño antes del martes a las 14:00?" : "Does the client approve the design before Tuesday at 14:00?",
  };
  const plan = emptyPlan(n.plan, QUESTION_CASE.monday);
  delete plan.queue;   // the order here is the links typed below, nothing automatic
  const ana = addPerson(plan, "Ana Rojas")!, beto = addPerson(plan, "Beto Díaz")!, carla = addPerson(plan, "Carla Soto")!;
  const developer = addProfile(plan, n.developer)!, designer = addProfile(plan, n.designer)!;
  for (const r of plan.input.resources) setProfile(plan, r.id, r.id === carla ? designer : developer);

  const project = plan.input.projects[0]!.id;
  updateProject(plan, project, { name: n.project });
  fill(plan, project, [
    { name: n.delivery },
    { name: n.approval, child: true, milestone: true },
    { name: n.build, hours: quiet ? 12 : 20, people: "Ana", after: [2], child: true },
    { name: n.acceptance, hours: quiet ? 4 : 6, people: "Ana", after: [3], child: true },
  ]);
  const id = (name: string): string => plan.input.tasks.find((t) => t.name === name)!.id;
  const ids: QuestionCaseIds = { ana, beto, carla, delivery: id(n.delivery), approval: id(n.approval), build: id(n.build), acceptance: id(n.acceptance), commitment: "c1", question: "q1" };
  // The plan as saved counts on the approval arriving in time; it is the question that says what happens if not.
  setStart(plan, ids.approval, QUESTION_CASE.threshold, "must");
  plan.commitments = [{ id: ids.commitment, name: n.delivery, taskId: ids.delivery, promised: QUESTION_CASE.promised, protected: false }];
  plan.questions = [{ id: ids.question, commitmentId: ids.commitment, taskId: ids.approval, threshold: QUESTION_CASE.threshold, otherwise: QUESTION_CASE.otherwise, text: n.text }];
  plan.demoNow = QUESTION_CASE.now;
  return { plan, ids };
}
