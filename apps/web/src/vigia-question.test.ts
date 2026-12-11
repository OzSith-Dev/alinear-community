import { describe, expect, it } from "vitest";
import { setProgress } from "./model.ts";
import { assess, type Option } from "./vigia.ts";
import { questionsToAsk, recommendationKey, simulate, tryQuestion, tryQuestions } from "./vigia-question.ts";
import { QUESTION_CASE as Q, questionCase } from "./vigia-question-case.ts";
import { runJob, type VigiaScreen } from "./vigia-work.ts";

const H = 60;
type Share = Extract<Option, { kind: "share" }>;

describe("Vigía: the question that changes the plan", () => {
  it("VQ-01 answer «before»: approved by Tuesday 14:00, the 26 h fit exactly and Friday holds with the plan as it is", () => {
    const { plan, ids } = questionCase();
    const r = tryQuestion(plan, plan.questions![0]!, Q.now)!;
    expect(r.before).toMatchObject({ answer: "before", gateAt: "2027-01-12T14:00", status: "on_track", fits: true, viable: "2027-01-15T16:00" });
    expect(r.before.reason).toEqual({ kind: "fits", needMinutes: 26 * H, freeMinutes: 26 * H });
    expect(r.before.recommendation).toEqual({ kind: "keep", delivery: Q.promised });
    expect(ids.commitment).toBe(r.question.commitmentId);
  });

  it("VQ-02 answer «after»: approved on Wednesday 14:00, Ana is 8 h short; Friday holds only by adding Beto, else Monday 18:00", () => {
    const { plan, ids } = questionCase();
    const r = tryQuestion(plan, plan.questions![0]!, Q.now)!;
    expect(r.after).toMatchObject({ answer: "after", gateAt: "2027-01-13T14:00", status: "at_risk", fits: false, viable: "2027-01-18T18:00" });
    expect(r.after.reason).toEqual({ kind: "short", needMinutes: 26 * H, freeMinutes: 18 * H, gapMinutes: 8 * H, people: [{ resourceId: ids.ana, needMinutes: 26 * H, freeMinutes: 18 * H, gapMinutes: 8 * H }] });
    const rec = r.after.recommendation;
    if (rec.kind !== "option") throw new Error(`unexpected ${rec.kind}`);
    expect(rec.delivery).toBe(Q.promised);
    expect(rec.option as Share).toMatchObject({ kind: "share", fromId: ids.ana, toId: ids.beto, minutes: 8 * H, keepsPromise: true, parts: [{ taskId: ids.build, minutes: 8 * H, all: false }] });
    // Without a change the delivery moves: that is the other date the lead has to know about.
    expect(r.after.assessment.status === "at_risk" && r.after.assessment.options.at(-1)).toEqual({ kind: "accept_date", finish: "2027-01-18T18:00", keepsPromise: false });
  });

  it("VQ-03 the two answers lead to different recommendations, so the question is asked and the date is conditional", () => {
    const { plan } = questionCase();
    const r = tryQuestion(plan, plan.questions![0]!, Q.now)!;
    expect(r.ask).toBe(true);
    expect(r.promised).toBe(Q.promised);
    expect(recommendationKey(r.before.recommendation)).not.toBe(recommendationKey(r.after.recommendation));
    expect(questionsToAsk(plan, Q.now).map((x) => x.question.id)).toEqual(["q1"]);
  });

  it("VQ-04 when both answers lead to the same recommendation nothing is asked: with 16 h of work Friday holds either way", () => {
    const { plan } = questionCase("es", true);
    const r = tryQuestion(plan, plan.questions![0]!, Q.now)!;
    expect(r.before.recommendation).toEqual({ kind: "keep", delivery: Q.promised });
    expect(r.after.recommendation).toEqual({ kind: "keep", delivery: Q.promised });
    // The work ends at different moments (Thursday 13:00, Friday 13:00), both within the date: same thing to do.
    expect([r.before.viable, r.after.viable]).toEqual(["2027-01-14T13:00", "2027-01-15T13:00"]);
    expect(r.ask).toBe(false);
    expect(questionsToAsk(plan, Q.now)).toEqual([]);
  });

  it("VQ-05 trying the answers never changes the plan, and trying them again gives the same result", () => {
    const { plan } = questionCase();
    const saved = JSON.stringify(plan);
    const first = tryQuestions(plan, Q.now);
    for (const answer of ["before", "after", "after", "before"] as const) simulate(plan, plan.questions![0]!, answer);
    const again = tryQuestions(plan, Q.now);
    expect(JSON.stringify(plan)).toBe(saved);
    expect(again).toEqual(first);
    // The plan saved still reads as it did: it counts on the approval by Tuesday 14:00.
    expect(assess(plan, plan.commitments![0]!, Q.now).status).toBe("on_track");
  });

  it("VQ-06 each answer is a copy: the awaited milestone gets its moment there as a must, and only there", () => {
    const { plan, ids } = questionCase();
    const late = simulate(plan, plan.questions![0]!, "after");
    expect(late).not.toBe(plan);
    expect(late.input.tasks.find((t) => t.id === ids.approval)!.startNoEarlierThan).toBe(Q.otherwise);
    expect(late.startKinds![ids.approval]).toBe("must");
    expect(plan.input.tasks.find((t) => t.id === ids.approval)!.startNoEarlierThan).toBe(Q.threshold);
  });

  it("VQ-07 once the approval is recorded, or the commitment is gone, the question is closed", () => {
    const done = questionCase().plan;
    setProgress(done, done.questions![0]!.taskId, 100);
    expect(tryQuestions(done, Q.now)).toEqual([]);
    const gone = questionCase().plan;
    gone.commitments = [];
    expect(tryQuestions(gone, Q.now)).toEqual([]);
    const none = questionCase().plan;
    delete none.questions;
    expect(tryQuestions(none, Q.now)).toEqual([]);
  });

  it("VQ-08 the screen job carries the questions with the rest of Vigía's answers", () => {
    const { plan } = questionCase();
    const screen = runJob({ kind: "screen", plan, now: Q.now }) as VigiaScreen;
    expect(screen.questions.map((q) => [q.question.id, q.ask, q.before.fits, q.after.fits])).toEqual([["q1", true, true, false]]);
    const quiet = runJob({ kind: "screen", plan: questionCase("es", true).plan, now: Q.now }) as VigiaScreen;
    expect(quiet.questions.map((q) => q.ask)).toEqual([false]);
  });

  it("VQ-09 the English case gives the same figures", () => {
    const { plan } = questionCase("en");
    const r = tryQuestion(plan, plan.questions![0]!, Q.now)!;
    expect([r.ask, r.before.viable, r.after.viable]).toEqual([true, "2027-01-15T16:00", "2027-01-18T18:00"]);
  });
});
