import { useState } from "react";
import { Clock, Copy, KeyRound, Mail, Plus, Send, Trash2, X } from "lucide-react";
import { memberUrl, type NoticeStatus } from "../cloud.ts";
import { digest, mailto } from "../team.ts";
import { shortDate, type Lang, type T } from "../i18n.ts";
import {
  MAX_PEOPLE, MAX_PROFILES, MAX_SHIFTS, addAbsence, addPerson, addProfile, addShift, hoursText, rangeMinutes, removeAbsence, removePerson, removeProfile, removeShift,
  renamePerson, renameProfile, setEmail, setProfile, updateShift, weekMinutes, type Range, type Shift,
} from "../model.ts";
import type { PlanStore } from "../store.ts";
import { todayLocal } from "../timeline.ts";
import { Cell } from "./PlanView.tsx";
import { ScheduleDialog, rangesText, toMinutes, toTime, weekSummary } from "./ScheduleDialog.tsx";

/** Personal links of the plan's people: each one opens that person's tasks, without an account. */
export interface Access { available: boolean; links: Record<string, string>; /** Emails the notices from the server; null where that is not set up, and the app opens the user's mail program. */ notify: ((resourceIds: string[]) => Promise<Record<string, NoticeStatus> | null>) | null; create: (resourceId: string) => Promise<void>; revoke: (resourceId: string) => Promise<void> }

const DAY = 1440;
/** A shift as the form shows it: when it starts and ends, and an optional pause in between. */
interface ShiftForm { from: number; to: number; pauseFrom: number | null; pauseTo: number | null }
const formOf = (ranges: Range[]): ShiftForm => ({ from: ranges[0]!.start, to: ranges[ranges.length - 1]!.end, pauseFrom: ranges.length > 1 ? ranges[0]!.end : null, pauseTo: ranges.length > 1 ? ranges[1]!.start : null });
/** Times typed on a clock, put in order from the start of the shift: anything at or before it is the next day. */
function rangesOf(f: ShiftForm): Range[] {
  const start = ((f.from % DAY) + DAY) % DAY;
  const after = (m: number) => { const x = ((m % DAY) + DAY) % DAY; return x <= start ? x + DAY : x; };
  const end = after(f.to);
  if (f.pauseFrom === null || f.pauseTo === null) return [{ start, end }];
  const a = after(f.pauseFrom), b = after(f.pauseTo);
  return a < b && b < end ? [{ start, end: a }, { start: b, end }] : [{ start, end }];
}

/** The team is made here: shifts, profiles and the people with their hours, time off and personal access. */
export function PeopleView({ store, t, lang, access }: { store: PlanStore; t: T; lang: Lang; access: Access }) {
  const { plan, computed, apply } = store;
  const result = computed.result;
  const today = todayLocal();
  const [name, setName] = useState("");
  const [profile, setProfileName] = useState("");
  const [shift, setShift] = useState({ name: "", from: "07:00", to: "15:00" });
  const [editing, setEditing] = useState<string | null>(null);
  const [absence, setAbsence] = useState<{ id: string; from: string; to: string; reason: string } | null>(null);
  const [badEmail, setBadEmail] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [notices, setNotices] = useState<Record<string, NoticeStatus | "sending">>({});
  const NOTICE = { sent: "ntSent", no_email: "ntNoEmail", limit: "ntLimit", address_limit: "ntAddressLimit", not_allowed: "ntNotAllowed", failed: "ntFailed" } as const;
  const notify = async (ids: string[]) => {
    if (!access.notify || !ids.length) return;
    setNotices((n) => ({ ...n, ...Object.fromEntries(ids.map((id) => [id, "sending" as const])) }));
    const r = await access.notify(ids);
    setNotices((n) => ({ ...n, ...Object.fromEntries(ids.map((id) => [id, r?.[id] ?? ("failed" as const)])) }));
  };
  const withEmail = plan.input.resources.filter((r) => plan.contacts?.[r.id]).map((r) => r.id);
  const copy = (key: string, text: string) => { void navigator.clipboard?.writeText(text).then(() => { setCopied(key); window.setTimeout(() => setCopied(null), 2000); }); };
  const shifts = plan.shifts ?? [];
  const profiles = plan.profiles ?? [];
  const shiftTime = (s: Shift, key: keyof ShiftForm, label: string, optional = false) => {
    const f = formOf(s.ranges);
    const v = f[key];
    return (
      <input type="time" className="cell boxed" step={900} aria-label={`${s.name}: ${label}`} value={v === null ? "" : toTime(v)} onChange={(e) => {
        const m = e.target.value ? toMinutes(e.target.value) : null;
        if (m === null && !optional) return;
        apply((p) => { if (!updateShift(p, s.id, { ranges: rangesOf({ ...f, [key]: m }) })) return false; });
      }} />
    );
  };

  return (
    <>
      <h2>{t("shiftsTitle")}</h2>
      <p className="lead">{t("shiftsLead")}</p>
      {shifts.length > 0 && (
        <div className="table-wrap">
          <table className="maint">
            <thead><tr><th>{t("shiftName")}</th><th>{t("from")}</th><th>{t("to")}</th><th colSpan={2}>{t("shiftPause")}</th><th className="num">{t("schHours")}</th><th /></tr></thead>
            <tbody>
              {shifts.map((s) => (
                <tr key={s.id}>
                  <td><Cell label={t("shiftName")} className="boxed" value={s.name} onCommit={(v) => apply((p) => { updateShift(p, s.id, { name: v }); })} /></td>
                  <td>{shiftTime(s, "from", t("from"))}</td>
                  <td>{shiftTime(s, "to", t("to"))}{s.ranges[s.ranges.length - 1]!.end > DAY && <span className="pill" title={t("shiftNextDay")}>+1</span>}</td>
                  <td>{shiftTime(s, "pauseFrom", t("shiftPause"), true)}</td>
                  <td>{shiftTime(s, "pauseTo", t("shiftPause"), true)}</td>
                  <td className="num">{hoursText(rangeMinutes(s.ranges))} h</td>
                  <td><button type="button" className="icon-btn danger" title={t("remove")} aria-label={`${t("remove")}: ${s.name}`} onClick={() => { if (window.confirm(t("shiftConfirm"))) apply((p) => removeShift(p, s.id)); }}><Trash2 size={15} /></button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {shifts.length < MAX_SHIFTS && (
        <form className="form-row" onSubmit={(e) => {
          e.preventDefault();
          const from = toMinutes(shift.from), to = toMinutes(shift.to);
          if (from === null || to === null) return;
          let ok = false;
          apply((p) => { ok = !!addShift(p, shift.name, rangesOf({ from, to, pauseFrom: null, pauseTo: null })); if (!ok) return false; });
          if (ok) setShift({ ...shift, name: "" });
        }}>
          <label className="field col grow">{t("shiftName")}<input className="cell boxed" maxLength={40} placeholder={t("shiftNameHint")} value={shift.name} onChange={(e) => setShift({ ...shift, name: e.target.value })} /></label>
          <label className="field col">{t("from")}<input type="time" className="cell boxed" step={900} required value={shift.from} onChange={(e) => setShift({ ...shift, from: e.target.value })} /></label>
          <label className="field col">{t("to")}<input type="time" className="cell boxed" step={900} required value={shift.to} onChange={(e) => setShift({ ...shift, to: e.target.value })} /></label>
          <button type="submit" className="btn" disabled={!shift.name.trim()}><Plus size={15} /> {t("shiftAdd")}</button>
        </form>
      )}

      <h2>{t("profilesTitle")}</h2>
      <p className="lead">{t("profilesLead")}</p>
      <div className="chips">
        {profiles.map((f) => (
          <span key={f.id} className="chip-edit">
            <Cell label={t("profilesTitle")} className="boxed" value={f.name} onCommit={(v) => apply((p) => renameProfile(p, f.id, v))} />
            <span className="small muted">{plan.input.resources.filter((r) => r.profile === f.id).length}</span>
            <button type="button" className="icon-btn" title={t("remove")} aria-label={`${t("remove")}: ${f.name}`} onClick={() => { if (window.confirm(t("profileConfirm"))) apply((p) => removeProfile(p, f.id)); }}><X size={13} /></button>
          </span>
        ))}
        {profiles.length < MAX_PROFILES && (
          <form className="chip-edit add" onSubmit={(e) => { e.preventDefault(); let ok = false; apply((p) => { ok = !!addProfile(p, profile); if (!ok) return false; }); if (ok) setProfileName(""); }}>
            <input className="cell boxed" maxLength={60} placeholder={t("profileNew")} aria-label={t("profileNew")} value={profile} onChange={(e) => setProfileName(e.target.value)} />
            <button type="submit" className="btn" disabled={!profile.trim()}><Plus size={15} /> {t("profileAdd")}</button>
          </form>
        )}
      </div>

      <div className="section-head">
        <h2>{t("peopleTitle")}</h2>
        {access.notify && withEmail.length > 1 && <button type="button" className="btn" data-keep disabled={withEmail.some((id) => notices[id] === "sending")} onClick={() => { if (window.confirm(t("confirmNotifyAll", { n: withEmail.length }))) void notify(withEmail); }}><Send size={14} /> {t("notifyAll")}</button>}
      </div>
      <p className="lead">{t("peopleLead")}</p>
      <div className="cards">
        {plan.input.resources.map((r) => {
          const own = plan.input.absences.filter((a) => a.resourceId === r.id);
          const email = plan.contacts?.[r.id] ?? "";
          const token = access.links[r.id];
          const message = () => digest(plan, result, r.id, today, t, lang, token ? memberUrl(token) : null);
          return (
            <div key={r.id} className="card">
              <div className="card-head">
                <Cell label={t("personName")} className="boxed grow" value={r.name} onCommit={(v) => apply((d) => renamePerson(d, r.id, v))} />
                <button type="button" className="icon-btn danger" title={t("remove")} aria-label={t("remove")} onClick={() => { if (window.confirm(t("confirmRemovePerson"))) { apply((d) => removePerson(d, r.id)); if (token) void access.revoke(r.id); } }}><Trash2 size={15} /></button>
              </div>
              <select className="cell boxed wide" aria-label={t("asgProfile")} value={r.profile ?? ""} onChange={(e) => apply((d) => { if (!setProfile(d, r.id, e.target.value || null)) return false; })}>
                <option value="">{t("profileNone")}</option>
                {profiles.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
              </select>
              <Cell label={t("email")} className="boxed wide" value={email} placeholder={t("emailPlaceholder")}
                onCommit={(v) => { let ok = false; apply((d) => { ok = setEmail(d, r.id, v); if (!ok) return false; }); setBadEmail(ok ? null : r.id); }} />
              {badEmail === r.id && <span className="small bad-text" role="alert">{t("errEmail")}</span>}
              <div className="card-actions">
                <button type="button" className="btn" data-keep disabled={!email || notices[r.id] === "sending"} title={!email ? t("notifyNoEmail") : access.notify ? t("notifyHintSend") : t("notifyHint")}
                  onClick={() => { if (access.notify) void notify([r.id]); else { const m = message(); window.location.href = mailto(email, m.subject, m.body); } }}>{access.notify ? <Send size={14} /> : <Mail size={14} />} {notices[r.id] === "sending" ? t("notifySending") : t("notify")}</button>
                <button type="button" className="icon-btn" data-keep title={t("notifyCopy")} aria-label={t("notifyCopy")} onClick={() => { const m = message(); copy(`m-${r.id}`, `${m.subject}\n\n${m.body}`); }}><Copy size={14} /></button>
                {copied === `m-${r.id}` && <span className="small">{t("shareCopied")}</span>}
              </div>
              {notices[r.id] && notices[r.id] !== "sending" && (
                <span className={`small ${notices[r.id] === "sent" ? "ok-text" : "bad-text"}`} role="status">
                  {t(NOTICE[notices[r.id] as NoticeStatus])}
                  {notices[r.id] !== "sent" && notices[r.id] !== "no_email" && email && <> <a className="link" href={(() => { const m = message(); return mailto(email, m.subject, m.body); })()}>{t("notifyOpenMail")}</a></>}
                </span>
              )}
              {notices[r.id] === "sent" && <span className="small muted">{t("ntSentHint")}</span>}
              <div className="card-label">{t("accessTitle")}</div>
              {!access.available ? <span className="small">{t("accessLocal")}</span> : token ? (
                <div className="card-actions">
                  <input className="cell boxed grow" readOnly aria-label={t("accessTitle")} value={memberUrl(token)} onFocus={(e) => e.target.select()} />
                  <button type="button" className="icon-btn" data-keep title={t("shareCopy")} aria-label={t("shareCopy")} onClick={() => copy(`l-${r.id}`, memberUrl(token))}><Copy size={14} /></button>
                  <button type="button" className="icon-btn danger" title={t("accessRevoke")} aria-label={t("accessRevoke")} disabled={busy} onClick={() => { if (!window.confirm(t("accessConfirm"))) return; setBusy(true); void access.revoke(r.id).finally(() => setBusy(false)); }}><Trash2 size={14} /></button>
                  {copied === `l-${r.id}` && <span className="small">{t("shareCopied")}</span>}
                </div>
              ) : <button type="button" className="link" disabled={busy} onClick={() => { setBusy(true); void access.create(r.id).finally(() => setBusy(false)); }}><KeyRound size={13} /> {t("accessCreate")}</button>}
              <div className="card-label">{t("schLabel")}</div>
              <div className="sched-sum">
                <span>{weekSummary(plan, r.id, lang)}</span>
                <span className="small muted">{t("weekH", { hours: hoursText(weekMinutes(plan, r.id)) })}{plan.schedules?.[r.id]?.holidays ? ` · ${t("schHolidaysShort")}` : ""}</span>
              </div>
              <button type="button" className="link edit-only" onClick={() => setEditing(r.id)}><Clock size={13} /> {t("schEdit")}</button>
              <div className="card-label">{t("absences")}</div>
              {own.map((a) => (
                <div key={a.id} className="absence">
                  <span>{shortDate(lang, a.from)} – {shortDate(lang, a.to)}{a.reason ? <em className="reason"> · {a.reason}</em> : null}</span>
                  <button type="button" className="icon-btn" title={t("remove")} aria-label={t("remove")} onClick={() => apply((d) => removeAbsence(d, a.id))}><X size={13} /></button>
                </div>
              ))}
              {absence?.id === r.id ? (
                <form className="absence-form" onSubmit={(e) => {
                  e.preventDefault();
                  let ok = false;
                  apply((d) => { ok = addAbsence(d, r.id, absence.from, absence.to, absence.reason); if (!ok) return false; });
                  if (ok) setAbsence(null);
                }}>
                  <label>{t("from")} <input type="date" className="cell boxed" required value={absence.from} onChange={(e) => setAbsence({ ...absence, from: e.target.value, to: absence.to < e.target.value ? e.target.value : absence.to })} /></label>
                  <label>{t("to")} <input type="date" className="cell boxed" required min={absence.from} value={absence.to} onChange={(e) => setAbsence({ ...absence, to: e.target.value })} /></label>
                  <label className="full">{t("absenceReason")} <input className="cell boxed" maxLength={80} placeholder={t("absenceReasonHint")} value={absence.reason} onChange={(e) => setAbsence({ ...absence, reason: e.target.value })} /></label>
                  <button type="submit" className="btn primary">{t("addAbsence")}</button>
                </form>
              ) : (
                <button type="button" className="link" onClick={() => setAbsence({ id: r.id, from: today, to: today, reason: "" })}><Plus size={13} /> {t("addAbsence")}</button>
              )}
            </div>
          );
        })}
        {plan.input.resources.length < MAX_PEOPLE && (
          <form className="card add" onSubmit={(e) => { e.preventDefault(); if (!name.trim()) return; apply((d) => { if (!addPerson(d, name)) return false; }); setName(""); }}>
            <input className="cell boxed grow" placeholder={t("personName")} aria-label={t("personName")} value={name} maxLength={80} onChange={(e) => setName(e.target.value)} />
            <button type="submit" className="btn primary" disabled={!name.trim()}><Plus size={15} /> {t("addPerson")}</button>
          </form>
        )}
      </div>
      {editing && <ScheduleDialog store={store} resourceId={editing} t={t} lang={lang} onClose={() => setEditing(null)} />}
    </>
  );
}
