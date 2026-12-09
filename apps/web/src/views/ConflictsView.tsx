import { useState } from "react";
import { ArrowRight, CircleCheck, Lightbulb, TriangleAlert } from "lucide-react";
import { shortDate, type Lang, type T } from "../i18n.ts";
import { hoursText, type Overload } from "../model.ts";
import type { PlanStore } from "../store.ts";
import { applySolution, suggest, type Outcome, type Solution } from "../tracking.ts";

/** The over-allocations of the whole plan. Suggestions are simulated on a copy; only "Apply" changes the plan. */
export function ConflictsView({ store, overloads, onGoTo, t, lang }: {
  store: PlanStore; overloads: Overload[]; onGoTo: (projectId: string, taskId: string) => void; t: T; lang: Lang;
}) {
  const { plan, apply } = store;
  const person = new Map(plan.input.resources.map((r) => [r.id, r.name] as const));
  const task = new Map(plan.input.tasks.map((x) => [x.id, x] as const));
  const project = new Map(plan.input.projects.map((p) => [p.id, p.name] as const));
  // Suggestions belong to one version of the plan: a change discards them.
  const [open, setOpen] = useState<{ plan: typeof plan; key: string; options: Outcome[] } | null>(null);
  const keyOf = (o: Overload) => `${o.resourceId}:${o.from}`;

  const describe = (s: Solution): string => {
    const name = (id: string) => task.get(id)?.name || "—";
    if (s.kind === "wait") return t("solWait", { task: name(s.taskId), after: name(s.afterId) });
    if (s.kind === "share") return t("solShare", { person: person.get(s.resourceId) ?? "?", percent: s.percent, task: name(s.taskId) });
    return t("solHandover", { task: name(s.taskId), from: person.get(s.fromId) ?? "?", to: person.get(s.toId) ?? "?" });
  };

  return (
    <div className="page narrow">
      <h2>{t("conflictsTitle")}</h2>
      <p className="lead">{t("conflictsLead")}</p>
      {overloads.length === 0 ? (
        <div className="all-good"><CircleCheck size={22} /><div><strong>{t("noConflicts")}</strong><p>{t("noConflictsBody")}</p></div></div>
      ) : overloads.map((o) => {
        const shown = open && open.plan === plan && open.key === keyOf(o) ? open.options : null;
        return (
          <div key={keyOf(o)} className="conflict">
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
            {!shown ? (
              <button type="button" className="btn suggest edit-only" onClick={() => setOpen({ plan, key: keyOf(o), options: suggest(plan, o) })}><Lightbulb size={15} /> {t("solSuggest")}</button>
            ) : shown.length === 0 ? <p className="small sol-none">{t("solNone")}</p> : (
              <div className="solutions">
                <p className="small">{t("solHint")}</p>
                {shown.map((x, i) => (
                  <div key={i} className="solution">
                    <div>
                      <strong>{describe(x.solution)}</strong>
                      <span className="small block">
                        {t("solResult", { conflicts: x.conflicts, excess: hoursText(x.excessMinutes) })} · {x.finishDelta > 0 ? t("solLater", { n: x.finishDelta }) : x.finishDelta < 0 ? t("solEarlier", { n: -x.finishDelta }) : t("solSame")}
                      </span>
                    </div>
                    <button type="button" className="btn primary" onClick={() => { apply((d) => { if (!applySolution(d, x.solution)) return false; }); setOpen(null); }}>{t("solApply")}</button>
                  </div>
                ))}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
