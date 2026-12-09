import { useMemo, useState } from "react";
import { Activity, CalendarCheck, Flag, Gauge, Target, Timer } from "lucide-react";
import { shortDate, type Lang, type T } from "../i18n.ts";
import { peopleText } from "../model.ts";
import type { PlanStore } from "../store.ts";
import { todayLocal } from "../timeline.ts";
import { clearBaseline, setBaseline, tracking, type Earned } from "../tracking.ts";
import { toEpochDay } from "@alinear/scheduling";

const pctOf = (a: number, b: number) => (b > 0 ? Math.round((a / b) * 100) : 0);

/** Where the plan should be on the status date against where it is, in hours, plus the baseline and the tasks behind. */
export function TrackingView({ store, onGoTo, t, lang }: { store: PlanStore; onGoTo: (projectId: string, taskId: string) => void; t: T; lang: Lang }) {
  const { plan, computed, apply } = store;
  const [statusDate, setStatusDate] = useState(todayLocal());
  const tr = useMemo(() => tracking(plan, computed.result, statusDate), [plan, computed, statusDate]);
  const projectName = new Map(plan.input.projects.map((p) => [p.id, p.name] as const));
  const taskOf = new Map(plan.input.tasks.map((x) => [x.id, x] as const));

  const slip = (e: Earned): { text: string; cls: string } | null => {
    if (!e.finish || !e.baselineFinish) return null;
    const d = toEpochDay(e.finish.slice(0, 10)) - toEpochDay(e.baselineFinish.slice(0, 10));
    return d > 0 ? { text: t("trSlip", { n: d }), cls: "bad" } : d < 0 ? { text: t("trAhead", { n: -d }), cls: "ok" } : { text: t("trOnBaseline"), cls: "muted" };
  };
  const health = (e: Earned): { text: string; cls: string } => {
    if (e.spi === null) return { text: t("trOnTrack"), cls: "muted" };
    return e.spi < 0.9 ? { text: t("trBehindPill"), cls: "bad" } : e.spi > 1.05 ? { text: t("trAhead2"), cls: "ok" } : { text: t("trOnTrack"), cls: "ok" };
  };
  const total = tr.total;
  const totalSlip = slip(total);
  const tone = (v: number | null) => (v === null ? "slate" : v < 0.9 ? "red" : "green");

  return (
    <div className="page dash">
      <div className="dash-head">
        <span className="dash-icon"><Activity size={20} /></span>
        <div className="dash-title"><h2>{t("trTitle")}</h2><p className="small">{t("trLead")}</p></div>
        <span className="spacer" />
        <label className="field">{t("trStatusDate")}
          <input type="date" className="cell boxed" value={statusDate} onChange={(e) => { if (e.target.value) setStatusDate(e.target.value); }} />
        </label>
      </div>

      <div className="kpis">
        <div className="kpi violet"><span className="kpi-icon"><Target size={18} /></span><div><span className="kpi-label">{t("trExpected")}</span><strong>{pctOf(total.expected, total.planned)} %</strong><span className="kpi-sub">{Math.round(total.expected / 60)} h</span></div></div>
        <div className="kpi teal"><span className="kpi-icon"><Gauge size={18} /></span><div><span className="kpi-label">{t("trReal")}</span><strong>{pctOf(total.earned, total.planned)} %</strong><span className="kpi-sub">{Math.round(total.earned / 60)} h</span></div></div>
        <div className={`kpi ${tone(total.spi)}`}><span className="kpi-icon"><Flag size={18} /></span><div><span className="kpi-label">{t("trSpi")}</span><strong>{total.spi === null ? "—" : total.spi.toFixed(2)}</strong><span className="kpi-sub">{t("trSpiSub")}</span></div></div>
        <div className={`kpi ${tone(total.efficiency)}`}><span className="kpi-icon"><Timer size={18} /></span><div><span className="kpi-label">{t("trEff")}</span><strong>{total.efficiency === null ? "—" : total.efficiency.toFixed(2)}</strong><span className="kpi-sub">{total.efficiency === null ? t("trNoLog") : t("trEffSub")}</span></div></div>
        <div className={`kpi ${totalSlip?.cls === "bad" ? "red" : "slate"}`}><span className="kpi-icon"><CalendarCheck size={18} /></span><div><span className="kpi-label">{t("trFinish")}</span><strong>{shortDate(lang, total.finish)}</strong><span className="kpi-sub">{totalSlip?.text ?? "—"}</span></div></div>
      </div>

      <section className="panel">
        <div className="panel-head"><h3>{t("trByProject")}</h3></div>
        <table className="plans compact">
          <thead><tr><th>{t("project")}</th><th /><th>{t("trColReal")} / {t("trColExpected")}</th><th className="r">{t("trSpi")}</th><th>{t("colFinish")}</th><th>{t("trBaseline")}</th></tr></thead>
          <tbody>{tr.projects.map((p) => {
            const h = health(p);
            const s = slip(p);
            const real = pctOf(p.earned, p.planned);
            const exp = pctOf(p.expected, p.planned);
            return (
              <tr key={p.projectId}>
                <td><strong>{projectName.get(p.projectId)}</strong><span className="small block">{Math.round(p.planned / 60)} h</span></td>
                <td><span className={`pill ${h.cls}`}>{h.text}</span></td>
                <td className="w wide"><span className="prog"><span className={`prog-bar marked ${real + 10 <= exp ? "red" : "teal"}`}><i style={{ width: `${real}%` }} /><em style={{ left: `${exp}%` }} /></span><b>{real} / {exp} %</b></span></td>
                <td className="r">{p.spi === null ? "—" : p.spi.toFixed(2)}</td>
                <td className="nw">{shortDate(lang, p.finish)}</td>
                <td className="nw">{s ? <span className={`pill ${s.cls}`}>{s.text}</span> : "—"}</td>
              </tr>
            );
          })}</tbody>
        </table>
      </section>

      <section className="panel">
        <div className="panel-head"><h3>{t("trBaseline")}</h3></div>
        <p className="small">{plan.baseline ? t("trBaselineOn", { date: shortDate(lang, plan.baseline.takenOn) }) : t("trNoBaseline")}</p>
        <div className="form-row edit-only">
          <button type="button" className="btn primary" onClick={() => { if (!plan.baseline || window.confirm(t("confirmBaseline"))) apply((d) => setBaseline(d, todayLocal())); }}>{t(plan.baseline ? "trResetBaseline" : "trSetBaseline")}</button>
          {plan.baseline && <button type="button" className="btn" onClick={() => apply((d) => clearBaseline(d))}>{t("trClearBaseline")}</button>}
        </div>
      </section>

      <section className="panel">
        <div className="panel-head"><h3>{t("trLate")}</h3><span className="small">{tr.late.length}</span></div>
        {tr.late.length === 0 ? <p className="empty">{t("trNoLate")}</p> : (
          <div className="table-wrap">
            <table className="plans compact">
              <thead><tr><th>{t("colTask")}</th><th /><th>{t("colPeople")}</th><th>{t("colFinish")}</th><th className="r">{t("trColExpected")}</th><th className="r">{t("trColReal")}</th><th /></tr></thead>
              <tbody>{tr.late.map((l) => (
                <tr key={l.taskId}>
                  <td>{taskOf.get(l.taskId)?.name || "—"}<span className="small block">{projectName.get(l.projectId)}</span></td>
                  <td><span className={`pill ${l.overdue ? "bad" : "warn"}`}>{t(l.overdue ? "trOverdue" : "trBehind")}</span></td>
                  <td>{peopleText(plan, l.taskId)}</td>
                  <td className="nw">{shortDate(lang, l.finish)}</td>
                  <td className="r">{l.expectedPct} %</td>
                  <td className="r bad">{l.pct} %</td>
                  <td className="acts"><button type="button" className="link" onClick={() => onGoTo(l.projectId, l.taskId)}>{t("goToTask")}</button></td>
                </tr>
              ))}</tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
