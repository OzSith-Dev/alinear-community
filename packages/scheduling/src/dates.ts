/**
 * Fechas locales y zonas horarias.
 *
 * - `LocalDate` es 'YYYY-MM-DD' sin zona. Un feriado es una fecha local.
 * - `LocalDateTime` es 'YYYY-MM-DDTHH:MM' en la zona del proyecto.
 * - Los instantes absolutos solo aparecen al convertir con `localToUtcMs`.
 * Sin dependencias externas: usa `Intl` del runtime para reglas de zona (horario de verano).
 */

export type LocalDate = string;
export type LocalDateTime = string;
export type Minutes = number;
export type Weekday = 1 | 2 | 3 | 4 | 5 | 6 | 7; // ISO: 1 = lunes, 7 = domingo

const DAY_MS = 86_400_000;
const LOCAL_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const LOCAL_DATETIME_RE = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/;

export function pad2(n: number): string {
  return n < 10 ? `0${n}` : String(n);
}

export function isLocalDate(s: string): boolean {
  const m = LOCAL_DATE_RE.exec(s);
  if (!m) return false;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  const ms = Date.UTC(y, mo - 1, d);
  const dt = new Date(ms);
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === mo - 1 && dt.getUTCDate() === d;
}

export function assertLocalDate(s: string, what = "fecha"): LocalDate {
  if (!isLocalDate(s)) throw new Error(`${what} inválida: '${s}' (se espera YYYY-MM-DD)`);
  return s;
}

/** Días desde 1970-01-01 (calendario proléptico, sin zona). */
export function toEpochDay(d: LocalDate): number {
  const m = LOCAL_DATE_RE.exec(d);
  if (!m) throw new Error(`Fecha local inválida: '${d}'`);
  return Math.floor(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) / DAY_MS);
}

export function fromEpochDay(n: number): LocalDate {
  const dt = new Date(n * DAY_MS);
  return `${dt.getUTCFullYear()}-${pad2(dt.getUTCMonth() + 1)}-${pad2(dt.getUTCDate())}`;
}

export function addDays(d: LocalDate, n: number): LocalDate {
  return fromEpochDay(toEpochDay(d) + n);
}

/** Comparación lexicográfica válida para ISO 'YYYY-MM-DD' y 'YYYY-MM-DDTHH:MM'. */
export function compareLocal(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

export function maxLocal(a: string, b: string): string {
  return compareLocal(a, b) >= 0 ? a : b;
}

export function isoWeekday(d: LocalDate): Weekday {
  const js = new Date(toEpochDay(d) * DAY_MS).getUTCDay(); // 0 = domingo
  return (js === 0 ? 7 : js) as Weekday;
}

export function makeLocalDateTime(date: LocalDate, minuteOfDay: Minutes): LocalDateTime {
  if (!Number.isInteger(minuteOfDay) || minuteOfDay < 0 || minuteOfDay > 1440) {
    throw new Error(`Minuto del día inválido: ${minuteOfDay}`);
  }
  if (minuteOfDay === 1440) {
    // 24:00 se representa como 00:00 del día siguiente.
    return `${addDays(date, 1)}T00:00`;
  }
  return `${date}T${pad2(Math.floor(minuteOfDay / 60))}:${pad2(minuteOfDay % 60)}`;
}

export function splitLocalDateTime(dt: LocalDateTime): { date: LocalDate; minuteOfDay: Minutes } {
  const m = LOCAL_DATETIME_RE.exec(dt);
  if (!m) throw new Error(`Fecha-hora local inválida: '${dt}' (se espera YYYY-MM-DDTHH:MM)`);
  const date = `${m[1]}-${m[2]}-${m[3]}`;
  assertLocalDate(date, "fecha-hora");
  const h = Number(m[4]);
  const mi = Number(m[5]);
  if (h > 23 || mi > 59) throw new Error(`Hora inválida en '${dt}'`);
  return { date, minuteOfDay: h * 60 + mi };
}

// ---------------------------------------------------------------------------
// Zonas horarias mediante Intl (reglas de horario de verano del runtime).

const formatterCache = new Map<string, Intl.DateTimeFormat>();

function formatterFor(timeZone: string): Intl.DateTimeFormat {
  let f = formatterCache.get(timeZone);
  if (!f) {
    try {
      f = new Intl.DateTimeFormat("en-US", {
        timeZone,
        hourCycle: "h23",
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
      });
    } catch {
      throw new Error(`Zona horaria desconocida: '${timeZone}'`);
    }
    formatterCache.set(timeZone, f);
  }
  return f;
}

/** Desfase de la zona respecto de UTC, en minutos, para un instante dado. */
export function zoneOffsetMinutes(utcMs: number, timeZone: string): number {
  const parts = formatterFor(timeZone).formatToParts(new Date(utcMs));
  const get = (type: string): number => Number(parts.find((p) => p.type === type)?.value ?? "0");
  const asUtc = Date.UTC(get("year"), get("month") - 1, get("day"), get("hour") % 24, get("minute"), get("second"));
  return Math.round((asUtc - utcMs) / 60_000);
}

/**
 * Convierte una fecha-hora local de la zona a milisegundos UTC.
 * En un salto de horario de verano (hora inexistente) se usa el desfase posterior al salto.
 * En una hora repetida se elige la primera ocurrencia.
 */
export function localToUtcMs(dt: LocalDateTime, timeZone: string): number {
  const { date, minuteOfDay } = splitLocalDateTime(dt);
  const guess = toEpochDay(date) * DAY_MS + minuteOfDay * 60_000;
  const off1 = zoneOffsetMinutes(guess, timeZone);
  let utc = guess - off1 * 60_000;
  const off2 = zoneOffsetMinutes(utc, timeZone);
  if (off2 !== off1) {
    const candidate = guess - off2 * 60_000;
    // Preferir la primera ocurrencia (el instante menor) cuando ambas son válidas.
    const off3 = zoneOffsetMinutes(candidate, timeZone);
    if (off3 === off2) utc = Math.min(utc, candidate);
  }
  return utc;
}

export function utcMsToLocal(utcMs: number, timeZone: string): LocalDateTime {
  const off = zoneOffsetMinutes(utcMs, timeZone);
  const shifted = new Date(utcMs + off * 60_000);
  return `${shifted.getUTCFullYear()}-${pad2(shifted.getUTCMonth() + 1)}-${pad2(shifted.getUTCDate())}T${pad2(
    shifted.getUTCHours(),
  )}:${pad2(shifted.getUTCMinutes())}`;
}

export function toIsoUtc(utcMs: number): string {
  return new Date(utcMs).toISOString();
}
