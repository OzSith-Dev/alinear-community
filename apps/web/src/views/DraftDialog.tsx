import { useEffect, useMemo, useRef, useState } from "react";
import { RefreshCw, Sparkles, TriangleAlert, X } from "lucide-react";
import { requestDraft } from "../cloud.ts";
import { PROMPT_MAX, PROMPT_MIN, draftRows, planFromDraft, type Draft } from "../draft.ts";
import { shortDate, type Key, type Lang, type T } from "../i18n.ts";
import { planStats, type Plan } from "../model.ts";
import { todayLocal } from "../timeline.ts";

const EXAMPLES: Key[] = ["aiEx1", "aiEx2", "aiEx3"];

/**
 * Describe a project in a sentence, get a draft from the model, and decide. The draft is built into a plan here in
 * the browser and run through the scheduling engine, so the preview already says when it would end and whether it
 * asks anyone for more hours than they have. Nothing is saved until "Create this plan".
 */
export function DraftDialog({ t, lang, busy, onCreate, onClose }: { t: T; lang: Lang; busy: boolean; onCreate: (plan: Plan) => void; onClose: () => void }) {
  const [text, setText] = useState("");
  const [state, setState] = useState<"idle" | "working">("idle");
  const [error, setError] = useState<Key | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const box = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    box.current?.focus();
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    document.addEventListener("keydown", esc);
    return () => document.removeEventListener("keydown", esc);
  }, [onClose]);

  const built = useMemo(() => {
    if (!draft) return null;
    const plan = planFromDraft(draft, todayLocal(), t("createPlan"));
    return { plan, rows: draftRows(draft), stats: planStats(plan) };
  }, [draft, t]);

  const request = text.replace(/\s+/g, " ").trim();
  const generate = async () => {
    if (state === "working") return;
    if (request.length < PROMPT_MIN) { setError("aiErrShort"); return; }
    setState("working"); setError(null);
    const r = await requestDraft(request, lang);
    setState("idle");
    if ("draft" in r) setDraft(r.draft);
    else setError(r.error === "limit" ? "aiErrLimit" : r.error === "sign_in" ? "errGeneric" : "aiErrFailed");
  };

  return (
    <div className="modal-back" onPointerDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="modal" role="dialog" aria-modal="true" aria-labelledby="ai-title">
        <div className="modal-head">
          <span className="feature-icon"><Sparkles size={18} /></span>
          <div><h3 id="ai-title">{t("aiTitle")}</h3><p className="small">{t("aiLead")}</p></div>
          <button type="button" className="icon-btn" title={t("aiDiscard")} aria-label={t("aiDiscard")} onClick={onClose}><X size={16} /></button>
        </div>

        <textarea ref={box} className="cell boxed" rows={3} maxLength={PROMPT_MAX} placeholder={t("aiPlaceholder")} value={text} disabled={state === "working"}
          onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) void generate(); }} />
        {!draft && (
          <div className="ai-examples">
            <span className="small">{t("aiTry")}</span>
            {EXAMPLES.map((k) => <button key={k} type="button" className="chip" disabled={state === "working"} onClick={() => { setText(t(k)); box.current?.focus(); }}>{t(k)}</button>)}
          </div>
        )}
        {error && <div className="notice bad" role="alert">{t(error)}</div>}

        {built && (
          <div className="ai-preview">
            <div className="ai-facts">
              <strong>{built.plan.name}</strong>
              <span className="small">
                {t("aiSummary", { tasks: built.stats.tasks, hours: Math.round(built.stats.workMinutes / 60), people: built.stats.people })}
                {built.stats.finish && <> · {t("aiEnds", { date: shortDate(lang, built.stats.finish) })}</>}
              </span>
              {built.stats.conflicts > 0
                ? <span className="pill bad"><TriangleAlert size={12} /> {t("aiConflicts", { n: built.stats.conflicts })}</span>
                : <span className="pill ok">{t("aiFits")}</span>}
            </div>
            <div className="table-wrap ai-table">
              <table className="plans compact">
                <thead><tr><th className="r">#</th><th>{t("colTask")}</th><th className="r">{t("colHours")}</th><th>{t("colPeople")}</th><th>{t("colAfter")}</th></tr></thead>
                <tbody>
                  {built.rows.map((r) => (
                    <tr key={r.row} className={r.phase ? "phase" : ""}>
                      <td className="r small">{r.row}</td>
                      <td>{r.phase ? <strong>{r.name}</strong> : <span className="ai-task">{r.name}</span>}</td>
                      <td className="r">{r.hours ?? ""}</td>
                      <td>{r.who}</td>
                      <td className="small">{r.after.join(", ")}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="small">{t("aiNote")}</p>
          </div>
        )}

        <div className="modal-foot">
          <button type="button" className="btn" onClick={onClose}>{t("aiDiscard")}</button>
          <span className="spacer" />
          <button type="button" className={`btn${built ? "" : " primary"}`} disabled={state === "working" || busy} onClick={() => void generate()}>
            {built ? <RefreshCw size={15} /> : <Sparkles size={15} />} {state === "working" ? t("aiGenerating") : built ? t("aiAgain") : t("aiGenerate")}
          </button>
          {built && <button type="button" className="btn primary" disabled={state === "working" || busy} onClick={() => onCreate(built.plan)}>{t("aiAccept")}</button>}
        </div>
      </div>
    </div>
  );
}
