import { describe, expect, it } from "vitest";
import { MAX_QUESTIONS, MAX_QUESTION_TEXT, addQuestion, awaitable, isPlan, questionError, removeCommitment, removeQuestion, removeTask, setProgress, setStart, type Plan, type QuestionDraft } from "./model.ts";
import { diffPlans } from "./history.ts";
import { tryQuestions } from "./vigia-question.ts";
import { QUESTION_CASE as Q, questionCase, type QuestionCaseIds } from "./vigia-question-case.ts";

/** Invented data: the worked case as a plan saved before questions existed, with nothing kept on the approval. */
function older(): { plan: Plan; ids: QuestionCaseIds; draft: QuestionDraft } {
  const { plan, ids } = questionCase();
  delete plan.questions;
  setStart(plan, ids.approval, null);
  return { plan, ids, draft: { commitmentId: ids.commitment, taskId: ids.approval, threshold: Q.threshold, otherwise: Q.otherwise, text: "  ¿Aprueba el cliente antes del martes 14:00?  " } };
}

describe("Vigía: adding a question to a plan", () => {
  it("VQF-01 a question is added to a plan saved before questions existed, as a PlanQuestion with a trimmed wording", () => {
    const { plan, ids, draft } = older();
    expect(plan.questions).toBeUndefined();
    const id = addQuestion(plan, draft)!;
    expect(plan.questions).toEqual([{ id, commitmentId: ids.commitment, taskId: ids.approval, threshold: Q.threshold, otherwise: Q.otherwise, text: "¿Aprueba el cliente antes del martes 14:00?" }]);
    expect(isPlan(JSON.parse(JSON.stringify(plan)))).toBe(true);
  });

  it("VQF-02 the question added is tried like the one of the example: asked, Friday kept with yes, 8 h short with no", () => {
    const { plan, draft } = older();
    addQuestion(plan, draft);
    const [r] = tryQuestions(plan, Q.now);
    expect([r!.ask, r!.before.fits, r!.after.fits, r!.after.viable]).toEqual([true, true, false, "2027-01-18T18:00"]);
  });

  it("VQF-03 without a wording the field is left out, and the question is worded from the task", () => {
    const { plan, draft } = older();
    addQuestion(plan, { ...draft, text: "   " });
    expect("text" in plan.questions![0]!).toBe(false);
    const { plan: other, draft: d } = older();
    const { text: _none, ...bare } = d;
    addQuestion(other, bare);
    expect("text" in other.questions![0]!).toBe(false);
  });

  it("VQF-04 each thing wrong is named, in the order of the form, and nothing is added", () => {
    const { plan, ids, draft } = older();
    const check = (patch: Partial<QuestionDraft>) => questionError(plan, { ...draft, ...patch });
    expect(check({ commitmentId: "" })).toBe("commitment");
    expect(check({ commitmentId: "nope" })).toBe("commitment");
    expect(check({ taskId: "" })).toBe("task");
    expect(check({ taskId: ids.delivery })).toBe("task");                 // a section
    expect(check({ text: "x".repeat(MAX_QUESTION_TEXT + 1) })).toBe("text");
    expect(check({ text: "x".repeat(MAX_QUESTION_TEXT) })).toBeNull();
    expect(check({ threshold: "" })).toBe("threshold");
    expect(check({ threshold: "2027-01-12" })).toBe("threshold");
    expect(check({ threshold: "2027-02-30T10:00" })).toBe("threshold");   // no such day
    expect(check({ threshold: "2027-01-12T24:00" })).toBe("threshold");
    expect(check({ otherwise: "" })).toBe("otherwise");
    expect(check({ otherwise: "mañana" })).toBe("otherwise");
    expect(check({ otherwise: Q.threshold })).toBe("order");
    expect(check({ otherwise: "2027-01-12T13:59" })).toBe("order");
    expect(check({})).toBeNull();
    const saved = JSON.stringify(plan);
    for (const bad of [{ commitmentId: "" }, { taskId: ids.delivery }, { threshold: "" }, { otherwise: Q.threshold }]) expect(addQuestion(plan, { ...draft, ...bad })).toBeNull();
    expect(JSON.stringify(plan)).toBe(saved);
  });

  it("VQF-05 only what is still to be done can be awaited: a task or a milestone, never a section or something finished", () => {
    const { plan, ids, draft } = older();
    expect(awaitable(plan).map((t) => t.id)).toEqual([ids.approval, ids.build, ids.acceptance]);
    expect(questionError(plan, { ...draft, taskId: ids.build })).toBeNull();
    setProgress(plan, ids.approval, 100);
    expect(awaitable(plan).map((t) => t.id)).toEqual([ids.build, ids.acceptance]);
    expect(questionError(plan, draft)).toBe("task");
  });

  it("VQF-06 the same promised date cannot ask twice about the same task, and a plan holds a limited number", () => {
    const { plan, ids, draft } = older();
    expect(addQuestion(plan, draft)).not.toBeNull();
    expect(questionError(plan, draft)).toBe("duplicate");
    expect(questionError(plan, { ...draft, taskId: ids.build })).toBeNull();
    plan.questions = Array.from({ length: MAX_QUESTIONS }, (_, i) => ({ id: `x${i}`, commitmentId: ids.commitment, taskId: `other${i}`, threshold: Q.threshold, otherwise: Q.otherwise }));
    expect(questionError(plan, draft)).toBe("limit");
  });

  it("VQF-07 a question is removed by itself, and goes with its promised date or with the task it waits for", () => {
    const a = older();
    const id = addQuestion(a.plan, a.draft)!;
    expect(removeQuestion(a.plan, "nope")).toBe(false);
    expect(removeQuestion(a.plan, id)).toBe(true);
    expect(a.plan.questions).toBeUndefined();
    const b = older();
    addQuestion(b.plan, b.draft);
    removeCommitment(b.plan, b.ids.commitment);
    expect(b.plan.questions).toBeUndefined();
    const c = older();
    addQuestion(c.plan, c.draft);
    removeTask(c.plan, c.ids.approval);
    expect(c.plan.questions).toBeUndefined();
    expect(c.plan.commitments).toHaveLength(1);
  });

  it("VQF-08 the history tells that a question was added or removed, by the task it waits for", () => {
    const { plan, ids, draft } = older();
    const next = structuredClone(plan);
    addQuestion(next, draft);
    const name = plan.input.tasks.find((t) => t.id === ids.approval)!.name;
    expect(diffPlans(plan, next)).toEqual([{ k: "question_added", what: name, to: "2027-01-12" }]);
    expect(diffPlans(next, plan)).toEqual([{ k: "question_removed", what: name }]);
  });
});
