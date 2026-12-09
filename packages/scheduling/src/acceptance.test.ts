import { describe, expect, it } from "vitest";
import { schedule } from "./schedule.ts";
import { effectiveIntervalsOn, modeCapacity } from "./capacity.ts";
import { zoneOffsetMinutes, localToUtcMs } from "./dates.ts";
import {
  MONDAY,
  TENANT,
  allocation,
  assign,
  calendarAc01,
  calendarStandard,
  emptyInput,
  fs,
  project,
  resource,
  scenarioAc02,
  scenarioAc06,
  summary,
  task,
} from "./fixtures.ts";
import type { Conflict } from "./types.ts";

const sumWeek = (dist: Array<{ date: string; minutes: number }>, from: string, to: string): number =>
  dist.filter((d) => d.date >= from && d.date <= to).reduce((s, d) => s + d.minutes, 0);

const only = <C extends Conflict["code"]>(conflicts: Conflict[], code: C) =>
  conflicts.filter((c): c is Extract<Conflict, { code: C }> => c.code === code);

describe("AC-01 capacidad diaria al 50 %", () => {
  it("dispone de 4 HH de lunes a jueves y 3 HH el viernes", () => {
    const cal = calendarAc01();
    const mode = { kind: "percent", percent: 50 } as const;
    const expected: Record<string, number> = {
      "2026-10-12": 240,
      "2026-10-13": 240,
      "2026-10-14": 240,
      "2026-10-15": 240,
      "2026-10-16": 180,
      "2026-10-17": 0,
      "2026-10-18": 0,
    };
    for (const [date, minutes] of Object.entries(expected)) {
      expect(modeCapacity(effectiveIntervalsOn(cal, undefined, [], date), mode), date).toBe(minutes);
    }
  });

  it("modalidad HH/día no multiplica por el porcentaje y no excede la jornada efectiva", () => {
    const cal = calendarAc01();
    const mode = { kind: "hours_per_day", minutesPerDay: 240 } as const;
    expect(modeCapacity(effectiveIntervalsOn(cal, undefined, [], "2026-10-12"), mode)).toBe(240);
    // Viernes de 6 h: una reserva de 7 h/día queda limitada a 6 h.
    expect(modeCapacity(effectiveIntervalsOn(cal, undefined, [], "2026-10-16"), { kind: "hours_per_day", minutesPerDay: 420 })).toBe(360);
  });
});

describe("AC-02 20 HH al 50 % desde lunes 09:00", () => {
  it("consume 19 HH la primera semana y termina el lunes siguiente a las 11:00", () => {
    const r = schedule(scenarioAc02());
    expect(r.ok).toBe(true);
    const a = r.assignments["a1"]!;
    expect(sumWeek(a.distribution, "2026-10-12", "2026-10-18")).toBe(19 * 60);
    expect(a.distribution.map((d) => [d.date, d.minutes])).toEqual([
      ["2026-10-12", 240],
      ["2026-10-13", 240],
      ["2026-10-14", 240],
      ["2026-10-15", 240],
      ["2026-10-16", 180],
      ["2026-10-19", 60],
    ]);
    expect(r.tasks["t1"]!.start).toBe("2026-10-12T09:00");
    expect(r.tasks["t1"]!.finish).toBe("2026-10-19T11:00");
    expect(r.conflicts).toEqual([]);
  });
});

describe("AC-03 miércoles feriado", () => {
  it("consume 15 HH la primera semana y termina el martes siguiente a las 11:00", () => {
    const input = scenarioAc02();
    input.calendars[0]!.exceptions.push({ from: "2026-10-14", to: "2026-10-14", intervals: [], name: "Feriado" });
    const r = schedule(input);
    const a = r.assignments["a1"]!;
    expect(sumWeek(a.distribution, "2026-10-12", "2026-10-18")).toBe(15 * 60);
    expect(sumWeek(a.distribution, "2026-10-19", "2026-10-20")).toBe(5 * 60);
    expect(r.tasks["t1"]!.finish).toBe("2026-10-20T11:00");
  });
});

describe("AC-04 reservas 50/50 y un tercer proyecto al 25 %", () => {
  it("dos reservas al 50 % no generan conflicto; una tercera al 25 % sí (de reserva)", () => {
    const input = emptyInput();
    input.calendars.push(calendarAc01());
    input.resources.push(resource("r1", "Ana", "cal-ac01"));
    input.projects.push(project("p1", "P1", `${MONDAY}T09:00`), project("p2", "P2", `${MONDAY}T09:00`), project("p3", "P3", `${MONDAY}T09:00`));
    input.allocations.push(allocation("al1", "p1", "r1", MONDAY, "2026-10-16", 50), allocation("al2", "p2", "r1", MONDAY, "2026-10-16", 50));
    expect(only(schedule(input).conflicts, "reservation_overflow")).toEqual([]);

    input.allocations.push(allocation("al3", "p3", "r1", MONDAY, "2026-10-16", 25));
    const conflicts = only(schedule(input).conflicts, "reservation_overflow");
    expect(conflicts.map((c) => c.date)).toEqual(["2026-10-12", "2026-10-13", "2026-10-14", "2026-10-15", "2026-10-16"]);
    expect(conflicts[0]).toMatchObject({ resourceId: "r1", capacityMinutes: 480, reservedMinutes: 600, excessMinutes: 120, projectIds: ["p1", "p2", "p3"] });
    // Viernes: 360 de capacidad, 180+180+90 = 450.
    expect(conflicts[4]).toMatchObject({ capacityMinutes: 360, reservedMinutes: 450, excessMinutes: 90 });
  });

  it("la demanda real concurrente se valida dentro de cada reserva, sin nivelar", () => {
    const input = emptyInput();
    input.calendars.push(calendarAc01());
    input.resources.push(resource("r1", "Ana", "cal-ac01"));
    input.projects.push(project("p1", "P1", `${MONDAY}T09:00`), project("p2", "P2", `${MONDAY}T09:00`));
    input.allocations.push(allocation("al1", "p1", "r1", MONDAY, "2026-10-30", 50), allocation("al2", "p2", "r1", MONDAY, "2026-10-30", 50));
    // Dos actividades concurrentes de P1, cada una al 50 %: juntas piden 8 HH/día sobre una reserva de 4 HH.
    input.tasks.push(task("t1", "p1", "A", 4), task("t2", "p1", "B", 4));
    input.assignments.push(assign("a1", "t1", "r1", 4, 50), assign("a2", "t2", "r1", 4, 50));
    const r = schedule(input);
    const projectConflicts = only(r.conflicts, "demand_overflow").filter((c) => c.scope === "project");
    expect(projectConflicts).toHaveLength(1);
    expect(projectConflicts[0]).toMatchObject({ resourceId: "r1", projectId: "p1", date: MONDAY, capacityMinutes: 240, demandMinutes: 480, excessMinutes: 240 });
    expect(projectConflicts[0]!.taskIds.sort()).toEqual(["t1", "t2"]);
    // El motor no aplazó ninguna de las dos: ambas siguen el mismo día (sin nivelación).
    expect(r.tasks["t1"]!.finish).toBe(`${MONDAY}T17:00`);
    expect(r.tasks["t2"]!.finish).toBe(`${MONDAY}T17:00`);
    // Sin reserva (demanda total 480 = jornada), no hay conflicto a nivel de recurso.
    expect(only(r.conflicts, "demand_overflow").filter((c) => c.scope === "resource")).toEqual([]);
  });
});

describe("AC-05 licencia parcial o completa", () => {
  it("una ausencia completa desplaza el fin, informa impacto y alternativas, y no reasigna", () => {
    const input = scenarioAc02();
    input.resources.push(resource("r2", "Bruno (AP)", "cal-ac01", { profile: "analista_programador" }));
    input.absences.push({ id: "ab1", tenantId: TENANT, resourceId: "r1", from: "2026-10-14", to: "2026-10-15" });
    const r = schedule(input);
    expect(r.tasks["t1"]!.finish).toBe("2026-10-21T11:00");
    expect(r.assignments["a1"]!.resourceId).toBe("r1");
    const impacts = only(r.conflicts, "absence_impact");
    expect(impacts.map((c) => c.date)).toEqual(["2026-10-14", "2026-10-15"]);
    expect(impacts[0]).toMatchObject({ resourceId: "r1", taskId: "t1", lostMinutes: 480, alternativeResourceIds: ["r2"] });
  });

  it("una ausencia parcial reduce la capacidad del día", () => {
    const input = scenarioAc02();
    // Miércoles ausente de 09:00 a 13:00: quedan 4 h efectivas, 2 HH al 50 %.
    input.absences.push({ id: "ab1", tenantId: TENANT, resourceId: "r1", from: "2026-10-14", to: "2026-10-14", intervals: [{ start: 9 * 60, end: 13 * 60 }] });
    const r = schedule(input);
    const wed = r.assignments["a1"]!.distribution.find((d) => d.date === "2026-10-14");
    expect(wed).toMatchObject({ minutes: 120, capacityMinutes: 120 });
    expect(only(r.conflicts, "absence_impact")[0]).toMatchObject({ date: "2026-10-14", lostMinutes: 240 });
  });
});

describe("AC-06 programación ∥ web → QA → certificación → entrega", () => {
  it("QA espera a ambas; la entrega es un hito de 0 HH tras la certificación", () => {
    const r = schedule(scenarioAc06());
    expect(r.ok).toBe(true);
    expect(r.tasks["prog"]!.finish).toBe("2026-10-13T17:00");
    expect(r.tasks["web"]!.finish).toBe("2026-10-13T17:00");
    expect(r.tasks["qa"]!.start).toBe("2026-10-14T09:00");
    expect(r.tasks["qa"]!.finish).toBe("2026-10-14T17:00");
    expect(r.tasks["cert"]!.start).toBe("2026-10-15T09:00");
    expect(r.tasks["cert"]!.finish).toBe("2026-10-15T17:00");
    expect(r.tasks["entrega"]).toMatchObject({ kind: "milestone", start: "2026-10-15T17:00", finish: "2026-10-15T17:00", workMinutes: 0 });
  });

  it("un desfase positivo se mide en tiempo laborable", () => {
    const input = scenarioAc06();
    input.dependencies.find((d) => d.id === "d3")!.lagMinutes = 8 * 60; // 1 día laborable
    const r = schedule(input);
    expect(r.tasks["cert"]!.start).toBe("2026-10-16T09:00");
  });
});

describe("AC-07 resumen y HH internas/externas", () => {
  it("el resumen acumula 48 HH sin duplicar y distingue 8 HH externas", () => {
    const r = schedule(scenarioAc06());
    expect(r.tasks["s0"]).toMatchObject({
      workMinutes: 48 * 60,
      workByResourceKind: { internal: 40 * 60, external: 8 * 60 },
      start: "2026-10-12T09:00",
      finish: "2026-10-15T17:00",
    });
  });

  it("una asignación directa sobre el resumen se ignora con advertencia", () => {
    const input = emptyInput();
    input.calendars.push(calendarStandard());
    input.resources.push(resource("r1", "Ana", "cal-std"));
    input.projects.push(project("p1", "P", `${MONDAY}T09:00`));
    input.tasks.push(summary("s", "p1", "Fase"), task("t1", "p1", "A", 8, { parentId: "s" }), task("t2", "p1", "B", 8, { parentId: "s" }));
    input.assignments.push(assign("a1", "t1", "r1", 8), assign("a2", "t2", "r1", 8), assign("a3", "s", "r1", 100));
    const r = schedule(input);
    expect(r.tasks["s"]!.workMinutes).toBe(16 * 60);
    expect(r.warnings.some((w) => w.code === "summary_assignment_ignored")).toBe(true);
  });
});

describe("AC-15 tratamiento explícito de casos límite", () => {
  it("horario de verano: instantes UTC cambian, los minutos de trabajo no", () => {
    // Chile 2026: domingo 6 de septiembre pasa de UTC-4 a UTC-3.
    expect(zoneOffsetMinutes(Date.UTC(2026, 8, 4, 12), "America/Santiago")).toBe(-240);
    expect(zoneOffsetMinutes(Date.UTC(2026, 8, 7, 12), "America/Santiago")).toBe(-180);
    const input = scenarioAc02();
    input.projects[0]!.startAt = "2026-09-04T09:00"; // viernes
    input.assignments[0]!.workMinutes = 8 * 60;
    input.tasks[0]!.workMinutes = 8 * 60;
    const r = schedule(input);
    const t = r.tasks["t1"]!;
    expect(t.start).toBe("2026-09-04T09:00");
    expect(t.startUtc).toBe("2026-09-04T13:00:00.000Z");
    // Viernes 3 HH, lunes 4 HH, martes 1 HH → martes 11:00 (UTC-3 → 14:00Z)
    expect(t.finish).toBe("2026-09-08T11:00");
    expect(t.finishUtc).toBe("2026-09-08T14:00:00.000Z");
    expect(r.assignments["a1"]!.distribution.reduce((s, d) => s + d.minutes, 0)).toBe(480);
    expect(localToUtcMs("2026-09-07T09:00", "America/Santiago") - localToUtcMs("2026-09-04T09:00", "America/Santiago")).toBe(
      (3 * 24 - 1) * 3_600_000,
    );
  });

  it("ciclo de dependencias: error con la ruta, sin resultado parcial", () => {
    const input = emptyInput();
    input.calendars.push(calendarStandard());
    input.resources.push(resource("r1", "Ana", "cal-std"));
    input.projects.push(project("p1", "P", `${MONDAY}T09:00`));
    input.tasks.push(task("a", "p1", "A", 1), task("b", "p1", "B", 1), task("c", "p1", "C", 1));
    input.dependencies.push(fs("d1", "a", "b"), fs("d2", "b", "c"), fs("d3", "c", "a"));
    const r = schedule(input);
    expect(r.ok).toBe(false);
    expect(r.errors[0]).toMatchObject({ code: "dependency_cycle" });
    expect(r.errors[0]!.path).toEqual(["a", "b", "c", "a"]);
    expect(Object.keys(r.tasks)).toEqual([]);
  });

  it("recurso sin disponibilidad: conflicto explícito, sin reasignar", () => {
    const input = scenarioAc02();
    input.calendars.push({ id: "cal-vacio", tenantId: TENANT, name: "Sin jornada", timeZone: "America/Santiago", weekDays: {}, exceptions: [] });
    input.resources[0]!.calendarId = "cal-vacio";
    input.options = { maxLookaheadDays: 30 };
    const r = schedule(input);
    expect(r.ok).toBe(true);
    expect(r.tasks["t1"]!.scheduled).toBe(false);
    expect(only(r.conflicts, "no_availability")[0]).toMatchObject({ resourceId: "r1", taskId: "t1", fromDate: MONDAY, lookaheadDays: 30 });
    expect(r.assignments["a1"]!.resourceId).toBe("r1");
  });

});

/**
 * Tipos de dependencia (fase 2), sobre AC-06 con calendario 09–17 L–V: programación y web lun–mar, QA mié 09–17.
 * Se cambia el tipo de QA → certificación (8 HH del cliente) y se comparan las fechas esperadas a mano.
 */
describe("dependencias SS, FF y SF con desfases", () => {
  const withD3 = (type: "SS" | "FF" | "SF", lagMinutes = 0) => {
    const input = scenarioAc06();
    Object.assign(input.dependencies.find((d) => d.id === "d3")!, { type, lagMinutes });
    return schedule(input);
  };

  it("SS: la certificación empieza junto con QA (mié 09:00)", () => {
    const r = withD3("SS");
    expect(r.warnings.some((w) => w.code === "unsupported_dependency_type")).toBe(false);
    expect(r.tasks["qa"]).toMatchObject({ start: "2026-10-14T09:00", finish: "2026-10-14T17:00" });
    expect(r.tasks["cert"]).toMatchObject({ scheduled: true, start: "2026-10-14T09:00", finish: "2026-10-14T17:00" });
    expect(r.tasks["entrega"]).toMatchObject({ start: "2026-10-14T17:00" });
  });

  it("SS con desfase de 4 HH laborables: empieza mié 13:00 y termina jue 13:00", () => {
    const r = withD3("SS", 240);
    expect(r.tasks["cert"]).toMatchObject({ start: "2026-10-14T13:00", finish: "2026-10-15T13:00" });
  });

  it("FF: la certificación termina cuando termina QA (mié 17:00), empezando lo más temprano posible para eso", () => {
    const r = withD3("FF");
    expect(r.tasks["cert"]).toMatchObject({ start: "2026-10-14T09:00", finish: "2026-10-14T17:00" });
  });

  it("FF con desfase de 1 día laborable: termina jue 17:00", () => {
    const r = withD3("FF", 480);
    expect(r.tasks["cert"]).toMatchObject({ start: "2026-10-15T09:00", finish: "2026-10-15T17:00" });
  });

  it("SF: la certificación termina al iniciar QA (mar 17:00 ≡ mié 09:00 en tiempo laborable)", () => {
    const r = withD3("SF");
    expect(r.tasks["cert"]).toMatchObject({ start: "2026-10-13T09:00", finish: "2026-10-13T17:00" });
  });

  it("desfase negativo en FS (adelanto de 2 HH corridas): QA→certificación empieza mié 15:00", () => {
    const input = scenarioAc06();
    input.dependencies.find((d) => d.id === "d3")!.lagMinutes = -120;
    const r = schedule(input);
    expect(r.tasks["cert"]!.start).toBe("2026-10-14T15:00");
    expect(r.warnings.some((w) => w.code === "negative_lag_elapsed")).toBe(true);
  });

  it("un hito con FF queda en la fecha de fin exigida", () => {
    const input = scenarioAc06();
    Object.assign(input.dependencies.find((d) => d.id === "d4")!, { type: "FF", lagMinutes: 0 });
    const r = schedule(input);
    expect(r.tasks["entrega"]).toMatchObject({ start: r.tasks["cert"]!.finish, finish: r.tasks["cert"]!.finish });
  });
});

describe("Aislamiento entre empresas", () => {
  it("una entidad de otra empresa invalida el cálculo", () => {
    const input = scenarioAc02();
    input.resources.push({ ...resource("rx", "Intruso", "cal-ac01"), tenantId: "empresa-b" });
    const r = schedule(input);
    expect(r.ok).toBe(false);
    expect(r.errors[0]).toMatchObject({ code: "tenant_mismatch", entityIds: ["rx"] });
  });
});
