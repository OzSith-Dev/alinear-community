/**
 * Feriados legales nacionales de Chile, calculados para cualquier año (sin I/O ni dependencias).
 * - Fijos: 1 ene, 1 may, 21 may, 16 jul, 15 ago, 18 y 19 sep, 1 nov, 8 dic, 25 dic.
 * - Semana Santa: Viernes y Sábado Santo (según la Pascua).
 * - Ley 19.668 (San Pedro y San Pablo, 29 jun; Encuentro de Dos Mundos, 12 oct): si cae martes, miércoles o jueves
 *   pasa al lunes de esa semana; si cae viernes, al lunes siguiente.
 * - Ley 20.299 (Iglesias Evangélicas, 31 oct): si cae martes pasa al viernes anterior; si cae miércoles, al viernes siguiente.
 * - Ley 20.215 (Fiestas Patrias): 17 sep si el 18 es martes; 20 sep si el 18 es miércoles.
 * - Ley 21.357 (Pueblos Indígenas, desde 2021): día del solsticio de invierno en Chile continental (20 o 21 jun).
 * No incluye feriados regionales ni los de elecciones (se agregan a mano en el calendario).
 */

export interface Holiday { date: string; name: string }

const pad = (n: number) => String(n).padStart(2, "0");
const iso = (y: number, m: number, d: number) => `${y}-${pad(m)}-${pad(d)}`;
/** Día de la semana ISO (1 = lunes … 7 = domingo) de una fecha del calendario gregoriano. */
const weekday = (y: number, m: number, d: number) => { const w = new Date(Date.UTC(y, m - 1, d)).getUTCDay(); return w === 0 ? 7 : w; };
const shift = (y: number, m: number, d: number, days: number) => {
  const t = new Date(Date.UTC(y, m - 1, d + days));
  return iso(t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate());
};

/** Domingo de Pascua (algoritmo anónimo gregoriano). */
export function easterSunday(y: number): string {
  const a = y % 19, b = Math.floor(y / 100), c = y % 100, d = Math.floor(b / 4), e = b % 4;
  const f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3), h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31), day = ((h + l - 7 * m + 114) % 31) + 1;
  return iso(y, month, day);
}

/** Ley 19.668: martes, miércoles o jueves → lunes de esa semana; viernes → lunes siguiente. */
function law19668(y: number, m: number, d: number): string {
  const w = weekday(y, m, d);
  if (w >= 2 && w <= 4) return shift(y, m, d, 1 - w);
  if (w === 5) return shift(y, m, d, 3);
  return iso(y, m, d);
}

/**
 * Fecha (hora de Chile continental, UTC−4 en junio) del solsticio de junio: algoritmo de Meeus con sus 24 términos
 * periódicos (error < 1 minuto entre 1000 y 3000).
 */
export function juneSolsticeChile(y: number): string {
  const Y = (y - 2000) / 1000;
  const jde0 = 2451716.56767 + 365241.62489 * Y - 0.06223 * Y ** 2 - 0.00823 * Y ** 3 + 0.00032 * Y ** 4;
  const T = (jde0 - 2451545.0) / 36525;
  const rad = (deg: number) => (deg * Math.PI) / 180;
  const W = 35999.373 * T - 2.47;
  const dl = 1 + 0.0334 * Math.cos(rad(W)) + 0.0007 * Math.cos(rad(2 * W));
  const A = [485, 203, 199, 182, 156, 136, 77, 74, 70, 58, 52, 50, 45, 44, 29, 18, 17, 16, 14, 12, 12, 12, 9, 8];
  const B = [324.96, 337.23, 342.08, 27.85, 73.14, 171.52, 222.54, 296.72, 243.58, 119.81, 297.17, 21.02, 247.54, 325.15, 60.93, 155.12, 288.79, 198.04, 199.76, 95.39, 287.11, 320.81, 227.73, 15.45];
  const C = [1934.136, 32964.467, 20.186, 445267.112, 45036.886, 22518.443, 65928.934, 3034.906, 9037.513, 33718.147, 150.678, 2281.226, 29929.562, 31555.956, 4443.417, 67555.328, 4562.452, 62894.029, 31436.921, 14577.848, 31931.756, 34777.259, 1222.114, 16859.074];
  let S = 0;
  for (let i = 0; i < A.length; i++) S += A[i]! * Math.cos(rad(B[i]! + C[i]! * T));
  const jde = jde0 + (0.00001 * S) / dl;
  // JD → milisegundos Unix, y a la hora de Chile (UTC−4).
  const ms = (jde - 2440587.5) * 86_400_000 - 4 * 3_600_000;
  const t = new Date(ms);
  return iso(t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate());
}

export function chileHolidays(y: number): Holiday[] {
  const out: Holiday[] = [];
  const add = (date: string, name: string) => out.push({ date, name });
  add(iso(y, 1, 1), "Año Nuevo");
  const easter = easterSunday(y);
  const [ey, em, ed] = easter.split("-").map(Number) as [number, number, number];
  add(shift(ey, em, ed, -2), "Viernes Santo");
  add(shift(ey, em, ed, -1), "Sábado Santo");
  add(iso(y, 5, 1), "Día Nacional del Trabajo");
  add(iso(y, 5, 21), "Día de las Glorias Navales");
  if (y >= 2021) add(y === 2021 ? iso(2021, 6, 21) : juneSolsticeChile(y), "Día Nacional de los Pueblos Indígenas");
  add(law19668(y, 6, 29), "San Pedro y San Pablo");
  add(iso(y, 7, 16), "Día de la Virgen del Carmen");
  add(iso(y, 8, 15), "Asunción de la Virgen");
  const w18 = weekday(y, 9, 18);
  if (w18 === 2) add(iso(y, 9, 17), "Fiestas Patrias (feriado adicional)");
  add(iso(y, 9, 18), "Independencia Nacional");
  add(iso(y, 9, 19), "Día de las Glorias del Ejército");
  if (w18 === 3) add(iso(y, 9, 20), "Fiestas Patrias (feriado adicional)");
  add(law19668(y, 10, 12), "Encuentro de Dos Mundos");
  const w31 = weekday(y, 10, 31);
  add(w31 === 2 ? iso(y, 10, 27) : w31 === 3 ? iso(y, 11, 2) : iso(y, 10, 31), "Día de las Iglesias Evangélicas y Protestantes");
  add(iso(y, 11, 1), "Día de Todos los Santos");
  add(iso(y, 12, 8), "Inmaculada Concepción");
  add(iso(y, 12, 25), "Navidad");
  return out.sort((a, b) => a.date.localeCompare(b.date));
}

/** Feriados de Chile entre dos años (incluidos), como excepciones no laborables de calendario. */
export function chileHolidayExceptions(fromYear: number, toYear: number): Array<{ from: string; to: string; intervals: []; name: string }> {
  const out: Array<{ from: string; to: string; intervals: []; name: string }> = [];
  for (let y = fromYear; y <= toYear; y++) for (const h of chileHolidays(y)) out.push({ from: h.date, to: h.date, intervals: [], name: h.name });
  return out;
}
