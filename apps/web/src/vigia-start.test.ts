/**
 * Hours before a task can start do not count for it. Regression for the stage A forecast: free time was counted from
 * now even when part of the work waits for a later start, so a person with hours to spare early in the week read as
 * having room for work that could only begin on Thursday afternoon. Fixed clock, invented data.
 */
import { describe, expect, it } from "vitest";
import { addDependency, addPerson, addProfile, addProject, emptyPlan, setProfile, setStart, startKind, type Plan } from "./model.ts";
import { fill } from "./sample.ts";
import { applyOption, assess, forecast, protectedIntact, type Assessment } from "./vigia.ts";
import { gainHolds, gains } from "./vigia-gains.ts";
import { CASE, reportSlip, vigiaCase } from "./vigia-case.ts";

const H = 60;
const NOW = "2027-01-12T09:00";        // Tuesday, start of the day
const PROMISED = "2027-01-14T18:00";   // Thursday, end of the day
const BLOCK = "2027-01-14T16:00";      // Thursday: only 16:00 to 18:00 is left after it

type Open = Extract<Assessment, { status: "on_track" | "at_risk" }>;
const open = (a: Assessment): Open => { if (a.status !== "on_track" && a.status !== "at_risk") throw new Error(`unexpected ${a.status}`); return a; };
const id = (plan: Plan, name: string): string => plan.input.tasks.find((t) => t.name === name)!.id;

/** Ana: «Revisión», 1 h she can do any time, and «Ajustes», 7 h that cannot start before `block`. Both due Thursday 18:00. */
function caseOf(how: "must" | "link", block = BLOCK): { plan: Plan; ana: string } {
  const plan = emptyPlan("Regresión: horas antes del inicio", "2027-01-11");
  delete plan.queue;
  const ana = addPerson(plan, "Ana Rojas")!;
  const carla = addPerson(plan, "Carla Soto")!;
  const dev = addProfile(plan, "Analista Programador")!, legal = addProfile(plan, "Abogada")!;
  setProfile(plan, ana, dev);
  setProfile(plan, carla, legal);
  const p = plan.input.projects[0]!.id;
  fill(plan, p, [
    { name: "Entrega del jueves" },
    { name: "Revisión", hours: 1, people: "Ana", child: true },
    { name: "Ajustes", hours: 7, people: "Ana", child: true },
  ]);
  if (how === "must") {
    setStart(plan, id(plan, "Ajustes"), block);
    expect(startKind(plan, id(plan, "Ajustes"))).toBe("must");
  } else {
    // The block comes from a link: Carla's sign-off, outside the delivery, ends at `block`.
    const hours = block === BLOCK ? 22 : 16;   // Tue 8 h + Wed 8 h (+ Thu 09:00–16:00 less lunch, 6 h)
    fill(plan, p, [{ name: "Visto bueno legal", hours, people: "Carla" }]);
    expect(addDependency(plan, id(plan, "Visto bueno legal"), id(plan, "Ajustes"))).toBeNull();
  }
  plan.commitments = [{ id: "c1", name: "Entrega del jueves", taskId: id(plan, "Entrega del jueves"), promised: PROMISED, protected: false }];
  return { plan, ana };
}

describe("hours before the work can start do not count for it", () => {
  for (const how of ["link", "must"] as const) {
    it(`VS-01 ${how}: 1 h free to do early, 7 h only from Thursday 16:00, 2 h left after it: the gap is 5 h`, () => {
      const { plan, ana } = caseOf(how);
      const a = open(assess(plan, plan.commitments![0]!, NOW));
      expect(a.status).toBe("at_risk");
      // 8 h to do; 1 h can go early, and only 2 h are left after the block: 3 h usable, 5 h short.
      expect(a.people).toEqual([{ resourceId: ana, needMinutes: 8 * H, freeMinutes: 3 * H, gapMinutes: 5 * H }]);
      expect(a.gapMinutes).toBe(5 * H);
      // 7 h from Thursday 16:00: 2 h on Thursday, then Friday 09:00–13:00 and 14:00–15:00.
      expect(a.firstViable).toBe("2027-01-15T15:00");
    });

    it(`VS-02 ${how}: plenty of free hours before the block do not hide the gap`, () => {
      const { plan } = caseOf(how);
      const a = open(assess(plan, plan.commitments![0]!, NOW));
      // Tuesday, Wednesday and Thursday morning are free: far more than 8 h. They still cannot go to «Ajustes».
      expect(a.freeMinutes).toBeLessThan(a.needMinutes);
    });

    it(`VS-03 ${how}: with the block on Thursday 09:00 the 8 h after it are enough and nothing is invented`, () => {
      const { plan, ana } = caseOf(how, "2027-01-14T09:00");
      const a = open(assess(plan, plan.commitments![0]!, NOW));
      expect(a.status).toBe("on_track");
      expect(a.gapMinutes).toBe(0);
      expect(a.people[0]).toMatchObject({ resourceId: ana, needMinutes: 8 * H, gapMinutes: 0 });
    });
  }

  for (const how of ["link", "must"] as const) {
    it(`VS-04 ${how}: a free colleague cannot take the work before it can start either, so no way out keeps the date`, () => {
      const { plan, ana } = caseOf(how);
      const beto = addPerson(plan, "Beto Díaz")!;
      setProfile(plan, beto, plan.input.resources.find((r) => r.id === ana)!.profile!);
      const a = open(assess(plan, plan.commitments![0]!, NOW));
      // After Thursday 16:00 Ana and Beto have 2 h each: 4 h for 7 h of «Ajustes».
      expect(a.gapMinutes).toBe(5 * H);
      expect(a.canKeepPromise).toBe(false);
      for (const o of a.options) if (o.kind === "reassign" || o.kind === "share") expect(o.finish > PROMISED).toBe(true);
    });
  }

  it("VS-05 the known rescue is unchanged: 6 h short, hand the acceptance tests to Beto, the data migration intact", () => {
    const { plan, ids } = vigiaCase();
    const slipped = reportSlip(plan, ids);
    const c = slipped.commitments!.find((x) => x.id === ids.commitmentA)!;
    const a = open(assess(slipped, c, CASE.now));
    expect(a.status).toBe("at_risk");
    expect(a.gapMinutes).toBe(6 * H);
    const hand = a.options[0]!;
    expect(hand).toMatchObject({ kind: "reassign", taskId: ids.acceptance, fromId: ids.ana, toId: ids.beto, keepsPromise: true });
    expect(a.protectedIds).toEqual([ids.commitmentB]);
    const trial = applyOption(slipped, ids.commitmentA, hand);
    expect(protectedIntact(slipped, trial, CASE.now, ids.commitmentA)).toBe(true);
    expect(forecast(trial, CASE.now).result.tasks[ids.migration]!.finish).toBe(forecast(slipped, CASE.now).result.tasks[ids.migration]!.finish);
  });

  it("VS-06 where the links alone say on time: a support shift elsewhere takes the hours after the start, and the card must not read on track", () => {
    const plan = emptyPlan("Regresión: turno de soporte", "2027-01-11");
    delete plan.queue;
    addPerson(plan, "Ana Rojas");
    const p = plan.input.projects[0]!.id;
    fill(plan, p, [{ name: "Ajustes", hours: 8, people: "Ana" }]);
    const q = addProject(plan, "Soporte", "2027-01-11")!;
    fill(plan, q, [{ name: "Turno de soporte", hours: 13, people: "Ana" }]);
    setStart(plan, id(plan, "Ajustes"), "2027-01-13T12:00");
    setStart(plan, id(plan, "Turno de soporte"), "2027-01-13T12:00");
    plan.commitments = [{ id: "c1", name: "Ajustes", taskId: id(plan, "Ajustes"), promised: PROMISED, protected: false }];
    const a = open(assess(plan, plan.commitments[0]!, NOW));
    // The engine never levels: it ends «Ajustes» on Thursday 12:00, on top of the shift.
    expect(a.linkedFinish! <= PROMISED).toBe(true);
    // Before Wednesday 12:00 Ana has 11 h free that cannot go to «Ajustes»; after it, the shift leaves her 3 h.
    expect(a.status).toBe("at_risk");
    expect(a.gapMinutes).toBe(5 * H);
    expect(a.firstViable).toBe("2027-01-15T15:00");
  });

  /** Ana's 1 h + 7 h again; «Ajustes» waits for Carla's «Visto bueno legal» through a link with a delay. */
  function lagged(type: "FS" | "SS", hours: number, lagMinutes: number, carlaStart?: string): { plan: Plan; ana: string } {
    const { plan, ana } = caseOf("must");
    setStart(plan, id(plan, "Ajustes"), null);
    fill(plan, plan.input.projects[0]!.id, [{ name: "Visto bueno legal", hours, people: "Carla" }]);
    if (carlaStart) setStart(plan, id(plan, "Visto bueno legal"), carlaStart);
    expect(addDependency(plan, id(plan, "Visto bueno legal"), id(plan, "Ajustes"))).toBeNull();
    const d = plan.input.dependencies.find((x) => x.successorId === id(plan, "Ajustes"))!;
    d.type = type;
    d.lagMinutes = lagMinutes;
    return { plan, ana };
  }

  it("VS-07 finish to start with a delay: Carla ends Thursday 14:00, 2 working hours later is 16:00, the gap is 5 h, not 3 h", () => {
    // 20 h from Tuesday 09:00: the last hour ends at 13:00, the same working moment as 14:00 after lunch.
    const { plan, ana } = lagged("FS", 20, 2 * H);
    const fc = forecast(plan, NOW);
    expect(fc.result.tasks[id(plan, "Visto bueno legal")]!.finish).toBe("2027-01-14T13:00");
    expect(fc.result.tasks[id(plan, "Ajustes")]!.start).toBe(BLOCK);   // the engine's own rule for the delay
    const a = open(assess(plan, plan.commitments![0]!, NOW));
    expect(a.people).toEqual([{ resourceId: ana, needMinutes: 8 * H, freeMinutes: 3 * H, gapMinutes: 5 * H }]);
    expect(a.firstViable).toBe("2027-01-15T15:00");
  });

  it("VS-08 start to start with a delay: Carla starts Thursday 09:00, 6 working hours later is 16:00, the gap is 5 h", () => {
    const { plan, ana } = lagged("SS", 8, 6 * H, "2027-01-14T09:00");
    expect(forecast(plan, NOW).result.tasks[id(plan, "Ajustes")]!.start).toBe(BLOCK);
    const a = open(assess(plan, plan.commitments![0]!, NOW));
    expect(a.people).toEqual([{ resourceId: ana, needMinutes: 8 * H, freeMinutes: 3 * H, gapMinutes: 5 * H }]);
  });

  it("VS-09 another task takes Friday morning: no date earlier than the calendar allows is put forward", () => {
    const { plan } = lagged("FS", 20, 2 * H);
    const q = addProject(plan, "Soporte", "2027-01-11")!;
    fill(plan, q, [{ name: "Guardia del viernes", hours: 3, people: "Ana" }]);
    setStart(plan, id(plan, "Guardia del viernes"), "2027-01-15T09:00");
    const a = open(assess(plan, plan.commitments![0]!, NOW));
    expect(a.gapMinutes).toBe(5 * H);
    // The engine, which never levels, still ends «Ajustes» on Friday 15:00, on top of the shift.
    expect(a.linkedFinish).toBe("2027-01-15T15:00");
    // 7 h from Thursday 16:00: 2 h on Thursday, Friday 12:00–13:00 and 14:00–16:00 after the shift, then Monday 09:00–11:00.
    expect(a.firstViable).toBe("2027-01-18T11:00");
    // Nothing that leaves the rest of the plan as it is promises earlier than that.
    for (const o of a.options) if (o.kind !== "replan") expect(o.finish >= "2027-01-18T11:00").toBe(true);
    // Planning Ana again can end it on Friday 15:00 only by pushing the shift back, and it says so.
    const again = a.options.find((o) => o.kind === "replan");
    expect(again).toMatchObject({ finish: "2027-01-15T15:00", keepsPromise: false, moves: [{ taskId: id(plan, "Guardia del viernes"), from: "2027-01-15T09:00", to: "2027-01-15T15:00" }] });
  });

  it("VS-10 a flexible start is kept by the forecast; only a simulation that moves it frees the hours before it", () => {
    const { plan, ana } = caseOf("must");
    const ajustes = id(plan, "Ajustes");
    setStart(plan, ajustes, BLOCK, "flexible");
    const before = structuredClone(plan);
    expect(forecast(plan, NOW).result.tasks[ajustes]!.start).toBe(BLOCK);
    const a = open(assess(plan, plan.commitments![0]!, NOW));
    expect(a.people).toEqual([{ resourceId: ana, needMinutes: 8 * H, freeMinutes: 3 * H, gapMinutes: 5 * H }]);
    expect(plan).toEqual(before);                                    // assessing never lifts it
    // Vigía does not lift it on its own either: with the delivery at risk it suggests no gains for the project.
    expect(gainHolds(plan, NOW).map((h) => h.reason)).toEqual(["at_risk"]);
    expect(gains(plan, NOW)).toEqual([]);
    // An explicit simulation, on a copy, that brings the flexible start forward to Tuesday: then the hours count.
    const trial = structuredClone(plan);
    setStart(trial, ajustes, NOW, "flexible");
    expect(startKind(trial, ajustes)).toBe("flexible");
    const b = open(assess(trial, trial.commitments![0]!, NOW));
    expect(b.status).toBe("on_track");
    expect(b.gapMinutes).toBe(0);
  });
});
