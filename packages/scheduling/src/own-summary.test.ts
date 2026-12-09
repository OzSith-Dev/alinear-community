import { describe, expect, it } from "vitest";
import { schedule } from "./schedule.ts";
import { fs, scenarioAc02, task } from "./fixtures.ts";

describe("dependencia entre una tarea y su propia sección", () => {
  it("se ignora con advertencia en lugar de bloquear el cálculo por ciclo", () => {
    const input = scenarioAc02(); // t1: 20 HH al 50 %
    const p = input.projects[0]!.id;
    input.tasks.push(task("sec", p, "Sección", 0, { kind: "summary", order: 1 }));
    input.tasks.push(task("hija", p, "Hija", 0, { parentId: "sec", order: 2 }));
    input.dependencies.push(fs("d1", "t1", "sec"), fs("d2", "sec", "hija")); // la hija depende de su propia sección
    const r = schedule(input);
    expect(r.ok).toBe(true);
    expect(r.errors).toEqual([]);
    expect(r.warnings.filter((w) => w.code === "dependency_on_own_summary_ignored").map((w) => w.entityIds[0])).toEqual(["d2"]);
    // La dependencia válida (t1 → sección) sigue aplicando a la hija.
    expect(r.tasks["hija"]!.start! >= r.tasks["t1"]!.finish!).toBe(true);
  });
});
