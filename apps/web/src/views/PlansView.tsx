import { useCallback, useEffect, useMemo, useState } from "react";
import { BellRing, Clock, FilePlus2, FolderKanban, FolderOpen, Gauge, LayoutDashboard, Plus, Sparkles, Trash2, TriangleAlert, Upload, UserX } from "lucide-react";
import { MAX_PLANS, aiAvailable, createPlan, deletePlan, listAlerts, listPlansWithDocs, renamePlan, type Alert, type PlanInfo } from "../cloud.ts";
import { shortDate, type Key, type Lang, type T } from "../i18n.ts";
import { emptyPlan, hoursText, isPlan, planStats, type Plan, type PlanStats } from "../model.ts";
import { samplePlan } from "../sample.ts";
import { loadLocalPlan } from "../store.ts";
import { todayLocal } from "../timeline.ts";
import { DraftDialog } from "./DraftDialog.tsx";
import { EditableName } from "./EditableName.tsx";
import { whenText } from "./VigiaView.tsx";

type Entry = PlanInfo & { stats: PlanStats | null };
const TONES = ["teal", "violet", "amber"] as const;

/** The plans of the signed-in account with their figures: open, create (empty, sample or from this browser), delete. */
export function PlansView({ t, lang, actor, onOpen }: { t: T; lang: Lang; actor: string; onOpen: (id: string, vigia?: boolean) => void }) {
  const [plans, setPlans] = useState<Entry[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<Key | null>(null);
  const local = useMemo(() => loadLocalPlan(), []);
  const [canDraft, setCanDraft] = useState(false);
  const [drafting, setDrafting] = useState(false);
  useEffect(() => { let on = true; void aiAvailable().then((ok) => { if (on) setCanDraft(ok); }); return () => { on = false; }; }, []);
  const closeDraft = useCallback(() => setDrafting(false), []);

  const refresh = useCallback(async () => {
    const list = await listPlansWithDocs().catch(() => null);
    if (!list) { setError("errNetwork"); return; }
    setPlans(list.map(({ plan, ...info }) => ({ ...info, stats: plan ? planStats(plan) : null })));
  }, []);
  useEffect(() => { void refresh(); }, [refresh]);
  const [alerts, setAlerts] = useState<Alert[]>([]);
  useEffect(() => { let on = true; void listAlerts().then((l) => { if (on && l) setAlerts(l); }).catch(() => undefined); return () => { on = false; }; }, []);

  const create = async (plan: Plan) => {
    setBusy(true); setError(null);
    const r = await createPlan(plan).catch(() => ({ error: "failed" as const }));
    setBusy(false);
    if ("id" in r) onOpen(r.id);
    else setDrafting(false);
    if (!("id" in r)) setError(r.error === "limit" ? "planLimit" : "errGeneric");
  };

  const total = useMemo(() => {
    const list = (plans ?? []).flatMap((p) => (p.stats ? [p.stats] : []));
    const work = list.reduce((n, s) => n + s.workMinutes, 0);
    return {
      work, tasks: list.reduce((n, s) => n + s.tasks, 0),
      progress: work > 0 ? Math.round(list.reduce((n, s) => n + s.progress * s.workMinutes, 0) / work) : 0,
      conflicts: list.reduce((n, s) => n + s.conflicts, 0), unassigned: list.reduce((n, s) => n + s.unassigned, 0),
    };
  }, [plans]);

  const count = plans?.length ?? 0;
  const full = count >= MAX_PLANS;
  const off = busy || plans === null;
  const when = (iso: string) => new Intl.DateTimeFormat(lang === "es" ? "es-CL" : "en-GB", { dateStyle: "medium", timeStyle: "short" }).format(new Date(iso));
  const num = (n: number) => new Intl.NumberFormat(lang === "es" ? "es-CL" : "en-GB", { maximumFractionDigits: 1 }).format(n);

  const health = (s: PlanStats): { cls: string; text: string } => {
    if (s.tasks === 0) return { cls: "muted", text: t("healthEmpty") };
    if (s.conflicts > 0) return { cls: "bad", text: t("healthConflicts", { n: s.conflicts }) };
    if (s.unassigned > 0) return { cls: "warn", text: t("healthUnassigned", { n: s.unassigned }) };
    if (s.progress >= 100) return { cls: "done", text: t("healthDone") };
    return { cls: "ok", text: t("healthOk") };
  };

  return (
    <div className="page dash">
      <div className="dash-head">
        <span className="dash-icon"><LayoutDashboard size={20} /></span>
        <div className="dash-title"><h2>{t("myPlans")}</h2><p className="small">{t("plansLead")}</p></div>
        <span className="spacer" />
        {!full && (
          <div className="dash-actions">
            <button type="button" className="btn primary" disabled={off} onClick={() => void create(emptyPlan(t("createPlan"), todayLocal()))}><Plus size={15} /> {t("createPlan")}</button>
            {canDraft && <button type="button" className="btn ai" disabled={off} onClick={() => setDrafting(true)}><Sparkles size={15} /> {t("aiCreate")}</button>}
            <button type="button" className="btn" disabled={off} onClick={() => void create(samplePlan(todayLocal(), lang))}><FilePlus2 size={15} /> {t("createSample")}</button>
            {isPlan(local) && <button type="button" className="btn" disabled={off} onClick={() => void create(local)}><Upload size={15} /> {t("importLocal")}</button>}
          </div>
        )}
      </div>
      {error && <div className="notice bad" role="alert">{t(error, { n: MAX_PLANS })}</div>}
      {drafting && <DraftDialog t={t} lang={lang} busy={busy} onCreate={(plan) => void create(plan)} onClose={closeDraft} />}

      <div className="kpis">
        <div className="kpi teal"><span className="kpi-icon"><FolderKanban size={18} /></span><div><span className="kpi-label">{t("kpiPlans")}</span><strong>{count}</strong><span className="kpi-sub">{t("kpiOf", { n: MAX_PLANS })}</span></div></div>
        <div className="kpi violet"><span className="kpi-icon"><Clock size={18} /></span><div><span className="kpi-label">{t("kpiHours")}</span><strong>{num(total.work / 60)} h</strong><span className="kpi-sub">{t("kpiTasks", { n: total.tasks })}</span></div></div>
        <div className="kpi green"><span className="kpi-icon"><Gauge size={18} /></span><div><span className="kpi-label">{t("kpiProgress")}</span><strong>{total.progress} %</strong><span className="kpi-sub">{t("kpiProgressSub")}</span></div></div>
        <div className={`kpi ${total.conflicts ? "red" : "slate"}`}><span className="kpi-icon"><TriangleAlert size={18} /></span><div><span className="kpi-label">{t("kpiConflicts")}</span><strong>{total.conflicts}</strong><span className="kpi-sub">{t("kpiConflictsSub")}</span></div></div>
        <div className={`kpi ${total.unassigned ? "amber" : "slate"}`}><span className="kpi-icon"><UserX size={18} /></span><div><span className="kpi-label">{t("kpiUnassigned")}</span><strong>{total.unassigned}</strong><span className="kpi-sub">{t("kpiUnassignedSub")}</span></div></div>
      </div>

      {alerts.length > 0 && (
        <section className="panel inbox">
          <div className="panel-head"><h3><BellRing size={16} /> {t("inboxTitle")}</h3><span className="small">{t("inboxLead")}</span></div>
          <ul>
            {alerts.map((a) => {
              const plan = plans?.find((p) => p.id === a.planId);
              const d = a.detail;
              return (
                <li key={`${a.planId}:${a.commitmentId}`} className={a.status}>
                  <div>
                    <span className="vg-kicker">{a.status === "at_risk" ? t("vgStillInTime") : a.status === "no_way" ? t("vgNoWayOut") : t("vgAsk")}{!a.seen && <span className="pill warn">{t("inboxNew")}</span>}</span>
                    <strong>{d.name}</strong>
                    <span className="small">{plan?.name ?? "—"} · {t("vgPromised")}: {whenText(lang, d.promised)}</span>
                    <span>
                      {a.status === "needs_update" ? `${t("vgNeedsUpdate")}: ${d.tasks.join(", ")}`
                        : <>{d.gapMinutes > 0 && t("inboxGap", { hours: hoursText(d.gapMinutes) })}{d.option && d.decideBy ? ` ${t(d.option.share ? "inboxOptionShare" : "inboxOption", { task: d.option.task, to: d.option.to, date: whenText(lang, d.decideBy) })}` : d.firstViable ? ` ${t("vgFirstViable", { date: whenText(lang, d.firstViable) })}` : ""}</>}
                    </span>
                    <span className="small muted">{a.source === "schedule" ? t("inboxBySchedule") : t("inboxByChange")} · {when(a.firstSeen)}</span>
                  </div>
                  <button type="button" className="btn primary" onClick={() => onOpen(a.planId, true)}>{t("inboxOpen")}</button>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      <section className="panel">
        <div className="panel-head"><h3>{t("planList")}</h3><span className="small">{count} / {MAX_PLANS}</span></div>
        {plans === null ? <p className="empty">{t("loading")}</p> : plans.length === 0 ? <p className="empty">{t("noPlans")}</p> : (
          <div className="table-wrap">
            <table className="plans">
              <thead>
                <tr><th>{t("colPlan")}</th><th /><th>{t("colProgress")}</th><th className="r">{t("colHours")}</th><th>{t("colStart")}</th><th>{t("colFinish")}</th><th>{t("colUpdated")}</th><th /></tr>
              </thead>
              <tbody>
                {plans.map((p, i) => {
                  const s = p.stats;
                  const h = s ? health(s) : null;
                  return (
                    <tr key={p.id}>
                      <td>
                        <div className="plan-cell">
                          <span className={`plan-dot ${TONES[i % TONES.length]}`} aria-hidden="true" onClick={() => onOpen(p.id)}><FolderKanban size={15} /></span>
                          <span>
                            <EditableName className="plan-title" value={p.name} label={t("renamePlan")} onOpen={() => onOpen(p.id)} onCommit={async (name) => {
                              setPlans((list) => list?.map((x) => (x.id === p.id ? { ...x, name } : x)) ?? list);
                              if (!(await renamePlan(p.id, name, actor).catch(() => false))) setError("errGeneric");
                              void refresh();
                            }} />
                            {s && <span className="small">{t("planSub", { projects: s.projects, tasks: s.tasks, people: s.people })}</span>}
                          </span>
                        </div>
                      </td>
                      <td>{h && <span className={`pill ${h.cls}`}>{h.text}</span>}</td>
                      <td>{s && <span className="prog"><span className={`prog-bar ${TONES[i % TONES.length]}`}><i style={{ width: `${s.progress}%` }} /></span><b>{s.progress} %</b></span>}</td>
                      <td className="r">{s ? num(s.workMinutes / 60) : "—"}</td>
                      <td className="nw">{shortDate(lang, s?.start ?? null)}</td>
                      <td className="nw">{shortDate(lang, s?.finish ?? null)}</td>
                      <td className="nw small">{when(p.updatedAt)}</td>
                      <td className="acts">
                        <button type="button" className="btn primary" onClick={() => onOpen(p.id)}><FolderOpen size={15} /> {t("openPlan")}</button>
                        <button type="button" className="icon-btn danger" title={t("deletePlan")} aria-label={t("deletePlan")} onClick={async () => {
                          if (!window.confirm(t("confirmDeletePlan"))) return;
                          if (await deletePlan(p.id)) void refresh(); else setError("errGeneric");
                        }}><Trash2 size={15} /></button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        {full && <p className="small limit-note">{t("planLimit", { n: MAX_PLANS })}</p>}
      </section>
    </div>
  );
}
