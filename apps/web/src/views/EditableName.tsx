import { useEffect, useRef, useState } from "react";
import { Pencil } from "lucide-react";

/**
 * A name that is edited where it is shown: a pencil appears on hover (or keyboard focus), a click turns the text into a
 * field, Enter or leaving the field keeps the new name and Escape puts the old one back.
 */
export function EditableName({ value, onCommit, label, className = "", maxLength = 120, onOpen }: {
  value: string; onCommit: (name: string) => void; label: string; className?: string; maxLength?: number;
  /** When given, a click on the text does this (open the plan) and only the pencil edits. */
  onOpen?: () => void;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(value);
  const input = useRef<HTMLInputElement>(null);
  const cancelled = useRef(false);
  useEffect(() => { if (editing) { input.current?.focus(); input.current?.select(); } }, [editing]);

  const start = () => { cancelled.current = false; setDraft(value); setEditing(true); };
  const finish = () => {
    setEditing(false);
    const next = draft.trim().slice(0, maxLength);
    if (!cancelled.current && next && next !== value) onCommit(next);
  };

  if (editing) {
    return (
      <input ref={input} className={`name-edit-input ${className}`} value={draft} maxLength={maxLength} aria-label={label}
        onChange={(e) => setDraft(e.target.value)} onBlur={finish}
        onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); else if (e.key === "Escape") { cancelled.current = true; e.currentTarget.blur(); } }} />
    );
  }
  return (
    <span className={`name-edit ${className}`}>
      {onOpen ? <button type="button" className="name-text" title={value} onClick={onOpen}>{value}</button>
        : <button type="button" className="name-text" title={label} onClick={start}>{value}</button>}
      <button type="button" className="name-pencil" title={label} aria-label={label} onClick={start}><Pencil size={13} /></button>
    </span>
  );
}
