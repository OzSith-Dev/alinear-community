import { describe, expect, it } from "vitest";
import {
  PLAN_HOURS, addPerson, addProfile, addShift, addTask, calendarOf, cleanRanges, compute, emptyPlan, profileName, removePerson, removeProfile, removeProject,
  removeShift, reserveOf, scheduleOf, setCapacity, setDayRule, setPeople, setProfile, setReserve, setSchedule, setSettings, setWorkMinutes, updateShift, weekMinutes,
  addProject,
} from "./model.ts";

const MONDAY = "2026-03-02";

function team() {
  const plan = emptyPlan("P", MONDAY);
  setSettings(plan, { fridayEnd: plan.settings.dayEnd, holidays: "none" });
  const pid = plan.input.projects[0]!.id;
  const ana = addPerson(plan, "Ana")!;
  return { plan, pid, ana };
}

describe("a person's own hours", () => {
  it("follows the plan's week until something is changed, and goes back to it", () => {
    const { plan, ana } = team();
    expect(scheduleOf(plan, ana).days).toEqual({ 1: PLAN_HOURS, 2: PLAN_HOURS, 3: PLAN_HOURS, 4: PLAN_HOURS, 5: PLAN_HOURS });
    expect(weekMinutes(plan, ana)).toBe(40 * 60);
    expect(setDayRule(plan, ana, 5, null)).toBe(true);
    expect(weekMinutes(plan, ana)).toBe(32 * 60);
    expect(plan.input.resources[0]!.ownHours).toBe(true);
    expect(setDayRule(plan, ana, 5, PLAN_HOURS)).toBe(true);
    expect(plan.schedules).toBeUndefined();
    expect(plan.input.resources[0]!.ownHours).toBeUndefined();
  });

  it("works a Saturday morning, outside the plan's week, and the engine uses it", () => {
    const { plan, pid, ana } = team();
    expect(setDayRule(plan, ana, 6, [{ start: 9 * 60, end: 13 * 60 }])).toBe(true);
    const t = addTask(plan, pid, null, "Build")!;
    setPeople(plan, t, "Ana");
    setWorkMinutes(plan, t, 44 * 60);
    const r = compute(plan).result;
    // 40 h from Monday to Friday and the last 4 h on Saturday.
    expect(r.tasks[t]!.finish).toBe("2026-03-07T13:00");
  });

  it("refuses a week with no working day and ranges that are not a stretch of a day", () => {
    const { plan, ana } = team();
    expect(setSchedule(plan, ana, { days: {} })).toBe(false);
    expect(setDayRule(plan, ana, 1, [{ start: 600, end: 540 }])).toBe(false);
    expect(setDayRule(plan, ana, 1, "no-such-shift")).toBe(false);
    expect(cleanRanges([{ start: 840, end: 1080 }, { start: 540, end: 780 }])).toEqual([{ start: 540, end: 780 }, { start: 840, end: 1080 }]);
    expect(cleanRanges([{ start: 540, end: 720 }, { start: 700, end: 900 }])).toEqual([{ start: 540, end: 900 }]);
    expect(cleanRanges([{ start: 0, end: 600 }, { start: 1200, end: 1700 }])).toBeNull();
  });

  it("replaces an earlier part-time setting of the same person", () => {
    const { plan, ana } = team();
    setCapacity(plan, ana, { minutesPerDay: 4 * 60 });
    expect(scheduleOf(plan, ana).days[1]).toEqual([{ start: 540, end: 780 }]);
    expect(setDayRule(plan, ana, 3, null)).toBe(true);
    expect(plan.capacity).toBeUndefined();
    expect(weekMinutes(plan, ana)).toBe(16 * 60);
  });

  it("leaves nothing behind when the person is removed", () => {
    const { plan, pid, ana } = team();
    setDayRule(plan, ana, 5, null);
    setReserve(plan, pid, ana, 240);
    removePerson(plan, ana);
    expect(plan.schedules).toBeUndefined();
    expect(plan.reserves).toBeUndefined();
    expect(plan.input.allocations).toEqual([]);
  });
});

describe("shifts", () => {
  it("a night shift is split at midnight between the day it starts and the next", () => {
    const { plan, ana } = team();
    const night = addShift(plan, "Night", [{ start: 22 * 60, end: 30 * 60 }])!;
    expect(setSchedule(plan, ana, { days: { 1: night, 2: night } })).toBe(true);
    const cal = calendarOf(plan, ana);
    expect(cal.weekDays[1]).toEqual([{ start: 1320, end: 1440 }]);
    expect(cal.weekDays[2]).toEqual([{ start: 0, end: 360 }, { start: 1320, end: 1440 }]);
    expect(cal.weekDays[3]).toEqual([{ start: 0, end: 360 }]);
    expect(weekMinutes(plan, ana)).toBe(16 * 60);
  });

  it("changing a shift changes everyone who has it; removing it leaves them the same hours", () => {
    const { plan, ana } = team();
    const early = addShift(plan, "Early", [{ start: 7 * 60, end: 15 * 60 }])!;
    setSchedule(plan, ana, { days: { 1: early, 2: early, 3: early, 4: early, 5: early } });
    expect(updateShift(plan, early, { ranges: [{ start: 6 * 60, end: 14 * 60 }] })).toBe(true);
    expect(calendarOf(plan, ana).weekDays[1]).toEqual([{ start: 360, end: 840 }]);
    removeShift(plan, early);
    expect(plan.shifts).toBeUndefined();
    expect(scheduleOf(plan, ana).days[1]).toEqual([{ start: 360, end: 840 }]);
    expect(calendarOf(plan, ana).weekDays[1]).toEqual([{ start: 360, end: 840 }]);
  });

  it("someone on shifts can work public holidays", () => {
    const plan = emptyPlan("P", "2026-12-21");
    const ana = addPerson(plan, "Ana")!;
    const early = addShift(plan, "Early", [{ start: 7 * 60, end: 15 * 60 }])!;
    setSchedule(plan, ana, { days: { 5: early } });
    expect(calendarOf(plan, ana).exceptions.length).toBeGreaterThan(0);
    setSchedule(plan, ana, { days: { 5: early }, holidays: true });
    expect(calendarOf(plan, ana).exceptions).toEqual([]);
  });
});

describe("profiles", () => {
  it("are kept once by name and leave the people when removed", () => {
    const { plan, ana } = team();
    const qa = addProfile(plan, "QA analyst")!;
    expect(addProfile(plan, "qa ANALYST")).toBeNull();
    expect(setProfile(plan, ana, qa)).toBe(true);
    expect(profileName(plan, ana)).toBe("QA analyst");
    expect(setProfile(plan, ana, "nope")).toBe(false);
    removeProfile(plan, qa);
    expect(plan.profiles).toBeUndefined();
    expect(plan.input.resources[0]!.profile).toBeUndefined();
  });
});

describe("hours set aside for a project", () => {
  it("asking for more than was set aside is reported for that project, not as an overload of the person", () => {
    const { plan, pid, ana } = team();
    const t = addTask(plan, pid, null, "Build")!;
    setPeople(plan, t, "Ana");
    setWorkMinutes(plan, t, 16 * 60);
    expect(setReserve(plan, pid, ana, 4 * 60)).toBe(true);
    expect(reserveOf(plan, pid, ana)).toBe(240);
    const c = compute(plan).result.conflicts.filter((x) => x.code === "demand_overflow");
    expect(c.filter((x) => x.scope === "project").length).toBe(2);
    expect(c.filter((x) => x.scope === "resource").length).toBe(0);
    expect(setReserve(plan, pid, ana, null)).toBe(true);
    expect(plan.reserves).toBeUndefined();
    expect(compute(plan).result.conflicts.length).toBe(0);
  });

  it("two projects cannot set aside more than the person's day", () => {
    const { plan, pid, ana } = team();
    const other = addProject(plan, "Other", MONDAY)!;
    setReserve(plan, pid, ana, 6 * 60);
    setReserve(plan, other, ana, 4 * 60);
    expect(compute(plan).result.conflicts.some((x) => x.code === "reservation_overflow")).toBe(true);
    removeProject(plan, other);
    expect(plan.reserves).toEqual({ [pid]: { [ana]: 360 } });
    expect(compute(plan).result.conflicts.some((x) => x.code === "reservation_overflow")).toBe(false);
  });
});
