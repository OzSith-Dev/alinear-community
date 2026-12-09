import { describe, expect, it } from "vitest";
import { chileHolidays, easterSunday, juneSolsticeChile } from "./holidays-cl.ts";

const dates = (y: number) => chileHolidays(y).map((h) => h.date);

describe("feriados legales de Chile", () => {
  it("Pascua y Semana Santa", () => {
    expect(easterSunday(2025)).toBe("2025-04-20");
    expect(easterSunday(2026)).toBe("2026-04-05");
    expect(dates(2026)).toEqual(expect.arrayContaining(["2026-04-03", "2026-04-04"]));
  });

  it("solsticio de invierno (Pueblos Indígenas) en hora de Chile", () => {
    expect(juneSolsticeChile(2024)).toBe("2024-06-20");
    expect(juneSolsticeChile(2025)).toBe("2025-06-20");
    expect(juneSolsticeChile(2026)).toBe("2026-06-21");
    expect(dates(2021)).toContain("2021-06-21");
  });

  it("ley 19.668: San Pedro y San Pablo y Encuentro de Dos Mundos se mueven al lunes", () => {
    expect(dates(2024)).toContain("2024-06-29"); // sábado: se mantiene
    expect(dates(2025)).toContain("2025-06-29"); // domingo
    expect(dates(2026)).toContain("2026-06-29"); // lunes
    expect(dates(2027)).toContain("2027-06-28"); // martes → lunes 28
    expect(dates(2026)).toContain("2026-10-12"); // lunes
    expect(dates(2026)).not.toContain("2026-10-11");
    expect(dates(2028)).toContain("2028-10-09"); // jueves 12 → lunes 9
    expect(dates(2029)).toContain("2029-10-15"); // viernes 12 → lunes 15
  });

  it("Fiestas Patrias e Iglesias Evangélicas", () => {
    expect(dates(2024)).toContain("2024-09-20"); // 18 miércoles → viernes 20
    expect(dates(2029)).toContain("2029-09-17"); // 18 martes → lunes 17
    expect(dates(2023)).toContain("2023-10-27"); // 31 martes → viernes 27
    expect(dates(2029)).toContain("2029-11-02"); // 31 miércoles → viernes 2
    expect(dates(2026)).toContain("2026-10-31"); // sábado
  });

  it("2026 completo: 16 feriados nacionales", () => {
    expect(dates(2026)).toEqual([
      "2026-01-01", "2026-04-03", "2026-04-04", "2026-05-01", "2026-05-21", "2026-06-21", "2026-06-29", "2026-07-16", "2026-08-15",
      "2026-09-18", "2026-09-19", "2026-10-12", "2026-10-31", "2026-11-01", "2026-12-08", "2026-12-25",
    ]);
  });
});
