import { useMemo, useState } from "react";
import { CircleCheck, ClipboardList, Clock, Download, Hourglass, Save, Timer, Trash2 } from "lucide-react";
import { shortDate, type Key, type Lang, type T } from "../i18n.ts";
import { MAX_TIME_ENTRIES, addTimeEntry, hoursText, parseHours, removeTimeEntry, rowsOf, timeReport, type TimeEntryError } from "../model.ts";
import type { PlanStore } from "../store.ts";
import { todayLocal } from "../timeline.ts";

const ERR: Record<TimeEntryError, Key> = { task: "errTimeGeneric", person: "errTimeGeneric", date: "errTimeGeneric", hours: "errTimeHours", limit: "errTimeLimit" };

/** A CSV cell: quoted when needed, and never starting with a character a spreadsheet would run as a formula. */
function csvCell(v: string | number): string {
  let s = String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",;\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** Worked hours: a form to log them, the entries, and the comparison with the plan by person and by task. */
export function TimeView({ store, t, lang }: { store: PlanStore; t: T; lang: Lang }) {
  const { plan, apply } = store;
  const [scope, setScope] = useState("");
  const projectId = plan.input.projects.some((p) => p.id === scope) ? scope : "";
  const report = useMemo(() => timeReport(plan, projectId || undefined), [plan, projectId]);

  const groups = useMemo(() => plan.input.projects.map((p) => ({ project: p, rows: rowsOf(plan.input, p.id).filter((r) => r.task.kind === "task") })).filter((g) => g.rows.length > 0), [plan.input]);
  const taskOf = useMemo(() => new Map(plan.input.tasks.map((x) => [x.id, x] as const)), [plan.input.tasks]);
  const personOf = useMemo(() => new Map(plan.input.resources.map((r) => [r.id, r.name] as const)), [plan.input.resources]);
  const projectOf = useMemo(() => new Map(plan.input.projects.map((p) => [p.id, p.name] as const)), [plan.input.projects]);

  const [date, setDate] = useState(todayLocal());
  const [taskId, setTaskId] = useState("");
  const [resourceId, setResourceId] = useState("");
  const [hours, setHours] = useState("");
  const [note, setNote] = useState("");
  const [overtime, setOvertime] = useState(false);
  const [error, setError] = useState<Key | null>(null);

  // The selects fall back to something valid when the chosen task or person no longer exists.
  const task = taskOf.get(taskId)?.kind === "task" ? taskId : groups[0]?.rows[0]?.task.id ?? "";
  const assigned = plan.input.assignments.filter((a) => a.taskId === task).map((a) => a.resourceId);
  const person = personOf.has(resourceId) ? resourceId : assigned[0] ?? plan.input.resources[0]?.id ?? "";

  const entries = useMemo(() => (plan.timeLog ?? [])
    .filter((e) => !projectId || taskOf.get(e.taskId)?.projectId === projectId)
    .sort((a, b) => b.date.localeCompare(a.date) || b.id.localeCompare(a.id, undefined, { numeric: true })), [plan.timeLog, projectId, taskOf]);

  const submit = () => {
    const minutes = parseHours(hours);
    if (minutes === null || minutes <= 0) { setError("errTimeHours"); return; }
    let err: TimeEntryError | null = null;
    apply((d) => { err = addTimeEntry(d, { date, taskId: task, resourceId: person, minutes, note, overtime }); if (err) return false; });
    if (err) { setError(ERR[err]); return; }
    setError(null); setHours(""); setNote(""); setOvertime(false);
  };

  const exportCsv = () => {
    const head = [t("timeDate"), t("timeProject"), t("timeTask"), t("timePerson"), t("timeHours"), t("timeOvertimeCheck"), t("timeNote")];
    const lines = entries.map((e) => {
      const x = taskOf.get(e.taskId);
      return [e.date, projectOf.get(x?.projectId ?? "") ?? "", x?.name ?? "", personOf.get(e.resourceId) ?? "", (e.minutes / 60).toFixed(2), e.overtime ? "1" : "0", e.note];
    });
    const csv = [head, ...lines].map((l) => l.map(csvCell).join(",")).join("\r\n");
    const url = URL.createObjectURL(new Blob(["﻿", csv], { type: "text/csv;charset=utf-8" }));
    const a = document.createElement("a");
    a.href = url; a.download = `${plan.name.replace(/[^\p{L}\p{N}]+/gu, "-") || "plan"}-hours.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const pct = report.plannedMinutes > 0 ? Math.round((report.loggedMinutes / report.plannedMinutes) * 100) : 0;
  const remaining = Math.max(0, report.plannedMinutes - report.loggedMinutes);
  const bar = (logged: number, planned: number) => {
    const over = logged > planned;
    const w = planned > 0 ? Math.min(100, (logged / planned) * 100) : logged > 0 ? 100 : 0;
    return <span className={`prog-bar ${over ? "red" : "teal"}`}><i style={{ width: `${w}%` }} /></span>;
  };
  const ready = groups.length > 0 && plan.input.resources.length > 0;

  return (
    <div className="page dash">
      <div className="dash-head">
        <span className="dash-icon"><Clock size={20} /></span>
        <div className="dash-title"><h2>{t("timeTitle")}</h2><p className="small">{t("timeLead")}</p></div>
        <span className="spacer" />
        <select className="cell boxed" aria-label={t("timeProject")} value={projectId} onChange={(e) => setScope(e.target.value)}>
          <option value="">{t("timeAllProjects")}</option>
          {plan.input.projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
        <button type="button" className="btn" disabled={entries.length === 0} onClick={exportCsv}><Download size={15} /> {t("timeExport")}</button>
      </div>

      <div className="kpis">
        <div className="kpi teal"><span className="kpi-icon"><Timer size={18} /></span><div><span className="kpi-label">{t("timeLogged")}</span><strong>{hoursText(report.loggedMinutes)} h</strong><span className="kpi-sub">{t("timeEntries", { n: entries.length })}</span></div></div>
        <div className="kpi violet"><span className="kpi-icon"><ClipboardList size={18} /></span><div><span className="kpi-label">{t("timePlanned")}</span><strong>{hoursText(report.plannedMinutes)} h</strong><span className="kpi-sub">{t("timeOfPlan", { n: pct })}</span></div></div>
        <div className="kpi green"><span className="kpi-icon"><CircleCheck size={18} /></span><div><span className="kpi-label">{t("timeRemaining")}</span><strong>{hoursText(remaining)} h</strong><span className="kpi-sub">{t("timeToFinish")}</span></div></div>
        <div className={`kpi ${report.overtimeMinutes ? "amber" : "slate"}`}><span className="kpi-icon"><Hourglass size={18} /></span><div><span className="kpi-label">{t("timeOvertime")}</span><strong>{hoursText(report.overtimeMinutes)} h</strong><span className="kpi-sub">{t("timeIncluded")}</span></div></div>
      </div>

      <section className="panel">
        <div className="panel-head"><h3>{t("timeRegister")}</h3></div>
        {!ready ? <p className="empty">{t("timeNoTasks")}</p> : (
          <form className="time-form" onSubmit={(e) => { e.preventDefault(); submit(); }}>
            <label className="field col">{t("timeDate")}<input type="date" className="cell boxed" required value={date} onChange={(e) => setDate(e.target.value)} /></label>
            <label className="field col grow">{t("timeTask")}
              <select className="cell boxed" value={task} onChange={(e) => { setTaskId(e.target.value); setResourceId(""); }}>
                {groups.map((g) => (
                  <optgroup key={g.project.id} label={g.project.name}>
                    {g.rows.map((r) => <option key={r.task.id} value={r.task.id}>#{r.number} {r.task.name || "—"}</option>)}
                  </optgroup>
                ))}
              </select>
            </label>
            <label className="field col">{t("timePerson")}
              <select className="cell boxed" value={person} onChange={(e) => setResourceId(e.target.value)}>
                {plan.input.resources.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
              </select>
            </label>
            <label className="field col hours">{t("timeHours")}<input className="cell boxed" inputMode="decimal" required placeholder="2" value={hours} onChange={(e) => setHours(e.target.value)} /></label>
            <label className="field col grow">{t("timeNote")}<input className="cell boxed" maxLength={200} value={note} onChange={(e) => setNote(e.target.value)} /></label>
            <label className="check"><input type="checkbox" checked={overtime} onChange={(e) => setOvertime(e.target.checked)} /> {t("timeOvertimeCheck")}</label>
            <button type="submit" className="btn primary"><Save size={15} /> {t("timeSave")}</button>
          </form>
        )}
        {error && <div className="notice bad" role="alert">{t(error, { n: MAX_TIME_ENTRIES })}</div>}
      </section>

      <div className="two-col">
        <section className="panel">
          <div className="panel-head"><h3>{t("timeByPerson")}</h3></div>
          {report.byPerson.length === 0 ? <p className="empty">{t("timeNoEntries")}</p> : (
            <table className="plans compact">
              <thead><tr><th>{t("timePerson")}</th><th /><th className="r">{t("timeLogged")}</th><th className="r">{t("timePlanned")}</th></tr></thead>
              <tbody>{report.byPerson.map((p) => (
                <tr key={p.resourceId}><td>{personOf.get(p.resourceId)}</td><td className="w">{bar(p.logged, p.planned)}</td><td className={`r ${p.logged > p.planned ? "bad" : ""}`}>{hoursText(p.logged)}</td><td className="r">{hoursText(p.planned)}</td></tr>
              ))}</tbody>
            </table>
          )}
        </section>
        <section className="panel">
          <div className="panel-head"><h3>{t("timeByTask")}</h3></div>
          {report.byTask.length === 0 ? <p className="empty">{t("timeNoEntries")}</p> : (
            <table className="plans compact">
              <thead><tr><th>{t("timeTask")}</th><th /><th className="r">{t("timeLogged")}</th><th className="r">{t("timePlanned")}</th></tr></thead>
              <tbody>{report.byTask.map((x) => (
                <tr key={x.taskId}>
                  <td>{taskOf.get(x.taskId)?.name || "—"}{x.logged > x.planned && <span className="pill bad over-tag">{t("timeOver")}</span>}{!projectId && <span className="small block">{projectOf.get(x.projectId)}</span>}</td>
                  <td className="w">{bar(x.logged, x.planned)}</td><td className={`r ${x.logged > x.planned ? "bad" : ""}`}>{hoursText(x.logged)}</td><td className="r">{hoursText(x.planned)}</td>
                </tr>
              ))}</tbody>
            </table>
          )}
        </section>
      </div>

      <section className="panel">
        <div className="panel-head"><h3>{t("timeEntriesTitle")}</h3><span className="small">{entries.length}</span></div>
        {entries.length === 0 ? <p className="empty">{t("timeNoEntries")}</p> : (
          <div className="table-wrap">
            <table className="plans compact">
              <thead><tr><th>{t("timeDate")}</th><th>{t("timeTask")}</th><th>{t("timePerson")}</th><th className="r">{t("timeHours")}</th><th>{t("timeNote")}</th><th /></tr></thead>
              <tbody>{entries.map((e) => {
                const x = taskOf.get(e.taskId);
                return (
                  <tr key={e.id}>
                    <td className="nw">{shortDate(lang, e.date)}</td>
                    <td>{x?.name || "—"}<span className="small block">{projectOf.get(x?.projectId ?? "")}</span></td>
                    <td>{personOf.get(e.resourceId)}</td>
                    <td className="r">{hoursText(e.minutes)}{e.overtime && <span className="pill warn over-tag">{t("timeOvertimeCheck")}</span>}</td>
                    <td>{e.note}</td>
                    <td className="acts"><button type="button" className="icon-btn danger" title={t("remove")} aria-label={t("remove")} onClick={() => apply((d) => removeTimeEntry(d, e.id))}><Trash2 size={15} /></button></td>
                  </tr>
                );
              })}</tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
