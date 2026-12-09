/**
 * Calendarios laborales: intervalos [start, end) en minutos del día, por día de semana,
 * con excepciones por rango de fechas (feriados, jornadas distintas).
 */

import { type LocalDate, type Minutes, type Weekday, compareLocal, isoWeekday } from "./dates.ts";

export interface TimeInterval {
  /** Minuto del día de inicio, inclusive. 0..1439 */
  start: Minutes;
  /** Minuto del día de fin, exclusivo. 1..1440 */
  end: Minutes;
}

export interface CalendarException {
  from: LocalDate;
  to: LocalDate;
  /** Vacío = día no laborable. */
  intervals: TimeInterval[];
  name?: string;
}

export interface Calendar {
  id: string;
  tenantId: string;
  name: string;
  /** Zona IANA, p. ej. 'America/Santiago'. */
  timeZone: string;
  /** Días ausentes = no laborables. */
  weekDays: Partial<Record<Weekday, TimeInterval[]>>;
  exceptions: CalendarException[];
}

export function validateIntervals(intervals: TimeInterval[], what = "intervalo"): void {
  for (const iv of intervals) {
    if (!Number.isInteger(iv.start) || !Number.isInteger(iv.end)) {
      throw new Error(`${what}: los minutos deben ser enteros (${iv.start}-${iv.end})`);
    }
    if (iv.start < 0 || iv.end > 1440 || iv.start >= iv.end) {
      throw new Error(`${what}: rango inválido ${iv.start}-${iv.end}`);
    }
  }
}

/** Ordena, fusiona solapes y elimina intervalos vacíos. */
export function normalizeIntervals(intervals: TimeInterval[]): TimeInterval[] {
  const sorted = intervals
    .filter((iv) => iv.end > iv.start)
    .map((iv) => ({ start: iv.start, end: iv.end }))
    .sort((a, b) => a.start - b.start);
  const out: TimeInterval[] = [];
  for (const iv of sorted) {
    const last = out[out.length - 1];
    if (last && iv.start <= last.end) {
      last.end = Math.max(last.end, iv.end);
    } else {
      out.push(iv);
    }
  }
  return out;
}

export function totalMinutes(intervals: TimeInterval[]): Minutes {
  let t = 0;
  for (const iv of intervals) t += iv.end - iv.start;
  return t;
}

export function intersectIntervals(a: TimeInterval[], b: TimeInterval[]): TimeInterval[] {
  const out: TimeInterval[] = [];
  for (const x of normalizeIntervals(a)) {
    for (const y of normalizeIntervals(b)) {
      const s = Math.max(x.start, y.start);
      const e = Math.min(x.end, y.end);
      if (e > s) out.push({ start: s, end: e });
    }
  }
  return normalizeIntervals(out);
}

export function subtractIntervals(a: TimeInterval[], b: TimeInterval[]): TimeInterval[] {
  let current = normalizeIntervals(a);
  for (const y of normalizeIntervals(b)) {
    const next: TimeInterval[] = [];
    for (const x of current) {
      if (y.end <= x.start || y.start >= x.end) {
        next.push(x);
        continue;
      }
      if (y.start > x.start) next.push({ start: x.start, end: y.start });
      if (y.end < x.end) next.push({ start: y.end, end: x.end });
    }
    current = next;
  }
  return current;
}

/** Conserva solo la parte de los intervalos desde `minuteOfDay` en adelante. */
export function clipFrom(intervals: TimeInterval[], minuteOfDay: Minutes): TimeInterval[] {
  return intersectIntervals(intervals, [{ start: minuteOfDay, end: 1440 }]);
}

export function validateCalendar(cal: Calendar): void {
  for (const [wd, ivs] of Object.entries(cal.weekDays)) {
    if (ivs) validateIntervals(ivs, `calendario '${cal.id}' día ${wd}`);
  }
  for (const ex of cal.exceptions) {
    if (compareLocal(ex.from, ex.to) > 0) {
      throw new Error(`calendario '${cal.id}': excepción con rango invertido ${ex.from} > ${ex.to}`);
    }
    validateIntervals(ex.intervals, `calendario '${cal.id}' excepción ${ex.from}`);
  }
}

/** Intervalos laborables del calendario en una fecha. La última excepción aplicable prevalece. */
export function calendarIntervalsOn(cal: Calendar, date: LocalDate): TimeInterval[] {
  let found: TimeInterval[] | undefined;
  for (const ex of cal.exceptions) {
    if (compareLocal(date, ex.from) >= 0 && compareLocal(date, ex.to) <= 0) found = ex.intervals;
  }
  if (found) return normalizeIntervals(found);
  return normalizeIntervals(cal.weekDays[isoWeekday(date)] ?? []);
}

/** Calendario estándar de referencia: lunes a viernes 09:00–17:00 sin pausa. Solo para pruebas y valores por defecto. */
export function standardCalendar(id: string, tenantId: string, timeZone = "America/Santiago"): Calendar {
  const day: TimeInterval[] = [{ start: 9 * 60, end: 17 * 60 }];
  return {
    id,
    tenantId,
    name: "Estándar 09:00–17:00",
    timeZone,
    weekDays: { 1: day, 2: day, 3: day, 4: day, 5: day },
    exceptions: [],
  };
}
