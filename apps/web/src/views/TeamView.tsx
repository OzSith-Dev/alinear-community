import { useMemo } from "react";
import { UsersRound } from "lucide-react";
import { isoWeekday, resourceIntervalsOn, totalMinutes } from "@alinear/scheduling";
import { monthLabel, shortDate, type Lang, type T } from "../i18n.ts";
import { calendarOf, hoursText, parseHours, profileName, reserveOf, setReserve, weekMinutes } from "../model.ts";
import type { PlanStore } from "../store.ts";
import { daysOf, rangeOf, todayLocal } from "../timeline.ts";
import { Cell } from "./PlanView.tsx";

const CELL_W = 30;

/**
 * Who works on a project and with how many hours a day set aside for it, by person and by profile; below, the
 * day-by-day load of each person over every project of the plan. The team itself is made in Settings.
 */
export function TeamView({ store, projectId, onProject, onManage, t, lang }: { store: PlanStore; projectId: string; onProject: (id: string) => void; onManage: () => void; t: T; lang: Lang }) {
  const { plan, computed, apply } = store;
  const result = computed.result;
  const today = todayLocal();
  const range = useMemo(() => rangeOf(result, [today]), [result, today]);
  const days = useMemo(() => daysOf(range), [range]);
  const project = plan.input.projects.find((p) => p.id === projectId) ?? plan.input.projects[0];
  const pid = project?.id ?? "";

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
      const calendar = calendarOf(plan, r.id);
      map.set(r.id, days.map((d) => totalMinutes(resourceIntervalsOn(calendar, own, d))));
    }
    return map;
  }, [plan, days]);

  // Per person, in this project: hours planned, days that ask for more than was set aside, days where the
  // reservations of every project together are more than the person's day.
  const rows = useMemo(() => {
    const planned = new Map<string, number>();
    for (const a of Object.values(result.assignments)) {
      if (a.projectId !== pid) continue;
      planned.set(a.resourceId, (planned.get(a.resourceId) ?? 0) + a.distribution.reduce((s, d) => s + d.minutes, 0));
    }
    const over = new Map<string, number>(), tooMuch = new Map<string, number>();
    for (const c of result.conflicts) {
      if (c.code === "demand_overflow" && c.scope === "project" && c.projectId === pid) over.set(c.resourceId, (over.get(c.resourceId) ?? 0) + 1);
      if (c.code === "reservation_overflow" && c.projectIds.includes(pid)) tooMuch.set(c.resourceId, (tooMuch.get(c.resourceId) ?? 0) + 1);
    }
    return plan.input.resources.map((r) => {
      const reserve = reserveOf(plan, pid, r.id);
      return { id: r.id, name: r.name, profile: profileName(plan, r.id), week: weekMinutes(plan, r.id), reserve, planned: planned.get(r.id) ?? 0, over: reserve ? over.get(r.id) ?? 0 : 0, tooMuch: tooMuch.get(r.id) ?? 0 };
    });
  }, [plan, result, pid]);

  const byProfile = useMemo(() => {
    const map = new Map<string, { people: string[]; reserve: number; planned: number }>();
    for (const r of rows) {
      if (!r.reserve && !r.planned) continue;
      const g = map.get(r.profile) ?? map.set(r.profile, { people: [], reserve: 0, planned: 0 }).get(r.profile)!;
      g.people.push(r.name); g.reserve += r.reserve ?? 0; g.planned += r.planned;
    }
    return [...map.entries()].sort((a, b) => (a[0] ? 0 : 1) - (b[0] ? 0 : 1) || a[0].localeCompare(b[0]));
  }, [rows]);

  const months = useMemo(() => {
    const out: Array<{ label: string; span: number }> = [];
    days.forEach((d, i) => {
      if (i === 0 || d.endsWith("-01")) out.push({ label: monthLabel(lang, d), span: 1 });
      else out[out.length - 1]!.span++;
    });
    return out;
  }, [days, lang]);

  return (
    <div className="page">
      <div className="section-head first">
        <h2>{t("teamTitle")}</h2>
        <button type="button" className="btn edit-only" onClick={onManage}><UsersRound size={15} /> {t("asgManage")}</button>
      </div>
      <p className="lead">{t("teamHint")}</p>

      {plan.input.resources.length === 0 ? <p className="empty">{t("noPeople")}</p> : (
        <>
          {plan.input.projects.length > 1 && (
            <div className="seg projects" role="group" aria-label={t("asgProject")}>
              {plan.input.projects.map((p) => <button key={p.id} type="button" className={p.id === pid ? "on" : ""} aria-pressed={p.id === pid} onClick={() => onProject(p.id)}>{p.name}</button>)}
            </div>
          )}
          <div className="table-wrap">
            <table className="maint assign">
              <thead>
                <tr><th>{t("asgPerson")}</th><th>{t("asgProfile")}</th><th className="num">{t("schLabel")}</th><th className="num">{t("asgReserve")}</th><th className="num">{t("asgPlanned")}</th><th>{t("asgState")}</th></tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id} className={!r.reserve && !r.planned ? "idle" : ""}>
                    <th>{r.name}</th>
                    <td>{r.profile || <span className="muted">{t("profileNone")}</span>}</td>
                    <td className="num">{t("weekH", { hours: hoursText(r.week) })}</td>
                    <td className="num">
                      <Cell label={`${r.name}: ${t("asgReserve")}`} className="boxed tiny" align="right" value={r.reserve ? hoursText(r.reserve) : ""} placeholder={t("asgReserveNone")}
                        onCommit={(v) => { const m = v.trim() ? parseHours(v) : 0; if (m !== null) apply((p) => { if (!setReserve(p, pid, r.id, m || null)) return false; }); }} />
                    </td>
                    <td className="num">{r.planned ? `${hoursText(r.planned)} h` : "—"}</td>
                    <td>
                      {r.over > 0 && <span className="pill bad">{t("asgOver", { n: r.over })}</span>}
                      {r.tooMuch > 0 && <span className="pill warn">{t("asgTooMuch", { n: r.tooMuch })}</span>}
                      {!r.over && !r.tooMuch && (r.reserve || r.planned ? <span className="pill ok">{t("asgOk")}</span> : <span className="small muted">{t("asgIdle")}</span>)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {byProfile.length > 0 && (
            <div className="profile-sum" aria-label={t("asgByProfile")}>
              <span className="card-label">{t("asgByProfile")}</span>
              {byProfile.map(([name, g]) => (
                <span key={name || "-"} className="profile-chip" title={g.people.join(", ")}>
                  <strong>{name || t("profileNone")}</strong>
                  <span>{g.people.length} · {g.reserve ? t("asgSumReserve", { hours: hoursText(g.reserve) }) : t("asgSumNoReserve")} · {t("asgSumPlanned", { hours: hoursText(g.planned) })}</span>
                </span>
              ))}
            </div>
          )}

          <div className="section-head"><h3>{t("loadTitle")}</h3></div>
          <p className="lead">{t("loadHint")}</p>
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
          <div className="legend">
            <span><i className="sw low" /> &lt; 40%</span><span><i className="sw mid" /> 40–85%</span><span><i className="sw full" /> 85–100%</span><span><i className="sw over" /> &gt; 100%</span><span><i className="sw off" /> {t("off")}</span>
          </div>
        </>
      )}
    </div>
  );
}
