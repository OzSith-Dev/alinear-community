import { useCallback, useEffect, useState } from "react";
import { FilePlus2, Trash2 } from "lucide-react";
import { MAX_PLANS, createPlan, deletePlan, listPlans, type PlanInfo } from "../cloud.ts";
import type { Key, Lang, T } from "../i18n.ts";
import { emptyPlan, isPlan, type Plan } from "../model.ts";
import { samplePlan } from "../sample.ts";
import { loadLocalPlan } from "../store.ts";
import { todayLocal } from "../timeline.ts";

/** The plans of the signed-in account: open, create (empty, from the sample or from this browser) and delete. */
export function PlansView({ t, lang, onOpen }: { t: T; lang: Lang; onOpen: (id: string) => void }) {
  const [plans, setPlans] = useState<PlanInfo[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<Key | null>(null);
  const local = loadLocalPlan();

  const refresh = useCallback(async () => {
    const list = await listPlans();
    if (list) setPlans(list); else setError("errNetwork");
  }, []);
  useEffect(() => { void refresh(); }, [refresh]);

  const create = async (plan: Plan) => {
    setBusy(true); setError(null);
    const r = await createPlan(plan);
    setBusy(false);
    if ("id" in r) onOpen(r.id);
    else setError(r.error === "limit" ? "planLimit" : "errGeneric");
  };
  const full = (plans?.length ?? 0) >= MAX_PLANS;
  const when = (iso: string) => new Intl.DateTimeFormat(lang === "es" ? "es-CL" : "en-GB", { dateStyle: "medium", timeStyle: "short" }).format(new Date(iso));

  return (
    <div className="page narrow">
      <h2>{t("myPlans")}</h2>
      {error && <div className="notice bad" role="alert">{t(error, { n: MAX_PLANS })}</div>}
      {plans === null ? <p className="empty">{t("loading")}</p> : plans.length === 0 ? <p className="empty">{t("noPlans")}</p> : (
        <ul className="plan-list">
          {plans.map((p) => (
            <li key={p.id}>
              <button type="button" className="plan-open" onClick={() => onOpen(p.id)}>
                <strong>{p.name}</strong>
                <span className="small">{t("updated")} {when(p.updatedAt)}</span>
              </button>
              <button type="button" className="icon-btn danger" title={t("deletePlan")} aria-label={t("deletePlan")} onClick={async () => {
                if (!window.confirm(t("confirmDeletePlan"))) return;
                if (await deletePlan(p.id)) void refresh(); else setError("errGeneric");
              }}><Trash2 size={15} /></button>
            </li>
          ))}
        </ul>
      )}
      {full ? <p className="small">{t("planLimit", { n: MAX_PLANS })}</p> : (
        <div className="form-row actions">
          <button type="button" className="btn primary" disabled={busy || plans === null} onClick={() => void create(samplePlan(todayLocal(), lang))}><FilePlus2 size={15} /> {t("createSample")}</button>
          <button type="button" className="btn" disabled={busy || plans === null} onClick={() => void create(emptyPlan(t("createPlan"), todayLocal()))}>{t("createPlan")}</button>
          {isPlan(local) && <button type="button" className="btn" disabled={busy || plans === null} onClick={() => void create(local)}>{t("importLocal")}</button>}
        </div>
      )}
    </div>
  );
}
