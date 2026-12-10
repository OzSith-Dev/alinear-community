import { useMemo, useState } from "react";
import { CalendarDays, ChevronLeft, ChevronRight, Diamond, UserX } from "lucide-react";
import { addDays, calendarIntervalsOn, isoWeekday } from "@alinear/scheduling";
import { monthLabel, type Lang, type T } from "../i18n.ts";
import type { PlanStore } from "../store.ts";
import { focusDate, todayLocal } from "../timeline.ts";

const TONES = ["teal", "violet", "amber"] as const;
const MAX_CHIPS = 4;

/** A month of the plan: which tasks are being worked on each day, milestones, time off and non-working days. */
export function CalendarView({ store, onGoTo, t, lang }: { store: PlanStore; onGoTo: (projectId: string, taskId: string) => void; t: T; lang: Lang }) {
  const { plan, computed } = store;
  const today = todayLocal();
  // Opens where the work is: its start if it has not begun, today while it runs, its last day once it is over.
  const [month, setMonth] = useState(() => {
    let start: string | null = null, finish: string | null = null;
    const see = (d: string | null | undefined) => { const x = d?.slice(0, 10); if (!x) return; if (!start || x < start) start = x; if (!finish || x > finish) finish = x; };
    for (const s of Object.values(computed.result.tasks)) { see(s.start); see(s.finish); }
    if (!start) for (const p of plan.input.projects) see(p.startAt);
    return focusDate(start, start ? finish : null, today).slice(0, 7);
  });
  const calendar = plan.input.calendars[0]!;
  const tone = new Map(plan.input.projects.map((p, i) => [p.id, TONES[i % TONES.length]!] as const));
  const personName = new Map(plan.input.resources.map((r) => [r.id, r.name] as const));

  const days = useMemo(() => {
    const first = `${month}-01`;
    const start = addDays(first, 1 - isoWeekday(first));
    const out: string[] = [];
    for (let d = start; out.length < 42; d = addDays(d, 1)) {
      if (out.length >= 35 && d.slice(0, 7) !== month && out.length % 7 === 0) break;
      out.push(d);
    }
    return out;
  }, [month]);

  // Work per day comes from the schedule itself, so a task does not show on days nobody works on it.
  const byDay = useMemo(() => {
    const map = new Map<string, Set<string>>();
    const add = (d: string, id: string) => { (map.get(d) ?? map.set(d, new Set()).get(d)!).add(id); };
    for (const a of Object.values(computed.result.assignments)) for (const d of a.distribution) if (d.minutes > 0) add(d.date, a.taskId);
    for (const x of plan.input.tasks) {
      const s = computed.result.tasks[x.id];
      if (x.kind === "milestone" && s?.finish) add(s.finish.slice(0, 10), x.id);
    }
    return map;
  }, [computed, plan.input.tasks]);
  const taskOf = useMemo(() => new Map(plan.input.tasks.map((x) => [x.id, x] as const)), [plan.input.tasks]);

  const shift = (n: number) => {
    const [y, m] = month.split("-").map(Number) as [number, number];
    const d = new Date(Date.UTC(y, m - 1 + n, 1));
    setMonth(`${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`);
  };
  const weekdays = useMemo(() => Array.from({ length: 7 }, (_, i) => new Intl.DateTimeFormat(lang === "es" ? "es-CL" : "en-GB", { weekday: "short", timeZone: "UTC" }).format(new Date(Date.UTC(2024, 0, 1 + i)))), [lang]);

  return (
    <div className="page dash">
      <div className="dash-head">
        <span className="dash-icon"><CalendarDays size={20} /></span>
        <div className="dash-title"><h2 className="cap">{monthLabel(lang, `${month}-01`)}</h2></div>
        <span className="spacer" />
        <div className="legend inline">{plan.input.projects.map((p) => <span key={p.id}><i className={`sw tone ${tone.get(p.id)}`} /> {p.name}</span>)}</div>
        <button type="button" className="icon-btn" title={t("calPrev")} aria-label={t("calPrev")} onClick={() => shift(-1)}><ChevronLeft size={18} /></button>
        <button type="button" className="btn" onClick={() => setMonth(today.slice(0, 7))}>{t("today")}</button>
        <button type="button" className="icon-btn" title={t("calNext")} aria-label={t("calNext")} onClick={() => shift(1)}><ChevronRight size={18} /></button>
      </div>

      <div className="cal">
        {weekdays.map((w) => <div key={w} className="cal-wd">{w}</div>)}
        {days.map((d) => {
          const off = calendarIntervalsOn(calendar, d).length === 0;
          const ids = [...(byDay.get(d) ?? [])].sort((a, b) => (taskOf.get(a)?.projectId ?? "").localeCompare(taskOf.get(b)?.projectId ?? ""));
          const away = plan.input.absences.filter((a) => a.from <= d && d <= a.to);
          const shown = ids.slice(0, MAX_CHIPS);
          return (
            <div key={d} className={`cal-day ${d.slice(0, 7) !== month ? "out" : ""} ${off ? "off" : ""} ${d === today ? "today" : ""}`} title={off ? t("calHoliday") : undefined}>
              <span className="cal-num">{Number(d.slice(8))}</span>
              {shown.map((id) => {
                const x = taskOf.get(id);
                if (!x) return null;
                return (
                  <button key={id} type="button" className={`cal-chip ${tone.get(x.projectId)} ${(x.percentComplete ?? 0) >= 100 ? "done" : ""}`} title={x.name} onClick={() => onGoTo(x.projectId, id)}>
                    {x.kind === "milestone" && <Diamond size={9} />}{x.name || "—"}
                  </button>
                );
              })}
              {ids.length > shown.length && <span className="cal-more">{t("calMore", { n: ids.length - shown.length })}</span>}
              {!off && away.map((a) => <span key={a.id} className="cal-away"><UserX size={10} /> {personName.get(a.resourceId)}</span>)}
            </div>
          );
        })}
      </div>
    </div>
  );
}
