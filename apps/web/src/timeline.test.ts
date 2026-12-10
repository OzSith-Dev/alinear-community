import { describe, expect, it } from "vitest";
import { focusDate } from "./timeline.ts";

describe("where a calendar opens", () => {
  const today = "2026-12-10";
  it("on the start of work that has not begun", () => expect(focusDate("2027-01-11", "2027-01-18", today)).toBe("2027-01-11"));
  it("on today while the work is under way", () => expect(focusDate("2026-11-20", "2026-12-29", today)).toBe(today));
  it("on the last day of work that is over", () => expect(focusDate("2026-09-01", "2026-10-15", today)).toBe("2026-10-15"));
  it("on today when it starts or ends today, or nothing is scheduled", () => {
    expect(focusDate(today, "2026-12-20", today)).toBe(today);
    expect(focusDate("2026-11-01", today, today)).toBe(today);
    expect(focusDate(null, null, today)).toBe(today);
  });
});
