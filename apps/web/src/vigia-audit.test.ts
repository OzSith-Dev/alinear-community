/**
 * The findings of the PMO audit of 10 Dec 2026 (V1 to V4), each as a test that failed before the fix. Fixed clock,
 * invented data. "Frozen" means: the plan exactly as recorded, with only the clock moved.
 */
import { describe, expect, it } from "vitest";
import { addAbsence, addShift, markStart, setProgress, setSchedule, setStart, startKind, type Plan } from "./model.ts";
import { applyGain, gainHolds, gains, keptStarts } from "./vigia-gains.ts";
import { approve, applyOption, assess, changedMaterially, decisionBlocks, protectedIntact, sameOption, WINDOW_BLOCKS, type Assessment, type Option } from "./vigia.ts";
import { alertsFor } from "./vigia-alerts.ts";
import { CASE, reportSlip, vigiaCase } from "./vigia-case.ts";
import { GAINS_CASE, gainsCase } from "./vigia-gains-case.ts";

type Open = Extract<Assessment, { status: "on_track" | "at_risk" }>;
type Timed = Extract<Option, { kind: "reassign" | "share" }>;
const open = (a: Assessment): Open => { if (a.status !== "on_track" && a.status !== "at_risk") throw new Error(`unexpected ${a.status}`); return a; };
const commitment = (plan: Plan, id: string) => plan.commitments!.find((c) => c.id === id)!;
const timed = (a: Open): Timed[] => a.options.filter((o): o is Timed => (o.kind === "reassign" || o.kind === "share") && o.keepsPromise);
/** True when the very same option (same work, people and hours) is offered and keeps the date at `at`, nothing else changed. */
const holdsAt = (plan: Plan, id: string, o: Timed, at: string): boolean => {
  const same = sameOption(assess(plan, commitment(plan, id), at, false), o);
  return !!same && (same.kind === "reassign" || same.kind === "share") && same.keepsPromise && same.minutes === o.minutes;
};

describe("V1 the limit announced for an option is one that was checked", () => {
  it("VA-V1a the audit's case: at 09:00 the hand-over works, at 09:01 it is gone, and the card no longer says Wednesday 11:00 as a fact", () => {
    const { plan, ids } = vigiaCase();
    const slipped = reportSlip(plan, ids);
    const a = open(assess(slipped, commitment(slipped, ids.commitmentA), CASE.now));
    const o = timed(a).find((x) => x.kind === "reassign" && x.taskId === ids.acceptance)!;
    // What was reproduced: only the clock moved, and the very same option stopped keeping the date.
    expect(holdsAt(slipped, ids.commitmentA, o, "2027-01-12T09:00")).toBe(true);
    expect(holdsAt(slipped, ids.commitmentA, o, "2027-01-12T09:01")).toBe(false);
    // What is announced now: checked at 09:00, gone at the next block, and why.
    expect(o.decideBy).toBe("2027-01-12T09:00");
    expect(o.window).toEqual({ stepMinutes: 60, verifiedUntil: "2027-01-12T09:00", failsAt: "2027-01-12T10:00", closedBy: "no_progress", atLeast: false, blocks: 2 });
    // Wednesday 11:00 is still worked out, as an estimate that depends on the work going on and being recorded.
    expect(o.decideByOnPlan).toBe("2027-01-13T11:00");
  });

  it("VA-V1b every limit announced holds at its last block and fails at the next, at any clock of the case", () => {
    const { plan, ids } = vigiaCase();
    const slipped = reportSlip(plan, ids);
    let seen = 0;
    for (const now of ["2027-01-12T09:00", "2027-01-12T09:01", "2027-01-12T10:00", "2027-01-12T11:30", "2027-01-12T14:00", "2027-01-12T15:00"]) {
      for (const o of timed(open(assess(slipped, commitment(slipped, ids.commitmentA), now)))) {
        const w = o.window!;
        seen++;
        expect(o.decideBy).toBe(w.verifiedUntil);
        expect(holdsAt(slipped, ids.commitmentA, o, w.verifiedUntil)).toBe(true);
        if (w.failsAt) { expect(holdsAt(slipped, ids.commitmentA, o, w.failsAt)).toBe(false); expect(w.closedBy).not.toBeNull(); }
        else expect(w.atLeast || w.verifiedUntil <= CASE.promisedA).toBe(true);
      }
    }
    expect(seen).toBeGreaterThan(5);
  });

  /** Ana is off all Tuesday: her free hours before Friday do not shrink while Tuesday goes by. */
  const quietTuesday = (): { plan: Plan; ids: ReturnType<typeof vigiaCase>["ids"] } => {
    const { plan, ids } = vigiaCase();
    const next = reportSlip(plan, ids);
    addAbsence(next, ids.ana, "2027-01-12", "2027-01-12");
    return { plan: next, ids };
  };

  it("VA-V1c when the clock alone does not eat the hours, the window stays open for hours and closes where it was checked to", () => {
    const { plan, ids } = quietTuesday();
    const a = open(assess(plan, commitment(plan, ids.commitmentA), CASE.now));
    const o = timed(a)[0]!;
    const w = o.window!;
    expect(w.verifiedUntil > CASE.now).toBe(true);
    expect(w.blocks).toBeGreaterThan(3);
    // One block before the limit, at the limit, and one block after.
    const before = decisionBlocks(plan, CASE.now, w.verifiedUntil).blocks.at(-2)!;
    expect(holdsAt(plan, ids.commitmentA, o, before)).toBe(true);
    expect(holdsAt(plan, ids.commitmentA, o, w.verifiedUntil)).toBe(true);
    expect(w.failsAt).not.toBeNull();
    expect(holdsAt(plan, ids.commitmentA, o, w.failsAt!)).toBe(false);
  });

  it("VA-V1d the blocks checked are working hours of somebody: no nights, no weekend, no public holiday, and a night shift counts", () => {
    const { plan, ids } = vigiaCase();
    const day = decisionBlocks(plan, "2027-01-15T14:30", "2027-01-18T11:00").blocks;
    expect(day).toEqual(["2027-01-15T15:00", "2027-01-18T09:00", "2027-01-18T10:00", "2027-01-18T11:00"]);   // Friday ends at 16:00; Saturday and Sunday are skipped
    // 1 January is a public holiday in Chile: nobody on the plan's week works it.
    expect(decisionBlocks(plan, "2026-12-31T17:00", "2027-01-04T09:00").blocks).toEqual(["2027-01-04T09:00"]);
    const night = addShift(plan, "Night", [{ start: 20 * 60, end: 22 * 60 }])!;
    expect(setSchedule(plan, ids.beto, { days: { 1: night, 2: night, 3: night } })).toBe(true);
    expect(decisionBlocks(plan, "2027-01-12T17:30", "2027-01-13T09:00").blocks).toEqual(["2027-01-12T20:00", "2027-01-12T21:00", "2027-01-13T09:00"]);
    // The budget is stated: past it the answer is "at least until", never an invented hour.
    const far = decisionBlocks(plan, "2027-01-12T09:00", "2027-03-01T09:00");
    expect(far.blocks).toHaveLength(WINDOW_BLOCKS);
    expect(far.complete).toBe(false);
  });

  it("VA-V1e approving looks again: an option that changed in substance is not applied without a new look", () => {
    const { plan, ids } = vigiaCase();
    const slipped = reportSlip(plan, ids);
    const seen = timed(open(assess(slipped, commitment(slipped, ids.commitmentA), CASE.now))).find((x) => x.kind === "reassign" && x.taskId === ids.payments)!;
    // The plan changes under the lead (another tab, a teammate): the payments now need 9 h, not 10.
    const moved = structuredClone(slipped);
    moved.remaining![ids.payments] = { minutes: 9 * 60, asOf: "2027-01-12" };
    const frozen = JSON.stringify(moved);
    expect(approve(moved, ids.commitmentA, seen, CASE.now)).toBe("changed");
    expect(JSON.stringify(moved)).toBe(frozen);
    // After its limit the option is gone, and nothing is applied either.
    const late = structuredClone(slipped);
    expect(approve(late, ids.commitmentA, seen, "2027-01-13T09:00")).toBe("gone");
    expect(JSON.stringify(late)).toBe(JSON.stringify(slipped));
    // Seen and approved on the same plan at the same clock: applied, and the protected migration reads the same.
    const ok = structuredClone(slipped);
    expect(approve(ok, ids.commitmentA, seen, CASE.now)).toBe("applied");
    expect(protectedIntact(slipped, ok, CASE.now, ids.commitmentA)).toBe(true);
    expect(changedMaterially(seen, { ...seen, finish: "2027-01-15T11:30" })).toBe(false);
    expect(changedMaterially(seen, { ...seen, finish: "2027-01-15T13:00" })).toBe(true);
  });

  it("VA-V1f the notice carries the limit that was checked and names the estimate as an estimate", () => {
    const { plan, ids } = vigiaCase();
    const [a] = alertsFor(reportSlip(plan, ids), CASE.now);
    expect(a!.detail).toMatchObject({ decideBy: "2027-01-12T09:00", failsAt: "2027-01-12T10:00", decideEstimate: "2027-01-13T11:00" });
  });
});

describe("V2 a start that is a must is never brought forward", () => {
  const reorderOf = (plan: Plan) => gains(plan, GAINS_CASE.now).find((g) => g.kind === "reorder");

  it("VA-V2a a start typed in the grid is a must: the reorder that was offered and applied before is no longer offered", () => {
    const { plan, ids } = gainsCase();
    delete plan.startKinds;
    // The same way the grid writes it.
    expect(setStart(plan, ids.build, GAINS_CASE.buildWaitsFor)).toBe(true);
    expect(startKind(plan, ids.build)).toBe("must");
    expect(reorderOf(plan)).toBeUndefined();
    // Adding a person does not move the start either: the build still begins on Wednesday.
    const add = gains(plan, GAINS_CASE.now).find((g) => g.kind === "add");
    if (add) { const trial = structuredClone(plan); expect(applyGain(trial, add, GAINS_CASE.now)).toBe(true); expect(trial.input.tasks.find((t) => t.id === ids.build)!.startNoEarlierThan).toBe(GAINS_CASE.buildWaitsFor); }
  });

  it("VA-V2b a kept start nobody classified is left alone until somebody says what it is", () => {
    const { plan, ids } = gainsCase();
    delete plan.startKinds;
    expect(startKind(plan, ids.build)).toBe("unknown");
    expect(reorderOf(plan)).toBeUndefined();
    expect(keptStarts(plan, GAINS_CASE.now)).toEqual([{ taskId: ids.build, projectId: ids.a, start: GAINS_CASE.buildWaitsFor, kind: "unknown" }]);
  });

  it("VA-V2c a wait declared flexible is the only one a reorder lifts, and the 8 working hours it gains are the same as before", () => {
    const { plan, ids } = gainsCase();
    delete plan.startKinds;
    expect(markStart(plan, ids.build, "flexible")).toBe(true);
    const g = reorderOf(plan)!;
    expect(g).toMatchObject({ kind: "reorder", from: "2027-01-15T16:00", to: "2027-01-14T16:00", gainedMinutes: 8 * 60, addedMinutes: 0 });
    expect(applyGain(plan, g, GAINS_CASE.now)).toBe(true);
    expect(startKind(plan, ids.build)).toBe("flexible");
    // Typing the same start again does not turn a declared wait into a must behind the lead's back.
    setStart(plan, ids.build, "2027-01-12T09:00");
    expect(startKind(plan, ids.build)).toBe("flexible");
    // Taking the date off forgets what it was.
    setStart(plan, ids.build, null);
    expect(plan.startKinds).toBeUndefined();
  });
});

describe("V3 one delivery, one forecast", () => {
  it("VA-V3a a delivery that does not fit gets its ways out, not a gain measured against an end that was never going to happen", () => {
    const { plan, ids } = vigiaCase();
    const slipped = reportSlip(plan, ids);
    const a = open(assess(slipped, commitment(slipped, ids.commitmentA), CASE.now));
    // Three different dates, each named for what it is.
    expect(a.promised).toBe("2027-01-15T16:00");        // promised
    expect(a.linkedFinish).toBe("2027-01-13T11:00");    // by the links alone, with Ana asked for two things at once
    expect(a.firstViable).toBe("2027-01-18T16:00");     // what fits without changing anything
    const portal = slipped.input.projects[0]!.id;
    expect(gains(slipped, CASE.now).filter((g) => g.projectId === portal)).toEqual([]);
    expect(gainHolds(slipped, CASE.now).find((h) => h.projectId === portal)).toMatchObject({ reason: "at_risk", commitmentIds: [ids.commitmentA] });
  });

  it("VA-V3b with somebody asked for more than their day, the end by the links is not a base to gain from", () => {
    const { plan, ids } = vigiaCase();   // before the slip: the delivery fits, but only because Vigía counts Ana's free hours
    const portal = plan.input.projects[0]!.id;
    expect(gains(plan, CASE.now).filter((g) => g.projectId === portal)).toEqual([]);
    expect(gainHolds(plan, CASE.now).find((h) => h.projectId === portal)).toMatchObject({ reason: "overloaded", resourceIds: [ids.ana] });
    // A project nobody is overloaded in still gets its suggestions.
    expect(gains(gainsCase().plan, GAINS_CASE.now).map((g) => g.kind).sort()).toEqual(["add", "reorder"]);
    expect(gainHolds(gainsCase().plan, GAINS_CASE.now)).toEqual([]);
  });
});

describe("V4 no green, and no suggestion, on data that is not there", () => {
  it("VA-V4a work with hours left and nobody on it is not 'on time'", () => {
    const { plan, ids } = vigiaCase();
    const orphan = structuredClone(plan);
    orphan.input.assignments = orphan.input.assignments.filter((x) => x.taskId !== ids.acceptance);
    const a = assess(orphan, commitment(orphan, ids.commitmentA), CASE.now);
    expect(a).toMatchObject({ status: "needs_update", taskIds: [ids.acceptance], missing: [{ taskId: ids.acceptance, kind: "owner", resourceIds: [], since: null }] });
    expect(alertsFor(orphan, CASE.now).map((x) => x.status)).toEqual(["needs_update"]);
    // With the owner back, the answer is back.
    expect(assess(plan, commitment(plan, ids.commitmentA), CASE.now).status).toBe("on_track");
  });

  it("VA-V4b a task begun with no estimate of what is left gets no suggestion built on a guess, and says who to ask", () => {
    const { plan, ids } = gainsCase();
    setProgress(plan, ids.build, 20);
    expect(assess(plan, commitment(plan, ids.commitmentA), GAINS_CASE.now)).toMatchObject({ status: "needs_update", missing: [{ taskId: ids.build, kind: "estimate", resourceIds: [ids.ana], since: null }] });
    expect(gains(plan, GAINS_CASE.now).filter((g) => g.projectId === ids.a)).toEqual([]);
    expect(gainHolds(plan, GAINS_CASE.now).find((h) => h.projectId === ids.a)).toMatchObject({ reason: "needs_update", commitmentIds: [ids.commitmentA], missing: [{ taskId: ids.build, kind: "estimate" }] });
    // The other project, whose data is complete, is not held back by it.
    expect(gainHolds(plan, GAINS_CASE.now).some((h) => h.projectId === ids.b)).toBe(false);
  });

  it("VA-V4c simulating an option on incomplete data is refused the same way: applying never runs on a guess", () => {
    const { plan, ids } = vigiaCase();
    const slipped = reportSlip(plan, ids);
    const o = timed(open(assess(slipped, commitment(slipped, ids.commitmentA), CASE.now)))[0]!;
    const frozen = JSON.stringify(slipped);
    expect(JSON.stringify(applyOption(slipped, ids.commitmentA, o))).not.toBe(frozen);   // on a copy
    expect(JSON.stringify(slipped)).toBe(frozen);
    const orphan = structuredClone(slipped);
    orphan.input.assignments = orphan.input.assignments.filter((x) => x.taskId !== ids.payments);
    expect(approve(orphan, ids.commitmentA, o, CASE.now)).toBe("gone");
  });
});
