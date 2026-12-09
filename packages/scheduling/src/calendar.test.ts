import { describe, expect, it } from "vitest";
import { calendarIntervalsOn, intersectIntervals, normalizeIntervals, subtractIntervals, totalMinutes } from "./calendar.ts";
import { addDays, isoWeekday, localToUtcMs, makeLocalDateTime, splitLocalDateTime, utcMsToLocal } from "./dates.ts";
import { distributeWork, effectiveIntervalsOn } from "./capacity.ts";
import { calendarAc01, calendarStandard } from "./fixtures.ts";

describe("fechas locales", () => {
  it("día de la semana ISO y suma de días", () => {
    expect(isoWeekday("2026-10-12")).toBe(1);
    expect(isoWeekday("2026-10-18")).toBe(7);
    expect(addDays("2026-10-31", 1)).toBe("2026-11-01");
    expect(addDays("2026-03-01", -1)).toBe("2026-02-28");
    expect(addDays("2028-03-01", -1)).toBe("2028-02-29");
  });

  it("fecha-hora local: construir, separar y 24:00", () => {
    expect(makeLocalDateTime("2026-10-12", 11 * 60)).toBe("2026-10-12T11:00");
    expect(makeLocalDateTime("2026-10-12", 1440)).toBe("2026-10-13T00:00");
    expect(splitLocalDateTime("2026-10-12T15:30")).toEqual({ date: "2026-10-12", minuteOfDay: 930 });
    expect(() => splitLocalDateTime("2026-13-01T00:00")).toThrow();
  });

  it("conversión local ↔ UTC en Santiago, ida y vuelta", () => {
    const ms = localToUtcMs("2026-10-12T09:00", "America/Santiago");
    expect(new Date(ms).toISOString()).toBe("2026-10-12T12:00:00.000Z");
    expect(utcMsToLocal(ms, "America/Santiago")).toBe("2026-10-12T09:00");
    expect(() => localToUtcMs("2026-10-12T09:00", "Marte/Olympus")).toThrow(/Zona horaria/);
  });
});

describe("intervalos", () => {
  it("normaliza, interseca y resta", () => {
    expect(normalizeIntervals([{ start: 600, end: 720 }, { start: 540, end: 660 }])).toEqual([{ start: 540, end: 720 }]);
    expect(intersectIntervals([{ start: 540, end: 1020 }], [{ start: 600, end: 1080 }])).toEqual([{ start: 600, end: 1020 }]);
    expect(subtractIntervals([{ start: 540, end: 1020 }], [{ start: 780, end: 840 }])).toEqual([
      { start: 540, end: 780 },
      { start: 840, end: 1020 },
    ]);
    expect(totalMinutes([{ start: 540, end: 1020 }])).toBe(480);
  });

  it("excepciones del calendario prevalecen sobre el día de semana", () => {
    const cal = calendarAc01();
    cal.exceptions.push({ from: "2026-10-14", to: "2026-10-14", intervals: [] });
    cal.exceptions.push({ from: "2026-10-15", to: "2026-10-15", intervals: [{ start: 600, end: 780 }], name: "Media jornada" });
    expect(calendarIntervalsOn(cal, "2026-10-14")).toEqual([]);
    expect(calendarIntervalsOn(cal, "2026-10-15")).toEqual([{ start: 600, end: 780 }]);
    expect(calendarIntervalsOn(cal, "2026-10-16")).toEqual([{ start: 540, end: 900 }]);
  });

  it("la ventana del proyecto no crea capacidad fuera de la jornada del recurso", () => {
    const res = calendarAc01();
    const proj = calendarStandard("cal-proj");
    // Viernes: recurso 09–15, proyecto 09–17 → 09–15.
    expect(effectiveIntervalsOn(res, proj, [], "2026-10-16")).toEqual([{ start: 540, end: 900 }]);
    // Proyecto con jornada 08–12: intersección 09–12.
    proj.weekDays[5] = [{ start: 480, end: 720 }];
    expect(effectiveIntervalsOn(res, proj, [], "2026-10-16")).toEqual([{ start: 540, end: 720 }]);
  });
});

describe("distribución de trabajo", () => {
  it("minutos enteros, sin exceder capacidad, resto cero", () => {
    const cal = calendarAc01();
    const r = distributeWork({
      startAt: "2026-10-12T13:30",
      workMinutes: 500,
      mode: { kind: "hours_per_day", minutesPerDay: 180 },
      effectiveOn: (d) => effectiveIntervalsOn(cal, undefined, [], d),
      intradayPolicy: "uniform_from_start",
      maxLookaheadDays: 30,
    });
    expect(r.scheduled).toBe(true);
    expect(r.start).toBe("2026-10-12T13:30");
    // Lunes desde 13:30 quedan 210 min efectivos → 180; martes 180; miércoles 140 restantes.
    expect(r.distribution.map((d) => d.minutes)).toEqual([180, 180, 140]);
    expect(r.distribution.every((d) => Number.isInteger(d.minutes) && d.minutes <= d.capacityMinutes)).toBe(true);
    // Miércoles: 140 de 180 reservados sobre 480 efectivos → ceil(140*480/180)=374 min de reloj → 15:14.
    expect(r.finish).toBe("2026-10-14T15:14");
  });

  it("rechaza trabajo no entero", () => {
    expect(() =>
      distributeWork({ startAt: "2026-10-12T09:00", workMinutes: 1.5, mode: { kind: "percent", percent: 100 }, effectiveOn: () => [], intradayPolicy: "uniform_from_start", maxLookaheadDays: 1 }),
    ).toThrow(/enteros/);
  });
});
