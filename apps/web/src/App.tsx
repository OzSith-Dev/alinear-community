import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { LayoutGrid, Eye, FileSpreadsheet, Redo2, TriangleAlert, Undo2, Compass, History, Zap } from "lucide-react";
import { addEvent, markAlertsSeen, syncAlerts, cloudEnabled, createMemberLink, currentUser, listMemberLinks, loadPlan, mailAvailable, sendNotices, loadShared, removeMemberLink, savePlan, setSharing, signOut, type CloudUser } from "./cloud.ts";
import { downloadPlan } from "./export.ts";
import { describeSave, pushLocalHistory } from "./history.ts";
import { initialLang, saveLang, translator, type Key, type Lang, type T } from "./i18n.ts";
import { isPlan, overloads as overloadsOf, type Plan } from "./model.ts";
import { samplePlan } from "./sample.ts";
import { loadLocalPlan, saveLocalPlan, usePlanStore } from "./store.ts";
import { todayLocal } from "./timeline.ts";
import { LandingView } from "./views/LandingView.tsx";
import { reportSlip, vigiaCase } from "./vigia-case.ts";
import { ConflictsView } from "./views/ConflictsView.tsx";
import { PlanView } from "./views/PlanView.tsx";
import { PlansView } from "./views/PlansView.tsx";
import { SettingsView } from "./views/SettingsView.tsx";
import { TeamView } from "./views/TeamView.tsx";
import { TrackingView } from "./views/TrackingView.tsx";
import { CalendarView } from "./views/CalendarView.tsx";
import { TimeView } from "./views/TimeView.tsx";
import { ProgressView } from "./views/ProgressView.tsx";
import { MemberView } from "./views/MemberView.tsx";
import { EditableName } from "./views/EditableName.tsx";
import { HistoryPanel } from "./views/HistoryPanel.tsx";
import { VigiaView } from "./views/VigiaView.tsx";
import { latestWins, nextAlertsBehind, runInWorker, useVigiaJob } from "./vigia-client.ts";
import type { VigiaScreen } from "./vigia-work.ts";
import { Tour, markTourSeen, tourSeen, type TourTab } from "./views/Tour.tsx";
import { LangToggle, ThemeButton, UserMenu } from "./views/UserMenu.tsx";

const REPO = "https://github.com/OzSith-Dev/alinear-community";

type Session = { s: "checking" } | { s: "anon" } | { s: "local" } | { s: "user"; user: CloudUser };
interface OpenPlan { id: string; plan: Plan; version: number; nonce: number; shareToken: string | null; tab: Tab }
const QUERY = new URLSearchParams(window.location.search);
const SHARE = QUERY.get("share");
/** Token of an emailed "choose a new password" link. */
const RESET = SHARE ? null : QUERY.get("token");
/** Personal link of a team member: their tasks and reports, without an account. */
const MEMBER = QUERY.get("member");
type Tab = "vigia" | "plan" | "tracking" | "calendar" | "team" | "time" | "progress" | "conflicts" | "settings";
type SaveStatus = "saved" | "saving" | "error" | "conflict";

function Brand() {
  return <div className="brand"><img src="/favicon.svg" alt="" width={24} height={24} /><span>Alinear <em>Community</em></span></div>;
}

function Footer({ t, stats }: { t: T; stats?: string }) {
  return <footer className="foot">{stats && <><span className="stats"><Zap size={12} /> {stats}</span><span>·</span></>}<a href={REPO} target="_blank" rel="noreferrer">{t("openSource")}</a><span>·</span><span>{t("builtOn")}</span></footer>;
}

/** Tells an open tab that a newer build was deployed, without reloading on its own. */
function useNewVersion(): boolean {
  const [stale, setStale] = useState(false);
  useEffect(() => {
    if (import.meta.env.DEV) return;
    const check = async () => {
      try {
        const r = await fetch(`/version.json?ts=${Date.now()}`, { cache: "no-store" });
        if (!r.ok) return;
        const v = (await r.json()) as { build?: string };
        if (v.build && v.build !== __BUILD_ID__) setStale(true);
      } catch { /* offline: try again later */ }
    };
    const h = window.setInterval(check, 5 * 60 * 1000);
    const onVisible = () => { if (document.visibilityState === "visible") void check(); };
    document.addEventListener("visibilitychange", onVisible);
    return () => { window.clearInterval(h); document.removeEventListener("visibilitychange", onVisible); };
  }, []);
  return stale;
}

export function App() {
  const [lang, setLang] = useState<Lang>(initialLang);
  const t = useMemo(() => translator(lang), [lang]);
  const changeLang = useCallback((l: Lang) => { setLang(l); saveLang(l); }, []);
  useEffect(() => { document.documentElement.lang = lang; }, [lang]);
  const stale = useNewVersion();

  const [session, setSession] = useState<Session>(() => (cloudEnabled ? { s: "checking" } : isPlan(loadLocalPlan()) ? { s: "local" } : { s: "anon" }));
  const [open, setOpen] = useState<OpenPlan | null>(null);
  const [opening, setOpening] = useState(false);
  const [error, setError] = useState<Key | null>(null);
  const [resetToken, setResetToken] = useState<string | null>(cloudEnabled ? RESET : null);
  const [shared, setShared] = useState<Plan | null | "loading" | "missing">(SHARE ? "loading" : null);

  useEffect(() => {
    if (!SHARE) return;
    let alive = true;
    loadShared(SHARE).then((p) => { if (alive) setShared(p ?? "missing"); }).catch(() => { if (alive) setShared("missing"); });
    return () => { alive = false; };
  }, []);

  useEffect(() => {
    if (!cloudEnabled || SHARE || MEMBER) return;
    let alive = true;
    currentUser().then((user) => { if (alive) setSession(user ? { s: "user", user } : { s: "anon" }); })
      .catch(() => { if (alive) setSession({ s: "anon" }); });
    return () => { alive = false; };
  }, []);

  const openPlan = useCallback(async (id: string, tab: Tab = "plan") => {
    setOpening(true); setError(null);
    const r = await loadPlan(id).catch(() => null);
    setOpening(false);
    if (r) { setOpen({ id, plan: r.plan, version: r.version, nonce: Date.now(), shareToken: r.shareToken, tab }); void markAlertsSeen(id).catch(() => undefined); } else setError("errNetwork");
  }, []);

  const leave = useCallback(async () => {
    await signOut().catch(() => undefined);
    setOpen(null);
    setSession({ s: "anon" });
  }, []);

  const localPlan = useMemo(() => {
    const saved = loadLocalPlan();
    return isPlan(saved) ? saved : samplePlan(todayLocal(), lang);
    // The local plan is read once; later language changes must not replace it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Vigía's worked case, opened from the front page on the morning the bad news arrives.
  const [demo, setDemo] = useState<Plan | null>(null);
  const openCase = useCallback(() => {
    // Without an account the plan lives in this browser: ask before the case takes its place.
    if (isPlan(loadLocalPlan()) && !window.confirm(t("landCaseConfirm"))) return;
    const c = vigiaCase(lang);
    setDemo(reportSlip(c.plan, c.ids));
    setSession({ s: "local" });
  }, [lang, t]);

  const banner = stale && (
    <div className="banner" role="status">{t("newVersion")} <button type="button" className="link" onClick={() => window.location.reload()}>{t("refresh")}</button></div>
  );

  if (MEMBER && cloudEnabled) return <>{banner}<MemberView link={MEMBER} t={t} lang={lang} onLang={changeLang} /><Footer t={t} /></>;
  if (shared === "loading") return <div className="center-screen">{t("loading")}</div>;
  if (shared === "missing") return <div className="center-screen col"><p>{t("sharedMissing")}</p><a className="btn primary" href="/">{t("sharedOpen")}</a></div>;
  if (shared) {
    return (
      <>
        {banner}
        <Workspace key="shared" initial={shared} cloud={null} user={null} readOnly t={t} lang={lang} onLang={changeLang}
          onBack={() => undefined} onReload={() => undefined} onSignIn={() => { window.location.href = "/"; }} onSignOut={() => undefined} />
      </>
    );
  }
  if (session.s === "checking") return <div className="center-screen">{t("checking")}</div>;
  if (session.s === "anon" || resetToken) {
    return (
      <>
        {banner}
        <LandingView t={t} lang={lang} onLang={changeLang} repo={REPO} resetToken={resetToken}
          onResetDone={() => { window.history.replaceState(null, "", "/"); setResetToken(null); if (session.s === "user") void leave(); }}
          onUser={(user) => setSession({ s: "user", user })} onLocal={() => setSession({ s: "local" })} onCase={openCase} />
        <Footer t={t} />
      </>
    );
  }

  if (session.s === "user" && !open) {
    return (
      <>
        {banner}
        <header className="top">
          <Brand />
          <span className="spacer" />
          <UserMenu user={session.user} t={t} lang={lang} onLang={changeLang} onSignOut={() => void leave()} />
        </header>
        {error && <div className="notice bad" role="alert">{t(error)}</div>}
        {opening ? <div className="center-screen">{t("loading")}</div> : <PlansView t={t} lang={lang} actor={session.user.name || session.user.email || ""} onOpen={(id, vigia) => void openPlan(id, vigia ? "vigia" : "plan")} />}
        <Footer t={t} />
      </>
    );
  }

  return (
    <>
      {banner}
      <Workspace
        key={open ? `${open.id}:${open.nonce}` : demo ? "case" : "local"}
        initial={open ? open.plan : demo ?? localPlan}
        cloud={open ? { id: open.id, version: open.version, shareToken: open.shareToken } : null}
        user={session.s === "user" ? session.user : null}
        startTab={open?.tab ?? (demo ? "vigia" : "plan")}
        t={t} lang={lang} onLang={changeLang}
        onBack={() => setOpen(null)}
        onReload={() => { if (open) void openPlan(open.id); }}
        onSignIn={() => setSession({ s: "anon" })}
        onSignOut={() => void leave()}
      />
    </>
  );
}

/** The clock of the workspace as a local date-time, to the minute; a demonstration plan carries its own. */
function useClock(plan: Plan): string {
  const read = () => { const d = new Date(); return `${todayLocal()}T${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`; };
  const [real, setReal] = useState(read);
  useEffect(() => { const h = window.setInterval(() => setReal(read()), 60_000); return () => window.clearInterval(h); }, []);
  return plan.demoNow ?? real;
}

function Workspace({ initial, cloud, user, readOnly = false, startTab = "plan", t, lang, onLang, onBack, onReload, onSignIn, onSignOut }: {
  initial: Plan; cloud: { id: string; version: number; shareToken: string | null } | null; user: CloudUser | null; readOnly?: boolean; startTab?: Tab; t: T; lang: Lang; onLang: (l: Lang) => void;
  onBack: () => void; onReload: () => void; onSignIn: () => void; onSignOut: () => void;
}) {
  const live = usePlanStore(initial);
  // A shared plan is shown, never changed: every edit is dropped here, whatever the screen lets through.
  const store = useMemo(() => (readOnly ? { ...live, apply: () => undefined, replace: () => undefined, undo: () => undefined, redo: () => undefined, canUndo: false, canRedo: false } : live), [live, readOnly]);
  const { plan, computed } = store;
  const [shareToken, setShareToken] = useState(cloud?.shareToken ?? null);

  const [tab, setTab] = useState<Tab>(startTab);
  const [projectId, setProjectId] = useState(plan.input.projects[0]?.id ?? "");
  const [focusTask, setFocusTask] = useState<string | null>(null);
  const [status, setStatus] = useState<SaveStatus>("saved");

  // The tour opens by itself once, for a visitor trying the app without an account on a plan that has conflicts to show.
  const [tour, setTour] = useState<number | null>(() => (!cloud && !readOnly && startTab === "plan" && !tourSeen() && computed.result.conflicts.length > 0 ? 0 : null));
  const [history, setHistory] = useState(false);
  const [historyKey, setHistoryKey] = useState(0);
  const closeHistory = useCallback(() => setHistory(false), []);
  const actor = user?.name || user?.email || "";
  const closeTour = useCallback(() => { markTourSeen(); setTour(null); }, []);
  const tourTab = useCallback((x: TourTab) => setTab(x), []);

  // On a narrow screen the sections scroll sideways: the one that is open is always brought into view.
  useEffect(() => { document.querySelector(".top .tabs button.on")?.scrollIntoView({ block: "nearest", inline: "nearest" }); }, [tab]);

  // A project can disappear (removed, undo, sample loaded): fall back to the first one.
  const activeProject = plan.input.projects.some((p) => p.id === projectId) ? projectId : plan.input.projects[0]?.id ?? "";
  const overloads = useMemo(() => overloadsOf(plan.input, computed.result.conflicts), [plan.input, computed]);

  // ---- saving: this browser, or the account's row with optimistic concurrency ----
  const version = useRef(cloud?.version ?? 0);
  const pending = useRef<Plan | null>(null);
  const inFlight = useRef(false);
  const lastSaved = useRef(initial);
  // The notices written after each save: only those of the last plan saved, whatever order the answers arrive in.
  const alertsWriter = useRef<ReturnType<typeof latestWins> | null>(null);
  alertsWriter.current ??= latestWins();
  // The plan can be saved while its notices are not: that is said apart, never folded into "Saved".
  const [alertsBehind, setAlertsBehind] = useState(false);
  const cloudId = cloud?.id ?? null;
  const share = useMemo(() => ({
    available: cloudId !== null, token: shareToken,
    set: async (on: boolean) => { if (!cloudId) return; const r = await setSharing(cloudId, on).catch(() => ({ error: true as const })); if (!("error" in r)) setShareToken(r.token); },
  }), [cloudId, shareToken]);

  const [links, setLinks] = useState<Record<string, string>>({});
  useEffect(() => {
    if (!cloudId || readOnly) return;
    let alive = true;
    listMemberLinks(cloudId).then((l) => { if (alive && l) setLinks(l); }).catch(() => undefined);
    return () => { alive = false; };
  }, [cloudId, readOnly]);
  const [canMail, setCanMail] = useState(false);
  useEffect(() => { if (cloudId && !readOnly) void mailAvailable().then(setCanMail); }, [cloudId, readOnly]);
  const flushRef = useRef<() => Promise<void>>(async () => undefined);
  const access = useMemo(() => ({
    available: cloudId !== null && !readOnly, links,
    // The server emails what is saved, so pending changes go first.
    notify: cloudId && canMail && !readOnly ? async (ids: string[]) => { await flushRef.current(); return sendNotices(cloudId, ids, lang, todayLocal()).catch(() => null); } : null,
    create: async (resourceId: string) => { if (!cloudId) return; const token = await createMemberLink(cloudId, resourceId).catch(() => null); if (token) setLinks((l) => ({ ...l, [resourceId]: token })); },
    revoke: async (resourceId: string) => { if (!cloudId) return; if (await removeMemberLink(cloudId, resourceId).catch(() => false)) setLinks((l) => { const { [resourceId]: _gone, ...rest } = l; return rest; }); },
  }), [cloudId, readOnly, links, canMail, lang]);

  /** Writes the notices of a saved plan. Two saves in a row can answer in reverse order: the older answer is dropped. */
  const writeAlerts = useCallback((doc: Plan) => {
    if (!cloudId) return;
    const at = doc.demoNow ?? `${todayLocal()}T${new Date().toTimeString().slice(0, 5)}`;
    void alertsWriter.current!(
      (signal) => runInWorker({ kind: "screen", plan: doc, now: at }, signal),
      async (r) => { if (r.kind !== "screen" || !(await syncAlerts(cloudId, r.alerts).catch(() => false))) throw new Error("alerts"); },
    ).then((outcome) => setAlertsBehind((was) => nextAlertsBehind(was, outcome)));
  }, [cloudId]);

  const flush = useCallback(async () => {
    if (!cloudId || inFlight.current || !pending.current) return;
    const doc = pending.current;
    pending.current = null;
    inFlight.current = true;
    setStatus("saving");
    const r = await savePlan(cloudId, version.current, doc).catch(() => ({ error: "failed" as const }));
    inFlight.current = false;
    if ("error" in r) {
      if (r.error === "failed") pending.current ??= doc;
      setStatus(r.error === "conflict" ? "conflict" : "error");
      return;
    }
    version.current = r.version;
    // The history entry is worked out from the two saved versions; the plan is already safe if recording it fails.
    const entry = describeSave(lastSaved.current, doc);
    if (entry) void addEvent(cloudId, actor, entry).then(() => setHistoryKey((k) => k + 1)).catch(() => undefined);
    lastSaved.current = doc;
    // Vigía's inbox follows the plan just saved, worked out in a worker so a large plan does not freeze the screen.
    // If it cannot be written, the save status says so apart.
    if (doc.commitments?.length || entry?.changes.some((c) => c.k === "commitment_removed")) writeAlerts(doc);
    if (pending.current) void flush(); else setStatus("saved");
  }, [cloudId, actor, writeAlerts]);

  useEffect(() => {
    if (readOnly || plan === lastSaved.current) return;
    if (!cloudId) {
      const h = window.setTimeout(() => {
        const ok = saveLocalPlan(plan);
        setStatus(ok ? "saved" : "error");
        const entry = ok ? describeSave(lastSaved.current, plan) : null;
        if (entry) { pushLocalHistory(entry); setHistoryKey((k) => k + 1); }
        lastSaved.current = plan;
      }, 300);
      return () => window.clearTimeout(h);
    }
    pending.current = plan;
    setStatus((s) => (s === "conflict" ? s : "saving"));
    const h = window.setTimeout(() => void flush(), 1200);
    return () => window.clearTimeout(h);
  }, [plan, cloudId, flush]);

  // A plan opened for the first time without an account is written at once, so a reload shows the same plan.
  useEffect(() => { if (!cloudId && !readOnly) saveLocalPlan(initial); }, [cloudId, initial, readOnly]);

  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => { if (cloudId && (pending.current || inFlight.current)) e.preventDefault(); };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [cloudId]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
      const el = e.target as HTMLElement | null;
      // Inside a field, the browser's own undo of the typed text wins.
      if (el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.tagName === "SELECT")) return;
      const k = e.key.toLowerCase();
      if (k === "z" && !e.shiftKey) { e.preventDefault(); store.undo(); }
      else if (k === "y" || (k === "z" && e.shiftKey)) { e.preventDefault(); store.redo(); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [store]);

  // Vigía's answers for this plan at its clock (a demonstration plan has its own), worked out in a worker: the screen
  // stays usable while a large plan is being checked. The count on the tab is the last one worked out.
  const watchNow = useClock(plan);
  const vigia = useVigiaJob<VigiaScreen>(plan.commitments?.length || plan.input.tasks.length ? { kind: "screen", plan, now: watchNow } : null, [plan, watchNow]);
  const alerts = vigia.answer?.result.assessments.filter((a) => a.status === "at_risk" || a.status === "needs_update").length ?? 0;
  const leaves = plan.input.tasks.filter((x) => x.kind !== "summary").length;
  const behind = status === "saved" && !!cloudId && alertsBehind;
  const statusText = status === "saving" ? t("saving") : status === "error" ? t("saveError") : behind ? t("savedAlertsBehind") : cloudId ? t("saved") : t("savedLocally");
  const tabs: Array<{ id: Tab; label: string; count?: number }> = [
    { id: "plan", label: t("tabPlan") }, { id: "tracking", label: t("tabTracking") }, { id: "calendar", label: t("tabCalendar") }, { id: "team", label: t("tabTeam") }, { id: "time", label: t("tabTime") }, { id: "progress", label: t("tabProgress") }, { id: "conflicts", label: t("tabConflicts"), count: overloads.length }, { id: "vigia", label: t("tabVigia"), count: alerts }, { id: "settings", label: t("tabSettings") },
  ];

  // Saves whatever is pending and waits for a save already on its way.
  useEffect(() => {
    flushRef.current = async () => {
      for (let i = 0; i < 40 && (pending.current || inFlight.current); i++) {
        await flush();
        if (inFlight.current) await new Promise((r) => window.setTimeout(r, 150));
      }
    };
  }, [flush]);

  const back = () => { if (!pending.current && !inFlight.current) onBack(); else void flush().then(onBack); };

  return (
    <div className={`app${readOnly ? " readonly" : ""}${user ? "" : " guest"}`} data-vigia={vigia.pending ? "working" : "ready"}>
      <header className="top">
        <Brand />
        <span className="top-sep" aria-hidden="true" />
        {user && <button type="button" className="icon-btn back" title={t("backToPlans")} aria-label={t("backToPlans")} onClick={back}><LayoutGrid size={17} /></button>}
        {readOnly ? <span className="plan-name" title={plan.name}>{plan.name}</span>
          : <EditableName className="plan-name" value={plan.name} label={t("renamePlan")} onCommit={(name) => store.apply((d) => { d.name = name; })} />}
        <span className="top-sep" aria-hidden="true" />
        <nav className="tabs" aria-label="Sections">
          {tabs.filter((x) => !readOnly || (x.id !== "settings" && x.id !== "progress")).map((x) => (
            <button key={x.id} type="button" className={tab === x.id ? "on" : ""} aria-current={tab === x.id ? "page" : undefined} onClick={() => setTab(x.id)}>
              {x.label}{x.count ? <span className="count">{x.count}</span> : null}
            </button>
          ))}
        </nav>
        <span className="spacer" />
        <div className="top-tools">
        {!readOnly && <button type="button" className={`icon-btn${tour !== null ? " on" : ""}`} title={t("tourStart")} aria-label={t("tourStart")} onClick={() => (tour === null ? setTour(0) : closeTour())}><Compass size={16} /></button>}
        {!readOnly && <button type="button" className={`icon-btn${history ? " on" : ""}`} title={t("histTitle")} aria-label={t("histTitle")} onClick={() => setHistory((v) => !v)}><History size={16} /></button>}
        <button type="button" className="icon-btn" title={t("exportExcel")} aria-label={t("exportExcel")} onClick={() => downloadPlan(plan, computed.result, t)}><FileSpreadsheet size={16} /></button>
        <button type="button" className="icon-btn" disabled={!store.canUndo} title={t("undo")} aria-label={t("undo")} onClick={store.undo}><Undo2 size={16} /></button>
        <button type="button" className="icon-btn" disabled={!store.canRedo} title={t("redo")} aria-label={t("redo")} onClick={store.redo}><Redo2 size={16} /></button>
        </div>
        {readOnly ? <span className="badge"><Eye size={12} /> {t("sharedBanner")}</span> : <span className={`save ${status}${behind ? " behind" : ""}`} role="status" title={statusText} data-alerts={alertsBehind ? "behind" : "ok"}>
          {statusText}
          {status === "error" && cloudId && <button type="button" className="link" onClick={() => void flush()}>{t("retry")}</button>}
          {behind && <button type="button" className="link" onClick={() => writeAlerts(lastSaved.current)}>{t("retry")}</button>}
        </span>}
        {!user && <ThemeButton t={t} />}
        {!user && <LangToggle lang={lang} onLang={onLang} label={t("language")} />}
        <span className="top-sep" aria-hidden="true" />
        {user ? <UserMenu user={user} t={t} lang={lang} onLang={onLang} onPlans={back} onSignOut={onSignOut} />
        : cloudEnabled ? <button type="button" className="btn primary" onClick={onSignIn}>{t("signIn")}</button> : <span className="badge">{t("localMode")}</span>}
      </header>

      {status === "conflict" && (
        <div className="banner bad" role="alert"><TriangleAlert size={15} /> {t("saveConflict")} <button type="button" className="link" onClick={onReload}>{t("reload")}</button></div>
      )}
      {!computed.result.ok && <div className="banner bad" role="alert"><TriangleAlert size={15} /> {t("errEngine")}</div>}

      <main className="main">
        {tab === "plan" && activeProject && <PlanView store={store} projectId={activeProject} onProject={(id) => { setProjectId(id); setFocusTask(null); }} overloads={overloads} focusTask={focusTask} onVigia={() => setTab("vigia")} t={t} lang={lang} />}
        {tab === "team" && <TeamView store={store} projectId={activeProject} onProject={setProjectId} onManage={() => setTab("settings")} t={t} lang={lang} />}
        {tab === "progress" && <ProgressView store={store} cloudId={readOnly ? null : cloudId} t={t} lang={lang} />}
        {tab === "time" && <TimeView store={store} t={t} lang={lang} />}
        {tab === "conflicts" && <ConflictsView store={store} overloads={overloads} t={t} lang={lang} onGoTo={(pid, tid) => { setProjectId(pid); setFocusTask(tid); setTab("plan"); }} />}
        {tab === "tracking" && <TrackingView store={store} t={t} lang={lang} onGoTo={(pid, tid) => { setProjectId(pid); setFocusTask(tid); setTab("plan"); }} />}
        {tab === "calendar" && <CalendarView store={store} t={t} lang={lang} onGoTo={(pid, tid) => { setProjectId(pid); setFocusTask(tid); setTab("plan"); }} />}
        {tab === "vigia" && <VigiaView store={store} vigia={vigia} now={watchNow} t={t} lang={lang} onGoTo={(pid, tid) => { setProjectId(pid); setFocusTask(tid); setTab("plan"); }} />}
        {tab === "settings" && <SettingsView store={store} t={t} lang={lang} onLang={onLang} share={share} access={access} />}
      </main>
      <Footer t={t} stats={`${leaves} ${t("tasks")} · ${plan.input.resources.length} ${t("people")} · ${t("recalculated")} ${computed.elapsedMs < 10 ? computed.elapsedMs.toFixed(1) : Math.round(computed.elapsedMs)} ms`} />
      {history && !readOnly && <HistoryPanel cloudId={cloudId} refreshKey={historyKey} t={t} lang={lang} onClose={closeHistory} />}
      {tour !== null && <Tour t={t} step={tour} onStep={setTour} onTab={tourTab} onClose={closeTour} />}
    </div>
  );
}
