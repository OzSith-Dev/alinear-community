import { useCallback, useEffect, useMemo, useState } from "react";
import { CheckCheck, MessageSquare, RefreshCw, Send } from "lucide-react";
import { listUpdates, markApplied, postAnswer, type Update } from "../cloud.ts";
import { shortDate, type Lang, type T } from "../i18n.ts";
import { applyReport, hoursText } from "../model.ts";
import type { PlanStore } from "../store.ts";
import { STATE_KEY, memberTasks, type MemberState } from "../team.ts";
import { todayLocal } from "../timeline.ts";
import { Thread } from "./Thread.tsx";

const TONE: Record<MemberState, string> = { overdue: "bad", active: "ok", upcoming: "muted", done: "done" };
const isReport = (u: Update): boolean => u.author === "member" && (u.minutes > 0 || u.percent !== null);

/**
 * The lead's side of team progress: each person's tasks, what they reported and the conversation on each task.
 * A report changes nothing until the lead takes it into the plan.
 */
export function ProgressView({ store, cloudId, t, lang }: { store: PlanStore; cloudId: string | null; t: T; lang: Lang }) {
  const { plan, computed, apply } = store;
  const today = todayLocal();
  const people = plan.input.resources;
  const [personId, setPersonId] = useState(people[0]?.id ?? "");
  const person = people.find((r) => r.id === personId) ?? people[0];
  const [taskId, setTaskId] = useState<string | null>(null);
  const [updates, setUpdates] = useState<Update[]>([]);
  const [failed, setFailed] = useState(false);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(async () => {
    if (!cloudId) return;
    const r = await listUpdates(cloudId).catch(() => null);
    if (r) { setUpdates(r); setFailed(false); } else setFailed(true);
  }, [cloudId]);
  useEffect(() => {
    void refresh();
    const h = window.setInterval(() => { if (document.visibilityState === "visible") void refresh(); }, 30_000);
    return () => window.clearInterval(h);
  }, [refresh]);

  const tasks = useMemo(() => (person ? memberTasks(plan, computed.result, person.id, today) : []), [plan, computed, person, today]);
  const pending = useMemo(() => updates.filter((u) => isReport(u) && !u.applied), [updates]);
  const pendingOf = (resourceId: string, task?: string) => pending.filter((u) => u.resourceId === resourceId && (!task || u.taskId === task));
  const selected = tasks.find((x) => x.taskId === taskId) ?? null;
  const thread = selected && person ? updates.filter((u) => u.taskId === selected.taskId && u.resourceId === person.id) : [];

  /** Takes reports into the plan (hours to the time log, progress to the task) and marks them as taken. */
  const take = async (list: Update[]) => {
    if (!list.length) return;
    setBusy(true);
    const done: string[] = [];
    apply((d) => {
      for (const u of list) {
        if (applyReport(d, { taskId: u.taskId, resourceId: u.resourceId, minutes: u.minutes, percent: u.percent, date: u.date, note: u.body }, today) === null) done.push(u.id);
      }
      if (!done.length) return false;
    });
    if (done.length) await markApplied(done).catch(() => false);
    await refresh();
    setBusy(false);
  };

  const answer = async () => {
    if (!cloudId || !person || !selected || !text.trim()) return;
    setBusy(true);
    if (await postAnswer(cloudId, person.id, selected.taskId, text).catch(() => false)) setText("");
    await refresh();
    setBusy(false);
  };

  if (!people.length) return <div className="page"><h2>{t("pgTitle")}</h2><p className="empty">{t("noPeople")}</p></div>;

  return (
    <div className="page dash">
      <div className="dash-head">
        <div className="dash-title"><h2>{t("pgTitle")}</h2><p className="small">{t("pgLead")}</p></div>
        <span className="spacer" />
        {cloudId && pending.length > 0 && <button type="button" className="btn primary edit-only" disabled={busy} onClick={() => void take(pending)}><CheckCheck size={15} /> {t("pgTakeAll", { n: pending.length })}</button>}
        {cloudId && <button type="button" className="icon-btn" data-keep title={t("refresh")} aria-label={t("refresh")} onClick={() => void refresh()}><RefreshCw size={15} /></button>}
      </div>
      {!cloudId && <div className="notice">{t("pgLocal")}</div>}
      {failed && <div className="notice bad" role="alert">{t("errNetwork")}</div>}

      <div className="project-bar flat">
        {people.map((r) => {
          const n = pendingOf(r.id).length;
          return <button key={r.id} type="button" className={`chip ${r.id === person?.id ? "on" : ""}`} onClick={() => { setPersonId(r.id); setTaskId(null); }}>{r.name}{n > 0 && <span className="count">{n}</span>}</button>;
        })}
      </div>

      <div className="progress-cols">
        <section className="panel">
          <div className="panel-head"><h3>{t("pgTasksOf", { name: person?.name ?? "" })}</h3></div>
          {tasks.length === 0 ? <p className="empty">{t("pgNoTasks")}</p> : (
            <table className="plans compact pick">
              <thead><tr><th>{t("colTask")}</th><th>{t("colFinish")}</th><th className="r">{t("colHours")}</th><th>{t("colDone")}</th><th /></tr></thead>
              <tbody>
                {tasks.map((x) => {
                  const n = pendingOf(person!.id, x.taskId).length;
                  const msgs = updates.filter((u) => u.taskId === x.taskId && u.resourceId === person!.id).length;
                  return (
                    <tr key={x.taskId} className={selected?.taskId === x.taskId ? "sel" : ""} onClick={() => setTaskId(x.taskId)}>
                      <td><button type="button" className="row-btn"><strong>{x.name || t("taskNamePlaceholder")}</strong><span className="small">{x.projectName}</span></button></td>
                      <td className="nw">{shortDate(lang, x.finish)} <span className={`pill ${TONE[x.state]}`}>{t(STATE_KEY[x.state])}</span></td>
                      <td className="r nw">{hoursText(x.loggedMinutes)} / {hoursText(x.plannedMinutes)} h</td>
                      <td className="w"><span className="prog"><span className={`prog-bar ${x.state === "overdue" ? "red" : "teal"}`}><i style={{ width: `${x.percent}%` }} /></span>{x.percent}%</span></td>
                      <td className="nw r">{n > 0 && <span className="pill warn">{t("pgToTake", { n })}</span>} {msgs > 0 && <span className="small"><MessageSquare size={12} /> {msgs}</span>}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </section>

        <section className="panel">
          <div className="panel-head"><h3>{selected ? selected.name || t("taskNamePlaceholder") : t("pgConversation")}</h3></div>
          {!selected ? <p className="empty">{t("pgPick")}</p> : !cloudId ? <p className="empty">{t("pgLocal")}</p> : (
            <>
              <Thread items={thread} me="owner" memberName={person?.name ?? ""} t={t} lang={lang} />
              {pendingOf(person!.id, selected.taskId).length > 0 && (
                <button type="button" className="btn primary edit-only" disabled={busy} onClick={() => void take(pendingOf(person!.id, selected.taskId))}><CheckCheck size={15} /> {t("pgTake")}</button>
              )}
              <form className="answer edit-only" onSubmit={(e) => { e.preventDefault(); void answer(); }}>
                <textarea className="cell boxed" rows={2} maxLength={1000} placeholder={t("pgAnswer", { name: person?.name ?? "" })} aria-label={t("pgAnswer", { name: person?.name ?? "" })} value={text} onChange={(e) => setText(e.target.value)} />
                <button type="submit" className="btn primary" disabled={busy || !text.trim()}><Send size={14} /> {t("thSend")}</button>
              </form>
            </>
          )}
        </section>
      </div>
    </div>
  );
}
