import { describe, expect, it } from "vitest";
import { latestWins, nextAlertsBehind, sameJob } from "./vigia-client.ts";
import { alertsFor, diffAlerts, type StoredAlert } from "./vigia-alerts.ts";
import { CASE, reportSlip, vigiaCase } from "./vigia-case.ts";
import { runJob, type VigiaJob, type VigiaResult } from "./vigia-work.ts";

/** A promise resolved from outside, to choose the order answers arrive in. */
function later<T>() {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => { resolve = r; });
  return { promise, resolve };
}
const tick = () => new Promise((r) => setTimeout(r, 0));

/** The table of notices, kept in memory and written the way cloud.ts syncAlerts writes it. */
function table() {
  let rows: StoredAlert[] = [];
  return {
    rows: () => rows,
    write: async (fresh: ReturnType<typeof alertsFor>) => {
      const c = diffAlerts(rows, fresh);
      const gone = new Set(c.remove);
      const next = new Map(rows.filter((r) => !gone.has(r.commitmentId)).map((r) => [r.commitmentId, r] as const));
      for (const a of [...c.insert, ...c.renew, ...c.refresh]) next.set(a.commitmentId, { commitmentId: a.commitmentId, status: a.status, fingerprint: a.fingerprint, detail: a.detail });
      rows = [...next.values()];
    },
  };
}

describe("which answer counts", () => {
  const { plan, ids } = vigiaCase("en");
  const ask = (over: Partial<Extract<VigiaJob, { kind: "ask" }>> = {}): VigiaJob => ({ kind: "ask", plan, taskId: ids.delivery, promised: "2027-01-18T18:00", now: CASE.now, ...over });

  it("VC-01 an answer is for one plan version, one clock, one task and one date", () => {
    const a = ask();
    expect(sameJob(a, ask())).toBe(true);
    expect(sameJob(a, ask({ promised: "2027-01-15T16:00" }))).toBe(false);   // another date
    expect(sameJob(a, ask({ taskId: ids.acceptance }))).toBe(false);         // another task
    expect(sameJob(a, ask({ now: "2027-01-12T09:01" }))).toBe(false);        // another minute
    expect(sameJob(a, ask({ plan: structuredClone(plan) }))).toBe(false);    // another version, even if equal
    expect(sameJob(a, { kind: "screen", plan, now: CASE.now })).toBe(false);
    expect(sameJob(a, null)).toBe(false);
  });
});

describe("notices after two saves in a row", () => {
  // Save 1: the payments slipped, the Friday delivery is at risk. Save 2: the slip is undone, everything fits.
  const { plan, ids } = vigiaCase("en");
  const first = reportSlip(plan, ids);
  const second = structuredClone(plan);
  const alerts = (r: VigiaResult) => (r.kind === "screen" ? r.alerts : []);

  it("VC-02 the two plans deserve different notices (otherwise the test proves nothing)", () => {
    expect(alertsFor(first, CASE.now).map((a) => a.commitmentId)).toContain(ids.commitmentA);
    expect(alertsFor(second, CASE.now).map((a) => a.commitmentId)).not.toContain(ids.commitmentA);
  });

  it("VC-03 answers in reverse order: the older one arrives last and does not overwrite the notices of the last plan", async () => {
    const t = table();
    const run = latestWins();
    const a = later<VigiaResult>(), b = later<VigiaResult>();
    const r1 = run(() => a.promise, (r) => t.write(alerts(r)));
    const r2 = run(() => b.promise, (r) => t.write(alerts(r)));
    b.resolve(runJob({ kind: "screen", plan: second, now: CASE.now }));
    expect(await r2).toBe("written");
    a.resolve(runJob({ kind: "screen", plan: first, now: CASE.now }));
    expect(await r1).toBe("stale");
    expect(t.rows().map((r) => r.fingerprint).sort()).toEqual(alertsFor(second, CASE.now).map((x) => x.fingerprint).sort());
    expect(t.rows().map((r) => r.commitmentId)).not.toContain(ids.commitmentA);
  });

  it("VC-04 in order, but the older write is slow: the newer one waits for it and lands last", async () => {
    const written: string[] = [];
    const run = latestWins();
    const slow = later<void>();
    const r1 = run(async () => "first", async (v) => { await slow.promise; written.push(v); });
    await tick();   // the first answer is in and its write has started
    const r2 = run(async () => "second", async (v) => { written.push(v); });
    await tick();
    expect(written).toEqual([]);   // the newer write did not jump ahead
    slow.resolve();
    expect(await r1).toBe("written");
    expect(await r2).toBe("written");
    expect(written).toEqual(["first", "second"]);
  });

  it("VC-05 an older answer still waiting is stopped, and a failure is told apart from being outdated", async () => {
    const run = latestWins();
    let stopped = false;
    const r1 = run((signal) => new Promise<string>((_, reject) => signal.addEventListener("abort", () => { stopped = true; reject(new Error("aborted")); })), async () => undefined);
    const r2 = run(async () => { throw new Error("worker failed"); }, async () => undefined);
    expect(await r1).toBe("stale");
    expect(stopped).toBe(true);
    expect(await r2).toBe("failed");
  });
});

describe("the save status tells notices apart", () => {
  it("VC-06 a failed write of the last save marks the notices behind; an outdated answer does not clear it; the next success does", async () => {
    const run = latestWins();
    let behind = false;
    const settle = async (p: Promise<"written" | "stale" | "failed">) => { behind = nextAlertsBehind(behind, await p); };
    // The backend refuses the notices (syncAlerts answers false, which the app turns into a thrown error).
    await settle(run(async () => "plan 1", async () => { throw new Error("alerts"); }));
    expect(behind).toBe(true);
    // An older answer arriving late is dropped and does not pretend the notices are fine.
    const old = later<string>();
    const p1 = run(() => old.promise, async () => undefined);
    const p2 = run(async () => "plan 3", async () => { throw new Error("alerts"); });
    old.resolve("plan 2");
    await settle(p2);
    await settle(p1);
    expect(behind).toBe(true);
    // The next save that writes them clears it.
    await settle(run(async () => "plan 4", async () => undefined));
    expect(behind).toBe(false);
  });
});
