/**
 * Vigía: the question that changes the plan.
 *
 * Some things the plan waits for are decided by somebody else: a client's approval arrives before a moment or after
 * it. Instead of guessing, Vigía tries both answers with the same engine, each on a copy of the plan, and compares
 * what it would recommend for the promised date in each one. It asks only when the two recommendations differ; when
 * they are the same, the answer changes nothing and nobody is bothered with it.
 *
 * Everything here is pure. The plan given is never changed: the answers can be tried as many times as wanted, and
 * the plan saved stays exactly as it was. Until there is an answer the promised date is conditional.
 */

import type { Plan, PlanQuestion } from "./model.ts";
import { assess, type Assessment, type Option, type PersonLoad } from "./vigia.ts";

export type AnswerId = "before" | "after";

/** What Vigía would tell the lead to do about the promised date. */
export type Recommendation =
  /** The plan as it is keeps the date. */
  | { kind: "keep"; delivery: string }
  /** The date is kept only by approving this way out. */
  | { kind: "option"; delivery: string; option: Option }
  /** No way out keeps it under the rules: tell the first date that works (null when none was found). */
  | { kind: "move_date"; delivery: string | null }
  /** Nothing reliable can be said until the plan is brought up to date. */
  | { kind: "update" }
  | { kind: "done" };

/** Why a scenario ends where it ends: the hours against the free time, or the links alone. */
export type Reason =
  | { kind: "fits"; needMinutes: number; freeMinutes: number }
  | { kind: "short"; needMinutes: number; freeMinutes: number; gapMinutes: number; people: PersonLoad[] }
  | { kind: "links"; linkedFinish: string }
  | { kind: "unknown" };

export interface Scenario {
  answer: AnswerId;
  /** The moment the awaited thing is simulated at. */
  gateAt: string;
  status: Assessment["status"];
  /** True when the promised date holds without touching the plan. */
  fits: boolean;
  /** First date that works changing nothing else: the promised date holds when it is not later than it. */
  viable: string | null;
  reason: Reason;
  recommendation: Recommendation;
  /** The whole assessment of the simulated plan, as any other of Vigía. */
  assessment: Assessment;
}

export interface QuestionResult {
  question: PlanQuestion;
  promised: string;
  before: Scenario;
  after: Scenario;
  /** True when the two answers lead to different recommendations: only then is the question worth asking. */
  ask: boolean;
}

/** A copy of the plan with one answer in it: the awaited task cannot start before that moment. The plan given is untouched. */
export function simulate(plan: Plan, question: PlanQuestion, answer: AnswerId): Plan {
  const next = structuredClone(plan);
  const gate = next.input.tasks.find((t) => t.id === question.taskId);
  if (gate) {
    gate.startNoEarlierThan = answer === "before" ? question.threshold : question.otherwise;
    // Somebody else decides it: a must, never a wait that a suggestion may lift.
    next.startKinds = { ...(next.startKinds ?? {}), [gate.id]: "must" };
  }
  return next;
}

function recommend(a: Assessment): Recommendation {
  if (a.status === "done") return { kind: "done" };
  if (a.status === "needs_update") return { kind: "update" };
  if (a.status === "on_track") return { kind: "keep", delivery: a.promised };
  // The first way out that keeps the date is the one the card marks as recommended.
  const option = a.options.find((o) => o.keepsPromise);
  return option ? { kind: "option", delivery: a.promised, option } : { kind: "move_date", delivery: a.firstViable };
}

function reasonOf(a: Assessment): Reason {
  if (a.status !== "on_track" && a.status !== "at_risk") return { kind: "unknown" };
  if (a.gapMinutes > 0) return { kind: "short", needMinutes: a.needMinutes, freeMinutes: a.freeMinutes, gapMinutes: a.gapMinutes, people: a.people.filter((p) => p.gapMinutes > 0) };
  if (a.status === "at_risk" && a.linkedFinish) return { kind: "links", linkedFinish: a.linkedFinish };
  return { kind: "fits", needMinutes: a.needMinutes, freeMinutes: a.freeMinutes };
}

/** What makes two recommendations the same thing to do: the same action, on the same work and people, for the same date. */
export function recommendationKey(r: Recommendation): string {
  if (r.kind !== "option") return JSON.stringify([r.kind, "delivery" in r ? r.delivery : null]);
  const o = r.option;
  const what = o.kind === "reassign" ? [o.taskId, o.fromId, o.toId, o.minutes]
    : o.kind === "share" ? [o.fromId, o.toId, o.parts]
    : o.kind === "replan" ? [o.resourceId, o.moves.map((m) => [m.taskId, m.to]), o.shifts]
    : [o.finish];
  return JSON.stringify([r.kind, r.delivery, o.kind, what]);
}

function scenario(plan: Plan, question: PlanQuestion, answer: AnswerId, now: string): Scenario | null {
  const trial = simulate(plan, question, answer);
  const commitment = trial.commitments?.find((c) => c.id === question.commitmentId);
  if (!commitment) return null;
  const assessment = assess(trial, commitment, now);
  const open = assessment.status === "on_track" || assessment.status === "at_risk";
  return {
    answer, gateAt: answer === "before" ? question.threshold : question.otherwise,
    status: assessment.status, fits: assessment.status === "on_track",
    viable: open ? assessment.firstViable : null,
    reason: reasonOf(assessment), recommendation: recommend(assessment), assessment,
  };
}

/** True while the answer is still to come: the awaited task is in the plan and not marked as done, and its commitment exists. */
export function isOpen(plan: Plan, question: PlanQuestion): boolean {
  const gate = plan.input.tasks.find((t) => t.id === question.taskId);
  return !!gate && gate.kind !== "summary" && (gate.percentComplete ?? 0) < 100
    && question.otherwise > question.threshold
    && !!plan.commitments?.some((c) => c.id === question.commitmentId);
}

/** Both answers of one question, tried on copies at `now`. Null when the question is no longer open. */
export function tryQuestion(plan: Plan, question: PlanQuestion, now: string): QuestionResult | null {
  if (!isOpen(plan, question)) return null;
  const before = scenario(plan, question, "before", now), after = scenario(plan, question, "after", now);
  if (!before || !after) return null;
  const promised = plan.commitments!.find((c) => c.id === question.commitmentId)!.promised;
  return { question, promised, before, after, ask: recommendationKey(before.recommendation) !== recommendationKey(after.recommendation) };
}

/** Every open question of the plan with its two answers. */
export function tryQuestions(plan: Plan, now: string): QuestionResult[] {
  return (plan.questions ?? []).map((q) => tryQuestion(plan, q, now)).filter((x): x is QuestionResult => x !== null);
}

/** Only the questions worth asking: those whose answer changes the recommendation. */
export function questionsToAsk(plan: Plan, now: string): QuestionResult[] {
  return tryQuestions(plan, now).filter((r) => r.ask);
}
