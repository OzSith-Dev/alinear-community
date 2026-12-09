import { useCallback, useEffect, useMemo, useState } from "react";
import { Send } from "lucide-react";
import { memberPlan, memberPost, memberUpdates, type Update } from "../cloud.ts";
import { shortDate, type Key, type Lang, type T } from "../i18n.ts";
import { compute, hoursText, parseHours, type Plan } from "../model.ts";
import { STATE_KEY, memberTasks, type MemberState } from "../team.ts";
import { todayLocal } from "../timeline.ts";
import { Thread } from "./Thread.tsx";

const TONE: Record<MemberState, string> = { overdue: "bad", active: "ok", upcoming: "muted", done: "done" };

/**
 * The page behind a personal link: a person's own tasks in a plan, with a form to report hours and progress and a
 * conversation with the lead on each task. No account. Nothing here changes the plan: the lead takes the reports in.
 */
export function MemberView({ link, t, lang, onLang }: { link: string; t: T; lang: Lang; onLang: (l: Lang) => void }) {
  const today = todayLocal();
  const [state, setState] = useState<{ plan: Plan; resourceId: string } | null | "loading">("loading");
  const [updates, setUpdates] = useState<Update[]>([]);
  const [taskId, setTaskId] = useState<string | null>(null);
  const [form, setForm] = useState({ date: today, hours: "", percent: "", body: "" });
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ key: Key; bad: boolean } | null>(null);

  const refresh = useCallback(async () => {
    const p = await memberPlan(link).catch(() => undefined);
    if (p === undefined) return;
    setState(p);
    if (p) { const u = await memberUpdates(link, p.resourceId).catch(() => null); if (u) setUpdates(u); }
  }, [link]);
  useEffect(() => {
    void refresh();
    const h = window.setInterval(() => { if (document.visibilityState === "visible") void refresh(); }, 30_000);
    return () => window.clearInterval(h);
  }, [refresh]);

  const plan = state && state !== "loading" ? state.plan : null;
  const resourceId = state && state !== "loading" ? state.resourceId : "";
  const tasks = useMemo(() => (plan ? memberTasks(plan, compute(plan).result, resourceId, today) : []), [plan, resourceId, today]);
  const selected = tasks.find((x) => x.taskId === taskId) ?? null;
  const person = plan?.input.resources.find((r) => r.id === resourceId);
  /** Hours reported but not yet taken into the plan by the lead. */
  const waiting = (id: string) => updates.filter((u) => u.taskId === id && u.author === "member" && !u.applied).reduce((s, u) => s + u.minutes, 0);

  const send = async () => {
    if (!selected) return;
    const minutes = parseHours(form.hours);
    const pct = form.percent.trim() === "" ? null : Number(form.percent.replace("%", ""));
    if (minutes === null || minutes > 24 * 60 || (pct !== null && (!Number.isInteger(pct) || pct < 0 || pct > 100))) { setNote({ key: "mbBad", bad: true }); return; }
    if (!minutes && pct === null && !form.body.trim()) { setNote({ key: "mbEmpty", bad: true }); return; }
    setBusy(true);
    const ok = await memberPost(link, { taskId: selected.taskId, body: form.body, minutes, percent: pct, date: minutes ? form.date : null }).catch(() => false);
    setBusy(false);
    setNote(ok ? { key: "mbSent", bad: false } : { key: "errGeneric", bad: true });
    if (ok) { setForm({ date: today, hours: "", percent: "", body: "" }); await refresh(); }
  };

  if (state === "loading") return <div className="center-screen">{t("loading")}</div>;
  if (!plan) return <div className="center-screen col"><p>{t("mbMissing")}</p><a className="btn primary" href="/">{t("sharedOpen")}</a></div>;

  const open = tasks.filter((x) => x.state !== "done");
  return (
    <div className="member">
      <header className="top">
        <div className="brand"><img src="/favicon.svg" alt="" width={24} height={24} /><span>Alinear <em>Community</em></span></div>
        <span className="plan-name" title={plan.name}>{plan.name}</span>
        <span className="spacer" />
        <div className="seg" role="group" aria-label="Language">
          <button type="button" className={lang === "en" ? "on" : ""} onClick={() => onLang("en")}>EN</button>
          <button type="button" className={lang === "es" ? "on" : ""} onClick={() => onLang("es")}>ES</button>
        </div>
      </header>
      <div className="page dash">
        <div className="dash-head"><div className="dash-title"><h2>{t("mbHello", { name: person?.name ?? "" })}</h2><p className="small">{t("mbLead")}</p></div></div>
        <div className="kpis">
          <div className="kpi teal"><div><span className="kpi-label">{t("mbOpen")}</span><strong>{open.length}</strong></div></div>
          <div className={`kpi ${open.some((x) => x.state === "overdue") ? "red" : "slate"}`}><div><span className="kpi-label">{t("stOverdue")}</span><strong>{open.filter((x) => x.state === "overdue").length}</strong></div></div>
          <div className="kpi violet"><div><span className="kpi-label">{t("timePlanned")}</span><strong>{hoursText(tasks.reduce((s, x) => s + x.plannedMinutes, 0))} h</strong></div></div>
          <div className="kpi green"><div><span className="kpi-label">{t("timeLogged")}</span><strong>{hoursText(tasks.reduce((s, x) => s + x.loggedMinutes, 0))} h</strong></div></div>
        </div>

        <div className="progress-cols">
          <section className="panel">
            <div className="panel-head"><h3>{t("mbTasks")}</h3></div>
            {tasks.length === 0 ? <p className="empty">{t("pgNoTasks")}</p> : (
              <ul className="task-cards">
                {tasks.map((x) => (
                  <li key={x.taskId}>
                    <button type="button" className={`task-card ${selected?.taskId === x.taskId ? "sel" : ""}`} onClick={() => { setTaskId(x.taskId); setNote(null); setForm((f) => ({ ...f, percent: "" })); }}>
                      <span className="task-card-head"><strong>{x.name || t("taskNamePlaceholder")}</strong><span className={`pill ${TONE[x.state]}`}>{t(STATE_KEY[x.state])}</span></span>
                      <span className="small">{x.projectName} · {shortDate(lang, x.start)} – {shortDate(lang, x.finish)}</span>
                      <span className="prog"><span className={`prog-bar ${x.state === "overdue" ? "red" : "teal"}`}><i style={{ width: `${x.percent}%` }} /></span>{x.percent}%</span>
                      <span className="small">{hoursText(x.loggedMinutes)} / {hoursText(x.plannedMinutes)} h{waiting(x.taskId) > 0 ? ` · ${t("mbWaiting", { h: hoursText(waiting(x.taskId)) })}` : ""}</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="panel">
            <div className="panel-head"><h3>{selected ? selected.name || t("taskNamePlaceholder") : t("mbReport")}</h3></div>
            {!selected ? <p className="empty">{t("mbPick")}</p> : (
              <>
                <form className="report-form" onSubmit={(e) => { e.preventDefault(); void send(); }}>
                  <label className="field col">{t("timeDate")}<input type="date" className="cell boxed" max={today} value={form.date} onChange={(e) => setForm({ ...form, date: e.target.value || today })} /></label>
                  <label className="field col">{t("mbHours")}<input className="cell boxed" inputMode="decimal" placeholder="0" value={form.hours} onChange={(e) => setForm({ ...form, hours: e.target.value })} /></label>
                  <label className="field col">{t("mbPercent")}<input className="cell boxed" inputMode="numeric" placeholder={`${selected.percent}%`} value={form.percent} onChange={(e) => setForm({ ...form, percent: e.target.value })} /></label>
                  <label className="field col full">{t("mbMessage")}<textarea className="cell boxed" rows={3} maxLength={1000} placeholder={t("mbMessageHint")} value={form.body} onChange={(e) => setForm({ ...form, body: e.target.value })} /></label>
                  {note && <div className={`notice full ${note.bad ? "bad" : "ok"}`} role={note.bad ? "alert" : "status"}>{t(note.key)}</div>}
                  <button type="submit" className="btn primary" disabled={busy}><Send size={14} /> {t("thSend")}</button>
                </form>
                <h4>{t("pgConversation")}</h4>
                <Thread items={updates.filter((u) => u.taskId === selected.taskId)} me="member" memberName={person?.name ?? ""} t={t} lang={lang} />
              </>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
