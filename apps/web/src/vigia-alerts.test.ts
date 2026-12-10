import { describe, expect, it } from "vitest";
import { alertsFor, diffAlerts, hasChanges, type StoredAlert } from "./vigia-alerts.ts";
import { applyOption, assess } from "./vigia.ts";
import { CASE, reportSlip, vigiaCase } from "./vigia-case.ts";

const stored = (list: ReturnType<typeof alertsFor>): StoredAlert[] => list.map((a) => ({ commitmentId: a.commitmentId, status: a.status, fingerprint: a.fingerprint, detail: a.detail }));

describe("Vigía's inbox", () => {
  it("VA-01 a plan on track deserves no notice", () => {
    const { plan } = vigiaCase();
    expect(alertsFor(plan, CASE.now)).toEqual([]);
  });

  it("VA-02 the slip gives one notice with the gap, the limit and the recommended option, in names", () => {
    const { plan, ids } = vigiaCase();
    const [a, ...rest] = alertsFor(reportSlip(plan, ids), CASE.now);
    expect(rest).toEqual([]);
    expect(a).toMatchObject({ commitmentId: ids.commitmentA, status: "at_risk" });
    expect(a!.detail).toMatchObject({ promised: CASE.promisedA, gapMinutes: 360, decideBy: CASE.now, failsAt: "2027-01-12T10:00", decideEstimate: "2027-01-13T11:00", firstViable: "2027-01-18T16:00", option: { from: "Ana Rojas", to: "Beto Díaz", minutes: 360 } });
  });

  it("VA-03 the same check run again writes nothing: no duplicates", () => {
    const { plan, ids } = vigiaCase();
    const fresh = alertsFor(reportSlip(plan, ids), CASE.now);
    const first = diffAlerts([], fresh);
    expect(first.insert).toHaveLength(1);
    const again = diffAlerts(stored(fresh), alertsFor(reportSlip(plan, ids), CASE.now));
    expect(hasChanges(again)).toBe(false);
  });

  it("VA-04 an hour later the figures may move, but it is the same news: refreshed, not announced again", () => {
    const { plan, ids } = vigiaCase();
    const slipped = reportSlip(plan, ids);
    const before = alertsFor(slipped, CASE.now);
    const moved = structuredClone(slipped);
    moved.remaining![ids.acceptance] = { minutes: 5 * 60, asOf: "2027-01-12" };
    const c = diffAlerts(stored(before), alertsFor(moved, CASE.now));
    expect(c.insert).toEqual([]);
    expect(c.renew).toEqual([]);
    expect(c.refresh.map((x) => x.detail.gapMinutes)).toEqual([300]);
  });

  it("VA-05 when the way out closes it is news again, and when the gap closes the notice goes away", () => {
    const { plan, ids } = vigiaCase();
    const slipped = reportSlip(plan, ids);
    const before = stored(alertsFor(slipped, CASE.now));
    const late = structuredClone(slipped);
    late.remaining![ids.migration] = { minutes: 8 * 60, asOf: "2027-01-13" };
    const closed = diffAlerts(before, alertsFor(late, "2027-01-13T14:00"));
    expect(closed.renew.map((x) => x.status)).toEqual(["no_way"]);

    const a = assess(slipped, slipped.commitments![0]!, CASE.now);
    if (a.status !== "at_risk") throw new Error("expected a risk");
    const fixed = applyOption(slipped, ids.commitmentA, a.options[0]!);
    expect(diffAlerts(before, alertsFor(fixed, CASE.now))).toEqual({ insert: [], renew: [], refresh: [], remove: [ids.commitmentA] });
  });

  it("VA-06 missing data is a notice of its own, naming the task to ask about", () => {
    const { plan, ids } = vigiaCase();
    const blind = structuredClone(plan);
    delete blind.remaining;
    const [a] = alertsFor(blind, CASE.now);
    expect(a).toMatchObject({ commitmentId: ids.commitmentA, status: "needs_update" });
    expect(a!.detail.tasks).toEqual(["Integración de pagos"]);
  });
});
