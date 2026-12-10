/**
 * Plan state for the workspace: one document, undo and redo by snapshots, and the schedule recalculated in the browser
 * on every change. Saving is not done here: the workspace owner watches `plan` and persists it (browser or cloud).
 */

import { useCallback, useMemo, useRef, useState } from "react";
import { compute, rebalance, resequence, type Computed, type Plan } from "./model.ts";

export interface PlanStore {
  plan: Plan;
  computed: Computed;
  /** Applies a change to a copy of the plan. Return `false` from `fn` to discard it. */
  apply: (fn: (draft: Plan) => void | false) => void;
  replace: (plan: Plan) => void;
  undo: () => void;
  redo: () => void;
  canUndo: boolean;
  canRedo: boolean;
}

const UNDO_LIMIT = 100;

export function usePlanStore(initial: Plan): PlanStore {
  const [plan, setPlan] = useState<Plan>(initial);
  const current = useRef(plan);
  const undoStack = useRef<Plan[]>([]);
  const redoStack = useRef<Plan[]>([]);

  const commit = useCallback((next: Plan) => {
    current.current = next;
    setPlan(next);
  }, []);

  const push = useCallback((next: Plan) => {
    undoStack.current.push(current.current);
    if (undoStack.current.length > UNDO_LIMIT) undoStack.current.shift();
    redoStack.current = [];
    commit(next);
  }, [commit]);

  const apply = useCallback((fn: (draft: Plan) => void | false) => {
    const draft = structuredClone(current.current);
    if (fn(draft) === false) return;
    // Rows moved, removed or given to someone else: the automatic order follows, in the same undo step.
    resequence(draft);
    // And the hours of a task with several people go to whoever is there to do them.
    rebalance(draft);
    push(draft);
  }, [push]);

  const undo = useCallback(() => {
    const prev = undoStack.current.pop();
    if (!prev) return;
    redoStack.current.push(current.current);
    commit(prev);
  }, [commit]);

  const redo = useCallback(() => {
    const next = redoStack.current.pop();
    if (!next) return;
    undoStack.current.push(current.current);
    commit(next);
  }, [commit]);

  const computed = useMemo(() => compute(plan), [plan]);
  return { plan, computed, apply, replace: push, undo, redo, canUndo: undoStack.current.length > 0, canRedo: redoStack.current.length > 0 };
}

const LOCAL_KEY = "alinear-community-plan-v1";

export function loadLocalPlan(): unknown {
  try {
    const raw = localStorage.getItem(LOCAL_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export function saveLocalPlan(plan: Plan): boolean {
  try {
    localStorage.setItem(LOCAL_KEY, JSON.stringify(plan));
    return true;
  } catch {
    return false;
  }
}
