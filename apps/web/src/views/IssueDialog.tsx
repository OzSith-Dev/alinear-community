import { useEffect, useMemo } from "react";
import { AlertTriangle, ArrowRight, Check, Eye, X } from "lucide-react";
import type { T } from "../i18n.ts";
import type { Issue, Plan } from "../model.ts";
import { waysOut, type Fix, type Way } from "../vigia-issues.ts";

/** Vigía on one row: what does not hold together, and the ways out it has tried and found to work. */
export function IssueDialog({ plan, title, issues, text, stamp, readOnly, onApply, onVigia, onClose, t }: {
  plan: Plan; title: string; issues: Issue[]; text: (issue: Issue) => string; stamp: (dt: string | null | undefined) => string;
  readOnly: boolean; onApply: (fix: Fix) => void; onVigia?: (() => void) | undefined; onClose: () => void; t: T;
}) {
  const found = useMemo(() => issues.map((issue) => ({ issue, ways: waysOut(plan, issue) })), [plan, issues]);
  useEffect(() => {
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [onClose]);
  const task = (id: string): string => `«${plan.input.tasks.find((x) => x.id === id)?.name || "—"}»`;
  const person = (id: string): string => plan.input.resources.find((r) => r.id === id)?.name ?? "?";
  const label = (fix: Fix): string => (fix.kind === "after" ? t("wayAfter", { task: task(fix.taskId), other: task(fix.afterId) })
    : fix.kind === "share" ? t("wayShare", { person: person(fix.resourceId), percent: fix.parts[0]?.percent ?? 50, tasks: fix.parts.map((p) => task(p.taskId)).join(", ") })
    : fix.kind === "handover" ? t("wayHandover", { to: person(fix.toId), from: person(fix.fromId), task: task(fix.taskId) })
    : t("wayFreeStart"));
  const effect = (w: Way): string => (!w.end.to || w.end.to === w.end.from ? t("wayEndSame", { date: stamp(w.end.to) })
    : t(w.end.to < (w.end.from ?? "") ? "wayEndSooner" : "wayEndLater", { to: stamp(w.end.to), from: stamp(w.end.from) }));
  return (
    <div className="modal-back" role="presentation" onPointerDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="modal issue-dialog" role="dialog" aria-modal="true" aria-labelledby="issue-title">
        <div className="modal-head">
          <span className="feature-icon"><Eye size={18} /></span>
          <div><h3 id="issue-title">{t("vgTitle")} · {title}</h3><p className="small">{t("wayLead")}</p></div>
          <button type="button" className="icon-btn" title={t("wayClose")} aria-label={t("wayClose")} onClick={onClose}><X size={16} /></button>
        </div>
        {found.map(({ issue, ways }, i) => (
          <section key={i} className="issue-block">
            <p className="issue-what"><AlertTriangle size={15} /> <span>{text(issue)}</span></p>
            {ways.length ? (
              <ul className="ways">
                {ways.map((w, j) => (
                  <li key={j} className={j === 0 ? "way best" : "way"}>
                    <div className="way-body">
                      <b>{label(w.fix)}</b>
                      <span className="small">{effect(w)}{w.cleared ? "" : ` ${t("wayPartial")}`}</span>
                    </div>
                    {j === 0 && <span className="way-tag"><Check size={11} /> {t("wayBest")}</span>}
                    {!readOnly && <button type="button" className={j === 0 ? "btn primary" : "btn"} onClick={() => onApply(w.fix)}>{t("wayApply")}</button>}
                  </li>
                ))}
              </ul>
            ) : <p className="small way-none">{t("wayNone")}</p>}
          </section>
        ))}
        <div className="modal-foot">
          <span className="small">{t("wayFoot")}</span>
          <span className="spacer" />
          {onVigia && <button type="button" className="btn" onClick={onVigia}>{t("wayOpenVigia")} <ArrowRight size={14} /></button>}
        </div>
      </div>
    </div>
  );
}
