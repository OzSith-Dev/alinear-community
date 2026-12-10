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
 * Whether an answer was worked out for exactly this request: the same plan version (plans are never changed in place,
 * so the object is the version), the same clock and, for "can I promise", the same task and the same date. Anything
 * else is an answer to another question. Exported for tests.
 */
export function sameJob(a: VigiaJob | null | undefined, b: VigiaJob | null | undefined): boolean {
  if (!a || !b || a.kind !== b.kind || a.plan !== b.plan || a.now !== b.now) return false;
  if (a.kind === "ask" && b.kind === "ask") return a.taskId === b.taskId && a.promised === b.promised;
  return true;
}

/** Pure rule of which answer counts: one for the request now on screen, and no other. Exported for tests. */
export function isCurrent<T>(answer: Answer<T> | null, job: VigiaJob | null): answer is Answer<T> {
  return !!answer && sameJob(answer.forJob, job);
}

export interface Answer<T> {
  /** The request it answers. */
  forJob: VigiaJob;
  /** Its plan, kept apart for convenience. */
  forPlan: Plan;
  result: T;
}

export interface VigiaState<T> {
  /** The last answer received, which may belong to an older request while a new one is being worked out. */
  answer: Answer<T> | null;
  /** The answer, only when it is for the request now on screen. */
  current: Answer<T> | null;
  /** True while there is a request and no answer for it. */
  pending: boolean;
  error: string | null;
}

/**
 * The answer of a job, worked out in a worker. `job` is rebuilt by the caller; `deps` say when it changed (the plan
 * object, the clock and anything else it depends on). Null asks for nothing.
 */
export function useVigiaJob<T extends VigiaResult>(job: VigiaJob | null, deps: unknown[], delay = 150): VigiaState<T> {
  const [answer, setAnswer] = useState<Answer<T> | null>(null);
  const [error, setError] = useState<{ forJob: VigiaJob; message: string } | null>(null);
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
        setAnswer({ forJob: job, forPlan: job.plan, result: result as T });
      }, (e: Error) => { if (e.name !== "AbortError" && ticket === latest.current) setError({ forJob: job, message: e.message }); });
    }, delay);
    return () => { clearTimeout(h); ctrl.abort(); };
  }, deps);  // eslint-disable-line react-hooks/exhaustive-deps
  const current = isCurrent(answer, job) ? answer : null;
  return { answer, current, pending: !!job && !current, error: error && sameJob(error.forJob, job) ? error.message : null };
}

/**
 * Keeps writes in the order of the requests, not in the order the answers arrive. Each call computes something (in a
 * worker) and writes it; when a newer call has started, an older answer is dropped, even if it arrives last, and
 * writes never overlap, so a slow older write cannot land on top of a newer one. Used for the notices written after
 * each save: they must always be those of the last plan saved.
 */
export function latestWins() {
  let latest = 0;
  let chain: Promise<unknown> = Promise.resolve();
  let ctrl: AbortController | null = null;
  return function run<T>(compute: (signal: AbortSignal) => Promise<T>, write: (value: T) => Promise<unknown>): Promise<"written" | "stale" | "failed"> {
    const ticket = ++latest;
    ctrl?.abort();   // its answer could not be used anyway
    const mine = (ctrl = new AbortController());
    return compute(mine.signal).then((value) => {
      if (ticket !== latest) return "stale" as const;
      const turn = chain.then(async () => {
        if (ticket !== latest) return "stale" as const;   // a newer one arrived while waiting for its turn
        await write(value);
        return "written" as const;
      });
      chain = turn.catch(() => undefined);
      return turn.catch(() => "failed" as const);
    }, () => (ticket !== latest ? "stale" as const : "failed" as const));
  };
}

/**
 * Whether the notices are behind the plan after a write: a failure of the latest save says so, a success of the
 * latest clears it, and an outdated answer changes nothing (the newer one decides).
 */
export function nextAlertsBehind(was: boolean, outcome: "written" | "stale" | "failed"): boolean {
  return outcome === "stale" ? was : outcome === "failed";
}
