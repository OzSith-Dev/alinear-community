import { describe, expect, it } from "vitest";
import { addAbsence, addCommitment, addTimeEntry, removeCommitment, removeTask, setRemaining, type Plan } from "./model.ts";
import { applyGain, gains, workingMinutes } from "./vigia-gains.ts";
import { approveOption, endOfDay, applyOption, assess, assessAll, canPromise, forecast, protectedIntact, remainingOf, type Assessment, type Option } from "./vigia.ts";
import { CASE, reportSlip, vigiaCase } from "./vigia-case.ts";
import { GAINS_CASE, gainsCase } from "./vigia-gains-case.ts";

type Open = Extract<Assessment, { status: "on_track" | "at_risk" }>;
type Reassign = Extract<Option, { kind: "reassign" }>;
const open = (a: Assessment): Open => { if (a.status !== "on_track" && a.status !== "at_risk") throw new Error(`unexpected ${a.status}`); return a; };
const commitment = (plan: Plan, id: string) => plan.commitments!.find((c) => c.id === id)!;
const H = 60;

describe("Vigía: two projects, one team", () => {
  it("VG-01 on Tuesday morning the Friday delivery fits exactly: 10 h to do, 10 h free", () => {
    const { plan, ids } = vigiaCase();
    const a = open(assess(plan, commitment(plan, ids.commitmentA), CASE.now));
    expect(a.status).toBe("on_track");
    expect(a.people).toEqual([{ resourceId: ids.ana, needMinutes: 10 * H, freeMinutes: 10 * H, gapMinutes: 0 }]);
    expect(a.options).toEqual([]);
  });

  it("VG-02 with 16 h left and 10 h free the gap is exactly 6 h, while the links alone still say on time", () => {
    const { plan, ids } = vigiaCase();
    const a = open(assess(reportSlip(plan, ids), commitment(plan, ids.commitmentA), CASE.now));
    expect(a.status).toBe("at_risk");
    expect(a.needMinutes).toBe(16 * H);
    expect(a.freeMinutes).toBe(10 * H);
    expect(a.gapMinutes).toBe(6 * H);
    // The engine, which never levels, still ends the delivery before Friday: that is why nobody saw it coming.
    expect(a.linkedFinish! <= CASE.promisedA).toBe(true);
  });

  it("VG-03 the first date that works without changing anything else is Monday at 16:00", () => {
    const { plan, ids } = vigiaCase();
    const a = open(assess(reportSlip(plan, ids), commitment(plan, ids.commitmentA), CASE.now));
    expect(a.firstViable).toBe("2027-01-18T16:00");
    expect(a.options.at(-1)).toEqual({ kind: "accept_date", finish: "2027-01-18T16:00", keepsPromise: false });
  });

  it("VG-04 reassigning is offered only to someone apt and free, and the untouched task comes first", () => {
    const { plan, ids } = vigiaCase();
    const a = open(assess(reportSlip(plan, ids), commitment(plan, ids.commitmentA), CASE.now));
    const moves = a.options.filter((o): o is Reassign => o.kind === "reassign");
    expect(moves.map((o) => o.toId)).toEqual([ids.beto, ids.beto]);   // never Carla: free, but another profile
    expect(moves[0]).toMatchObject({ taskId: ids.acceptance, fromId: ids.ana, minutes: 6 * H, started: false, keepsPromise: true });
    expect(moves[1]).toMatchObject({ taskId: ids.payments, minutes: 10 * H, started: true });
    expect(a.canKeepPromise).toBe(true);
  });

  it("VG-05 the last moment to decide comes out of the calendar: Beto is away on Thursday and Friday", () => {
    const { plan, ids } = vigiaCase();
    const a = open(assess(reportSlip(plan, ids), commitment(plan, ids.commitmentA), CASE.now));
    const [tests, payments] = a.options.filter((o): o is Reassign => o.kind === "reassign");
    expect(tests!.decideByOnPlan).toBe("2027-01-13T11:00");      // 6 h back from Wednesday 18:00, lunch skipped
    expect(payments!.decideByOnPlan).toBe("2027-01-12T16:00");   // 10 h back from the same point
    // Without the absence the same option can wait until Friday at 09:00 (6 h of the short Friday): nothing is a fixed rule.
    const noAbsence = structuredClone(reportSlip(plan, ids));
    noAbsence.input.absences = [];
    const b = open(assess(noAbsence, commitment(plan, ids.commitmentA), CASE.now));
    expect(b.options.find((o): o is Reassign => o.kind === "reassign")!.decideByOnPlan).toBe("2027-01-15T09:00");
  });

  /** Wednesday: Ana kept working on the migration, as planned; the delivery did not move. */
  const wednesday = (at: string, migrationLeft: number): { plan: Plan; ids: ReturnType<typeof vigiaCase>["ids"] } => {
    const { plan, ids } = vigiaCase();
    const next = reportSlip(plan, ids);
    next.remaining![ids.migration] = { minutes: migrationLeft * H, asOf: at.slice(0, 10) };
    return { plan: next, ids };
  };

  it("VG-06 an option that works at its limit stops working after it", () => {
    const atLimit = wednesday("2027-01-13T11:00", 10);
    const a = open(assess(atLimit.plan, commitment(atLimit.plan, atLimit.ids.commitmentA), "2027-01-13T11:00"));
    expect(a.gapMinutes).toBe(6 * H);
    expect(a.options.filter((o) => o.kind === "reassign").map((o) => (o as Reassign).taskId)).toEqual([atLimit.ids.acceptance]);

    const late = wednesday("2027-01-13T14:00", 8);
    const b = open(assess(late.plan, commitment(late.plan, late.ids.commitmentA), "2027-01-13T14:00"));
    expect(b.gapMinutes).toBe(6 * H);
    expect(b.options.filter((o) => o.kind === "reassign")).toEqual([]);
  });

  it("VG-07 when no option keeps the date it says so, and still gives the first date that works", () => {
    const late = wednesday("2027-01-13T14:00", 8);
    const b = open(assess(late.plan, commitment(late.plan, late.ids.commitmentA), "2027-01-13T14:00"));
    expect(b.canKeepPromise).toBe(false);
    expect(b.options[b.options.length - 1]).toEqual({ kind: "accept_date", finish: "2027-01-18T16:00", keepsPromise: false });
    expect(b.options.every((o) => !o.keepsPromise)).toBe(true);
  });

  it("VG-15 when no single task can be handed over, a person with the same profile is added and takes the hours that are missing", () => {
    // Wednesday morning, nothing reported: the migration left Ana 2 h for the 10 h of the delivery.
    const { plan, ids } = vigiaCase();
    const now = "2027-01-13T09:00";
    const a = open(assess(plan, commitment(plan, ids.commitmentA), now));
    expect(a.gapMinutes).toBe(8 * H);
    expect(a.canKeepPromise).toBe(true);
    // Beto has Wednesday only: all of the acceptance tests (6 h) and 2 h of the payments.
    expect(a.options[0]).toMatchObject({ kind: "share", fromId: ids.ana, toId: ids.beto, minutes: 8 * H, keepsPromise: true, decideByOnPlan: now,
      parts: [{ taskId: ids.acceptance, minutes: 6 * H, all: true }, { taskId: ids.payments, minutes: 2 * H, all: false }] });
    const frozen = JSON.stringify(plan);
    const trial = applyOption(plan, ids.commitmentA, a.options[0]!);
    expect(JSON.stringify(plan)).toBe(frozen);
    expect(protectedIntact(plan, trial, now, ids.commitmentA)).toBe(true);
    expect(approveOption(plan, ids.commitmentA, a.options[0]!, now)).toBe(true);
    expect(open(assess(plan, commitment(plan, ids.commitmentA), now)).status).toBe("on_track");
    const on = (taskId: string) => plan.input.assignments.filter((x) => x.taskId === taskId).map((x) => x.resourceId).sort();
    expect(on(ids.acceptance)).toEqual([ids.beto]);
    expect(on(ids.payments)).toEqual([ids.ana, ids.beto].sort());
    const payments = plan.input.tasks.find((t) => t.id === ids.payments)!;
    expect(plan.input.assignments.filter((x) => x.taskId === ids.payments).reduce((n, x) => n + x.workMinutes, 0)).toBe(payments.workMinutes);
  });

  it("VG-16 a helper with less time than the gap does not keep the date, and is offered only because it ends sooner", () => {
    const late = wednesday("2027-01-13T14:00", 8);
    const b = open(assess(late.plan, commitment(late.plan, late.ids.commitmentA), "2027-01-13T14:00"));
    const share = b.options.find((o) => o.kind === "share")!;
    expect(share).toMatchObject({ kind: "share", toId: late.ids.beto, minutes: 4 * H, keepsPromise: false });
    expect(share.finish < b.firstViable!).toBe(true);
    expect(share.finish > b.promised).toBe(true);
  });

  it("VG-17 planning again puts the person's tasks in a row and moves the promised date and the end of the project with them", () => {
    const { plan, ids } = vigiaCase();
    const slipped = reportSlip(plan, ids);
    const frozen = JSON.stringify(slipped);
    const a = open(assess(slipped, commitment(slipped, ids.commitmentA), CASE.now));
    const again = a.options.find((o) => o.kind === "replan") as Extract<Option, { kind: "replan" }>;
    expect(again).toMatchObject({ resourceId: ids.ana, keepsPromise: false });
    // The migration is protected and goes first: the delivery's tasks wait for it, and its own date is not touched.
    expect(again.moves.map((m) => m.taskId).sort()).toEqual([ids.acceptance, ids.payments].sort());
    expect(again.moves.every((m) => m.from !== null && m.to > m.from)).toBe(true);
    expect(again.shifts).toEqual([{ commitmentId: ids.commitmentA, from: CASE.promisedA, to: again.finish }]);
    expect(again.finish > CASE.promisedA).toBe(true);
    const delivery = slipped.input.tasks.find((t) => t.id === ids.delivery)!;
    expect(again.projects).toEqual([expect.objectContaining({ projectId: delivery.projectId, to: again.finish })]);
    // It comes after the options that keep the date, and before giving the client a new one.
    expect(a.options.map((o) => o.kind).slice(-2)).toEqual(["replan", "accept_date"]);
    expect(JSON.stringify(slipped)).toBe(frozen);
    expect(protectedIntact(slipped, applyOption(slipped, ids.commitmentA, again), CASE.now, ids.commitmentA)).toBe(true);
    expect(approveOption(slipped, ids.commitmentA, again, CASE.now)).toBe(true);
    expect(commitment(slipped, ids.commitmentA).promised).toBe(again.finish);
    expect(commitment(slipped, ids.commitmentB).promised).toBe(CASE.promisedB);
    expect(assessAll(slipped, CASE.now).map((x) => x.status)).toEqual(["on_track", "on_track"]);
    // Nobody is asked for two things at once any more.
    expect(forecast(slipped, CASE.now).result.conflicts.filter((c) => c.code === "demand_overflow" && c.resourceId === ids.ana)).toEqual([]);
  });

  it("VG-18 planning again keeps the promised date when the work pushed back was promised to nobody", () => {
    const { plan, ids } = vigiaCase();
    const slipped = reportSlip(plan, ids);
    removeCommitment(slipped, ids.commitmentB);
    const a = open(assess(slipped, commitment(slipped, ids.commitmentA), CASE.now));
    expect(a.status).toBe("at_risk");
    const again = a.options.find((o) => o.kind === "replan") as Extract<Option, { kind: "replan" }>;
    expect(again).toMatchObject({ keepsPromise: true, shifts: [] });
    expect(again.moves.map((m) => m.taskId)).toContain(ids.migration);
    expect(again.finish <= CASE.promisedA).toBe(true);
    expect(approveOption(slipped, ids.commitmentA, again, CASE.now)).toBe(true);
    expect(commitment(slipped, ids.commitmentA).promised).toBe(CASE.promisedA);
    expect(open(assess(slipped, commitment(slipped, ids.commitmentA), CASE.now)).status).toBe("on_track");
  });

  it("VG-19 a free person with the profile of a task is suggested for it, with the date the project would end on", () => {
    const { plan, ids } = gainsCase();
    const frozen = JSON.stringify(plan);
    const found = gains(plan, GAINS_CASE.now).filter((x) => x.kind === "add");
    expect(JSON.stringify(plan)).toBe(frozen);
    const g = found.find((x) => x.taskId === ids.build)!;
    expect(g).toMatchObject({ resourceId: ids.beto });
    expect(g.to < g.from).toBe(true);
    // Tuesday 16:00 to Wednesday 11:00 is four hours of work, not nineteen.
    expect(workingMinutes(plan, "2027-01-12T16:00", "2027-01-13T11:00")).toBe(4 * H);
    // Carla has another profile: she is never suggested for a developer's task.
    expect(found.some((x) => x.resourceId === ids.carla)).toBe(false);
    // Nobody is suggested for a task they are already on, and no promised date is put at risk by a suggestion.
    expect(found.every((x) => !plan.input.assignments.some((a) => a.taskId === x.taskId && a.resourceId === x.resourceId))).toBe(true);
    const ends = (p: Plan) => { const r = forecast(p, GAINS_CASE.now); return p.input.tasks.filter((t) => t.projectId === g.projectId).map((t) => r.result.tasks[t.id]?.finish ?? "").sort().at(-1); };
    expect(ends(plan)).toBe(g.from);
    expect(applyGain(plan, g, GAINS_CASE.now)).toBe(true);
    expect(ends(plan)).toBe(g.to);
    expect(plan.input.assignments.filter((a) => a.taskId === ids.build).map((a) => a.resourceId).sort()).toEqual([ids.ana, ids.beto].sort());
    expect(assessAll(plan, GAINS_CASE.now).every((x) => x.status !== "at_risk")).toBe(true);
    // Applied once: the same suggestion no longer stands.
    expect(applyGain(plan, g, GAINS_CASE.now)).toBe(false);
  });

  it("VG-20 without profiles, or when the person is busy those days, nothing is suggested", () => {
    const { plan, ids } = vigiaCase();
    const bare = structuredClone(plan);
    for (const r of bare.input.resources) delete r.profile;
    expect(gains(bare, CASE.now)).toEqual([]);
    const away = structuredClone(plan);
    addAbsence(away, ids.beto, "2027-01-11", "2027-01-29");
    expect(gains(away, CASE.now).some((x) => x.kind === "add" && x.resourceId === ids.beto)).toBe(false);
  });

  it("VG-08 simulating an option never changes the plan, and applying it closes the gap", () => {
    const { plan, ids } = vigiaCase();
    const slipped = reportSlip(plan, ids);
    const frozen = JSON.stringify(slipped);
    const a = open(assess(slipped, commitment(slipped, ids.commitmentA), CASE.now));
    const applied = applyOption(slipped, ids.commitmentA, a.options[0]!);
    expect(JSON.stringify(slipped)).toBe(frozen);
    expect(applied).not.toBe(slipped);
    const after = open(assess(applied, commitment(applied, ids.commitmentA), CASE.now));
    expect(after.status).toBe("on_track");
    expect(after.gapMinutes).toBe(0);
    expect(after.people.map((p) => [p.resourceId, p.needMinutes])).toEqual(expect.arrayContaining([[ids.ana, 10 * H], [ids.beto, 6 * H]]));
  });

  it("VG-09 the protected commitment reads the same before and after the option, day by day", () => {
    const { plan, ids } = vigiaCase();
    const slipped = reportSlip(plan, ids);
    const a = open(assess(slipped, commitment(slipped, ids.commitmentA), CASE.now));
    expect(a.protectedIds).toEqual([ids.commitmentB]);
    for (const option of a.options) {
      const applied = applyOption(slipped, ids.commitmentA, option);
      expect(protectedIntact(slipped, applied, CASE.now, ids.commitmentA)).toBe(true);
      const before = forecast(slipped, CASE.now).result, after = forecast(applied, CASE.now).result;
      expect(after.tasks[ids.migration]).toEqual(before.tasks[ids.migration]);
      expect(commitment(applied, ids.commitmentB).promised).toBe(CASE.promisedB);
      expect(open(assess(applied, commitment(applied, ids.commitmentB), CASE.now)).status).toBe("on_track");
    }
    // And the check is a real one: moving the migration is noticed.
    const moved = structuredClone(slipped);
    moved.input.assignments.find((x) => x.taskId === ids.migration)!.resourceId = ids.beto;
    expect(protectedIntact(slipped, moved, CASE.now, ids.commitmentA)).toBe(false);
  });

  it("VG-10 hours logged after the last estimate ask for an update instead of inventing a risk", () => {
    const { plan, ids } = vigiaCase();
    const next = structuredClone(plan);
    expect(addTimeEntry(next, { date: "2027-01-12", taskId: ids.payments, resourceId: ids.ana, minutes: 3 * H })).toBeNull();
    expect(remainingOf(next, next.input.tasks.find((t) => t.id === ids.payments)!)).toBeNull();
    expect(assess(next, commitment(next, ids.commitmentA), "2027-01-12T14:00")).toEqual({ status: "needs_update", commitmentId: ids.commitmentA, taskIds: [ids.payments], missing: [{ taskId: ids.payments, kind: "estimate", resourceIds: [ids.ana], since: "2027-01-12" }] });
    // Logged hours alone never become "hours left".
    const noEstimate = structuredClone(plan);
    delete noEstimate.remaining;
    expect(assess(noEstimate, commitment(noEstimate, ids.commitmentA), CASE.now).status).toBe("needs_update");
  });

  it("VG-11 a date can be asked about without saving anything", () => {
    const { plan, ids } = vigiaCase();
    const slipped = reportSlip(plan, ids);
    const frozen = JSON.stringify(slipped);
    expect(open(canPromise(slipped, ids.delivery, "2027-01-15T16:00", CASE.now)).gapMinutes).toBe(6 * H);
    expect(canPromise(slipped, ids.delivery, "2027-01-18T16:00", CASE.now).status).toBe("on_track");
    expect(open(canPromise(slipped, ids.delivery, "2027-01-18T15:00", CASE.now)).gapMinutes).toBe(1 * H);
    expect(JSON.stringify(slipped)).toBe(frozen);
    expect(slipped.commitments).toHaveLength(2);
  });

  it("VG-12 the same data gives the same answer, and a finished commitment is done", () => {
    const { plan, ids } = vigiaCase();
    const slipped = reportSlip(plan, ids);
    expect(JSON.stringify(assessAll(slipped, CASE.now))).toBe(JSON.stringify(assessAll(structuredClone(slipped), CASE.now)));
    const done = structuredClone(slipped);
    done.remaining = { [ids.payments]: { minutes: 0, asOf: "2027-01-14" }, [ids.acceptance]: { minutes: 0, asOf: "2027-01-14" } };
    expect(assess(done, commitment(done, ids.commitmentA), "2027-01-14T17:00")).toEqual({ status: "done", commitmentId: ids.commitmentA });
  });

  it("VG-13 approving checks the plan again: an option worked out before someone else's change is not applied", () => {
    const { plan, ids } = vigiaCase();
    const slipped = reportSlip(plan, ids);
    const a = open(assess(slipped, commitment(slipped, ids.commitmentA), CASE.now));
    const option = a.options[0]!;
    // Meanwhile, in another tab, Beto's holiday now covers the whole week.
    const theirs = structuredClone(slipped);
    addAbsence(theirs, ids.beto, "2027-01-12", "2027-01-13");
    const frozen = JSON.stringify(theirs);
    expect(approveOption(theirs, ids.commitmentA, option, CASE.now)).toBe(false);
    expect(JSON.stringify(theirs)).toBe(frozen);
    // On the plan it was worked out for, it goes through and the gap closes.
    const mine = structuredClone(slipped);
    expect(approveOption(mine, ids.commitmentA, option, CASE.now)).toBe(true);
    expect(open(assess(mine, commitment(mine, ids.commitmentA), CASE.now)).gapMinutes).toBe(0);
    expect(mine.input.assignments.find((x) => x.taskId === ids.acceptance)!.resourceId).toBe(ids.beto);
  });

  it("VG-14 commitments and estimates are kept with the plan and go away with their task", () => {
    const { plan, ids } = vigiaCase();
    const next = structuredClone(plan);
    expect(endOfDay(next, "2027-01-15")).toBe("2027-01-15T16:00");   // short Friday
    expect(endOfDay(next, "2027-01-14")).toBe("2027-01-14T18:00");
    const id = addCommitment(next, ids.acceptance, endOfDay(next, "2027-01-14"), false)!;
    expect(next.commitments!.find((c) => c.id === id)).toMatchObject({ taskId: ids.acceptance, promised: "2027-01-14T18:00", protected: false });
    expect(addCommitment(next, "nope", "2027-01-14T18:00", false)).toBeNull();
    expect(setRemaining(next, ids.acceptance, 3 * H, "2027-01-12")).toBe(true);
    expect(setRemaining(next, ids.delivery, 60, "2027-01-12")).toBe(false);   // a section has no hours of its own
    removeTask(next, ids.acceptance);
    expect(next.commitments!.some((c) => c.id === id)).toBe(false);
    expect(next.remaining![ids.acceptance]).toBeUndefined();
  });
});
