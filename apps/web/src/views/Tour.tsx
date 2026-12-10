import { useEffect } from "react";
import { ArrowLeft, ArrowRight, Compass, X } from "lucide-react";
import type { Key, T } from "../i18n.ts";

export type TourTab = "plan" | "team" | "conflicts";
const STEPS: Array<{ tab: TourTab; title: Key; body: Key }> = [
  { tab: "plan", title: "tour1t", body: "tour1b" },
  { tab: "team", title: "tour2t", body: "tour2b" },
  { tab: "conflicts", title: "tour3t", body: "tour3b" },
  { tab: "conflicts", title: "tour4t", body: "tour4b" },
  { tab: "plan", title: "tour5t", body: "tour5b" },
];
export const TOUR_STEPS = STEPS.length;

const SEEN = "alinear.tour";
export const tourSeen = (): boolean => { try { return localStorage.getItem(SEEN) === "1"; } catch { return true; } };
export const markTourSeen = (): void => { try { localStorage.setItem(SEEN, "1"); } catch { /* private mode */ } };

/**
 * A one-minute walk through what the product is about, on the plan that is open: hours instead of dates, the team's
 * load, conflicts in words, and ways out that change nothing until applied. It is a card in a corner, not a modal:
 * the screen under it stays usable, and each step moves to the section it talks about.
 */
export function Tour({ t, step, onStep, onTab, onClose }: { t: T; step: number; onStep: (n: number) => void; onTab: (tab: TourTab) => void; onClose: () => void }) {
  const s = STEPS[step]!;
  useEffect(() => { onTab(s.tab); }, [s.tab, step, onTab]);
  const last = step === STEPS.length - 1;
  return (
    <aside className="tour" role="dialog" aria-label={t("tourStart")}>
      <div className="tour-head">
        <span className="tour-icon"><Compass size={15} /></span>
        <span className="small">{t("tourStep", { n: step + 1, total: STEPS.length })}</span>
        <span className="spacer" />
        <button type="button" className="icon-btn" title={t("tourSkip")} aria-label={t("tourSkip")} onClick={onClose}><X size={15} /></button>
      </div>
      <strong>{t(s.title)}</strong>
      <p>{t(s.body)}</p>
      <div className="tour-foot">
        <span className="tour-dots" aria-hidden="true">{STEPS.map((_, i) => <i key={i} className={i === step ? "on" : ""} />)}</span>
        <span className="spacer" />
        {step > 0 && <button type="button" className="btn" onClick={() => onStep(step - 1)}><ArrowLeft size={14} /> {t("tourBack")}</button>}
        <button type="button" className="btn primary" onClick={() => (last ? onClose() : onStep(step + 1))}>{last ? t("tourDone") : t("tourNext")} {!last && <ArrowRight size={14} />}</button>
      </div>
    </aside>
  );
}
