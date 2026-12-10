import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ArrowLeft, ArrowRight, GripVertical, X, ArrowDown, ArrowUp, Diamond, IndentDecrease, IndentIncrease, Plus, Trash2, ZoomIn, ZoomOut, CalendarDays, AlertTriangle, CalendarClock, Check, ChevronDown, ChevronRight, CircleDot, CircleHelp, Clock, Folder, Hourglass, Link2, ListTree, Users, Zap } from "lucide-react";
import { calendarIntervalsOn, isoWeekday } from "@alinear/scheduling";
import { monthLabel, shortDate, type Key, type Lang, type T } from "../i18n.ts";
import {
  MAX_PROJECTS, MAX_TASKS, addDependency, moveTaskTo, pasteTasks, type DropWhere, addProject, addTask, addTaskInside, hoursText, indent, moveTask, outdent, parseHours, peopleText, predecessorsText, removeProject, removeTask, renameTask,
  rowsOf, type Plan, awayBetween, durationDays, unitsOf, workingMinutes, availabilityOf, type Availability, issuesOf, parseStamp, setDuration, setFinish, setQueue, setStart, type Issue, setMilestone, setPeople, setPredecessors, linkSource, setProgress, setWorkMinutes, updateProject, type Overload, type PredecessorError, type Row,
} from "../model.ts";
import type { PlanStore } from "../store.ts";
import { applyFix } from "../vigia-issues.ts";
import { IssueDialog } from "./IssueDialog.tsx";
import { daysOf, rangeOf, todayLocal, xOf } from "../timeline.ts";

const ROW_H = 34;
/** Width of the columns before the name: actions, tick, number, marks and grip. */
const LEAD_W = 122 + 26 + 30 + 40 + 18;
/** The columns whose width can be dragged, with the width they start with and the least they can have. */
const COLS = { name: 256, hours: 56, people: 260, dur: 78, start: 126, finish: 126, after: 108, done: 96 };
const COL_MIN: Record<ColKey, number> = { name: 140, hours: 44, people: 90, dur: 56, start: 92, finish: 92, after: 64, done: 70 };
const COL_MAX = 720;
type ColKey = keyof typeof COLS;
/** Widths chosen by the person, and where the line between the sheet and the chart stands (null: where it fits). */
interface Layout { cols: Record<ColKey, number>; split: number | null }
const LAYOUT_KEY = "alinear-plan-layout";
function loadLayout(): Layout {
  const cols = { ...COLS };
  let split: number | null = null;
  try {
    const saved = JSON.parse(localStorage.getItem(LAYOUT_KEY) ?? "null") as { cols?: Record<string, unknown>; split?: unknown } | null;
    for (const k of Object.keys(COLS) as ColKey[]) { const v = saved?.cols?.[k]; if (typeof v === "number" && v >= COL_MIN[k] && v <= COL_MAX) cols[k] = v; }
    if (typeof saved?.split === "number" && saved.split >= 200) split = saved.split;
  } catch { /* a layout that cannot be read is simply not used */ }
  return { cols, split };
}

/** "13-10-2026 09:00": a local date-time of the plan, as it is. */
const stamp = (dt: string | null | undefined): string => (dt ? `${dt.slice(8, 10)}-${dt.slice(5, 7)}-${dt.slice(0, 4)} ${dt.slice(11, 16)}` : "");

/**
 * Who works on a task, as tags: one per person with their share of the day and a cross to take them off. The plus
 * opens the list of the people of the team who are not on the task yet; a name typed there adds someone new.
 */
function PeopleCell({ plan, taskId, labels, availability, away, onCommit }: {
  plan: Plan; taskId: string; onCommit: (text: string) => void;
  labels: { remove: string; add: string; none: string; other: string; pick: string; free: (hours: string, of: string) => string; used: (percent: number) => string; others: (hours: string) => string; share: string; shareOf: (name: string) => string };
  /** A person's hours over the span of the project, worked out only when the list is opened. */
  availability: (resourceId: string) => Availability;
  /** Said of a person who is off on days the task runs; null when they are there. */
  away: (resourceId: string) => string | null;
}) {
  const [at, setAt] = useState<{ left: number; top: number } | null>(null);
  const box = useRef<HTMLDivElement | null>(null);
  /** The share of their day the next person added gives to this task. */
  const [share, setShare] = useState(100);
  const clamp = (n: number): number => Math.min(100, Math.max(1, Math.round(n) || 100));
  const mine = plan.input.assignments.filter((a) => a.taskId === taskId).map((a) => {
    const name = plan.input.resources.find((r) => r.id === a.resourceId)?.name ?? "?";
    const pct = a.mode.kind === "percent" ? a.mode.percent : 100;
    return { id: a.resourceId, name, pct, text: pct === 100 ? name : `${name} ${pct}%` };
  });
  const free = plan.input.resources.filter((r) => !mine.some((m) => m.id === r.id));
  const profile = (id: string | undefined): string => plan.profiles?.find((p) => p.id === id)?.name ?? "";
  const add = (text: string) => { const v = text.trim(); if (v) onCommit([...mine.map((m) => m.text), /%\s*$/.test(v) || share === 100 ? v : `${v} ${share}%`].join(", ")); setAt(null); };
  const reshare = (id: string, value: string) => {
    const pct = clamp(Number(value));
    if (mine.some((m) => m.id === id && m.pct !== pct)) onCommit(mine.map((m) => (m.id === id ? `${m.name} ${pct}%` : m.text)).join(", "));
  };
  useEffect(() => {
    if (!at) return;
    const away = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) setAt(null); };
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") setAt(null); };
    window.addEventListener("mousedown", away);
    window.addEventListener("keydown", key);
    window.addEventListener("scroll", () => setAt(null), { capture: true, once: true });
    return () => { window.removeEventListener("mousedown", away); window.removeEventListener("keydown", key); };
  }, [at]);
  return (
    <span className="tags">
      {mine.map((m) => (
        <span key={m.id} className={`tag${m.pct < 100 ? " part" : ""}`} title={m.text}><span className="tag-name">{m.name}</span>
          <input key={m.pct} className="tag-pct" inputMode="numeric" defaultValue={m.pct} title={labels.shareOf(m.name)} aria-label={labels.shareOf(m.name)}
            onFocus={(e) => e.currentTarget.select()} onBlur={(e) => { reshare(m.id, e.currentTarget.value); e.currentTarget.value = String(m.pct); }}
            onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); if (e.key === "Escape") { e.currentTarget.value = String(m.pct); e.currentTarget.blur(); } }} /><i className="tag-sign" aria-hidden="true">%</i>
          <button type="button" className="tag-x" tabIndex={-1} title={labels.remove} aria-label={`${labels.remove}: ${m.text}`} onClick={() => onCommit(mine.filter((x) => x.id !== m.id).map((x) => x.text).join(", "))}><X size={10} /></button>
        </span>
      ))}
      <button type="button" className={`tag-add${mine.length ? "" : " always"}`} title={labels.add} aria-label={labels.add} aria-haspopup="listbox" aria-expanded={!!at}
        onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); setAt(at ? null : { left: Math.max(8, Math.min(window.innerWidth - 308, r.right - 300)), top: Math.min(window.innerHeight - 330, r.bottom + 4) }); }}><Plus size={12} /></button>
      {at && createPortal(
        <div ref={box} className="pick" role="listbox" aria-label={labels.pick} style={{ left: at.left, top: at.top }}>
          <div className="pick-title">{labels.pick}</div>
          <div className="pick-share">
            <span>{labels.share}</span>
            {[25, 50, 75, 100].map((n) => <button key={n} type="button" className={share === n ? "on" : ""} aria-pressed={share === n} onClick={() => setShare(n)}>{n}%</button>)}
            <input className="cell boxed" inputMode="numeric" aria-label={labels.share} value={share} onChange={(e) => setShare(clamp(Number(e.target.value.replace(/\D/g, ""))))} />
          </div>
          <div className="pick-list">
            {free.map((r) => {
              const a = availability(r.id);
              const mine = a.capacityMinutes ? Math.min(100, (a.projectMinutes / a.capacityMinutes) * 100) : 0;
              const rest = a.capacityMinutes ? Math.min(100 - mine, (a.otherMinutes / a.capacityMinutes) * 100) : 0;
              return (
                <button key={r.id} type="button" role="option" aria-selected="false" className="pick-item" onClick={() => add(r.name)}>
                  <span className="pick-dot" aria-hidden="true">{r.name.slice(0, 1).toUpperCase()}</span>
                  <span className="pick-body">
                    <span className="pick-line"><span className="pick-name">{r.name}</span><span className="pick-role">{profile(r.profile)}</span></span>
                    <span className="pick-line small"><span className={a.freeMinutes > 0 ? "pick-free" : "pick-free none"}>{labels.free(hoursText(a.freeMinutes), hoursText(a.capacityMinutes))}</span><span className="pick-pct">{labels.used(a.percent)}</span></span>
                    {away(r.id) && <span className="pick-away"><CalendarClock size={11} /> {away(r.id)}</span>}
                    <span className={`pick-bar${a.percent > 100 ? " over" : ""}`} title={a.otherMinutes ? labels.others(hoursText(a.otherMinutes)) : undefined}><i style={{ width: `${mine}%` }} /><i className="other" style={{ width: `${rest}%` }} /></span>
                  </span>
                </button>
              );
            })}
            {!free.length && <p className="pick-none">{labels.none}</p>}
          </div>
          <input className="cell boxed pick-new" aria-label={labels.other} placeholder={labels.other} autoFocus={!free.length} onKeyDown={(e) => { if (e.key === "Enter") add(e.currentTarget.value); }} />
        </div>, document.body)}
    </span>
  );
}

const HEAD_H = 46;

/** The small question mark of a column heading: what the column means, on hover or with the keyboard. */
function Help({ text, end }: { text: string; end?: boolean }) {
  return <span className={`col-help${end ? " end" : ""}`} tabIndex={0} role="note" aria-label={text}><CircleHelp size={12} /><span className="col-tip" role="tooltip">{text}</span></span>;
}
const ZOOMS = [6, 10, 16, 24, 34];
const PRED_ERROR: Record<PredecessorError, Key> = { unknown_row: "errUnknownRow", self: "errSelf", cycle: "errCycle", own_summary: "errOwnSummary", bad_link: "errLink" };

/** Text cell that keeps a draft while typing and commits on Enter or when it loses focus. */
export function Cell({ value, onCommit, className, placeholder, align, disabled, inputRef, onEnter, onFocus, onPasteRows, onDone, label, live }: {
  value: string; onCommit: (v: string) => void; className?: string; placeholder?: string; align?: "right"; disabled?: boolean;
  inputRef?: (el: HTMLInputElement | null) => void; onEnter?: () => void; onFocus?: () => void; label: string;
  /** For figures that others follow: what is typed is applied after a short pause, without leaving the cell, when this says it can be read. */
  live?: (draft: string) => boolean;
  /** Called when the cell is left, changed or not. */
  onDone?: () => void;
  /** Called instead of a normal paste when the clipboard holds several rows or columns (copied from a spreadsheet). */
  onPasteRows?: (text: string) => void;
}) {
  const [draft, setDraft] = useState(value);
  const focused = useRef(false);
  /** The last text applied while typing: the value comes back written another way ("2" as "2 d") and must not replace it under the caret. */
  const sent = useRef<string | null>(null);
  useEffect(() => { if (!(live && focused.current)) setDraft(value); }, [value]);  // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!live || !focused.current || draft === value || draft === sent.current || !live(draft)) return;
    const h = window.setTimeout(() => { sent.current = draft; onCommit(draft); }, 350);
    return () => window.clearTimeout(h);
  }, [draft]);  // eslint-disable-line react-hooks/exhaustive-deps
  const commit = () => { if (draft !== value && draft !== sent.current) onCommit(draft); else if (sent.current !== null) setDraft(value); sent.current = null; };
  return (
    <input
      ref={inputRef} className={`cell ${className ?? ""}`} value={draft} placeholder={placeholder} disabled={disabled} aria-label={label}
      style={align ? { textAlign: align } : undefined}
      onChange={(e) => setDraft(e.target.value)} onFocus={() => { focused.current = true; onFocus?.(); }} onBlur={() => { focused.current = false; commit(); onDone?.(); }}
      onPaste={onPasteRows ? (e) => {
        const text = e.clipboardData.getData("text/plain");
        if (!/[\n\t]/.test(text.trim())) return;
        e.preventDefault();
        setDraft(value);
        onPasteRows(text);
      } : undefined}
      onKeyDown={(e) => {
        if (e.key === "Enter") { commit(); onEnter?.(); }
        else if (e.key === "Escape") { setDraft(value); (e.target as HTMLInputElement).blur(); }
      }}
    />
  );
}

export function PlanView({ store, projectId, onProject, overloads, focusTask, onVigia, t, lang }: {
  store: PlanStore; projectId: string; onProject: (id: string) => void; overloads: Overload[]; focusTask: string | null; onVigia?: () => void; t: T; lang: Lang;
}) {
  const { plan, computed, apply } = store;
  const project = plan.input.projects.find((p) => p.id === projectId) ?? plan.input.projects[0]!;
  const rows = useMemo(() => rowsOf(plan.input, project.id), [plan.input, project.id]);
  const [selected, setSelected] = useState<string | null>(focusTask);
  const [notice, setNotice] = useState<string | null>(null);
  const [ticked, setTicked] = useState<Set<string>>(() => new Set());
  const [folded, setFolded] = useState<Set<string>>(() => new Set());
  const [zoom, setZoom] = useState(2);
  const [insertHint, setInsertHint] = useState<string | null>(null);
  const [dragId, setDragId] = useState<string | null>(null);
  const [drop, setDrop] = useState<{ id: string; where: DropWhere } | null>(null);
  const [linking, setLinking] = useState<{ from: string; x1: number; y1: number; x2: number; y2: number } | null>(null);
  const nameRefs = useRef(new Map<string, HTMLInputElement>());
  const pendingFocus = useRef<string | null>(focusTask);
  const ganttRef = useRef<HTMLDivElement | null>(null);
  /** The row whose issues Vigía is showing. */
  const [asking, setAsking] = useState<string | null>(null);
  const gridRef = useRef<HTMLDivElement | null>(null);
  const [layout, setLayout] = useState<Layout>(loadLayout);
  const keep = (next: Layout) => { setLayout(next); try { localStorage.setItem(LAYOUT_KEY, JSON.stringify(next)); } catch { /* private mode */ } };
  /** Follows the pointer from a handle until it is let go: `at` gives the layout for a width in pixels. */
  const dragWidth = (e: React.PointerEvent, from: number, at: (px: number) => Layout) => {
    e.preventDefault(); e.stopPropagation();
    const x0 = e.clientX;
    let last: Layout | null = null;
    const move = (ev: PointerEvent) => { last = at(from + ev.clientX - x0); setLayout(last); };
    const up = () => {
      window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", up);
      document.body.classList.remove("resizing");
      if (last) keep(last);
    };
    document.body.classList.add("resizing");
    window.addEventListener("pointermove", move); window.addEventListener("pointerup", up);
  };
  const colGrip = (k: ColKey) => (
    <i className="col-grip" role="separator" aria-orientation="vertical" title={t("colResize")} aria-label={t("colResize")}
      onPointerDown={(e) => dragWidth(e, layout.cols[k], (px) => ({ ...layout, cols: { ...layout.cols, [k]: Math.round(Math.min(COL_MAX, Math.max(COL_MIN[k], px))) } }))}
      onDoubleClick={() => keep({ ...layout, cols: { ...layout.cols, [k]: COLS[k] } })} />
  );
  const sheetWidth = LEAD_W + (Object.keys(COLS) as ColKey[]).reduce((n, k) => n + layout.cols[k], 0);
  const sheetVars = { "--w-total": `${sheetWidth}px`, ...Object.fromEntries((Object.keys(COLS) as ColKey[]).map((k) => [`--w-${k}`, `${layout.cols[k]}px`])), ...(layout.split ? { "--split": `${layout.split}px` } : {}) } as React.CSSProperties;

  useEffect(() => {
    const id = pendingFocus.current;
    if (!id) return;
    const el = nameRefs.current.get(id);
    if (el) { el.focus(); el.scrollIntoView({ block: "nearest" }); pendingFocus.current = null; }
  });
  useEffect(() => { if (focusTask) { pendingFocus.current = focusTask; setSelected(focusTask); } }, [focusTask]);
  useEffect(() => {
    if (!notice) return;
    const h = window.setTimeout(() => setNotice(null), 5000);
    return () => window.clearTimeout(h);
  }, [notice]);

  const conflicted = useMemo(() => new Set(overloads.flatMap((o) => o.taskIds)), [overloads]);
  const result = computed.result;
  // What does not hold together in this project, by row: reported next to the row and listed above the sheet.
  const issues = useMemo(() => {
    const mine = new Set(rows.map((r) => r.task.id));
    const out = new Map<string, Issue[]>();
    for (const x of issuesOf(plan, result, overloads)) if (mine.has(x.taskId)) (out.get(x.taskId) ?? out.set(x.taskId, []).get(x.taskId)!).push(x);
    return out;
  }, [plan, result, overloads, rows]);
  const numberOf = useMemo(() => new Map(rows.map((r) => [r.task.id, r.number] as const)), [rows]);
  const issueText = (x: Issue): string => (x.kind === "start_pushed"
    ? t("issueStart", { typed: stamp(x.typed), actual: stamp(x.actual) })
    : x.kind === "unplaced"
    ? t("unscheduled")
    : x.kind === "away"
    ? t(x.from === x.to ? "issueAwayDay" : "issueAway", { person: plan.input.resources.find((p) => p.id === x.resourceId)?.name ?? "?", from: stamp(`${x.from}T00:00`).slice(0, 10), to: stamp(`${x.to}T00:00`).slice(0, 10), reason: x.reason ? ` (${x.reason})` : "" })
    : t("issueOverlap", {
        person: plan.input.resources.find((p) => p.id === x.resourceId)?.name ?? "?", hours: hoursText(x.excessMinutes),
        from: stamp(`${x.from}T00:00`).slice(0, 10), to: stamp(`${x.to}T00:00`).slice(0, 10),
        rows: x.otherIds.map((id) => numberOf.get(id)).filter((n) => n !== undefined).join(", ") || t("issueOtherProject"),
      }));
  const issueRows = rows.filter((r) => issues.has(r.task.id));
  const calendar = plan.input.calendars[0]!;
  const dayWidth = ZOOMS[zoom]!;
  const today = todayLocal();
  const range = useMemo(() => rangeOf(result, [project.startAt, today], project.id), [result, project.startAt, project.id, today]);
  const days = useMemo(() => daysOf(range), [range]);
  const width = range.days * dayWidth;

  const scrollToToday = () => { const el = ganttRef.current; if (el) el.scrollLeft = Math.max(0, xOf(range, dayWidth, today) - el.clientWidth / 3); };
  // On opening a project, bring today (or the start of the project) into view.
  useEffect(() => { scrollToToday(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [project.id]);

  const add = (afterId?: string | null) => {
    if (plan.input.tasks.length >= MAX_TASKS) { setNotice(t("taskLimit", { n: MAX_TASKS })); return; }
    let created: string | null = null;
    apply((d) => { created = addTask(d, project.id, afterId ?? null); if (!created) return false; });
    if (created) { pendingFocus.current = created; setSelected(created); }
  };
  /** The + of a row: inside a section as its first task, otherwise right below the row. */
  const addFrom = (r: Row) => {
    if (!r.hasChildren) { add(r.task.id); return; }
    if (plan.input.tasks.length >= MAX_TASKS) { setNotice(t("taskLimit", { n: MAX_TASKS })); return; }
    let created: string | null = null;
    apply((d) => { created = addTaskInside(d, r.task.id); if (!created) return false; });
    if (created) { pendingFocus.current = created; setSelected(created); }
  };
  /** The rows a toolbar button works on: the ticked ones, in the order of the sheet, or else the row in use. */
  const targets = (): string[] => { const live = rows.filter((r) => ticked.has(r.task.id)).map((r) => r.task.id); return live.length ? live : selected ? [selected] : []; };
  const actAll = (fn: (d: Plan, id: string) => boolean | void, backwards = false) => {
    const ids = targets();
    if (!ids.length) return;
    apply((d) => { let any = false; for (const id of backwards ? [...ids].reverse() : ids) if (fn(d, id) !== false) any = true; if (!any) return false; });
  };
  const act = (fn: (id: string) => void) => { if (selected) fn(selected); };

  /** Rows copied from a spreadsheet land below the row they were pasted on; an empty row is replaced by them. */
  const pasteRows = (r: Row, text: string) => {
    let n = 0;
    apply((d) => {
      n = pasteTasks(d, project.id, r.task.id, text);
      if (!n) return false;
      if (!r.task.name && !r.task.workMinutes && !r.hasChildren) removeTask(d, r.task.id);
    });
    setNotice(n ? t("pasted", { n }) : t("taskLimit", { n: MAX_TASKS }));
  };

  /** Where a dragged row would land on the row under the pointer: its upper half, its lower half, or inside a section. */
  const dropAt = (e: React.DragEvent, r: Row): DropWhere => {
    const box = e.currentTarget.getBoundingClientRect();
    if (e.clientY < box.top + box.height / 2) return "before";
    return r.hasChildren ? "inside" : "after";
  };

  /** Dragging from the end of a bar to another bar makes the second one wait for the first. */
  const startLink = (e: React.PointerEvent, from: string) => {
    const body = (e.currentTarget as HTMLElement).closest(".gantt-body");
    if (!body) return;
    e.preventDefault();
    e.stopPropagation();
    const at = (ev: { clientX: number; clientY: number }) => { const b = body.getBoundingClientRect(); return { x: ev.clientX - b.left, y: ev.clientY - b.top }; };
    const p0 = at(e);
    setLinking({ from, x1: p0.x, y1: p0.y, x2: p0.x, y2: p0.y });
    const move = (ev: PointerEvent) => { const p = at(ev); setLinking((l) => (l ? { ...l, x2: p.x, y2: p.y } : l)); };
    const up = (ev: PointerEvent) => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      setLinking(null);
      const to = document.elementFromPoint(ev.clientX, ev.clientY)?.closest<HTMLElement>("[data-task]")?.dataset.task;
      if (!to || to === from) return;
      let err: PredecessorError | null = null;
      apply((d) => { err = addDependency(d, from, to); if (err) return false; });
      if (err) setNotice(t(PRED_ERROR[err]));
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };
  const selRow = rows.find((r) => r.task.id === selected);
  const anyTarget = !!selRow || rows.some((r) => ticked.has(r.task.id));
  // Rows under a folded section are left out of the sheet and of the chart; their numbers stay.
  const shown = useMemo(() => {
    const out: Row[] = [];
    let hide: number | null = null;
    for (const r of rows) {
      if (hide !== null && r.depth > hide) continue;
      hide = folded.has(r.task.id) && r.hasChildren ? r.depth : null;
      out.push(r);
    }
    return out;
  }, [rows, folded]);
  // What a section adds up to: its people, and its progress weighed by hours.
  const sections = useMemo(() => {
    const out = new Map<string, { people: number; percent: number }>();
    rows.forEach((r, i) => {
      if (!r.hasChildren) return;
      const who = new Set<string>();
      let work = 0, done = 0;
      for (let j = i + 1; j < rows.length && rows[j]!.depth > r.depth; j++) {
        const x = rows[j]!.task;
        if (x.kind !== "task") continue;
        for (const a of plan.input.assignments) if (a.taskId === x.id) who.add(a.resourceId);
        work += x.workMinutes; done += x.workMinutes * (x.percentComplete ?? 0);
      }
      out.set(r.task.id, { people: who.size, percent: work ? Math.round(done / work) : 0 });
    });
    return out;
  }, [rows, plan.input.assignments]);
  /** Working days of the plan's calendar a task spans, from the day it starts to the day it ends. */
  const durationOf = (start: string | null | undefined, finish: string | null | undefined): string => {
    if (!start || !finish) return "";
    if (finish <= start) return "0 d";
    const n = Number(durationDays(plan, start, finish).toFixed(2));
    return `${lang === "es" ? String(n).replace(".", ",") : n} d`;
  };

  const months = useMemo(() => {
    const out: Array<{ label: string; x: number }> = [];
    days.forEach((d, i) => { if (i === 0 || d.endsWith("-01")) out.push({ label: monthLabel(lang, d), x: i * dayWidth }); });
    return out;
  }, [days, dayWidth, lang]);

  const rowIndex = useMemo(() => new Map(shown.map((r, i) => [r.task.id, i] as const)), [shown]);
  const bar = (r: Row) => {
    const s = result.tasks[r.task.id];
    if (!s?.start || !s.finish) return null;
    const x1 = xOf(range, dayWidth, s.start);
    return { x1, x2: Math.max(x1 + 3, xOf(range, dayWidth, s.finish)) };
  };

  return (
    <div className="plan">
      <div className="project-bar">
        {plan.input.projects.map((p) => (
          <button key={p.id} type="button" className={`chip ${p.id === project.id ? "on" : ""}`} onClick={() => onProject(p.id)}>{p.name}</button>
        ))}
        <button type="button" className="chip ghost" onClick={() => {
          if (plan.input.projects.length >= MAX_PROJECTS) { setNotice(t("projectLimit", { n: MAX_PROJECTS })); return; }
          let id: string | null = null;
          apply((d) => { id = addProject(d, `${t("project")} ${d.input.projects.length + 1}`, today); if (!id) return false; });
          if (id) onProject(id);
        }}><Plus size={14} /> {t("addProject")}</button>
        <span className="spacer" />
        <label className="field">{t("project")}
          <Cell label={t("project")} className="boxed" value={project.name} onCommit={(v) => apply((d) => updateProject(d, project.id, { name: v }))} />
        </label>
        <label className="field">{t("starts")}
          <input type="date" className="cell boxed" value={project.startAt.slice(0, 10)} onChange={(e) => { const v = e.target.value; if (v) apply((d) => updateProject(d, project.id, { startDate: v })); }} />
        </label>
        {plan.input.projects.length > 1 && (
          <button type="button" className="icon-btn danger" title={t("removeProject")} aria-label={t("removeProject")} onClick={() => {
            if (!window.confirm(t("confirmRemoveProject"))) return;
            const next = plan.input.projects.find((p) => p.id !== project.id)!.id;
            apply((d) => removeProject(d, project.id));
            onProject(next);
          }}><Trash2 size={15} /></button>
        )}
      </div>

      <div className="toolbar">
        <button type="button" className="btn primary" onClick={() => add(selected)}><Plus size={15} /> {t("addTask")}</button>
        <button type="button" className="icon-btn" disabled={!anyTarget} title={t("outdent")} aria-label={t("outdent")} onClick={() => actAll((d, id) => outdent(d, id))}><IndentDecrease size={16} /></button>
        <button type="button" className="icon-btn" disabled={!anyTarget} title={t("indent")} aria-label={t("indent")} onClick={() => actAll((d, id) => indent(d, id))}><IndentIncrease size={16} /></button>
        <button type="button" className="icon-btn" disabled={!anyTarget} title={t("moveUp")} aria-label={t("moveUp")} onClick={() => actAll((d, id) => moveTask(d, id, -1))}><ArrowUp size={16} /></button>
        <button type="button" className="icon-btn" disabled={!anyTarget} title={t("moveDown")} aria-label={t("moveDown")} onClick={() => actAll((d, id) => moveTask(d, id, 1), true)}><ArrowDown size={16} /></button>
        <button type="button" className={`icon-btn ${selRow?.task.kind === "milestone" ? "on" : ""}`} disabled={!selRow || selRow.hasChildren} title={t("milestone")} aria-label={t("milestone")}
          onClick={() => act((id) => apply((d) => setMilestone(d, id, selRow?.task.kind !== "milestone")))}><Diamond size={15} /></button>
        <button type="button" className="icon-btn danger" disabled={!anyTarget} title={t("remove")} aria-label={t("remove")} onClick={() => { actAll((d, id) => removeTask(d, id)); setSelected(null); setTicked(new Set()); }}><Trash2 size={15} /></button>
        <button type="button" className={`chip auto-links ${plan.queue ? "on" : ""}`} aria-pressed={!!plan.queue} title={t("queueHint")} onClick={() => apply((d) => setQueue(d, !d.queue))}><Link2 size={13} /> {t(plan.queue ? "queueOn" : "queueOff")}</button>
        <span className="hint">{t("hintGrid")}</span>
        <span className="spacer" />
        <button type="button" className="icon-btn" data-keep title={t("zoomOut")} aria-label={t("zoomOut")} disabled={zoom === 0} onClick={() => setZoom((z) => Math.max(0, z - 1))}><ZoomOut size={16} /></button>
        <button type="button" className="icon-btn" data-keep title={t("zoomIn")} aria-label={t("zoomIn")} disabled={zoom === ZOOMS.length - 1} onClick={() => setZoom((z) => Math.min(ZOOMS.length - 1, z + 1))}><ZoomIn size={16} /></button>
        <button type="button" className="btn" onClick={scrollToToday}><CalendarDays size={15} /> {t("today")}</button>
      </div>
      {notice && <div className="notice" role="status">{notice}</div>}
      {asking && issues.has(asking) && (
        <IssueDialog plan={plan} t={t} title={t("issueRow", { n: numberOf.get(asking) ?? "", name: plan.input.tasks.find((x) => x.id === asking)?.name || "—" })}
          issues={issues.get(asking)!} text={issueText} stamp={stamp} readOnly={false} onClose={() => setAsking(null)}
          onVigia={onVigia}
          onApply={(fix) => { let ok = false; apply((d) => { ok = applyFix(d, fix); if (!ok) return false; }); setNotice(t(ok ? "wayApplied" : "vgChanged")); setAsking(null); }} />
      )}
      {issueRows.length > 0 && (
        <details className="issues" open={issueRows.length <= 3}>
          <summary><AlertTriangle size={14} /> {t(issueRows.length === 1 ? "issuesOne" : "issuesMany", { n: issueRows.length })}</summary>
          <ul>
            {issueRows.map((r) => (
              <li key={r.task.id}>
                <button type="button" className="link" onClick={() => { setSelected(r.task.id); pendingFocus.current = r.task.id; }}>{t("issueRow", { n: r.number, name: r.task.name || t("taskNamePlaceholder") })}</button>
                {issues.get(r.task.id)!.map((x, i) => <span key={i} className="issue-text">{issueText(x)}</span>)}
              </li>
            ))}
          </ul>
        </details>
      )}

      <div className="sheet">
        <div className="grid wide" role="table" aria-label={t("tabPlan")} ref={gridRef} style={sheetVars}>
          <div className="grid-head" role="row" style={{ height: HEAD_H }}>
            <span className="c-acts"><Zap size={12} /> {t("rowActions")} <Help text={t("helpActions")} /></span>
            <span className="c-tick"><input type="checkbox" aria-label={t("tickAll")} checked={rows.length > 0 && rows.every((r) => ticked.has(r.task.id))} onChange={(e) => setTicked(e.target.checked ? new Set(rows.map((r) => r.task.id)) : new Set())} /></span>
            <span className="c-num"># <Help text={t("helpNumber")} /></span><span className="c-marks"><Help text={t("helpMarks")} /></span><span className="c-grip" />
            <span className="c-name"><ListTree size={12} /> {t("colTask")} <Help text={t("helpName")} />{colGrip("name")}</span>
            <span className="c-hours"><Clock size={12} /> {t("colHours")} <Help text={t("helpHours")} />{colGrip("hours")}</span>
            <span className="c-people"><Users size={12} /> {t("colPeople")} <Help text={t("helpPeople")} />{colGrip("people")}</span>
            <span className="c-dur"><Hourglass size={12} /> {t("colDuration")} <Help text={t("helpDuration")} />{colGrip("dur")}</span>
            <span className="c-date"><CalendarDays size={12} /> {t("colStart")} <Help text={t("helpStart")} />{colGrip("start")}</span>
            <span className="c-date"><CalendarDays size={12} /> {t("colFinish")} <Help text={t("helpFinish")} end />{colGrip("finish")}</span>
            <span className="c-after"><Link2 size={12} /> {t("colAfter")} <Help text={t("helpAfter")} end />{colGrip("after")}</span>
            <span className="c-done">{t("colDone")} <Help text={t("helpDone")} end />{colGrip("done")}</span>
          </div>
          {shown.map((r) => {
            const s = result.tasks[r.task.id];
            const leaf = r.task.kind === "task";
            const over = conflicted.has(r.task.id);
            /** The task takes longer than its hours need: somebody on it is off or busy on some of its days. */
            const stretched = leaf && !!s?.start && !!s.finish && r.task.workMinutes > 0 && workingMinutes(plan, s.start, s.finish) > r.task.workMinutes / unitsOf(plan, r.task.id) + 1;
            const missing = leaf && r.task.workMinutes > 0 && s && !s.scheduled;
            const section = sections.get(r.task.id);
            const pct = r.hasChildren ? section?.percent ?? 0 : r.task.percentComplete ?? 0;
            const source = linkSource(plan, r.task.id);
            return (
              <div key={r.task.id} role="row" data-row={r.task.id} className={`grid-row ${r.task.kind} ${selected === r.task.id ? "sel" : ""} ${ticked.has(r.task.id) ? "ticked" : ""} ${dragId === r.task.id ? "dragging" : ""} ${drop?.id === r.task.id ? `drop-${drop.where}` : ""}`} style={{ height: ROW_H }} onFocusCapture={() => setSelected(r.task.id)}
                onDragOver={(e) => { if (!dragId || dragId === r.task.id) return; e.preventDefault(); e.dataTransfer.dropEffect = "move"; const where = dropAt(e, r); if (drop?.id !== r.task.id || drop.where !== where) setDrop({ id: r.task.id, where }); }}
                onDrop={(e) => {
                  if (!dragId) return;
                  e.preventDefault();
                  const id = dragId;
                  const where = dropAt(e, r);
                  setDragId(null); setDrop(null);
                  apply((d) => { if (!moveTaskTo(d, id, r.task.id, where)) return false; });
                  setSelected(id);
                }}>
                <span className="c-acts">
                  <button type="button" className="mini go" tabIndex={-1} title={t("outdent")} aria-label={t("outdent")} disabled={r.depth === 0} onClick={() => apply((d) => { if (!outdent(d, r.task.id)) return false; })}><ArrowLeft size={12} /></button>
                  <button type="button" className="mini go" tabIndex={-1} title={t("indent")} aria-label={t("indent")} onClick={() => apply((d) => { if (!indent(d, r.task.id)) return false; })}><ArrowRight size={12} /></button>
                  <button type="button" className="mini add" tabIndex={-1} title={t(r.hasChildren ? "addInside" : "addBelow")} aria-label={t(r.hasChildren ? "addInside" : "addBelow")}
                    onMouseEnter={() => setInsertHint(r.task.id)} onMouseLeave={() => setInsertHint(null)} onClick={() => { setInsertHint(null); addFrom(r); }}><Plus size={13} /></button>
                  <button type="button" className={`mini ms-btn ${r.task.kind === "milestone" ? "on" : ""}`} tabIndex={-1} title={t("milestone")} aria-label={t("milestone")} disabled={r.hasChildren} onClick={() => apply((d) => setMilestone(d, r.task.id, r.task.kind !== "milestone"))}><Diamond size={11} /></button>
                  <button type="button" className="mini del" tabIndex={-1} title={t("remove")} aria-label={t("remove")} onClick={() => { apply((d) => removeTask(d, r.task.id)); setSelected(null); }}><X size={12} /></button>
                </span>
                {insertHint === r.task.id && (
                  <span className="insert-line" style={{ left: LEAD_W + (r.depth + (r.hasChildren ? 1 : 0)) * 20 }}>
                    <span className="insert-label">{t(r.hasChildren ? "newInside" : "newBelow", { name: r.task.name || t("taskNamePlaceholder") })}</span>
                  </span>
                )}
                <span className="c-tick"><input type="checkbox" tabIndex={-1} aria-label={`${t("tickRow")} ${r.number}`} checked={ticked.has(r.task.id)} onChange={(e) => setTicked((old) => { const next = new Set(old); if (e.target.checked) next.add(r.task.id); else next.delete(r.task.id); return next; })} /></span>
                <span className="c-num"><span className="num">{r.number}</span></span>
                <span className="c-marks">
                  {pct >= 100 && <span title={t("markDone")}><Check size={14} className="ok" /></span>}
                  {(over || missing || issues.has(r.task.id)) && (issues.has(r.task.id)
                    ? <button type="button" className="mark-btn" title={`${issues.get(r.task.id)!.map(issueText).join("\n")}\n${t("markAsk")}`} aria-label={`${t("markAskLabel")} ${r.number}`} onClick={() => setAsking(r.task.id)}><AlertTriangle size={13} className={over ? "bad" : "warn"} /></button>
                    : <span title={over ? t("overloaded") : t("unscheduled")}><AlertTriangle size={13} className={over ? "bad" : "warn"} /></span>)}
                  {r.task.startNoEarlierThan && <span title={t("markWaits", { date: stamp(r.task.startNoEarlierThan) })}><CalendarClock size={13} className="info" /></span>}
                </span>
                <span className="c-grip" draggable title={t("dragRow")}
                  onDragStart={(e) => { e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/plain", r.task.name || String(r.number)); setDragId(r.task.id); }}
                  onDragEnd={() => { setDragId(null); setDrop(null); }}>
                  <GripVertical size={13} className="grip" aria-hidden="true" />
                </span>
                <span className="c-name">
                  {Array.from({ length: r.depth }, (_, i) => <i key={i} className="guide" aria-hidden="true" />)}
                  {r.hasChildren
                    ? <button type="button" className="fold" tabIndex={-1} title={t(folded.has(r.task.id) ? "unfold" : "fold")} aria-label={t(folded.has(r.task.id) ? "unfold" : "fold")} aria-expanded={!folded.has(r.task.id)} onClick={() => setFolded((old) => { const next = new Set(old); if (next.has(r.task.id)) next.delete(r.task.id); else next.add(r.task.id); return next; })}>{folded.has(r.task.id) ? <ChevronRight size={14} /> : <ChevronDown size={14} />}</button>
                    : <i className="fold-gap" aria-hidden="true" />}
                  <span className={`kind ${r.task.kind}`} aria-hidden="true">{r.task.kind === "summary" ? <Folder size={12} /> : r.task.kind === "milestone" ? <Diamond size={11} /> : <CircleDot size={12} />}</span>
                  <Cell label={t("colTask")} value={r.task.name} placeholder={t("taskNamePlaceholder")} onCommit={(v) => apply((d) => renameTask(d, r.task.id, v))}
                    inputRef={(el) => { if (el) nameRefs.current.set(r.task.id, el); else nameRefs.current.delete(r.task.id); }} onEnter={() => add(r.task.id)} onPasteRows={(text) => pasteRows(r, text)} />
                </span>
                <span className="c-hours">
                  {leaf
                    ? <Cell label={t("colHours")} align="right" live={(v) => (parseHours(v) ?? 0) > 0} value={r.task.workMinutes ? hoursText(r.task.workMinutes) : ""} onCommit={(v) => { const m = parseHours(v); if (m === null) setNotice(t("errHours")); else apply((d) => setWorkMinutes(d, r.task.id, m)); }} />
                    : <span className="ro right">{s && s.workMinutes ? hoursText(s.workMinutes) : r.task.kind === "milestone" ? "0" : ""}</span>}
                </span>
                <span className="c-people">
                  {leaf
                    ? <PeopleCell plan={plan} taskId={r.task.id} availability={(id) => availabilityOf(plan, result, id, project.id)}
                        away={(id) => {
                          const from = (s?.start ?? project.startAt).slice(0, 10), to = (s?.finish ?? s?.start ?? project.startAt).slice(0, 10);
                          const x = awayBetween(plan, id, from, to)[0];
                          return x ? t(x.from === x.to ? "pickAwayDay" : "pickAway", { from: stamp(`${x.from}T00:00`).slice(0, 10), to: stamp(`${x.to}T00:00`).slice(0, 10), reason: x.reason ? ` (${x.reason})` : "" }) : null;
                        }}
                        labels={{ remove: t("tagRemove"), add: t("tagAdd"), none: t("pickNone"), other: t("pickOther"), pick: t("pickTitle"), free: (hours, of) => t("pickFree", { hours, of }), used: (percent) => t("pickUsed", { percent }), others: (hours) => t("pickOthers", { hours }), share: t("pickShare"), shareOf: (name) => t("tagShare", { name }) }} onCommit={(v) => apply((d) => setPeople(d, r.task.id, v))} />
                    : <span className="ro strong">{section && s?.workMinutes ? t(section.people === 1 ? "sectionOne" : "sectionTeam", { hours: hoursText(s.workMinutes), n: section.people }) : ""}</span>}
                </span>
                {leaf
                  ? <span className={`c-dur ro right${stretched ? " stretched" : ""}`} title={stretched ? t("durStretch", { hours: hoursText(r.task.workMinutes) }) : undefined}>{r.task.workMinutes ? durationOf(s?.start, s?.finish) : "—"}</span>
                  : <span className="c-dur ro right">{r.task.kind === "milestone" ? "0 d" : durationOf(s?.start, s?.finish)}</span>}
                {r.hasChildren
                  ? <span className="c-date ro mono">{stamp(s?.start)}</span>
                  : <span className={`c-date mono${r.task.startNoEarlierThan ? " typed" : ""}`}><Cell label={t("colStart")} value={stamp(s?.start)} placeholder="—" onCommit={(v) => {
                      const at = v.trim() === "" ? null : parseStamp(plan, v, "start");
                      if (v.trim() !== "" && at === null) { setNotice(t("errDate")); return; }
                      apply((d) => { if (!setStart(d, r.task.id, at)) return false; });
                    }} /></span>}
                {leaf
                  ? <span className="c-date mono"><Cell label={t("colFinish")} value={r.task.workMinutes ? stamp(s?.finish) : ""} placeholder="—" onCommit={(v) => {
                      const at = parseStamp(plan, v, "finish");
                      const from = s?.start ?? null;
                      if (at === null || !from) { setNotice(t("errDate")); return; }
                      let err: string | null = null;
                      apply((d) => { err = setFinish(d, r.task.id, from, at); if (err) return false; });
                      if (err) setNotice(t("errFinish"));
                    }} /></span>
                  : <span className="c-date ro mono">{stamp(s?.finish)}</span>}
                <span className={`c-after${source === "auto" ? " auto" : ""}`} title={source === "auto" ? t("afterAuto") : source === "manual" ? t("afterManual") : undefined}>
                  {r.hasChildren ? <span className="ro" /> : (
                    <Cell label={t("colAfter")} align="right" value={predecessorsText(plan, r.task.id, rows, lang === "es")} onCommit={(v) => {
                      let err: PredecessorError | null = null;
                      apply((d) => { err = setPredecessors(d, r.task.id, v, rowsOf(d.input, project.id)); if (err) return false; });
                      if (err) setNotice(t(PRED_ERROR[err]));
                    }} />
                  )}
                </span>
                <span className="c-done">
                  <span className={`meter${pct >= 100 ? " full" : ""}`} aria-hidden="true"><i style={{ width: `${Math.min(100, pct)}%` }} /></span>
                  {r.hasChildren ? <span className="meter-text">{pct}%</span> : (
                    <Cell label={t("colDone")} className="meter-input" value={`${r.task.percentComplete ?? 0}%`} onCommit={(v) => { const n = Number(v.replace("%", "").trim() || 0); if (Number.isFinite(n)) apply((d) => setProgress(d, r.task.id, n)); }} />
                  )}
                </span>
              </div>
            );
          })}
          <div className="grid-row add" style={{ height: ROW_H }}>
            <button type="button" className="link" onClick={() => add(rows.filter((r) => r.depth === 0).at(-1)?.task.id ?? null)}><Plus size={14} /> {t("addTask")}</button>
          </div>
        </div>

        <div className="split" role="separator" aria-orientation="vertical" title={t("splitMove")} aria-label={t("splitMove")}
          onPointerDown={(e) => {
            const room = (gridRef.current?.parentElement?.clientWidth ?? 1200) - 160;
            dragWidth(e, gridRef.current?.getBoundingClientRect().width ?? sheetWidth, (px) => ({ ...layout, split: Math.round(Math.min(room, Math.max(240, px))) }));
          }}
          onDoubleClick={() => keep({ ...layout, split: null })} />
        <div className="gantt" ref={ganttRef}>
          <div className="gantt-inner" style={{ width }}>
            <div className="gantt-head" style={{ height: HEAD_H }}>
              {months.map((m) => <span key={m.x} className="month" style={{ left: m.x }}>{m.label}</span>)}
              {days.map((d, i) => {
                const show = dayWidth >= 16 || isoWeekday(d) === 1;
                return show ? <span key={d} className={`day ${d === today ? "today" : ""}`} style={{ left: i * dayWidth, width: dayWidth >= 16 ? dayWidth : dayWidth * 7 }}>{d.slice(8)}</span> : null;
              })}
            </div>
            <div className="gantt-body" style={{ height: (shown.length + 1) * ROW_H }}>
              {days.map((d, i) => (calendarIntervalsOn(calendar, d).length === 0 ? <span key={d} className="off-day" style={{ left: i * dayWidth, width: dayWidth }} /> : null))}
              {today >= range.start && <span className="today-line" style={{ left: xOf(range, dayWidth, today) + dayWidth / 2 }} />}
              <svg className="links" width={width} height={shown.length * ROW_H} aria-hidden="true">
                {plan.input.dependencies.map((dep) => {
                  const i = rowIndex.get(dep.predecessorId);
                  const j = rowIndex.get(dep.successorId);
                  if (i === undefined || j === undefined) return null;
                  const a = bar(shown[i]!);
                  const b = bar(shown[j]!);
                  if (!a || !b) return null;
                  const y1 = i * ROW_H + ROW_H / 2;
                  const y2 = j * ROW_H + ROW_H / 2;
                  // From the end or the start of one bar to the start or the end of the other, by the kind of link.
                  const ax = dep.type === "FS" || dep.type === "FF" ? a.x2 : a.x1;
                  const bx = dep.type === "FS" || dep.type === "SS" ? b.x1 : b.x2;
                  const turn = dep.type === "FS" || dep.type === "FF" ? ax + 6 : ax - 6;
                  const path = dep.type !== "FS" || bx >= turn
                    ? `M${ax},${y1} H${turn} V${y2} H${bx}`
                    : `M${ax},${y1} H${turn} V${y2 - Math.sign(y2 - y1) * (ROW_H / 2)} H${bx - 6} V${y2} H${bx}`;
                  return <path key={dep.id} d={path} />;
                })}
                {linking && <line className="linking" x1={linking.x1} y1={linking.y1} x2={linking.x2} y2={linking.y2} />}
              </svg>
              {shown.map((r) => <span key={`n${r.task.id}`} className={`grow-name ${r.task.kind}`} style={{ height: ROW_H }}><b>{r.number}</b> {r.task.name}</span>)}
              {shown.map((r, i) => {
                const b = bar(r);
                if (!b) return null;
                const top = i * ROW_H;
                const w = b.x2 - b.x1;
                const over = conflicted.has(r.task.id);
                if (r.task.kind === "milestone") return <span key={r.task.id} className="gbar-ms" data-task={r.task.id} style={{ left: b.x1 - 7, top: top + ROW_H / 2 - 7 }} title={r.task.name} />;
                if (r.task.kind === "summary") return <span key={r.task.id} className="gbar-sum" style={{ left: b.x1, top: top + ROW_H / 2 - 4, width: w }} title={r.task.name} />;
                const pct = r.task.percentComplete ?? 0;
                const who = peopleText(plan, r.task.id);
                const base = plan.baseline?.tasks[r.task.id];
                const bx1 = base ? xOf(range, dayWidth, base.start) : 0;
                const bx2 = base ? xOf(range, dayWidth, base.finish) : 0;
                return (<Fragment key={r.task.id}>
                  {base && Math.abs(bx2 - b.x2) > 1 && <span className="gbar-base" style={{ left: bx1, top: top + ROW_H - 9, width: Math.max(3, bx2 - bx1) }} title={`${t("trBaseline")}: ${shortDate(lang, base.finish)}`} />}
                  <span key={r.task.id} data-task={r.task.id} className={`gbar ${linking && linking.from !== r.task.id ? "target" : ""} ${pct >= 100 ? "done" : ""} ${over ? "over" : ""} ${selected === r.task.id ? "sel" : ""}`} style={{ left: b.x1, top: top + 6, width: w, height: ROW_H - 12 }}
                    title={`${r.task.name} · ${hoursText(r.task.workMinutes)} h${who ? ` · ${who}` : ""}${over ? ` · ${t("overloaded")}` : ""}`} onClick={() => { setSelected(r.task.id); pendingFocus.current = r.task.id; }}>
                    {pct > 0 && pct < 100 && <span className="progress" style={{ width: `${pct}%` }} />}
                    <span className="who">{w > 60 ? who : ""}</span>
                    <span className="after-label">{hoursText(r.task.workMinutes)} h</span>
                    <span className="link-dot" title={t("dragLink")} onPointerDown={(e) => startLink(e, r.task.id)} onClick={(e) => e.stopPropagation()} />
                  </span>
                </Fragment>);
              })}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
