/**
 * Hours before a task can start do not count for it. Regression for the stage A forecast: free time was counted from
 * now even when part of the work waits for a later start, so a person with hours to spare early in the week read as
 * having room for work that could only begin on Thursday afternoon. Fixed clock, invented data.
 */
import { describe, expect, it } from "vitest";
import { addAbsence, addDependency, addPerson, addProfile, addProject, emptyPlan, setProfile, setSchedule, setStart, startKind, type Plan, type Range } from "./model.ts";
import { fill } from "./sample.ts";
import { applyOption, assess, forecast, protectedIntact, type Assessment, type Option } from "./vigia.ts";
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
    // Before Wednesday 12:00 Ana has 11 h free that cannot go to «Ajustes»; after it the shift takes every hour up to
    // Thursday 18:00 (Wednesday 12:00–13:00 and 14:00–18:00, all of Thursday), where the engine lays it out.
    expect(a.status).toBe("at_risk");
    expect(a.gapMinutes).toBe(8 * H);
    // 8 h from Friday: 09:00–13:00 and 14:00–16:00, then Monday 09:00–11:00.
    expect(a.firstViable).toBe("2027-01-18T11:00");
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

  /**
   * Ana: «Ajustes» waits for Carla through a link with a delay, and «Cierre de mes» (another project) takes her Friday
   * morning. Beto, same profile, works his own hours and has «Mesa de ayuda» in that other project.
   */
  function handOver(type: "FS" | "SS", shift: Range, mesa: { hours: number; at: string }, ajustes = 7, promised = "2027-01-15T22:00") {
    const plan = emptyPlan("Regresión: traspaso con desfase", "2027-01-11");
    delete plan.queue;
    const ana = addPerson(plan, "Ana Rojas")!, beto = addPerson(plan, "Beto Díaz")!, carla = addPerson(plan, "Carla Soto")!;
    const dev = addProfile(plan, "Analista Programador")!, law = addProfile(plan, "Abogada")!;
    setProfile(plan, ana, dev); setProfile(plan, beto, dev); setProfile(plan, carla, law);
    expect(setSchedule(plan, beto, { days: { 1: [shift], 2: [shift], 3: [shift], 4: [shift], 5: [shift] } })).toBe(true);
    const p = plan.input.projects[0]!.id;
    fill(plan, p, [{ name: "Entrega" }, { name: "Ajustes", hours: ajustes, people: "Ana", child: true }]);
    if (type === "FS") fill(plan, p, [{ name: "Visto bueno legal", hours: 20, people: "Carla" }]);   // ends Thursday 13:00
    else { fill(plan, p, [{ name: "Visto bueno legal", hours: 8, people: "Carla" }]); setStart(plan, id(plan, "Visto bueno legal"), "2027-01-14T09:00"); }
    expect(addDependency(plan, id(plan, "Visto bueno legal"), id(plan, "Ajustes"))).toBeNull();
    const d = plan.input.dependencies[0]!;
    d.type = type;
    d.lagMinutes = type === "FS" ? 2 * H : 6 * H;   // either way Thursday 16:00 on the plan's hours
    const q = addProject(plan, "Operación", "2027-01-11")!;
    fill(plan, q, [{ name: "Cierre de mes", hours: 4, people: "Ana" }, { name: "Mesa de ayuda", hours: mesa.hours, people: "Beto" }]);
    setStart(plan, id(plan, "Cierre de mes"), "2027-01-15T09:00");
    setStart(plan, id(plan, "Mesa de ayuda"), mesa.at);
    plan.commitments = [{ id: "c1", name: "Entrega", taskId: id(plan, "Entrega"), promised, protected: false }];
    return { plan, ana, beto };
  }

  const shifts = {
    afternoon: { shift: { start: 14 * H, end: 22 * H }, mesa: { hours: 6, at: "2027-01-14T14:00" } },   // Mesa Thursday 14:00–20:00
    morning: { shift: { start: 6 * H, end: 15 * H }, mesa: { hours: 2, at: "2027-01-15T06:00" } },      // Mesa Friday 06:00–08:00
  };
  for (const type of ["FS", "SS"] as const) {
    for (const [name, s] of Object.entries(shifts)) {
      it(`VS-11 ${type} ${name}: handing «Ajustes» to Beto, the card shows the plan as handed over, his other project included`, () => {
        const { plan, ana, beto } = handOver(type, s.shift, s.mesa);
        const a = open(assess(plan, plan.commitments![0]!, NOW));
        expect(a.people).toEqual([{ resourceId: ana, needMinutes: 7 * H, freeMinutes: 4 * H, gapMinutes: 3 * H }]);
        const o = a.options.find((x): x is Extract<Option, { kind: "reassign" }> => x.kind === "reassign" && x.toId === beto)!;
        expect(o).toMatchObject({ taskId: id(plan, "Ajustes"), fromId: ana, keepsPromise: true });
        const trial = applyOption(plan, "c1", o);
        const before = forecast(plan, NOW), tf = forecast(trial, NOW);
        const aj = tf.result.tasks[id(plan, "Ajustes")]!;
        // Where the engine puts the start in the plan as handed over: never later than the card's limit to start.
        expect(aj.start! >= BLOCK).toBe(true);
        expect(aj.start! <= o.decideByOnPlan).toBe(true);
        // That plan, read again, keeps the date, ends where the card says, and nobody is short.
        const b = open(assess(trial, trial.commitments![0]!, NOW));
        expect(b.status).toBe("on_track");
        expect(b.people.every((x) => x.gapMinutes === 0)).toBe(true);
        expect(b.firstViable).toBe(o.finish);
        expect(aj.finish! <= o.finish && o.finish <= "2027-01-15T22:00").toBe(true);
        // Beto's other project stays where it was.
        const mesa = id(plan, "Mesa de ayuda");
        expect(tf.result.tasks[mesa]).toMatchObject({ start: before.result.tasks[mesa]!.start, finish: before.result.tasks[mesa]!.finish });
      });
    }
  }

  it("VS-12 a colleague whose other project takes exactly the hours after the start is not offered, wherever in the day they fall", () => {
    // «Mesa de ayuda» Thursday 14:00–18:00: those are the only hours after the start of «Ajustes», for Ana and for Beto.
    const { plan, beto } = handOver("FS", { start: 9 * H, end: 18 * H }, { hours: 4, at: BLOCK.replace("16:00", "14:00") }, 4, PROMISED);
    setStart(plan, id(plan, "Cierre de mes"), "2027-01-14T14:00");
    plan.input.dependencies = [];
    setStart(plan, id(plan, "Ajustes"), "2027-01-14T14:00");
    const a = open(assess(plan, plan.commitments![0]!, NOW));
    expect(a.gapMinutes).toBe(4 * H);
    expect(a.options.some((o) => (o.kind === "reassign" || o.kind === "share") && o.toId === beto)).toBe(false);
  });

  it("VS-13 when the engine measures the delay on the new person's hours, the card follows the plan as handed over", () => {
    // Without hours of its own for the project, the engine measures the delay on the first person of the task: Ana's
    // 14:00–16:00 gives Thursday 16:00; Beto's (15:00–23:00) gives 17:00. «Mesa de ayuda» takes his 22:00–23:00.
    const { plan, beto } = handOver("FS", { start: 15 * H, end: 23 * H }, { hours: 1, at: "2027-01-14T22:00" }, 6, "2027-01-14T23:00");
    for (const p of plan.input.projects) delete p.calendarId;
    expect(forecast(plan, NOW).result.tasks[id(plan, "Ajustes")]!.start).toBe(BLOCK);
    const a = open(assess(plan, plan.commitments![0]!, NOW));
    expect(a.gapMinutes).toBe(4 * H);
    // Counting from 16:00 Beto would have 6 h before 22:00; from 17:00, as the handed-over plan has it, only 5 h.
    const o = a.options.find((x) => x.kind === "reassign" && x.toId === beto);
    if (o) {
      const tf = forecast(applyOption(plan, "c1", o), NOW);
      expect(tf.result.tasks[id(plan, "Ajustes")]!.start).toBe("2027-01-14T17:00");
    }
    expect(o).toBeUndefined();
  });

  /**
   * Ana is off on Thursday, so «Ajustes» (6 h, not before Thursday 09:00) waits for Friday and the delivery of Thursday
   * 18:00 is 6 h short. In another project, «Pruebas de integración» (Beto, 8 h, not protected) starts with «Ajustes»
   * (a start-to-start link kept in the plan's data): as planned it sits on Friday, so Beto looks free all Thursday.
   * Handing «Ajustes» to Beto brings both to Thursday 09:00: his Thursday is no longer free. A protected inventory of
   * Beto's on Monday must read the same whatever is offered.
   */
  function dragged(): { plan: Plan; ana: string; beto: string } {
    const plan = emptyPlan("Regresión: el traspaso arrastra otro proyecto", "2027-01-11");
    delete plan.queue;
    const ana = addPerson(plan, "Ana Rojas")!, beto = addPerson(plan, "Beto Díaz")!;
    const dev = addProfile(plan, "Analista Programador")!;
    setProfile(plan, ana, dev); setProfile(plan, beto, dev);
    addAbsence(plan, ana, "2027-01-14", "2027-01-14");
    const p = plan.input.projects[0]!.id;
    fill(plan, p, [{ name: "Entrega del jueves" }, { name: "Ajustes", hours: 6, people: "Ana", child: true }]);
    setStart(plan, id(plan, "Ajustes"), "2027-01-14T09:00");
    const q = addProject(plan, "Integraciones", "2027-01-11")!;
    fill(plan, q, [{ name: "Pruebas de integración", hours: 8, people: "Beto" }, { name: "Inventario", hours: 4, people: "Beto" }]);
    setStart(plan, id(plan, "Inventario"), "2027-01-18T09:00");
    const tenantId = plan.input.dependencies[0]?.tenantId ?? plan.input.tasks[0]!.tenantId;
    plan.input.dependencies.push({ id: "dx", tenantId, predecessorId: id(plan, "Ajustes"), successorId: id(plan, "Pruebas de integración"), type: "SS", lagMinutes: 0 });
    plan.commitments = [
      { id: "c1", name: "Entrega del jueves", taskId: id(plan, "Entrega del jueves"), promised: PROMISED, protected: false },
      { id: "c2", name: "Inventario", taskId: id(plan, "Inventario"), promised: "2027-01-18T18:00", protected: true },
    ];
    return { plan, ana, beto };
  }

  it("VS-14 a hand-over that drags a task of another project onto Beto's free hours: «keeps the date» and the end are the plan as handed over, read again", () => {
    const { plan, ana, beto } = dragged();
    const before = forecast(plan, NOW);
    expect(before.result.tasks[id(plan, "Ajustes")]!.start).toBe("2027-01-15T09:00");
    expect(before.result.tasks[id(plan, "Pruebas de integración")]!.start).toBe("2027-01-15T09:00");
    const a = open(assess(plan, plan.commitments![0]!, NOW));
    expect(a.people).toEqual([{ resourceId: ana, needMinutes: 6 * H, freeMinutes: 0, gapMinutes: 6 * H }]);
    // Every way out that is offered, applied and read again whole, says the same: same date kept or not, same end.
    for (const o of a.options) {
      if (o.kind !== "reassign" && o.kind !== "share") continue;
      const trial = applyOption(plan, "c1", o);
      expect(protectedIntact(plan, trial, NOW, "c1")).toBe(true);
      const b = assess(trial, trial.commitments![0]!, NOW);
      expect(b.status === "on_track").toBe(o.keepsPromise);
      if (b.status === "on_track" || b.status === "at_risk") expect(b.firstViable).toBe(o.finish);
    }
    // And the hand-over in question: with «Pruebas» on his Thursday, Beto cannot also do «Ajustes» by 18:00.
    const hand = a.options.find((o) => o.kind === "reassign" && o.toId === beto);
    expect(hand?.keepsPromise ?? false).toBe(false);
    const trial = applyOption(plan, "c1", { kind: "reassign", taskId: id(plan, "Ajustes"), fromId: ana, toId: beto, minutes: 6 * H, started: false, decideBy: NOW, decideByOnPlan: NOW, window: null, finish: PROMISED, keepsPromise: true });
    const tf = forecast(trial, NOW);
    expect(tf.result.tasks[id(plan, "Pruebas de integración")]!.start).toBe("2027-01-14T09:00");
    const b = open(assess(trial, trial.commitments![0]!, NOW));
    expect(b.status).toBe("at_risk");
    expect(b.people).toEqual([{ resourceId: beto, needMinutes: 6 * H, freeMinutes: 0, gapMinutes: 6 * H }]);
  });
});
