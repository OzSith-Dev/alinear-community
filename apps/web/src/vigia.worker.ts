/** Runs Vigía's calculations off the main thread. One message in, one answer out, tagged with the id it came with. */
import { runJob, type VigiaJob } from "./vigia-work.ts";

const ctx = self as unknown as { onmessage: ((e: MessageEvent<{ id: number; job: VigiaJob }>) => void) | null; postMessage: (m: unknown) => void };
ctx.onmessage = (e) => {
  const { id, job } = e.data;
  try { ctx.postMessage({ id, result: runJob(job) }); }
  catch (err) { ctx.postMessage({ id, error: (err as Error).message }); }
};
