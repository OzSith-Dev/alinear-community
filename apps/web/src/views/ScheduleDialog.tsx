import { useEffect, useMemo } from "react";
import { Clock, Copy, Plus, RotateCcw, X } from "lucide-react";
import type { Weekday } from "@alinear/scheduling";
import type { Lang, T } from "../i18n.ts";
import { MAX_RANGES, PLAN_HOURS, WEEK, hoursText, planRanges, rangeMinutes, scheduleOf, setDayRule, setSchedule, weekMinutes, weekOf, type DayRule, type Plan, type Range } from "../model.ts";
import type { PlanStore } from "../store.ts";

const DAY = 1440;
const pad = (n: number) => String(n).padStart(2, "0");
export const toTime = (m: number): string => { const x = ((m % DAY) + DAY) % DAY; return `${pad(Math.floor(x / 60))}:${pad(x % 60)}`; };
export const toMinutes = (v: string): number | null => { const [h, m] = v.split(":").map(Number); return Number.isInteger(h) && Number.isInteger(m) ? h! * 60 + m! : null; };
/** "09:00–13:00 · 14:00–18:00"; a range that ends the next day is marked "+1". */
export const rangesText = (ranges: Range[]): string => ranges.map((g) => `${toTime(g.start)}–${toTime(g.end)}${g.end > DAY ? " +1" : ""}`).join(" · ");
export const weekdayNames = (lang: Lang, style: "short" | "long" = "short"): string[] =>
  WEEK.map((d) => new Intl.DateTimeFormat(lang, { weekday: style, timeZone: "UTC" }).format(new Date(Date.UTC(2024, 0, d))));

/** A week in one line, joining days in a row that have the same hours: "Mon–Thu 09:00–18:00; Fri 09:00–16:00". */
export function weekSummary(plan: Plan, resourceId: string, lang: Lang): string {
  const week = weekOf(plan, resourceId);
  const names = weekdayNames(lang);
  const parts: Array<{ from: number; to: number; text: string }> = [];
  for (const d of WEEK) {
    const text = rangesText(week[d]);
    if (!text) continue;
    const last = parts[parts.length - 1];
    if (last && last.to === d - 1 && last.text === text) last.to = d; else parts.push({ from: d, to: d, text });
  }
  return parts.map((p) => `${p.from === p.to ? names[p.from - 1] : `${names[p.from - 1]}–${names[p.to - 1]}`} ${p.text}`).join("; ");
}

/**
 * The hours of one person, day by day: the plan's hours, a shift, or their own ranges. Every change goes straight to
 * the plan (and can be undone), so the load and the dates behind the dialog are already the new ones.
 */
export function ScheduleDialog({ store, resourceId, t, lang, onClose }: { store: PlanStore; resourceId: string; t: T; lang: Lang; onClose: () => void }) {
  const { plan, apply } = store;
  const person = plan.input.resources.find((r) => r.id === resourceId);
  const names = useMemo(() => weekdayNames(lang, "long"), [lang]);

  useEffect(() => {
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    document.addEventListener("keydown", esc);
    return () => document.removeEventListener("keydown", esc);
  }, [onClose]);

  if (!person) return null;
  const own = scheduleOf(plan, resourceId);
  const week = weekOf(plan, resourceId);
  const shifts = plan.shifts ?? [];
  const planWeek = WEEK.reduce((s, d) => s + rangeMinutes(planRanges(plan, d)), 0);
  const fallback = (): Range[] => { const m = planRanges(plan, 1); return m.length ? m.map((g) => ({ ...g })) : [{ start: 9 * 60, end: 18 * 60 }]; };
  const day = (d: Weekday, rule: DayRule | null) => apply((p) => { if (!setDayRule(p, resourceId, d, rule)) return false; });
  const whole = (days: Partial<Record<Weekday, DayRule>>, holidays = own.holidays) => apply((p) => { if (!setSchedule(p, resourceId, { days, ...(holidays ? { holidays: true } : {}) })) return false; });
  const everyDay = (rule: string) => whole(Object.fromEntries(WEEK.filter((d) => own.days[d] !== undefined).map((d) => [d, rule])));

  return (
    <div className="modal-back" role="presentation" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="modal sched" role="dialog" aria-modal="true" aria-label={t("schTitle", { name: person.name })}>
        <div className="modal-head">
          <span className="feature-icon"><Clock size={18} /></span>
          <div>
            <h3>{t("schTitle", { name: person.name })}</h3>
            <p className="small">{t("schLead")}</p>
          </div>
          <button type="button" className="icon-btn" title={t("close")} aria-label={t("close")} onClick={onClose}><X size={16} /></button>
        </div>

        <div className="sched-quick">
          <span className="small">{t("schQuick")}</span>
          <button type="button" className="btn" onClick={() => everyDay(PLAN_HOURS)}>{t("schPlan")}</button>
          {shifts.map((s) => <button key={s.id} type="button" className="btn" title={rangesText(s.ranges)} onClick={() => everyDay(s.id)}>{s.name}</button>)}
        </div>

        <table className="sched-table">
          <thead><tr><th>{t("schDay")}</th><th>{t("schTimetable")}</th><th className="num">{t("schHours")}</th></tr></thead>
          <tbody>
            {WEEK.map((d) => {
              const rule = own.days[d];
              const ranges = week[d];
              const on = rule !== undefined;
              const custom = Array.isArray(rule);
              const hasPlan = planRanges(plan, d).length > 0;
              const setRange = (i: number, patch: Partial<Range>) => {
                const next = ranges.map((g, k) => (k === i ? { ...g, ...patch } : { ...g }));
                // An end at or before its start means the next day.
                const g = next[i]!;
                if (g.end <= g.start) g.end += DAY; else if (g.end - g.start > DAY) g.end -= DAY;
                day(d, next);
              };
              const last = ranges[ranges.length - 1];
              return (
                <tr key={d} className={on ? "" : "off"}>
                  <th>
                    <label className="check"><input type="checkbox" checked={on} onChange={(e) => day(d, e.target.checked ? (hasPlan ? PLAN_HOURS : fallback()) : null)} /> {names[d - 1]}</label>
                  </th>
                  <td>
                    {!on ? <span className="muted">{t("schOff")}</span> : (
                      <div className="sched-day">
                        <select className="cell boxed" aria-label={`${names[d - 1]}: ${t("schTimetable")}`} value={custom ? "custom" : (rule as string)}
                          onChange={(e) => day(d, e.target.value === "custom" ? (ranges.length ? ranges.map((g) => ({ ...g })) : fallback()) : e.target.value)}>
                          <option value={PLAN_HOURS} disabled={!hasPlan}>{t("schPlan")}</option>
                          {shifts.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                          <option value="custom">{t("schCustom")}</option>
                        </select>
                        {!custom ? <span className="sched-text">{rangesText(ranges)}</span> : (
                          <span className="sched-ranges">
                            {ranges.map((g, i) => (
                              <span key={i} className="sched-range">
                                <input type="time" className="cell boxed" step={900} aria-label={`${names[d - 1]}: ${t("from")}`} value={toTime(g.start)} onChange={(e) => { const m = toMinutes(e.target.value); if (m !== null) setRange(i, { start: m, end: g.end > DAY ? g.end - DAY : g.end }); }} />
                                <span className="muted">–</span>
                                <input type="time" className="cell boxed" step={900} aria-label={`${names[d - 1]}: ${t("to")}`} value={toTime(g.end)} onChange={(e) => { const m = toMinutes(e.target.value); if (m !== null) setRange(i, { end: m }); }} />
                                {g.end > DAY && <span className="pill" title={t("shiftNextDay")}>+1</span>}
                                {ranges.length > 1 && <button type="button" className="icon-btn" title={t("remove")} aria-label={t("remove")} onClick={() => day(d, ranges.filter((_, k) => k !== i))}><X size={13} /></button>}
                              </span>
                            ))}
                            {ranges.length < MAX_RANGES && last && last.end + 60 < DAY && (
                              <button type="button" className="link" onClick={() => day(d, [...ranges, { start: last.end + 60, end: Math.min(last.end + 300, DAY) }])}><Plus size={13} /> {t("schAddRange")}</button>
                            )}
                          </span>
                        )}
                      </div>
                    )}
                  </td>
                  <td className="num">{on ? `${hoursText(rangeMinutes(ranges))} h` : "—"}</td>
                </tr>
              );
            })}
          </tbody>
          <tfoot>
            <tr><th colSpan={2}>{t("schTotal")} <span className="small muted">({t("schPlanTotal", { hours: hoursText(planWeek) })})</span></th><td className="num"><strong>{hoursText(weekMinutes(plan, resourceId))} h</strong></td></tr>
          </tfoot>
        </table>

        <label className="check"><input type="checkbox" checked={!!own.holidays} onChange={(e) => whole({ ...own.days }, e.target.checked)} /> {t("schHolidays")}</label>

        <div className="modal-foot">
          <button type="button" className="link" onClick={() => whole(Object.fromEntries(WEEK.filter((d) => planRanges(plan, d).length).map((d) => [d, PLAN_HOURS])), false)}><RotateCcw size={13} /> {t("schReset")}</button>
          <button type="button" className="link" disabled={own.days[1] === undefined} onClick={() => { const days = { ...own.days }; for (const d of [2, 3, 4, 5] as Weekday[]) days[d] = Array.isArray(own.days[1]) ? own.days[1].map((g) => ({ ...g })) : own.days[1]!; whole(days); }}><Copy size={13} /> {t("schCopy")}</button>
          <span className="spacer" />
          <button type="button" className="btn primary" onClick={onClose}>{t("close")}</button>
        </div>
      </div>
    </div>
  );
}
