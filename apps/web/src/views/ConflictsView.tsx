import { ArrowRight, CircleCheck, TriangleAlert } from "lucide-react";
import { shortDate, type Lang, type T } from "../i18n.ts";
import { hoursText, type Overload, type Plan } from "../model.ts";

/** The over-allocations of the whole plan. Nothing here changes the plan: the person in charge decides. */
export function ConflictsView({ plan, overloads, onGoTo, t, lang }: {
  plan: Plan; overloads: Overload[]; onGoTo: (projectId: string, taskId: string) => void; t: T; lang: Lang;
}) {
  const person = new Map(plan.input.resources.map((r) => [r.id, r.name] as const));
  const task = new Map(plan.input.tasks.map((x) => [x.id, x] as const));
  const project = new Map(plan.input.projects.map((p) => [p.id, p.name] as const));

  return (
    <div className="page narrow">
      <h2>{t("conflictsTitle")}</h2>
      <p className="lead">{t("conflictsLead")}</p>
      {overloads.length === 0 ? (
        <div className="all-good"><CircleCheck size={22} /><div><strong>{t("noConflicts")}</strong><p>{t("noConflictsBody")}</p></div></div>
      ) : overloads.map((o, i) => (
        <div key={i} className="conflict">
          <div className="conflict-head">
            <TriangleAlert size={17} className="bad" />
            <strong>{t("conflictRow", { name: person.get(o.resourceId) ?? "?", demand: hoursText(o.peakDemand), capacity: hoursText(o.peakCapacity) })}</strong>
            {o.projectIds.length > 1 && <span className="badge">{t("acrossProjects")}</span>}
          </div>
          <div className="conflict-meta">
            {shortDate(lang, o.from)}{o.to !== o.from ? ` – ${shortDate(lang, o.to)}` : ""} · {t("conflictPeriod", { days: o.days, excess: hoursText(o.excessMinutes) })}
          </div>
          <ul>
            {o.taskIds.map((id) => {
              const x = task.get(id);
              if (!x) return null;
              return (
                <li key={id}>
                  <span className="pj">{project.get(x.projectId)}</span>
                  <span className="tk">{x.name || "—"}</span>
                  <button type="button" className="link" onClick={() => onGoTo(x.projectId, id)}>{t("goToTask")} <ArrowRight size={13} /></button>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </div>
  );
}
