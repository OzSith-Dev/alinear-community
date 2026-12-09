/**
 * Capacidad efectiva y distribución de trabajo en minutos enteros.
 *
 * Precedencia (ADR-002): calendario del recurso ∩ ventana del proyecto − ausencias, luego dedicación.
 */

import {
  type Calendar,
  type TimeInterval,
  calendarIntervalsOn,
  clipFrom,
  intersectIntervals,
  normalizeIntervals,
  subtractIntervals,
  totalMinutes,
} from "./calendar.ts";
import {
  type LocalDate,
  type LocalDateTime,
  type Minutes,
  addDays,
  compareLocal,
  makeLocalDateTime,
  splitLocalDateTime,
} from "./dates.ts";
import type { Absence, AssignmentMode, DayWork, IntradayPolicy } from "./types.ts";

export function validateMode(mode: AssignmentMode): string | null {
  if (mode.kind === "percent") {
    if (!Number.isFinite(mode.percent) || mode.percent <= 0 || mode.percent > 100) {
      return `porcentaje fuera de rango (0, 100]: ${mode.percent}`;
    }
    return null;
  }
  if (mode.kind === "hours_per_day") {
    if (!Number.isInteger(mode.minutesPerDay) || mode.minutesPerDay <= 0 || mode.minutesPerDay > 1440) {
      return `minutos por día inválidos: ${mode.minutesPerDay}`;
    }
    return null;
  }
  return "modalidad desconocida";
}

/** Capacidad planificable de una dedicación sobre intervalos efectivos. Entero, redondeo hacia abajo. */
export function modeCapacity(effective: TimeInterval[], mode: AssignmentMode): Minutes {
  const total = totalMinutes(effective);
  if (mode.kind === "percent") return Math.floor((total * mode.percent) / 100);
  return Math.min(total, mode.minutesPerDay);
}

/** Intervalos del recurso en la fecha, descontadas sus ausencias (sin ventana de proyecto). */
export function resourceIntervalsOn(resourceCalendar: Calendar, absences: Absence[], date: LocalDate): TimeInterval[] {
  let ivs = calendarIntervalsOn(resourceCalendar, date);
  for (const ab of absences) {
    if (compareLocal(date, ab.from) < 0 || compareLocal(date, ab.to) > 0) continue;
    if (!ab.intervals) return [];
    ivs = subtractIntervals(ivs, ab.intervals);
  }
  return ivs;
}

/** Intervalos efectivos: recurso ∩ proyecto − ausencias. */
export function effectiveIntervalsOn(
  resourceCalendar: Calendar,
  projectCalendar: Calendar | undefined,
  absences: Absence[],
  date: LocalDate,
): TimeInterval[] {
  let ivs = calendarIntervalsOn(resourceCalendar, date);
  if (projectCalendar) ivs = intersectIntervals(ivs, calendarIntervalsOn(projectCalendar, date));
  for (const ab of absences) {
    if (compareLocal(date, ab.from) < 0 || compareLocal(date, ab.to) > 0) continue;
    if (!ab.intervals) return [];
    ivs = subtractIntervals(ivs, ab.intervals);
  }
  return normalizeIntervals(ivs);
}

export interface DistributionResult {
  scheduled: boolean;
  start: LocalDateTime | null;
  finish: LocalDateTime | null;
  distribution: DayWork[];
  /** Fecha desde la que no se encontró capacidad (si no se programó). */
  noCapacityFrom: LocalDate | null;
}

/**
 * Instante dentro de `intervals` (del día `date`) al que se llega tras consumir `clockMinutes`
 * minutos de reloj contados solo sobre los intervalos.
 */
function instantAfterClockMinutes(date: LocalDate, intervals: TimeInterval[], clockMinutes: Minutes): LocalDateTime {
  let remaining = clockMinutes;
  for (const iv of intervals) {
    const len = iv.end - iv.start;
    if (remaining <= len) return makeLocalDateTime(date, iv.start + remaining);
    remaining -= len;
  }
  const last = intervals[intervals.length - 1];
  if (!last) throw new Error("sin intervalos para calcular el fin");
  return makeLocalDateTime(date, last.end);
}

/**
 * Distribuye `workMinutes` desde `startAt` día a día según capacidad y dedicación.
 * No excede la capacidad diaria; termina con resto cero; minutos enteros.
 */
export function distributeWork(args: {
  startAt: LocalDateTime;
  workMinutes: Minutes;
  mode: AssignmentMode;
  effectiveOn: (date: LocalDate) => TimeInterval[];
  intradayPolicy: IntradayPolicy;
  maxLookaheadDays: number;
}): DistributionResult {
  const { workMinutes, mode, effectiveOn, maxLookaheadDays } = args;
  if (!Number.isInteger(workMinutes) || workMinutes < 0) {
    throw new Error(`trabajo inválido: ${workMinutes} (se esperan minutos enteros no negativos)`);
  }
  const { date: startDate, minuteOfDay: startMinute } = splitLocalDateTime(args.startAt);

  const distribution: DayWork[] = [];
  let remaining = workMinutes;
  let start: LocalDateTime | null = null;
  let finish: LocalDateTime | null = null;
  let date = startDate;
  let first = true;
  let idleDays = 0;
  let idleFrom: LocalDate | null = null;

  if (workMinutes === 0) {
    // Hito o asignación vacía: ocurre en el primer instante laborable disponible.
    for (let i = 0; i <= maxLookaheadDays; i++) {
      const ivs = first ? clipFrom(effectiveOn(date), startMinute) : effectiveOn(date);
      const f = ivs[0];
      if (f) {
        const at = makeLocalDateTime(date, f.start);
        return { scheduled: true, start: at, finish: at, distribution: [], noCapacityFrom: null };
      }
      first = false;
      date = addDays(date, 1);
    }
    return { scheduled: false, start: null, finish: null, distribution: [], noCapacityFrom: startDate };
  }

  while (remaining > 0) {
    const ivs = first ? clipFrom(effectiveOn(date), startMinute) : effectiveOn(date);
    const capacity = modeCapacity(ivs, mode);
    if (capacity <= 0) {
      if (idleDays === 0) idleFrom = date;
      idleDays++;
      if (idleDays > maxLookaheadDays) {
        return { scheduled: false, start, finish: null, distribution, noCapacityFrom: idleFrom ?? date };
      }
      first = false;
      date = addDays(date, 1);
      continue;
    }
    idleDays = 0;
    const today = Math.min(remaining, capacity);
    const firstInterval = ivs[0];
    if (start === null && firstInterval) start = makeLocalDateTime(date, firstInterval.start);
    distribution.push({ date, minutes: today, capacityMinutes: capacity });
    remaining -= today;
    if (remaining === 0) {
      // Política uniforme: el trabajo del día ocupa una fracción proporcional del tiempo efectivo.
      const effectiveTotal = totalMinutes(ivs);
      const clock = today === capacity ? effectiveTotal : Math.ceil((today * effectiveTotal) / capacity);
      finish = instantAfterClockMinutes(date, ivs, clock);
    }
    first = false;
    date = addDays(date, 1);
  }

  return { scheduled: true, start, finish, distribution, noCapacityFrom: null };
}

/**
 * Avanza `lagMinutes` minutos laborables desde `from` sobre un calendario (desfase de dependencia).
 * Devuelve null si no hay capacidad dentro del horizonte.
 */
export function advanceWorkingMinutes(
  from: LocalDateTime,
  lagMinutes: Minutes,
  intervalsOn: (date: LocalDate) => TimeInterval[],
  maxLookaheadDays: number,
): LocalDateTime | null {
  if (lagMinutes <= 0) return from;
  const { date: d0, minuteOfDay } = splitLocalDateTime(from);
  let date = d0;
  let remaining = lagMinutes;
  let first = true;
  let idle = 0;
  while (true) {
    const ivs = first ? clipFrom(intervalsOn(date), minuteOfDay) : intervalsOn(date);
    const total = totalMinutes(ivs);
    if (total === 0) {
      idle++;
      if (idle > maxLookaheadDays) return null;
    } else {
      idle = 0;
      if (remaining <= total) return instantAfterClockMinutes(date, ivs, remaining);
      remaining -= total;
    }
    first = false;
    date = addDays(date, 1);
  }
}

/** Resta minutos corridos (de reloj, no laborables) a una fecha-hora local. Para desfases negativos. */
export function subtractElapsedMinutes(from: LocalDateTime, minutes: Minutes): LocalDateTime {
  const { date, minuteOfDay } = splitLocalDateTime(from);
  let total = minuteOfDay - minutes;
  let d = date;
  while (total < 0) {
    total += 1440;
    d = addDays(d, -1);
  }
  while (total >= 1440) {
    total -= 1440;
    d = addDays(d, 1);
  }
  return makeLocalDateTime(d, total);
}
