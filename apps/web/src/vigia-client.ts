/**
 * Asks a web worker for Vigía's answers and keeps only the latest. Each request runs in a worker of its own, which is
 * stopped as soon as a newer request arrives: an answer for an older plan is never shown as current, and nothing
 * computed for an older plan can be applied (approving always checks the plan as it is at the click, see vigia.ts).
 */

import { useEffect, useRef, useState } from "react";
import type { Plan } from "./model.ts";
import { runJob, type VigiaJob, type VigiaResult } from "./vigia-work.ts";

let seq = 0;

/** Runs one job in a fresh worker; `signal` stops it. Without workers (old browsers, tests) it runs on a timer instead. */
export function runInWorker(job: VigiaJob, signal?: AbortSignal): Promise<VigiaResult> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new DOMException("aborted", "AbortError"));
    if (typeof Worker === "undefined") {
      const h = setTimeout(() => { try { resolve(runJob(job)); } catch (e) { reject(e); } }, 0);
      signal?.addEventListener("abort", () => { clearTimeout(h); reject(new DOMException("aborted", "AbortError")); });
      return;
    }
    const worker = new Worker(new URL("./vigia.worker.ts", import.meta.url), { type: "module" });
    const id = ++seq;
    const stop = () => worker.terminate();
    signal?.addEventListener("abort", () => { stop(); reject(new DOMException("aborted", "AbortError")); });
    worker.onmessage = (e: MessageEvent<{ id: number; result?: VigiaResult; error?: string }>) => {
      if (e.data.id !== id) return;
      stop();
      if (e.data.result) resolve(e.data.result); else reject(new Error(e.data.error ?? "failed"));
    };
    worker.onerror = (e) => { stop(); reject(new Error(e.message)); };
    worker.postMessage({ id, job });
  });
}

/**
 * Pure rule of which answer counts: the one for the latest request, and only for the plan object and clock it was
 * asked about. Exported for tests.
 */
export function isCurrent<T extends { now: string }>(answer: { forPlan: Plan; result: T } | null, plan: Plan, now: string): answer is { forPlan: Plan; result: T } {
  return !!answer && answer.forPlan === plan && answer.result.now === now;
}

export interface VigiaState<T> {
  /** The last answer received, which may belong to an older plan while a new one is being worked out. */
  answer: { forPlan: Plan; result: T } | null;
  /** True while the answer shown is not for this plan and clock. */
  pending: boolean;
  error: string | null;
}

/**
 * The answer of a job for `plan` at `now`, worked out in a worker. `job` is rebuilt by the caller; `key` says when
 * it changed (the plan object, the clock and anything else it depends on). Null asks for nothing.
 */
export function useVigiaJob<T extends VigiaResult>(job: VigiaJob | null, deps: unknown[], delay = 150): VigiaState<T> {
  const [answer, setAnswer] = useState<{ forPlan: Plan; result: T } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const latest = useRef(0);
  useEffect(() => {
    if (!job) return;
    const ticket = ++latest.current;
    const ctrl = new AbortController();
    // A short wait first: typing in a cell changes the plan on every key, and only the last version matters.
    const h = setTimeout(() => {
      runInWorker(job, ctrl.signal).then((result) => {
        if (ticket !== latest.current) return;
        setError(null);
        setAnswer({ forPlan: job.plan, result: result as T });
      }, (e: Error) => { if (e.name !== "AbortError" && ticket === latest.current) setError(e.message); });
    }, delay);
    return () => { clearTimeout(h); ctrl.abort(); };
  }, deps);  // eslint-disable-line react-hooks/exhaustive-deps
  const pending = !!job && !(answer && answer.forPlan === job.plan && answer.result.now === job.now);
  return { answer, pending, error };
}
