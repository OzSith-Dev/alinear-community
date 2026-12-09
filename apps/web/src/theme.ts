import { useEffect, useState } from "react";

/** What the person picked. "auto" follows the device: light by day, dark grey when the system is dark. */
export type ThemeChoice = "auto" | "light" | "mist" | "grey" | "black";
export type Theme = Exclude<ThemeChoice, "auto">;
export const THEMES: ThemeChoice[] = ["auto", "light", "mist", "grey", "black"];

const KEY = "alinear.theme";
const dark = () => window.matchMedia("(prefers-color-scheme: dark)");

export function readTheme(): ThemeChoice {
  try {
    const v = localStorage.getItem(KEY) as ThemeChoice | null;
    return v && THEMES.includes(v) ? v : "auto";
  } catch { return "auto"; }
}

export const resolveTheme = (choice: ThemeChoice): Theme => (choice === "auto" ? (dark().matches ? "grey" : "light") : choice);
export const isDark = (theme: Theme): boolean => theme === "grey" || theme === "black";

function apply(choice: ThemeChoice): Theme {
  const theme = resolveTheme(choice);
  document.documentElement.dataset.theme = theme;
  return theme;
}

const listeners = new Set<() => void>();

export function setTheme(choice: ThemeChoice): void {
  try { if (choice === "auto") localStorage.removeItem(KEY); else localStorage.setItem(KEY, choice); } catch { /* private mode: the choice lasts for this visit */ }
  current = choice;
  apply(choice);
  listeners.forEach((f) => f());
}

let current: ThemeChoice = "auto";

/** Called once before the first render; index.html already set the attribute to avoid a flash. */
export function initTheme(): void {
  current = readTheme();
  apply(current);
  dark().addEventListener("change", () => { if (current === "auto") { apply(current); listeners.forEach((f) => f()); } });
}

export function useTheme(): { choice: ThemeChoice; theme: Theme } {
  const [, tick] = useState(0);
  useEffect(() => {
    const f = () => tick((n) => n + 1);
    listeners.add(f);
    return () => { listeners.delete(f); };
  }, []);
  return { choice: current, theme: resolveTheme(current) };
}
