import { useMemo, useState } from "react";
import { Copy, KeyRound, Mail, Plus, Send, Trash2, X } from "lucide-react";
import { memberUrl, type NoticeStatus } from "../cloud.ts";
import { digest, mailto } from "../team.ts";
import { isoWeekday, resourceIntervalsOn, totalMinutes } from "@alinear/scheduling";
import { monthLabel, shortDate, type Lang, type T } from "../i18n.ts";
import { MAX_PEOPLE, addAbsence, addPerson, calendarOf, capacityOf, hoursText, parseHours, removeAbsence, removePerson, renamePerson, setCapacity, setEmail } from "../model.ts";
import type { PlanStore } from "../store.ts";
import { daysOf, rangeOf, todayLocal } from "../timeline.ts";
import { Cell } from "./PlanView.tsx";

const CELL_W = 30;

/** Personal links of the plan's people: each one opens that person's tasks, without an account. */
export interface Access { available: boolean; links: Record<string, string>; /** Emails the notices from the server; null where that is not set up, and the app opens the user's mail program. */ notify: ((resourceIds: string[]) => Promise<Record<string, NoticeStatus> | null>) | null; create: (resourceId: string) => Promise<void>; revoke: (resourceId: string) => Promise<void> }

/** Per person and day: minutes asked by every project of the plan, against the minutes the person has. */
export function TeamView({ store, t, lang, access }: { store: PlanStore; t: T; lang: Lang; access: Access }) {
  const { plan, computed, apply } = store;
  const result = computed.result;
  const today = todayLocal();
  const range = useMemo(() => rangeOf(result, [today]), [result, today]);
  const days = useMemo(() => daysOf(range), [range]);
  const weekdays = useMemo(() => [1, 2, 3, 4, 5].map((d) => new Intl.DateTimeFormat(lang, { weekday: "short", timeZone: "UTC" }).format(new Date(Date.UTC(2024, 0, d)))), [lang]);
  const [name, setName] = useState("");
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

  const demand = useMemo(() => {
    const map = new Map<string, Map<string, number>>();
    for (const a of Object.values(result.assignments)) {
      const per = map.get(a.resourceId) ?? map.set(a.resourceId, new Map()).get(a.resourceId)!;
      for (const d of a.distribution) per.set(d.date, (per.get(d.date) ?? 0) + d.minutes);
    }
    return map;
  }, [result]);

  const capacity = useMemo(() => {
    const map = new Map<string, number[]>();
    for (const r of plan.input.resources) {
      const own = plan.input.absences.filter((a) => a.resourceId === r.id);
      const calendar = calendarOf(plan, r.id);
      map.set(r.id, days.map((d) => totalMinutes(resourceIntervalsOn(calendar, own, d))));
    }
    return map;
  }, [plan, days]);

  const months = useMemo(() => {
    const out: Array<{ label: string; span: number }> = [];
    days.forEach((d, i) => {
      if (i === 0 || d.endsWith("-01")) out.push({ label: monthLabel(lang, d), span: 1 });
      else out[out.length - 1]!.span++;
    });
    return out;
  }, [days, lang]);

  const submitPerson = () => {
    if (!name.trim()) return;
    apply((d) => { if (!addPerson(d, name)) return false; });
    setName("");
  };

  return (
    <div className="page">
      <h2>{t("teamTitle")}</h2>
      <p className="lead">{t("teamHint")}</p>

      {plan.input.resources.length === 0 ? <p className="empty">{t("noPeople")}</p> : (
        <div className="heat-wrap">
          <table className="heat">
            <thead>
              <tr>
                <th className="who" rowSpan={2}>{t("team")}</th>
                {months.map((m, i) => <th key={i} colSpan={m.span} className="month">{m.span >= 4 ? m.label : ""}</th>)}
              </tr>
              <tr>
                {days.map((d) => <th key={d} className={`d ${d === today ? "today" : ""} ${isoWeekday(d) >= 6 ? "we" : ""}`} style={{ minWidth: CELL_W }}>{d.slice(8)}</th>)}
              </tr>
            </thead>
            <tbody>
              {plan.input.resources.map((r) => {
                const caps = capacity.get(r.id)!;
                const per = demand.get(r.id);
                let total = 0;
                per?.forEach((m) => { total += m; });
                return (
                  <tr key={r.id}>
                    <th className="who"><span className="nm">{r.name}</span><span className="sub">{hoursText(total)} h {t("assigned")}</span></th>
                    {days.map((d, i) => {
                      const cap = caps[i]!;
                      const dem = per?.get(d) ?? 0;
                      const ratio = cap > 0 ? dem / cap : dem > 0 ? 2 : 0;
                      const cls = cap === 0 && dem === 0 ? "off" : ratio > 1 ? "over" : ratio > 0.85 ? "full" : ratio > 0.4 ? "mid" : ratio > 0 ? "low" : "free";
                      return (
                        <td key={d} className={cls} title={`${r.name} · ${shortDate(lang, d)} · ${cap === 0 && dem === 0 ? t("off") : `${hoursText(dem)} / ${hoursText(cap)} h`}`}>
                          {dem > 0 ? hoursText(dem) : ""}
                        </td>
                      );
                    })}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      <div className="legend">
        <span><i className="sw low" /> &lt; 40%</span><span><i className="sw mid" /> 40–85%</span><span><i className="sw full" /> 85–100%</span><span><i className="sw over" /> &gt; 100%</span><span><i className="sw off" /> {t("off")}</span>
      </div>

      <div className="section-head">
        <h3>{t("team")}</h3>
        {access.notify && withEmail.length > 1 && <button type="button" className="btn" data-keep disabled={withEmail.some((id) => notices[id] === "sending")} onClick={() => { if (window.confirm(t("confirmNotifyAll", { n: withEmail.length }))) void notify(withEmail); }}><Send size={14} /> {t("notifyAll")}</button>}
      </div>
      <div className="cards">
        {plan.input.resources.map((r) => {
          const own = plan.input.absences.filter((a) => a.resourceId === r.id);
          const cap = capacityOf(plan, r.id);
          const email = plan.contacts?.[r.id] ?? "";
          const token = access.links[r.id];
          const message = () => digest(plan, result, r.id, today, t, lang, token ? memberUrl(token) : null);
          return (
            <div key={r.id} className="card">
              <div className="card-head">
                <Cell label={t("personName")} className="boxed grow" value={r.name} onCommit={(v) => apply((d) => renamePerson(d, r.id, v))} />
                <button type="button" className="icon-btn danger" title={t("remove")} aria-label={t("remove")} onClick={() => { if (window.confirm(t("confirmRemovePerson"))) { apply((d) => removePerson(d, r.id)); if (token) void access.revoke(r.id); } }}><Trash2 size={15} /></button>
              </div>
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
                  <button type="button" className="icon-btn danger" title={t("accessRevoke")} aria-label={t("accessRevoke")} disabled={busy} onClick={() => { if (!window.confirm(t("accessConfirm"))) return; setBusy(true); void access.revoke(r.id).finally(() => setBusy(false)); }}><X size={14} /></button>
                  {copied === `l-${r.id}` && <span className="small">{t("shareCopied")}</span>}
                </div>
              ) : <button type="button" className="link" disabled={busy} onClick={() => { setBusy(true); void access.create(r.id).finally(() => setBusy(false)); }}><KeyRound size={13} /> {t("accessCreate")}</button>}
              <div className="card-label">{t("workDays")}</div>
              <div className="capacity">
                <div className="seg days" role="group" aria-label={t("workDays")}>
                  {weekdays.map((w, i) => {
                    const d = i + 1;
                    const on = cap.days.includes(d);
                    return <button key={d} type="button" className={on ? "on" : ""} aria-pressed={on} onClick={() => apply((p) => { if (!setCapacity(p, r.id, { days: on ? cap.days.filter((x) => x !== d) : [...cap.days, d] })) return false; })}>{w}</button>;
                  })}
                </div>
                <label className="field">{t("hoursPerDay")}
                  <Cell label={t("hoursPerDay")} className="boxed tiny" align="right" value={cap.minutesPerDay ? hoursText(cap.minutesPerDay) : ""} placeholder={t("fullDay")}
                    onCommit={(v) => { const m = parseHours(v); if (m !== null) apply((p) => { setCapacity(p, r.id, { minutesPerDay: m || null }); }); }} />
                </label>
              </div>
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
          <form className="card add" onSubmit={(e) => { e.preventDefault(); submitPerson(); }}>
            <input className="cell boxed grow" placeholder={t("personName")} aria-label={t("personName")} value={name} maxLength={80} onChange={(e) => setName(e.target.value)} />
            <button type="submit" className="btn primary" disabled={!name.trim()}><Plus size={15} /> {t("addPerson")}</button>
          </form>
        )}
      </div>
    </div>
  );
}
