import { useEffect, useMemo, useState } from "react";
import { ArrowRight, CalendarCheck, CalendarClock, GitFork, ListRestart, Rocket, CircleCheck, CircleHelp, Clock, Lock, MessageCircleQuestion, ShieldCheck, Telescope, Trash2, TriangleAlert, UserRoundCog, UserRoundPlus } from "lucide-react";
import { type Lang, type T } from "../i18n.ts";
import { MAX_QUESTION_TEXT, addCommitment, addQuestion, awaitable, hoursText, markStart, parseHours, questionError, removeCommitment, removeQuestion, rowsOf, setRemaining, type Commitment, type Plan, type QuestionDraft, type QuestionError, type StartKind } from "../model.ts";
import type { PlanStore } from "../store.ts";
import { todayLocal } from "../timeline.ts";
import { approve as approveOn, endOfDay, scopeLeaves, type Assessment, type Missing, type Option } from "../vigia.ts";
import { vigiaCase } from "../vigia-case.ts";
import type { AnswerId, QuestionResult, Scenario } from "../vigia-question.ts";
import { questionCase } from "../vigia-question-case.ts";
import { applyGain, workingMinutes, type Gain } from "../vigia-gains.ts";
import { useVigiaJob, type VigiaState } from "../vigia-client.ts";
import type { VigiaAsk, VigiaScreen } from "../vigia-work.ts";
import { Cell } from "./PlanView.tsx";

/**
 * The clock at this very moment, read when the lead acts (not when the screen was drawn): the real time to the
 * minute, or the clock of a demonstration plan, which is the only one that is ever simulated.
 */
export function clockNow(plan: Plan): string {
  if (plan.demoNow) return plan.demoNow;
  const d = new Date();
  return `${todayLocal()}T${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

/** "mié 13 ene, 11:00": a local date-time of the plan, with no time zone shift. */
export function whenText(lang: Lang, dt: string): string {
  const [y, m, d] = dt.slice(0, 10).split("-").map(Number) as [number, number, number];
  const day = new Intl.DateTimeFormat(lang === "es" ? "es-CL" : "en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" }).format(new Date(Date.UTC(y, m - 1, d)));
  return `${day}, ${dt.slice(11, 16)}`;
}

/** "mié 13 ene": a local date of the plan, without the hour. */
const dayText = (lang: Lang, date: string): string => whenText(lang, `${date}T00:00`).replace(/, \d\d:\d\d$/, "");

type Open = Extract<Assessment, { status: "on_track" | "at_risk" }>;

export function VigiaView({ store, vigia, now, t, lang, onGoTo }: { store: PlanStore; vigia: VigiaState<VigiaScreen>; now: string; t: T; lang: Lang; onGoTo: (projectId: string, taskId: string) => void }) {
  const { plan, apply, replace } = store;
  const today = now.slice(0, 10);
  const person = useMemo(() => new Map(plan.input.resources.map((r) => [r.id, r.name] as const)), [plan]);
  const task = useMemo(() => new Map(plan.input.tasks.map((x) => [x.id, x] as const)), [plan]);
  // What is shown is the last answer worked out. While a newer one is on its way the old one stays on screen, marked,
  // and nothing in it can be applied: buttons are off, and approving checks the plan as it is at the click anyway.
  const shown = vigia.answer;
  const stale = vigia.pending;
  const commitments = plan.commitments ?? [];
  const results = useMemo(() => {
    if (!shown) return [];
    const was = shown.forPlan.commitments ?? [];
    return was.map((c, i) => ({ c, a: shown.result.assessments[i]! }));
  }, [shown]);
  const [notice, setNotice] = useState<string | null>(null);
  const project = useMemo(() => new Map(plan.input.projects.map((p) => [p.id, p.name] as const)), [plan]);
  const better = shown?.result.gains ?? [];
  const held = shown?.result.holds ?? [];
  const starts = shown?.result.starts ?? [];
  const questions = shown?.result.questions ?? [];
  // The answer being tried lives on this screen only: it is never written to the plan, and it only changes what
  // the question shows. The promised date of the card stays conditional until the question itself is closed.
  const [tried, setTried] = useState<Record<string, AnswerId>>({});
  const addGain = (g: Gain) => {
    let ok = false;
    apply((d) => { ok = applyGain(d, g, clockNow(d)); if (!ok) return false; });
    setNotice(ok ? t(g.kind === "add" ? "vgGainApplied" : g.kind === "parallel" ? "vgGainHanded" : "vgGainMoved") : t("vgChanged"));
  };
  /** "3 h" within a day, "2 days" beyond: how much sooner a project would end. */
  const gainText = (from: string, to: string): string => {
    const minutes = workingMinutes(plan, to, from);
    const days = Math.round((Date.parse(`${from.slice(0, 10)}T00:00Z`) - Date.parse(`${to.slice(0, 10)}T00:00Z`)) / 86_400_000);
    return days <= 0 || (minutes > 0 && minutes < 8 * 60) ? t("vgGainHours", { n: hoursText(minutes) }) : days === 1 ? t("vgGainDay") : t("vgGainDays", { n: days });
  };

  // ---- "can I promise this date?" ----
  const targets = useMemo(() => plan.input.projects.flatMap((p) => rowsOf(plan.input, p.id).map((r) => ({ id: r.task.id, label: `${"  ".repeat(r.depth)}${r.task.name || "—"}`, project: p.name }))), [plan]);
  const [askTask, setAskTask] = useState("");
  const [askDate, setAskDate] = useState("");
  const [askProtected, setAskProtected] = useState(false);
  const askId = targets.some((x) => x.id === askTask) ? askTask : "";
  const askReady = !!askId && /^\d{4}-\d{2}-\d{2}$/.test(askDate);
  const askJob = useVigiaJob<VigiaAsk>(askReady ? { kind: "ask", plan, taskId: askId, promised: endOfDay(plan, askDate), now } : null, [plan, askId, askDate, now], 50);
  // An answer only counts for the plan version, clock, task and date it was worked out for: anything else waits.
  const askAnswer = askReady ? askJob.current : null;
  const asked = askAnswer ? askAnswer.result.assessment : null;

  const approve = (c: Commitment, option: Option) => {
    const done = { how: "gone" as ReturnType<typeof approveOn> };
    // The clock is read now, at the click, and the option is checked against the plan as it is now: an option seen a
    // minute ago may have expired since, even if the screen has not been redrawn yet.
    apply((d) => { done.how = approveOn(d, c.id, option, clockNow(d)); if (done.how !== "applied") return false; });
    setNotice(t(done.how === "applied" ? "vgApplied" : done.how === "changed" ? "vgReview" : "vgChanged"));
  };

  const optionText = (o: Option): string => (o.kind === "share"
    ? t("vgOptShare", { hours: hoursText(o.minutes), from: person.get(o.fromId) ?? "?", to: person.get(o.toId) ?? "?", parts: o.parts.map((x) => t(x.all ? "vgPartAll" : "vgPartSome", { task: task.get(x.taskId)?.name ?? "—", hours: hoursText(x.minutes) })).join(", ") })
    : o.kind === "replan"
    ? t("vgOptReplan", { person: person.get(o.resourceId) ?? "?" })
    : o.kind === "reassign"
    ? t("vgOptReassign", { task: task.get(o.taskId)?.name ?? "—", hours: hoursText(o.minutes), from: person.get(o.fromId) ?? "?", to: person.get(o.toId) ?? "?" })
    : t("vgOptAccept", { date: whenText(lang, o.finish) }));

  const evidence = (a: Open) => (
    <ul className="vg-people">
      {a.people.map((p) => (
        <li key={p.resourceId} className={p.gapMinutes > 0 ? "short" : ""}>
          <strong>{person.get(p.resourceId) ?? "?"}</strong>
          <span>{t("vgNeedFree", { need: hoursText(p.needMinutes), free: hoursText(p.freeMinutes) })}</span>
          <span className="vg-bar" aria-hidden="true"><i style={{ width: `${Math.min(100, p.needMinutes ? (p.freeMinutes / p.needMinutes) * 100 : 100)}%` }} /></span>
          {p.gapMinutes > 0 ? <b className="bad">{t("vgShort", { hours: hoursText(p.gapMinutes) })}</b> : <b className="ok">{t("vgFits")}</b>}
        </li>
      ))}
    </ul>
  );

  const remainingRows = (c: Commitment) => {
    const leaves = scopeLeaves(plan, c.taskId).map((id) => task.get(id)).filter((x) => !!x);
    return (
      <details className="vg-left">
        <summary>{t("vgLeftTitle")}</summary>
        <table className="plans compact">
          <thead><tr><th>{t("colTask")}</th><th className="r">{t("vgPlanned")}</th><th className="r">{t("vgLeft")}</th><th>{t("vgAsOf")}</th></tr></thead>
          <tbody>
            {leaves.map((x) => {
              const est = plan.remaining?.[x.id];
              return (
                <tr key={x.id}>
                  <td><button type="button" className="link" onClick={() => onGoTo(x.projectId, x.id)}>{x.name || "—"}</button></td>
                  <td className="r">{hoursText(x.workMinutes)} h</td>
                  <td className="r"><Cell className="boxed vg-hours edit-only" align="right" label={`${t("vgLeft")}: ${x.name}`} placeholder="—" value={est ? hoursText(est.minutes) : ""}
                    onCommit={(v) => { const m = v.trim() === "" ? null : parseHours(v); if (v.trim() !== "" && m === null) return; apply((d) => { if (!setRemaining(d, x.id, m, today)) return false; }); }} /></td>
                  <td className="small">{est ? whenText(lang, `${est.asOf}T00:00`).split(",")[0] : t("vgNoEstimate")}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </details>
    );
  };

  const names = (ids: string[]): string => ids.map((id) => person.get(id) ?? "?").join(", ");
  const missingText = (m: Missing): string => {
    const name = task.get(m.taskId)?.name || "—";
    const what = m.kind === "owner" ? t("vgMissOwner", { task: name }) : t(m.kind === "estimate" ? "vgMissEstimate" : "vgMissUnplaced", { task: name, people: names(m.resourceIds) || "—" });
    return m.since ? `${what} ${t("vgMissSince", { date: dayText(lang, m.since) })}` : what;
  };
  /** The window of an option: what was checked, where it stops and why, and the estimate named as one. */
  const windowLines = (o: Extract<Option, { kind: "reassign" | "share" }>) => {
    const w = o.window;
    if (!w) return null;
    const why = w.closedBy === "no_progress" ? t("vgWhyNoProgress", { from: person.get(o.fromId) ?? "?" }) : w.closedBy === "taker_time" ? t("vgWhyTaker", { to: person.get(o.toId) ?? "?" }) : w.closedBy === "links" ? t("vgWhyLinks") : t("vgWhyOther");
    return (
      <div className="vg-deadline" data-window={w.failsAt ? "closes" : w.atLeast ? "at-least" : "to-the-end"} data-verified-until={w.verifiedUntil} data-fails-at={w.failsAt ?? ""}>
        <p><Clock size={15} /> <strong>{w.verifiedUntil === now ? t("vgWinNow", { at: now.slice(11, 16) }) : t("vgWinUntil", { until: whenText(lang, w.verifiedUntil) })}</strong>{" "}
          {w.failsAt ? t("vgWinFails", { fails: whenText(lang, w.failsAt), why }) : w.atLeast ? t("vgWinAtLeast", { n: w.blocks }) : t("vgWinEnd")}</p>
        {o.decideByOnPlan > w.verifiedUntil && <p className="small">{t("vgWinEstimate", { date: whenText(lang, o.decideByOnPlan) })}</p>}
        <p className="small muted">{t("vgWinHow")}</p>
      </div>
    );
  };
  /** The three dates of a delivery, each named for what it is. */
  const threeDates = (a: Open) => (
    <dl className="vg-three small">
      <div><dt>{t("vgThreePromised")}</dt><dd>{whenText(lang, a.promised)}</dd></div>
      <div><dt>{t("vgThreeLinks")}</dt><dd>{a.linkedFinish ? whenText(lang, a.linkedFinish) : "—"}</dd></div>
      <div className={a.firstViable && a.firstViable > a.promised ? "bad" : ""}><dt>{t("vgThreeFeasible")}</dt><dd>{a.firstViable ? whenText(lang, a.firstViable) : t("vgThreeNone")}</dd></div>
    </dl>
  );

  // ---- the question that changes the plan ----
  // The form to add one. What is typed lives here until it is saved; saving goes through the plan like any other change.
  const EMPTY: QuestionDraft = { commitmentId: "", taskId: "", threshold: "", otherwise: "", text: "" };
  const [form, setForm] = useState<QuestionDraft | null>(null);
  const [formError, setFormError] = useState<QuestionError | null>(null);
  const waitFor = useMemo(() => { const ok = new Set(awaitable(plan).map((x) => x.id)); return plan.input.projects.map((p) => ({ project: p.name, rows: rowsOf(plan.input, p.id).filter((r) => ok.has(r.task.id)) })).filter((g) => g.rows.length > 0); }, [plan]);
  const edit = (patch: Partial<QuestionDraft>) => { setForm((f) => (f ? { ...f, ...patch } : f)); setFormError(null); };
  const closeForm = () => { setForm(null); setFormError(null); };
  const saveQuestion = () => {
    if (!form) return;
    // Checked against the plan as it is at the click, and again inside the change itself.
    const wrong = questionError(plan, form);
    if (wrong) { setFormError(wrong); return; }
    let ok = false;
    apply((d) => { ok = addQuestion(d, form) !== null; if (!ok) return false; });
    if (!ok) return;
    closeForm();
    setNotice(t("vgQFormSaved"));
  };
  const dropQuestion = (id: string) => {
    apply((d) => { if (!removeQuestion(d, id)) return false; });
    setTried((x) => { const { [id]: _gone, ...rest } = x; return rest; });
    setNotice(t("vgQFormRemoved"));
  };
  const errorText = (e: QuestionError): string => (e === "commitment" ? t("vgQErrCommitment") : e === "task" ? t("vgQErrTask") : e === "threshold" ? t("vgQErrThreshold") : e === "otherwise" ? t("vgQErrOtherwise")
    : e === "order" ? t("vgQErrOrder") : e === "text" ? t("vgQErrText", { n: MAX_QUESTION_TEXT }) : e === "duplicate" ? t("vgQErrDuplicate") : t("vgQErrLimit"));
  /** The date a scenario leads to, said in full: kept, kept only with a change, or moved. */
  const deliveryText = (s: Scenario, promised: string): string => {
    const r = s.recommendation;
    if (r.kind === "keep") return whenText(lang, r.delivery);
    if (r.kind === "option") return t("vgQDateWithOption", { date: whenText(lang, r.delivery), viable: s.viable ? whenText(lang, s.viable) : "—" });
    if (r.kind === "move_date" && r.delivery) return whenText(lang, r.delivery);
    return s.viable ? whenText(lang, s.viable) : whenText(lang, promised);
  };
  const scenarioLines = (s: Scenario, promised: string) => {
    const r = s.recommendation, why = s.reason;
    return (
      <>
        <span className="small block" data-part="viable">{s.viable === null ? t("vgQViableNone") : s.viable > promised ? t("vgQViableMoves", { date: whenText(lang, s.viable), promised: whenText(lang, promised) }) : s.viable === promised ? t("vgQViableKeeps", { date: whenText(lang, promised) }) : t("vgQViableEarly", { date: whenText(lang, s.viable), promised: whenText(lang, promised) })}</span>
        <span className="small block" data-part="reason">{why.kind === "fits" ? t("vgQReasonFits", { need: hoursText(why.needMinutes), free: hoursText(why.freeMinutes) })
          : why.kind === "short" ? t("vgQReasonShort", { gap: hoursText(why.gapMinutes), people: names(why.people.map((p) => p.resourceId)), need: hoursText(why.needMinutes), free: hoursText(why.freeMinutes) })
          : why.kind === "links" ? t("vgQReasonLinks", { date: whenText(lang, why.linkedFinish) }) : t("vgQReasonUnknown")}</span>
        <span className="small block" data-part="recommendation">{r.kind === "keep" ? t("vgQRecKeep")
          : r.kind === "option" ? t("vgQRecOption", { date: whenText(lang, r.delivery), option: optionText(r.option), until: whenText(lang, r.option.kind === "reassign" || r.option.kind === "share" ? r.option.decideBy : now) })
          : r.kind === "move_date" ? (r.delivery ? t("vgQRecMove", { date: whenText(lang, r.delivery) }) : t("vgQRecMoveNone")) : t("vgQRecUpdate")}</span>
      </>
    );
  };
  const questionBlock = (q: QuestionResult) => {
    const id = q.question.id;
    const gate = task.get(q.question.taskId)?.name || "—";
    if (!q.ask) return <p key={id} className="small vg-question-same" data-question={id} data-state="same"><CircleCheck size={13} /> {t("vgQSame", { task: gate, date: whenText(lang, q.question.threshold) })}{" "}
      <button type="button" className="link edit-only" onClick={() => dropQuestion(id)}>{t("vgQFormRemove")}</button></p>;
    const answer = tried[id] ?? null;
    return (
      <div key={id} className="vg-question" data-question={id} data-state={answer ?? "open"}>
        <h4><MessageCircleQuestion size={13} /> {t("vgQTitle")}
          <button type="button" className="icon-btn danger" title={t("vgQFormRemove")} aria-label={t("vgQFormRemove")} onClick={() => dropQuestion(id)}><Trash2 size={13} /></button></h4>
        <p className="vg-line">{q.question.text || t("vgQGeneric", { task: gate, date: whenText(lang, q.question.threshold) })}</p>
        <p className="small">{t("vgQWhy")}</p>
        <div className="vg-options">
          {([q.before, q.after] as const).filter((s) => answer === null || s.answer === answer).map((s) => (
            <div key={s.answer} className={`solution${s.fits ? "" : " weak"}`} data-answer={s.answer}>
              <div>
                <strong>{t(s.answer === "before" ? "vgQYes" : "vgQNo")}: {t(s.answer === "before" ? "vgQBeforeAt" : "vgQAfterAt", { date: whenText(lang, s.gateAt) })}</strong>
                {scenarioLines(s, q.promised)}
                {answer !== null && <span className="pill ok">{t("vgQTried")}</span>}
              </div>
              {answer === null
                ? <button type="button" className="btn" onClick={() => setTried((x) => ({ ...x, [id]: s.answer }))}>{t("vgQTry")}</button>
                : <button type="button" className="btn" onClick={() => setTried((x) => { const { [id]: _gone, ...rest } = x; return rest; })}>{t("vgQAgain")}</button>}
            </div>
          ))}
        </div>
        {answer === null
          ? <p className="vg-deadline" data-part="date">{t("vgQDateCond", { yes: deliveryText(q.before, q.promised), no: deliveryText(q.after, q.promised) })}</p>
          : <p className="vg-deadline" data-part="date" data-hypothetical={answer}>{t("vgQDateAnswered", { date: deliveryText(answer === "before" ? q.before : q.after, q.promised) })} <span className="small block">{t("vgQStillConditional")}</span></p>}
        <p className="small muted">{t("vgQNothingSaved")} {task.get(q.question.taskId)?.startNoEarlierThan ? t("vgQSavedAssumes", { date: whenText(lang, task.get(q.question.taskId)!.startNoEarlierThan!) }) : t("vgQSavedNoStart", { task: gate })}</p>
      </div>
    );
  };

  const verdict = (a: Assessment, promised: string) => {
    if (a.status === "done") return <p className="vg-line ok"><CircleCheck size={15} /> {t("vgDone")}</p>;
    if (a.status === "needs_update") return (
      <div className="vg-line warn vg-missing" data-missing={a.missing.map((m) => m.kind).join(",")}>
        <p><CircleHelp size={15} /> {t("vgNeedsUpdate")}:</p>
        <ul>{a.missing.map((m) => <li key={m.taskId}>{missingText(m)}</li>)}</ul>
      </div>
    );
    return (
      <>
        {evidence(a)}
        {threeDates(a)}
        {a.status === "on_track"
          ? <p className="vg-line ok"><CircleCheck size={15} /> {t("vgOnTrack", { date: whenText(lang, promised) })}</p>
          : <p className="vg-line bad"><TriangleAlert size={15} /> {a.gapMinutes > 0
            // "Although the schedule still shows it on time" only while it does: the end by the links is within the date.
            ? a.linkedFinish !== null && a.linkedFinish <= promised
              ? t("vgGap", { hours: hoursText(a.gapMinutes), date: whenText(lang, promised) })
              : a.linkedFinish !== null
                ? t("vgGapLate", { hours: hoursText(a.gapMinutes), date: whenText(lang, promised), linked: whenText(lang, a.linkedFinish) })
                : t("vgGapPlain", { hours: hoursText(a.gapMinutes), date: whenText(lang, promised) })
            : t("vgLinkedLate", { date: whenText(lang, a.linkedFinish ?? promised) })}</p>}
      </>
    );
  };

  return (
    <div className={`page narrow vigia${stale ? " stale" : ""}`} data-vigia={stale ? "working" : "ready"} aria-busy={stale}>
      <h2><Telescope size={20} /> {t("vgTitle")}</h2>
      <p className="lead">{t("vgLead")}</p>
      {plan.demoNow && (
        <div className="vg-clock edit-only">
          <Clock size={15} /> <strong>{t("vgDemoClock")}</strong>
          <input type="datetime-local" className="cell boxed" aria-label={t("vgDemoClock")} value={plan.demoNow} onChange={(e) => { const v = e.target.value.slice(0, 16); if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(v)) apply((d) => { d.demoNow = v; }); }} />
          <span className="small">{t("vgDemoClockHint")}</span>
        </div>
      )}
      {notice && <div className="notice" role="status">{notice}</div>}
      {stale && <div className="vg-working" role="status"><Clock size={14} /> {t(shown ? "vgWorkingAgain" : "vgWorking")}</div>}
      {vigia.error && <div className="notice bad" role="alert">{t("vgWorkError")}</div>}

      {commitments.length === 0 && (
        <div className="all-good"><ShieldCheck size={22} /><div><strong>{t("vgEmpty")}</strong><p>{t("vgEmptyBody")}</p>
          <button type="button" className="btn edit-only" onClick={() => { if (window.confirm(t("vgCaseConfirm"))) replace(vigiaCase(lang).plan); }}>{t("vgCaseLoad")}</button>{" "}
          <button type="button" className="btn edit-only" onClick={() => { if (window.confirm(t("vgCaseConfirm"))) replace(questionCase(lang).plan); }}>{t("vgCaseQuestionLoad")}</button></div></div>
      )}

      {results.map(({ c, a }) => {
        const tone = a.status === "at_risk" ? (a.canKeepPromise ? "risk" : "late") : a.status === "needs_update" ? "ask" : "fine";
        const target = task.get(c.taskId);
        const best = a.status === "at_risk" ? a.options.find((o) => o.keepsPromise) : undefined;
        const first = best && (best.kind === "reassign" || best.kind === "share") ? best : undefined;
        const mine = questions.filter((q) => q.question.commitmentId === c.id);
        // While an answer that changes the recommendation is still to come, the date is not a firm one. Trying an
        // answer on the screen is not having it: only the real answer, recorded in the plan, closes the question.
        const waiting = mine.some((q) => q.ask);
        return (
          <section key={c.id} className={`vg-card ${waiting && tone === "fine" ? "ask" : tone}`} data-commitment={c.id} data-date={waiting ? "conditional" : "firm"}>
            <header>
              <div>
                <span className="vg-kicker">{waiting && tone === "fine" ? t("vgQKicker") : tone === "risk" ? t("vgStillInTime") : tone === "late" ? t("vgNoWayOut") : tone === "ask" ? t("vgAsk") : a.status === "done" ? t("vgDoneShort") : t("vgFine")}</span>
                <h3>{target?.name || c.name || "—"}</h3>
                <span className="small"><CalendarCheck size={12} /> {t("vgPromised")}: {whenText(lang, c.promised)}{waiting && <> · <em>{t("vgQConditional")}</em></>}{c.protected && <> · <Lock size={11} /> {t("vgProtected")}</>}</span>
              </div>
              <button type="button" className="icon-btn danger" title={t("vgRemove")} aria-label={t("vgRemove")} onClick={() => apply((d) => removeCommitment(d, c.id))}><Trash2 size={15} /></button>
            </header>
            {mine.map(questionBlock)}
            {tone === "risk" && first && windowLines(first)}
            {verdict(a, c.promised)}
            {a.status === "at_risk" && (
              <div className="vg-options">
                <h4>{t("vgOptions")}</h4>
                {!a.canKeepPromise && <p className="small bad">{t("vgNoOption")}</p>}
                {a.options.map((o, i) => (
                  <div key={i} className={`solution${o.keepsPromise ? "" : " weak"}`}>
                    <div>
                      <strong>{o.kind === "reassign" ? <UserRoundCog size={14} /> : o.kind === "share" ? <UserRoundPlus size={14} /> : o.kind === "replan" ? <CalendarClock size={14} /> : <CalendarCheck size={14} />} {optionText(o)}</strong>
                      <span className="small block">
                        {o.kind === "share" && !o.keepsPromise
                          ? t("vgOptCloser", { date: whenText(lang, o.finish) })
                          : o.kind === "replan"
                          ? t(o.keepsPromise ? "vgReplanKeeps" : "vgReplanMisses", { date: whenText(lang, a.promised) })
                          : o.kind !== "accept_date"
                          ? <>{t("vgOptKeeps", { date: whenText(lang, a.promised) })} · {t("vgOptUntil", { date: whenText(lang, o.decideBy) })}{o.started ? ` · ${t("vgOptStarted")}` : ""}</>
                          : t("vgOptMisses")}
                      </span>
                      {o.kind === "replan" && (
                        <ul className="vg-moves small">
                          <li>{t("vgReplanMoved", { n: o.moves.length })}</li>
                          {o.shifts.map((x) => { const k = x.commitmentId === c.id ? c : commitments.find((y) => y.id === x.commitmentId); return <li key={x.commitmentId}>{t("vgReplanShift", { name: (k && task.get(k.taskId)?.name) || k?.name || "—", from: whenText(lang, x.from), to: whenText(lang, x.to) })}</li>; })}
                          {o.projects.filter((x) => x.from && x.to).map((x) => <li key={x.projectId}>{t("vgReplanProject", { project: project.get(x.projectId) ?? "—", from: whenText(lang, x.from!), to: whenText(lang, x.to!) })}</li>)}
                        </ul>
                      )}
                      {i === 0 && o.keepsPromise && <span className="pill ok">{t("vgRecommended")}</span>}
                    </div>
                    <button type="button" className={`btn edit-only${i === 0 && o.keepsPromise ? " primary" : ""}`} disabled={stale} onClick={() => approve(c, o)}>{t("vgApprove")}</button>
                  </div>
                ))}
                {a.protectedIds.length > 0 && (
                  <p className="small vg-kept"><ShieldCheck size={13} /> {t("vgKept")}: {a.protectedIds.map((id) => { const k = commitments.find((x) => x.id === id); return k ? `${task.get(k.taskId)?.name ?? k.name} (${whenText(lang, k.promised)})` : ""; }).join(" · ")}</p>
                )}
              </div>
            )}
            {remainingRows(c)}
          </section>
        );
      })}

      {shown && plan.input.tasks.length > 0 && (
        <section className="panel vg-gains">
          <div className="panel-head"><h3><Rocket size={16} /> {t("vgGainsTitle")}</h3></div>
          <p className="small">{t("vgGainsLead")}</p>
          {held.length > 0 && (
            <ul className="vg-holds small">
              {held.map((h) => (
                <li key={h.projectId} data-hold={h.reason}><CircleHelp size={13} /> {h.reason === "at_risk"
                  ? t("vgHoldRisk", { project: project.get(h.projectId) ?? "—" })
                  : h.reason === "needs_update"
                  ? t("vgHoldData", { project: project.get(h.projectId) ?? "—", tasks: h.missing.map((m) => `«${task.get(m.taskId)?.name || "—"}»`).join(", ") })
                  : t("vgHoldOver", { project: project.get(h.projectId) ?? "—", what: h.overloads.slice(0, 4).map((o) => t("vgHoldOverDay", { person: person.get(o.resourceId) ?? "?", hours: hoursText(o.minutes), date: dayText(lang, o.date) })).join("; ") || names(h.resourceIds) })}</li>
              ))}
            </ul>
          )}
          {better.length === 0 && held.length === 0 && <p className="small vg-none">{t("vgGainsEmpty")}</p>}
          {plan.input.projects.filter((p) => better.some((g) => g.projectId === p.id)).map((p) => {
            const mine = better.filter((g) => g.projectId === p.id);
            return (
              <div key={p.id} className="vg-options" data-gains={p.id}>
                <h4>{t("vgGainsProject", { project: p.name, date: whenText(lang, mine[0]!.from) })}</h4>
                {mine.map((g) => (
                  <div key={g.kind === "add" ? `${g.taskId}|${g.resourceId}` : g.kind === "parallel" ? `${g.taskId}>${g.toId}` : "reorder"} className="solution" data-gain={g.kind}>
                    <div>
                      <strong>{g.kind === "add" ? <UserRoundPlus size={14} /> : g.kind === "parallel" ? <GitFork size={14} /> : <ListRestart size={14} />} {g.kind === "add"
                        ? t("vgGain", { person: person.get(g.resourceId) ?? "?", task: task.get(g.taskId)?.name ?? "—" })
                        : g.kind === "parallel"
                        ? t("vgGainParallel", { task: task.get(g.taskId)?.name ?? "—", from: person.get(g.fromId) ?? "?", to: person.get(g.toId) ?? "?" })
                        : t("vgGainReorder", { tasks: g.moves.map((m) => `«${task.get(m.taskId)?.name ?? "—"}»`).join(", ") })}</strong>
                      <span className="small block">{t("vgGainSub", { to: whenText(lang, g.to), from: whenText(lang, g.from), gain: gainText(g.from, g.to) })}</span>
                      <ul className="vg-moves small">
                        {g.kind === "add"
                          ? <li>{t("vgGainAsks", { hours: hoursText(g.addedMinutes), person: person.get(g.resourceId) ?? "?", people: plan.input.assignments.filter((x) => x.taskId === g.taskId).map((x) => person.get(x.resourceId) ?? "?").join(", ") })}</li>
                          : g.kind === "parallel"
                          ? <>
                              <li>{t("vgGainParallelStart", { task: task.get(g.taskId)?.name ?? "—", to: whenText(lang, g.start.to), from: whenText(lang, g.start.from) })}</li>
                              <li>{t("vgGainParallelAsks", { hours: hoursText(g.addedMinutes), person: person.get(g.toId) ?? "?" })}</li>
                            </>
                          : <>
                              {g.moves.map((m) => <li key={m.taskId}>{t("vgGainMove", { task: task.get(m.taskId)?.name ?? "—", people: m.resourceIds.map((id) => person.get(id) ?? "?").join(", "), to: whenText(lang, m.to), from: whenText(lang, m.from) })}</li>)}
                              <li>{t("vgGainSameTeam")}</li>
                            </>}
                        {g.impacts.map((x) => { const k = commitments.find((y) => y.id === x.commitmentId); return k && x.to ? <li key={x.commitmentId}>{t("vgGainImpact", { name: task.get(k.taskId)?.name ?? k.name, promised: whenText(lang, k.promised), to: whenText(lang, x.to) })}</li> : null; })}
                        {g.protectedIds.length > 0 && <li><ShieldCheck size={12} /> {t("vgKept")}: {g.protectedIds.map((id) => { const k = commitments.find((x) => x.id === id); return k ? `${task.get(k.taskId)?.name ?? k.name} (${whenText(lang, k.promised)})` : ""; }).join(" · ")}</li>}
                      </ul>
                      {g.recommended && <span className="pill ok">{t("vgRecommended")}: {t(g.recommended === "sooner" ? "vgWhySooner" : g.recommended === "capacity" ? "vgWhyCapacity" : "vgWhyChanges")}</span>}
                    </div>
                    <button type="button" className={`btn edit-only${g.recommended ? " primary" : ""}`} disabled={stale} onClick={() => addGain(g)}>{t(g.kind === "add" ? "vgGainAdd" : g.kind === "parallel" ? "vgGainHand" : "vgGainBring")}</button>
                  </div>
                ))}
              </div>
            );
          })}
          {starts.length > 0 && (
            <div className="vg-starts" data-starts={starts.length}>
              <h4><CalendarClock size={14} /> {t("vgStartsTitle")}</h4>
              <p className="small">{t("vgStartsLead")}</p>
              <table className="plans compact">
                <tbody>
                  {starts.map((x) => (
                    <tr key={x.taskId} data-start={x.kind}>
                      <td><button type="button" className="link" onClick={() => onGoTo(x.projectId, x.taskId)}>{task.get(x.taskId)?.name || "—"}</button><span className="small muted"> · {project.get(x.projectId) ?? "—"}</span></td>
                      <td className="small">{whenText(lang, x.start)}</td>
                      <td>
                        <select className="cell boxed edit-only" aria-label={`${t("vgStartsTitle")}: ${task.get(x.taskId)?.name ?? ""}`} value={x.kind}
                          onChange={(e) => { const v = e.target.value; if (v === "must" || v === "flexible") apply((d) => { if (!markStart(d, x.taskId, v as StartKind)) return false; }); }}>
                          {x.kind === "unknown" && <option value="unknown">{t("vgStartUnknown")}</option>}
                          <option value="must">{t("vgStartMust")}</option>
                          <option value="flexible">{t("vgStartFlexible")}</option>
                        </select>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      <section className="panel vg-ask vg-qform edit-only" data-form={form ? "open" : "closed"}>
        <div className="panel-head"><h3><MessageCircleQuestion size={16} /> {t("vgQFormTitle")}</h3></div>
        <p className="small">{t("vgQFormLead")}</p>
        {commitments.length === 0
          ? <p className="small vg-none">{t("vgQFormNeedsCommitment")}</p>
          : !form
          ? <button type="button" className="btn" onClick={() => { setForm({ ...EMPTY, commitmentId: commitments.length === 1 ? commitments[0]!.id : "" }); setFormError(null); }}>{t("vgQFormOpen")}</button>
          : (
            <form className="vg-qfields" noValidate onSubmit={(e) => { e.preventDefault(); saveQuestion(); }}>
              <label><span className="small">{t("vgQFormCommitment")}</span>
                <select className="cell boxed" value={form.commitmentId} aria-invalid={formError === "commitment"} onChange={(e) => edit({ commitmentId: e.target.value })}>
                  <option value="">—</option>
                  {commitments.map((c) => <option key={c.id} value={c.id}>{task.get(c.taskId)?.name || c.name || "—"} · {whenText(lang, c.promised)}</option>)}
                </select></label>
              <label><span className="small">{t("vgQFormTask")}</span>
                <select className="cell boxed" value={form.taskId} aria-invalid={formError === "task"} onChange={(e) => edit({ taskId: e.target.value })}>
                  <option value="">—</option>
                  {waitFor.map((g) => (
                    <optgroup key={g.project} label={g.project}>{g.rows.map((r) => <option key={r.task.id} value={r.task.id}>{`${"  ".repeat(r.depth)}${r.task.name || "—"}${r.task.kind === "milestone" ? ` (${t("vgQFormMilestone")})` : ""}`}</option>)}</optgroup>
                  ))}
                </select></label>
              <label className="wide"><span className="small">{t("vgQFormText")}</span>
                <input type="text" className="cell boxed" value={form.text ?? ""} aria-invalid={formError === "text"} onChange={(e) => edit({ text: e.target.value })} />
                <span className="small muted">{t("vgQFormTextHint", { generic: t("vgQGeneric", { task: task.get(form.taskId)?.name || "…", date: form.threshold ? whenText(lang, form.threshold) : "…" }) })}</span></label>
              <label><span className="small">{t("vgQFormThreshold")}</span>
                <input type="datetime-local" className="cell boxed" value={form.threshold} aria-invalid={formError === "threshold"} onChange={(e) => edit({ threshold: e.target.value.slice(0, 16) })} /></label>
              <label><span className="small">{t("vgQFormOtherwise")}</span>
                <input type="datetime-local" className="cell boxed" value={form.otherwise} aria-invalid={formError === "otherwise" || formError === "order"} onChange={(e) => edit({ otherwise: e.target.value.slice(0, 16) })} /></label>
              {formError && <p className="small bad wide" role="alert" data-error={formError}>{errorText(formError)}</p>}
              <div className="wide vg-qactions">
                <button type="submit" className="btn primary" disabled={stale}>{t("vgQFormSave")}</button>
                <button type="button" className="btn" onClick={closeForm}>{t("vgQFormCancel")}</button>
              </div>
            </form>
          )}
      </section>

      <section className="panel vg-ask edit-only">
        <div className="panel-head"><h3><CircleHelp size={16} /> {t("vgAskTitle")}</h3></div>
        <p className="small">{t("vgAskLead")}</p>
        <div className="vg-form">
          <select className="cell boxed" aria-label={t("vgAskWhat")} value={askId} onChange={(e) => setAskTask(e.target.value)}>
            <option value="">{t("vgAskWhat")}</option>
            {plan.input.projects.map((p) => (
              <optgroup key={p.id} label={p.name}>{targets.filter((x) => x.project === p.name).map((x) => <option key={x.id} value={x.id}>{x.label}</option>)}</optgroup>
            ))}
          </select>
          <input type="date" className="cell boxed" aria-label={t("vgAskDate")} value={askDate} min={today} onChange={(e) => setAskDate(e.target.value)} />
          <label className="check"><input type="checkbox" checked={askProtected} onChange={(e) => setAskProtected(e.target.checked)} /> {t("vgProtectedLabel")}</label>
        </div>
        {askReady && !asked && (
          <div className="vg-answer working" data-ask="working" aria-busy="true">
            <p className="vg-line small"><Clock size={14} /> {askJob.error ? t("vgWorkError") : t("vgAskWorking")}</p>
            <button type="button" className="btn" disabled>{t("vgPromise")}</button>
          </div>
        )}
        {asked && askAnswer && askAnswer.forJob.kind === "ask" && (
          <div className={`vg-answer ${asked.status}`} data-ask="ready">
            {verdict(asked, askAnswer.forJob.promised)}
            {asked.status === "at_risk" && asked.firstViable && <p className="small"><ArrowRight size={12} /> {t("vgFirstViable", { date: whenText(lang, asked.firstViable) })}</p>}
            <button type="button" className={`btn${asked.status === "on_track" ? " primary" : ""}`} onClick={() => {
              // What is promised is exactly what was answered: that task, that date.
              const q = askAnswer.forJob;
              if (q.kind !== "ask") return;
              apply((d) => { if (!addCommitment(d, q.taskId, q.promised, askProtected)) return false; });
              setAskTask(""); setAskDate(""); setAskProtected(false);
            }}>{asked.status === "on_track" ? t("vgPromise") : t("vgPromiseAnyway")}</button>
          </div>
        )}
      </section>
    </div>
  );
}
