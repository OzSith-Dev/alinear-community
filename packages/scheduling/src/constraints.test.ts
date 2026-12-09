import { describe, expect, it } from "vitest";
import { schedule } from "./schedule.ts";
import { scenarioAc02, scenarioAc06 } from "./fixtures.ts";

describe("restricción «comenzar no antes del» (SNET)", () => {
  it("retrasa el inicio de una tarea sin predecesoras", () => {
    const input = scenarioAc02();
    input.tasks[0]!.startNoEarlierThan = "2026-10-14T13:00";
    const r = schedule(input);
    expect(r.tasks["t1"]!.start).toBe("2026-10-14T13:00");
    // Miércoles desde las 13:00 quedan 4 h efectivas → 2 HH al 50 %; el resto continúa jueves, viernes y lunes.
    expect(r.assignments["a1"]!.distribution[0]).toMatchObject({ date: "2026-10-14", minutes: 120 });
  });

  it("es un límite inferior: si la predecesora termina después, manda la dependencia", () => {
    const input = scenarioAc06();
    input.tasks.find((t) => t.id === "qa")!.startNoEarlierThan = "2026-10-12T09:00";
    expect(schedule(input).tasks["qa"]!.start).toBe("2026-10-14T09:00");
    input.tasks.find((t) => t.id === "qa")!.startNoEarlierThan = "2026-10-16T09:00";
    const r = schedule(input);
    expect(r.tasks["qa"]!.start).toBe("2026-10-16T09:00");
    expect(r.tasks["entrega"]!.start).toBe("2026-10-19T17:00");
  });
});

describe("inicio real (ActualStart)", () => {
  it("lo ocurrido manda: la actividad comienza en su inicio real aunque su predecesora termine después; sus sucesoras siguen dependiendo de ella", () => {
    const input = scenarioAc06();
    const before = schedule(input);
    const qa = input.tasks.find((t) => t.id === "qa")!;
    expect(before.tasks["qa"]!.start! > "2026-10-12T09:00").toBe(true); // por la predecesora
    qa.actualStart = "2026-10-12T09:00";
    qa.startNoEarlierThan = "2026-10-20T09:00"; // tampoco la mueve
    const r = schedule(input);
    expect(r.tasks["qa"]!.start).toBe("2026-10-12T09:00");
    expect(r.tasks["entrega"]!.start! >= r.tasks["qa"]!.finish!).toBe(true);
  });
});

describe("fin real (ActualFinish)", () => {
  it("con inicio y fin reales la actividad queda exactamente en ese período aunque el recurso tenga menos jornada; sus HH se reparten en él", () => {
    const input = scenarioAc06();
    const qa = input.tasks.find((t) => t.id === "qa")!;
    qa.actualStart = "2026-10-12T09:00";
    qa.actualFinish = "2026-10-12T17:00";
    const r = schedule(input);
    expect(r.tasks["qa"]).toMatchObject({ start: "2026-10-12T09:00", finish: "2026-10-12T17:00", scheduled: true });
    const asg = Object.values(r.assignments).filter((a) => a.taskId === "qa");
    expect(asg.length).toBeGreaterThan(0);
    for (const a of asg) {
      expect(a.distribution.reduce((s, d) => s + d.minutes, 0)).toBe(a.workMinutes);
      expect(a.distribution.every((d) => d.date === "2026-10-12")).toBe(true);
    }
    // Sus sucesoras dependen del fin real.
    expect(r.tasks["entrega"]!.start! >= "2026-10-12T17:00").toBe(true);
  });
});
