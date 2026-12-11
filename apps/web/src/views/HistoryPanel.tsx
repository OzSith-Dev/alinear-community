import { useEffect, useMemo, useState } from "react";
import { CalendarClock, History, TriangleAlert, X } from "lucide-react";
import { listEvents } from "../cloud.ts";
import { loadLocalHistory, type Change, type HistoryEvent } from "../history.ts";
import { shortDate, type Key, type Lang, type T } from "../i18n.ts";

const LABEL: Record<Change["k"], Key> = {
  plan_renamed: "hPlanRenamed", project_added: "hProjectAdded", project_removed: "hProjectRemoved", project_renamed: "hProjectRenamed",
  project_start: "hProjectStart", task_added: "hTaskAdded", task_removed: "hTaskRemoved", task_renamed: "hTaskRenamed", task_hours: "hTaskHours",
  task_progress: "hTaskProgress", task_people: "hTaskPeople", task_after: "hTaskAfter", task_moved: "hTaskMoved", task_milestone: "hTaskMilestone",
  task_dates: "hTaskDates", tasks_reordered: "hReordered", person_added: "hPersonAdded", person_removed: "hPersonRemoved",
  person_renamed: "hPersonRenamed", person_capacity: "hPersonCapacity", person_email: "hPersonEmail", person_profile: "hPersonProfile", reserve_set: "hReserve", absence_added: "hAbsenceAdded",
  absence_removed: "hAbsenceRemoved", time_logged: "hTimeLogged", time_removed: "hTimeRemoved", settings: "hSettings", baseline_set: "hBaselineSet",
  baseline_cleared: "hBaselineCleared", commitment_added: "hCommitAdded", commitment_removed: "hCommitRemoved", commitment_date: "hCommitDate",
  remaining_set: "hRemaining", question_added: "hQuestionAdded", question_removed: "hQuestionRemoved",
};
const TONE: Partial<Record<Change["k"], string>> = {
  project_added: "add", task_added: "add", person_added: "add", absence_added: "add", time_logged: "add", question_added: "add",
  project_removed: "del", task_removed: "del", person_removed: "del", absence_removed: "del", time_removed: "del", question_removed: "del",
};
const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** "8 h → 12 h", "Ana → Ana, Luis", "— → 40 %": the value before and after, in the unit of that kind of change. */
function values(c: Change, t: T, lang: Lang): { from?: string; to?: string } {
  const show = (v: string | undefined): string | undefined => {
    if (v === undefined) return undefined;
    if (v === "") return "—";
    if (DATE.test(v)) return shortDate(lang, v);
    if (c.k === "task_hours" || c.k === "remaining_set" || c.k === "reserve_set") return `${v} h`;
    if (c.k === "task_progress") return `${v} %`;
    return v;
  };
  if (c.k === "task_milestone") return { to: c.to === "on" ? t("hOn") : t("hOff") };
  if (c.k === "time_logged" || c.k === "time_removed") return { to: `${c.from ?? "?"} · ${c.to ?? "0"} h` };
  if (c.k === "absence_added" || c.k === "absence_removed") return { to: `${show(c.from)} – ${show(c.to)}` };
  if (c.k === "plan_renamed" || c.k === "project_renamed" || c.k === "task_renamed" || c.k === "person_renamed") return { from: show(c.from) ?? "—" };
  const out: { from?: string; to?: string } = {};
  const from = show(c.from), to = show(c.to);
  if (from !== undefined) out.from = from;
  if (to !== undefined) out.to = to;
  return out;
}

/** The history of the plan, newest first, by day: who saved, what changed and where the end date and conflicts stood. */
export function HistoryPanel({ cloudId, refreshKey, t, lang, onClose }: { cloudId: string | null; refreshKey: number; t: T; lang: Lang; onClose: () => void }) {
  const [events, setEvents] = useState<HistoryEvent[] | null | "error">(null);

  useEffect(() => {
    if (!cloudId) { setEvents(loadLocalHistory()); return; }
    let alive = true;
    listEvents(cloudId).then((l) => { if (alive) setEvents(l ?? "error"); }).catch(() => { if (alive) setEvents("error"); });
    return () => { alive = false; };
  }, [cloudId, refreshKey]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const days = useMemo(() => {
    const out: Array<{ day: string; items: Array<HistoryEvent & { prev: HistoryEvent | undefined }> }> = [];
    if (!Array.isArray(events)) return out;
    events.forEach((e, i) => {
      const d = new Date(e.at);
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
      const last = out[out.length - 1];
      const item = { ...e, prev: events[i + 1] };
      if (last && last.day === key) last.items.push(item); else out.push({ day: key, items: [item] });
    });
    return out;
  }, [events]);

  const time = (iso: string) => new Date(iso).toLocaleTimeString(lang === "es" ? "es-CL" : "en-GB", { hour: "2-digit", minute: "2-digit" });

  return (
    <aside className="history" aria-label={t("histTitle")}>
      <div className="history-head">
        <span className="tour-icon"><History size={15} /></span>
        <div><strong>{t("histTitle")}</strong><span className="small">{t("histLead")}</span></div>
        <button type="button" className="icon-btn" title={t("close")} aria-label={t("close")} onClick={onClose}><X size={16} /></button>
      </div>
      <div className="history-body">
        {events === null ? <p className="empty">{t("loading")}</p>
          : events === "error" ? <p className="empty">{t("errNetwork")}</p>
          : events.length === 0 ? <p className="empty">{t("histEmpty")}</p>
          : days.map((g) => (
            <section key={g.day}>
              <h4>{shortDate(lang, g.day)}</h4>
              <ol>
                {g.items.map((e) => {
                  const moved = e.prev && e.prev.after.finish !== e.after.finish && e.after.finish;
                  const later = moved && e.prev?.after.finish ? e.after.finish! > e.prev.after.finish : false;
                  const conflictsChanged = e.prev && e.prev.after.conflicts !== e.after.conflicts;
                  return (
                    <li key={e.id} className="h-event">
                      <div className="h-who"><span className="h-avatar">{(e.actor || t("histYou")).slice(0, 1).toUpperCase()}</span><strong>{e.actor || t("histYou")}</strong><span className="small">{time(e.at)}</span></div>
                      <ul>
                        {e.changes.map((c, i) => {
                          const v = values(c, t, lang);
                          return (
                            <li key={i} className={TONE[c.k] ?? ""}>
                              <span className="h-label">{t(LABEL[c.k])}</span>
                              {c.what && c.what !== "—" && <b>{c.what}</b>}
                              {(v.from !== undefined || v.to !== undefined) && (
                                <span className="h-val">{v.from !== undefined && <s>{v.from}</s>}{v.from !== undefined && v.to !== undefined && " → "}{v.to !== undefined && <span>{v.to}</span>}</span>
                              )}
                            </li>
                          );
                        })}
                        {e.more > 0 && <li className="small muted">{t("histMore", { n: e.more })}</li>}
                      </ul>
                      {(moved || conflictsChanged) && (
                        <div className="h-effect">
                          {moved && <span className={`pill ${later ? "warn" : "ok"}`}><CalendarClock size={11} /> {t("histFinish")}: {shortDate(lang, e.prev?.after.finish ?? null)} → {shortDate(lang, e.after.finish)}</span>}
                          {conflictsChanged && <span className={`pill ${e.after.conflicts > (e.prev?.after.conflicts ?? 0) ? "bad" : "ok"}`}><TriangleAlert size={11} /> {t("histConflicts")}: {e.prev?.after.conflicts} → {e.after.conflicts}</span>}
                        </div>
                      )}
                    </li>
                  );
                })}
              </ol>
            </section>
          ))}
      </div>
    </aside>
  );
}
