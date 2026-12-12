import { describe, expect, it } from "vitest";
import { translator } from "./i18n.ts";
import { vigiaCase } from "./vigia-case.ts";
import { gainsCase } from "./vigia-gains-case.ts";
import { questionCase } from "./vigia-question-case.ts";

const en = translator("en"), es = translator("es");

describe("Name of the alerts feature: Lookout in English, Vigía in Spanish", () => {
  it("L-01 the tab and the heading say Lookout in English and Vigía in Spanish", () => {
    expect(en("tabVigia")).toBe("Lookout");
    expect(en("vgTitle")).toBe("Lookout");
    expect(es("tabVigia")).toBe("Vigía");
    expect(es("vgTitle")).toBe("Vigía");
  });

  it("L-02 the screen that presents the feature calls it Alinear Lookout in English; Spanish keeps Vigía", () => {
    expect(en("vgLead")).toContain("Alinear Lookout");
    expect(es("vgLead")).toContain("Vigía");
    expect(es("vgLead")).not.toContain("Lookout");
  });

  it("L-03 the other English references and the button that opens the feature say Lookout", () => {
    for (const key of ["markAsk", "wayLead", "wayNone", "wayOpenVigia", "savedAlertsBehind", "inboxTitle", "vgQWhy", "vgWorking", "vgWorkingAgain", "vgWorkError"] as const) {
      expect(en(key)).toContain("Lookout");
      expect(en(key)).not.toContain("Vigía");
      expect(es(key)).toContain("Vigía");
    }
  });

  it("L-04 the English examples are named after Lookout; the Spanish ones after Vigía", () => {
    expect(vigiaCase("en").plan.name).toBe("Lookout case: two projects, one team");
    expect(gainsCase("en").plan.name).toBe("Lookout case: deliver sooner");
    expect(questionCase("en").plan.name).toBe("Lookout case: the question that changes the plan");
    expect(vigiaCase("es").plan.name).toBe("Caso Vigía: dos proyectos, un equipo");
  });

  it("L-05 the application is still called Alinear Community in both languages", () => {
    expect(en("landLead")).toContain("Alinear Community");
    expect(es("landLead")).toContain("Alinear Community");
  });
});
