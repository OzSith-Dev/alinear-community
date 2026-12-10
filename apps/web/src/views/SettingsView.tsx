import { useState } from "react";
import { Link2 } from "lucide-react";
import type { Lang, T } from "../i18n.ts";
import { emptyPlan, setQueue, setSettings, type WorkSettings } from "../model.ts";
import { samplePlan } from "../sample.ts";
import type { PlanStore } from "../store.ts";
import { todayLocal } from "../timeline.ts";
import { Cell } from "./PlanView.tsx";
import { PeopleView, type Access } from "./PeopleView.tsx";

const toTime = (m: number) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
const toMinutes = (v: string) => { const [h, m] = v.split(":").map(Number); return Number.isFinite(h) && Number.isFinite(m) ? h! * 60 + m! : null; };

/** A working week is valid when the day, the break and the Friday close are in order. */
function valid(s: WorkSettings): boolean {
  return s.dayStart < s.dayEnd && s.breakStart <= s.breakEnd && s.breakStart >= s.dayStart && s.breakEnd <= s.dayEnd && s.fridayEnd > s.dayStart && s.fridayEnd <= s.dayEnd;
}

export interface Sharing { available: boolean; token: string | null; set: (on: boolean) => Promise<void> }

export function SettingsView({ store, t, lang, onLang, share, access }: { store: PlanStore; t: T; lang: Lang; onLang: (l: Lang) => void; share: Sharing; access: Access }) {
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);
  const link = share.token ? `${window.location.origin}/?share=${share.token}` : "";
  const toggle = async (on: boolean) => { setBusy(true); await share.set(on); setBusy(false); setCopied(false); };
  const { plan, apply, replace } = store;
  const s = plan.settings;
  const time = (key: "dayStart" | "dayEnd" | "breakStart" | "breakEnd" | "fridayEnd") => (
    <label className="field col">{t(key)}
      <input type="time" className="cell boxed" step={900} value={toTime(s[key])} onChange={(e) => {
        const m = toMinutes(e.target.value);
        if (m === null || !valid({ ...s, [key]: m })) return;
        apply((d) => setSettings(d, { [key]: m }));
      }} />
    </label>
  );

  return (
    <div className="page narrow settings">
      <h2>{t("planSection")}</h2>
      <div className="form-row">
        <label className="field col grow">{t("planName")}
          <Cell label={t("planName")} className="boxed" value={plan.name} onCommit={(v) => { if (v.trim()) apply((d) => { d.name = v.trim().slice(0, 120); }); }} />
        </label>
        <label className="field col">{t("language")}
          <select className="cell boxed" value={lang} onChange={(e) => onLang(e.target.value as Lang)}>
            <option value="en">English</option>
            <option value="es">Español</option>
          </select>
        </label>
      </div>

      <label className="check queue-toggle"><input type="checkbox" checked={!!plan.queue} onChange={(e) => apply((d) => setQueue(d, e.target.checked))} /> <span><strong>{t("queueLabel")}</strong><span className="small block">{t("queueHint")}</span></span></label>

      <h2>{t("settingsTitle")}</h2>
      <div className="form-row">{time("dayStart")}{time("breakStart")}{time("breakEnd")}{time("dayEnd")}{time("fridayEnd")}</div>
      <div className="form-row">
        <label className="field col">{t("holidays")}
          <select className="cell boxed" value={s.holidays} onChange={(e) => apply((d) => setSettings(d, { holidays: e.target.value as WorkSettings["holidays"] }))}>
            <option value="CL">{t("holidaysCL")}</option>
            <option value="none">{t("holidaysNone")}</option>
          </select>
        </label>
      </div>

      <PeopleView store={store} t={t} lang={lang} access={access} />

      <h2>{t("shareTitle")}</h2>
      {!share.available ? <p className="lead">{t("shareLocal")}</p> : (
        <>
          <p className="lead">{t("shareLead")}</p>
          {share.token ? (
            <div className="form-row">
              <input className="cell boxed grow" readOnly aria-label={t("shareTitle")} value={link} onFocus={(e) => e.target.select()} />
              <button type="button" className="btn primary" onClick={() => { void navigator.clipboard?.writeText(link).then(() => setCopied(true)); }}><Link2 size={15} /> {t(copied ? "shareCopied" : "shareCopy")}</button>
              <button type="button" className="btn" disabled={busy} onClick={() => void toggle(false)}>{t("shareOff")}</button>
            </div>
          ) : <div className="form-row"><button type="button" className="btn primary" disabled={busy} onClick={() => void toggle(true)}><Link2 size={15} /> {t("shareOn")}</button></div>}
        </>
      )}

      <div className="form-row actions">
        <button type="button" className="btn" onClick={() => { if (window.confirm(t("confirmSample"))) replace(samplePlan(todayLocal(), lang)); }}>{t("loadSample")}</button>
        <button type="button" className="btn" onClick={() => { if (window.confirm(t("confirmEmpty"))) replace(emptyPlan(plan.name, todayLocal())); }}>{t("newPlan")}</button>
      </div>
    </div>
  );
}
