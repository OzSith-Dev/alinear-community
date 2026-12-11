/**
 * Everything the Vigía tab and the notices need, worked out in one go. Pure: it runs in a web worker (see
 * vigia.worker.ts) so that a large plan never freezes the screen, and directly in tests and on the server.
 */

import type { Plan } from "./model.ts";
import { assessAll, canPromise, type Assessment } from "./vigia.ts";
import { alertsFor, type AlertDraft } from "./vigia-alerts.ts";
import { gainHolds, gains, keptStarts, type Gain, type GainHold, type KeptStart } from "./vigia-gains.ts";
import { tryQuestions, type QuestionResult } from "./vigia-question.ts";

export type VigiaJob =
  | { kind: "screen"; plan: Plan; now: string }
  | { kind: "ask"; plan: Plan; taskId: string; promised: string; now: string };

export interface VigiaScreen {
  kind: "screen";
  /** The clock it was worked out at. */
  now: string;
  /** One per commitment, in the order of the plan. */
  assessments: Assessment[];
  gains: Gain[];
  holds: GainHold[];
  starts: KeptStart[];
  alerts: AlertDraft[];
  /** The open questions of the plan, each with its two answers tried on copies. */
  questions: QuestionResult[];
  /** Milliseconds it took, for the record. */
  ms: number;
}
export interface VigiaAsk { kind: "ask"; now: string; assessment: Assessment; ms: number }
export type VigiaResult = VigiaScreen | VigiaAsk;

export function runJob(job: VigiaJob): VigiaResult {
  const t = Date.now();
  if (job.kind === "ask") return { kind: "ask", now: job.now, assessment: canPromise(job.plan, job.taskId, job.promised, job.now), ms: Date.now() - t };
  const assessments = assessAll(job.plan, job.now);
  const holds = gainHolds(job.plan, job.now, undefined, assessments);
  return {
    kind: "screen", now: job.now, assessments, holds,
    gains: gains(job.plan, job.now, assessments),
    starts: keptStarts(job.plan, job.now),
    alerts: alertsFor(job.plan, job.now),
    questions: tryQuestions(job.plan, job.now),
    ms: Date.now() - t,
  };
}
