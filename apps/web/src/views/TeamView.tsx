import { useMemo, useState } from "react";
import { Plus, Trash2, X } from "lucide-react";
import { isoWeekday, resourceIntervalsOn, totalMinutes } from "@alinear/scheduling";
import { monthLabel, shortDate, type Lang, type T } from "../i18n.ts";
import { MAX_PEOPLE, addAbsence, addPerson, hoursText, removeAbsence, removePerson, renamePerson } from "../model.ts";
import type { PlanStore } from "../store.ts";
import { daysOf, rangeOf, todayLocal } from "../timeline.ts";
import { Cell } from "./PlanView.tsx";

const CELL_W = 30;

/** Per person and day: minutes asked by every project of the plan, against the minutes the person has. */
export function TeamView({ store, t, lang }: { store: PlanStore; t: T; lang: Lang }) {
  const { plan, computed, apply } = store;
  const result = computed.result;
  const today = todayLocal();
  const range = useMemo(() => rangeOf(result, [today]), [result, today]);
  const days = useMemo(() => daysOf(range), [range]);
  const calendar = plan.input.calendars[0]!;
  const [name, setName] = useState("");
  const [absence, setAbsence] = useState<{ id: string; from: string; to: string } | null>(null);

  const demand = useMemo(() => {
    const map = new Map<string, Map<string, number>>();
    for (const a of Object.values(result.assignments)) {
      const per = map.get(a.resourceId) ?? map.set(a.resourceId, new Map()).get(a.resourceId)!;
      for (const d of a.distribution) per.set(d.date, (per.get(d.date) ?? 0) + d.minutes);
    }
    return map;
  }, [result]);

  const capacity = useMemo(() => {
    const map = new Map<string, number[]>();
    for (const r of plan.input.resources) {
      const own = plan.input.absences.filter((a) => a.resourceId === r.id);
      map.set(r.id, days.map((d) => totalMinutes(resourceIntervalsOn(calendar, own, d))));
    }
    return map;
  }, [plan.input.resources, plan.input.absences, calendar, days]);

  const months = useMemo(() => {
    const out: Array<{ label: string; span: number }> = [];
    days.forEach((d, i) => {
      if (i === 0 || d.endsWith("-01")) out.push({ label: monthLabel(lang, d), span: 1 });
      else out[out.length - 1]!.span++;
    });
    return out;
  }, [days, lang]);

  const submitPerson = () => {
    if (!name.trim()) return;
    apply((d) => { if (!addPerson(d, name)) return false; });
    setName("");
  };

  return (
    <div className="page">
      <h2>{t("teamTitle")}</h2>
      <p className="lead">{t("teamHint")}</p>

      {plan.input.resources.length === 0 ? <p className="empty">{t("noPeople")}</p> : (
        <div className="heat-wrap">
          <table className="heat">
            <thead>
              <tr>
                <th className="who" rowSpan={2}>{t("team")}</th>
                {months.map((m, i) => <th key={i} colSpan={m.span} className="month">{m.span >= 4 ? m.label : ""}</th>)}
              </tr>
              <tr>
                {days.map((d) => <th key={d} className={`d ${d === today ? "today" : ""} ${isoWeekday(d) >= 6 ? "we" : ""}`} style={{ minWidth: CELL_W }}>{d.slice(8)}</th>)}
              </tr>
            </thead>
            <tbody>
              {plan.input.resources.map((r) => {
                const caps = capacity.get(r.id)!;
                const per = demand.get(r.id);
                let total = 0;
                per?.forEach((m) => { total += m; });
                return (
                  <tr key={r.id}>
                    <th className="who"><span className="nm">{r.name}</span><span className="sub">{hoursText(total)} h {t("assigned")}</span></th>
                    {days.map((d, i) => {
                      const cap = caps[i]!;
                      const dem = per?.get(d) ?? 0;
                      const ratio = cap > 0 ? dem / cap : dem > 0 ? 2 : 0;
                      const cls = cap === 0 && dem === 0 ? "off" : ratio > 1 ? "over" : ratio > 0.85 ? "full" : ratio > 0.4 ? "mid" : ratio > 0 ? "low" : "free";
                      return (
                        <td key={d} className={cls} title={`${r.name} · ${shortDate(lang, d)} · ${cap === 0 && dem === 0 ? t("off") : `${hoursText(dem)} / ${hoursText(cap)} h`}`}>
                          {dem > 0 ? hoursText(dem) : ""}
                        </td>
                      );
                    })}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      <div className="legend">
        <span><i className="sw low" /> &lt; 40%</span><span><i className="sw mid" /> 40–85%</span><span><i className="sw full" /> 85–100%</span><span><i className="sw over" /> &gt; 100%</span><span><i className="sw off" /> {t("off")}</span>
      </div>

      <h3>{t("team")}</h3>
      <div className="cards">
        {plan.input.resources.map((r) => {
          const own = plan.input.absences.filter((a) => a.resourceId === r.id);
          return (
            <div key={r.id} className="card">
              <div className="card-head">
                <Cell label={t("personName")} className="boxed grow" value={r.name} onCommit={(v) => apply((d) => renamePerson(d, r.id, v))} />
                <button type="button" className="icon-btn danger" title={t("remove")} aria-label={t("remove")} onClick={() => { if (window.confirm(t("confirmRemovePerson"))) apply((d) => removePerson(d, r.id)); }}><Trash2 size={15} /></button>
              </div>
              <div className="card-label">{t("absences")}</div>
              {own.map((a) => (
                <div key={a.id} className="absence">
                  <span>{shortDate(lang, a.from)} – {shortDate(lang, a.to)}</span>
                  <button type="button" className="icon-btn" title={t("remove")} aria-label={t("remove")} onClick={() => apply((d) => removeAbsence(d, a.id))}><X size={13} /></button>
                </div>
              ))}
              {absence?.id === r.id ? (
                <form className="absence-form" onSubmit={(e) => {
                  e.preventDefault();
                  let ok = false;
                  apply((d) => { ok = addAbsence(d, r.id, absence.from, absence.to); if (!ok) return false; });
                  if (ok) setAbsence(null);
                }}>
                  <label>{t("from")} <input type="date" className="cell boxed" required value={absence.from} onChange={(e) => setAbsence({ ...absence, from: e.target.value, to: absence.to < e.target.value ? e.target.value : absence.to })} /></label>
                  <label>{t("to")} <input type="date" className="cell boxed" required min={absence.from} value={absence.to} onChange={(e) => setAbsence({ ...absence, to: e.target.value })} /></label>
                  <button type="submit" className="btn primary">{t("addAbsence")}</button>
                </form>
              ) : (
                <button type="button" className="link" onClick={() => setAbsence({ id: r.id, from: today, to: today })}><Plus size={13} /> {t("addAbsence")}</button>
              )}
            </div>
          );
        })}
        {plan.input.resources.length < MAX_PEOPLE && (
          <form className="card add" onSubmit={(e) => { e.preventDefault(); submitPerson(); }}>
            <input className="cell boxed grow" placeholder={t("personName")} aria-label={t("personName")} value={name} maxLength={80} onChange={(e) => setName(e.target.value)} />
            <button type="submit" className="btn primary" disabled={!name.trim()}><Plus size={15} /> {t("addPerson")}</button>
          </form>
        )}
      </div>
    </div>
  );
}
