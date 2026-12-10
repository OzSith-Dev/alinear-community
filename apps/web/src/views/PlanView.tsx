import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, ArrowRight, GripVertical, X, ArrowDown, ArrowUp, Diamond, IndentDecrease, IndentIncrease, Plus, Trash2, ZoomIn, ZoomOut, CalendarDays, AlertTriangle } from "lucide-react";
import { calendarIntervalsOn, isoWeekday } from "@alinear/scheduling";
import { monthLabel, shortDate, type Key, type Lang, type T } from "../i18n.ts";
import {
  MAX_PROJECTS, MAX_TASKS, addDependency, moveTaskTo, pasteTasks, type DropWhere, addProject, addTask, addTaskInside, hoursText, indent, moveTask, outdent, parseHours, peopleText, predecessorsText, removeProject, removeTask, renameTask,
  rowsOf, setMilestone, setPeople, setPredecessors, linkSource, setProgress, setWorkMinutes, updateProject, type Overload, type PredecessorError, type Row,
} from "../model.ts";
import type { PlanStore } from "../store.ts";
import { daysOf, rangeOf, todayLocal, xOf } from "../timeline.ts";

const ROW_H = 34;
const HEAD_H = 46;
const ZOOMS = [6, 10, 16, 24, 34];
const PRED_ERROR: Record<PredecessorError, Key> = { unknown_row: "errUnknownRow", self: "errSelf", cycle: "errCycle", own_summary: "errOwnSummary", bad_link: "errLink" };

/** Text cell that keeps a draft while typing and commits on Enter or when it loses focus. */
export function Cell({ value, onCommit, className, placeholder, align, disabled, inputRef, onEnter, onFocus, onPasteRows, label }: {
  value: string; onCommit: (v: string) => void; className?: string; placeholder?: string; align?: "right"; disabled?: boolean;
  inputRef?: (el: HTMLInputElement | null) => void; onEnter?: () => void; onFocus?: () => void; label: string;
  /** Called instead of a normal paste when the clipboard holds several rows or columns (copied from a spreadsheet). */
  onPasteRows?: (text: string) => void;
}) {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  const commit = () => { if (draft !== value) onCommit(draft); };
  return (
    <input
      ref={inputRef} className={`cell ${className ?? ""}`} value={draft} placeholder={placeholder} disabled={disabled} aria-label={label}
      style={align ? { textAlign: align } : undefined}
      onChange={(e) => setDraft(e.target.value)} onFocus={onFocus} onBlur={commit}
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

export function PlanView({ store, projectId, onProject, overloads, focusTask, t, lang }: {
  store: PlanStore; projectId: string; onProject: (id: string) => void; overloads: Overload[]; focusTask: string | null; t: T; lang: Lang;
}) {
  const { plan, computed, apply } = store;
  const project = plan.input.projects.find((p) => p.id === projectId) ?? plan.input.projects[0]!;
  const rows = useMemo(() => rowsOf(plan.input, project.id), [plan.input, project.id]);
  const [selected, setSelected] = useState<string | null>(focusTask);
  const [notice, setNotice] = useState<string | null>(null);
  const [zoom, setZoom] = useState(2);
  const [insertHint, setInsertHint] = useState<string | null>(null);
  const [dragId, setDragId] = useState<string | null>(null);
  const [drop, setDrop] = useState<{ id: string; where: DropWhere } | null>(null);
  const [linking, setLinking] = useState<{ from: string; x1: number; y1: number; x2: number; y2: number } | null>(null);
  const nameRefs = useRef(new Map<string, HTMLInputElement>());
  const pendingFocus = useRef<string | null>(focusTask);
  const ganttRef = useRef<HTMLDivElement | null>(null);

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

  const months = useMemo(() => {
    const out: Array<{ label: string; x: number }> = [];
    days.forEach((d, i) => { if (i === 0 || d.endsWith("-01")) out.push({ label: monthLabel(lang, d), x: i * dayWidth }); });
    return out;
  }, [days, dayWidth, lang]);

  const rowIndex = useMemo(() => new Map(rows.map((r, i) => [r.task.id, i] as const)), [rows]);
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
        <button type="button" className="icon-btn" disabled={!selRow} title={t("outdent")} aria-label={t("outdent")} onClick={() => act((id) => apply((d) => { if (!outdent(d, id)) return false; }))}><IndentDecrease size={16} /></button>
        <button type="button" className="icon-btn" disabled={!selRow} title={t("indent")} aria-label={t("indent")} onClick={() => act((id) => apply((d) => { if (!indent(d, id)) return false; }))}><IndentIncrease size={16} /></button>
        <button type="button" className="icon-btn" disabled={!selRow} title={t("moveUp")} aria-label={t("moveUp")} onClick={() => act((id) => apply((d) => { if (!moveTask(d, id, -1)) return false; }))}><ArrowUp size={16} /></button>
        <button type="button" className="icon-btn" disabled={!selRow} title={t("moveDown")} aria-label={t("moveDown")} onClick={() => act((id) => apply((d) => { if (!moveTask(d, id, 1)) return false; }))}><ArrowDown size={16} /></button>
        <button type="button" className={`icon-btn ${selRow?.task.kind === "milestone" ? "on" : ""}`} disabled={!selRow || selRow.hasChildren} title={t("milestone")} aria-label={t("milestone")}
          onClick={() => act((id) => apply((d) => setMilestone(d, id, selRow?.task.kind !== "milestone")))}><Diamond size={15} /></button>
        <button type="button" className="icon-btn danger" disabled={!selRow} title={t("remove")} aria-label={t("remove")} onClick={() => act((id) => { apply((d) => removeTask(d, id)); setSelected(null); })}><Trash2 size={15} /></button>
        <span className="hint">{t("hintGrid")}</span>
        <span className="spacer" />
        <button type="button" className="icon-btn" data-keep title={t("zoomOut")} aria-label={t("zoomOut")} disabled={zoom === 0} onClick={() => setZoom((z) => Math.max(0, z - 1))}><ZoomOut size={16} /></button>
        <button type="button" className="icon-btn" data-keep title={t("zoomIn")} aria-label={t("zoomIn")} disabled={zoom === ZOOMS.length - 1} onClick={() => setZoom((z) => Math.min(ZOOMS.length - 1, z + 1))}><ZoomIn size={16} /></button>
        <button type="button" className="btn" onClick={scrollToToday}><CalendarDays size={15} /> {t("today")}</button>
      </div>
      {notice && <div className="notice" role="status">{notice}</div>}

      <div className="sheet">
        <div className="grid" role="table" aria-label={t("tabPlan")}>
          <div className="grid-head" role="row" style={{ height: HEAD_H }}>
            <span className="c-acts">{t("rowActions")}</span><span className="c-num">#</span><span className="c-name">{t("colTask")}</span><span className="c-hours">{t("colHours")}</span><span className="c-people">{t("colPeople")}</span>
            <span className="c-after">{t("colAfter")}</span><span className="c-date">{t("colStart")}</span><span className="c-date">{t("colFinish")}</span><span className="c-done">{t("colDone")}</span>
          </div>
          {rows.map((r) => {
            const s = result.tasks[r.task.id];
            const leaf = r.task.kind === "task";
            const over = conflicted.has(r.task.id);
            const missing = leaf && r.task.workMinutes > 0 && s && !s.scheduled;
            return (
              <div key={r.task.id} role="row" data-row={r.task.id} className={`grid-row ${r.task.kind} ${selected === r.task.id ? "sel" : ""} ${dragId === r.task.id ? "dragging" : ""} ${drop?.id === r.task.id ? `drop-${drop.where}` : ""}`} style={{ height: ROW_H }} onFocusCapture={() => setSelected(r.task.id)}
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
                  <span className="insert-line" style={{ left: 118 + 38 + (r.depth + (r.hasChildren ? 1 : 0)) * 18 }}>
                    <span className="insert-label">{t(r.hasChildren ? "newInside" : "newBelow", { name: r.task.name || t("taskNamePlaceholder") })}</span>
                  </span>
                )}
                <span className="c-num" draggable title={over ? t("overloaded") : missing ? t("unscheduled") : t("dragRow")}
                  onDragStart={(e) => { e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/plain", r.task.name || String(r.number)); setDragId(r.task.id); }}
                  onDragEnd={() => { setDragId(null); setDrop(null); }}>
                  <span className="num">{over || missing ? <AlertTriangle size={13} className={over ? "bad" : "warn"} /> : r.number}</span>
                  <GripVertical size={13} className="grip" aria-hidden="true" />
                </span>
                <span className="c-name" style={{ paddingLeft: 6 + r.depth * 18 }}>
                  {r.task.kind === "milestone" && <Diamond size={11} className="ms" />}
                  <Cell label={t("colTask")} value={r.task.name} placeholder={t("taskNamePlaceholder")} onCommit={(v) => apply((d) => renameTask(d, r.task.id, v))}
                    inputRef={(el) => { if (el) nameRefs.current.set(r.task.id, el); else nameRefs.current.delete(r.task.id); }} onEnter={() => add(r.task.id)} onPasteRows={(text) => pasteRows(r, text)} />
                </span>
                <span className="c-hours">
                  {leaf
                    ? <Cell label={t("colHours")} align="right" value={r.task.workMinutes ? hoursText(r.task.workMinutes) : ""} onCommit={(v) => { const m = parseHours(v); if (m === null) setNotice(t("errHours")); else apply((d) => setWorkMinutes(d, r.task.id, m)); }} />
                    : <span className="ro right">{s && s.workMinutes ? hoursText(s.workMinutes) : ""}</span>}
                </span>
                <span className="c-people">
                  {leaf ? <Cell label={t("colPeople")} value={peopleText(plan, r.task.id)} placeholder={t("peoplePlaceholder")} onCommit={(v) => apply((d) => setPeople(d, r.task.id, v))} /> : <span className="ro" />}
                </span>
                <span className={`c-after${linkSource(plan, r.task.id) === "auto" ? " auto" : ""}`} title={linkSource(plan, r.task.id) === "auto" ? t("afterAuto") : linkSource(plan, r.task.id) === "manual" ? t("afterManual") : undefined}>
                  {r.hasChildren ? <span className="ro" /> : (
                    <Cell label={t("colAfter")} value={predecessorsText(plan, r.task.id, rows, lang === "es")} onCommit={(v) => {
                      let err: PredecessorError | null = null;
                      apply((d) => { err = setPredecessors(d, r.task.id, v, rowsOf(d.input, project.id)); if (err) return false; });
                      if (err) setNotice(t(PRED_ERROR[err]));
                    }} />
                  )}
                </span>
                <span className="c-date ro">{shortDate(lang, s?.start ?? null)}</span>
                <span className="c-date ro">{shortDate(lang, s?.finish ?? null)}</span>
                <span className="c-done">
                  {r.task.kind === "summary" ? <span className="ro" /> : (
                    <Cell label={t("colDone")} align="right" value={r.task.percentComplete ? `${r.task.percentComplete}%` : ""} placeholder="0%" onCommit={(v) => { const n = Number(v.replace("%", "").trim() || 0); if (Number.isFinite(n)) apply((d) => setProgress(d, r.task.id, n)); }} />
                  )}
                </span>
              </div>
            );
          })}
          <div className="grid-row add" style={{ height: ROW_H }}>
            <button type="button" className="link" onClick={() => add(rows.filter((r) => r.depth === 0).at(-1)?.task.id ?? null)}><Plus size={14} /> {t("addTask")}</button>
          </div>
        </div>

        <div className="gantt" ref={ganttRef}>
          <div className="gantt-inner" style={{ width }}>
            <div className="gantt-head" style={{ height: HEAD_H }}>
              {months.map((m) => <span key={m.x} className="month" style={{ left: m.x }}>{m.label}</span>)}
              {days.map((d, i) => {
                const show = dayWidth >= 16 || isoWeekday(d) === 1;
                return show ? <span key={d} className={`day ${d === today ? "today" : ""}`} style={{ left: i * dayWidth, width: dayWidth >= 16 ? dayWidth : dayWidth * 7 }}>{d.slice(8)}</span> : null;
              })}
            </div>
            <div className="gantt-body" style={{ height: (rows.length + 1) * ROW_H }}>
              {days.map((d, i) => (calendarIntervalsOn(calendar, d).length === 0 ? <span key={d} className="off-day" style={{ left: i * dayWidth, width: dayWidth }} /> : null))}
              {today >= range.start && <span className="today-line" style={{ left: xOf(range, dayWidth, today) + dayWidth / 2 }} />}
              <svg className="links" width={width} height={rows.length * ROW_H} aria-hidden="true">
                {plan.input.dependencies.map((dep) => {
                  const i = rowIndex.get(dep.predecessorId);
                  const j = rowIndex.get(dep.successorId);
                  if (i === undefined || j === undefined) return null;
                  const a = bar(rows[i]!);
                  const b = bar(rows[j]!);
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
              {rows.map((r, i) => {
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
