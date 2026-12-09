import { useEffect, useRef, useState } from "react";
import { ChevronDown, FolderOpen, KeyRound, Languages, LogOut, Palette } from "lucide-react";
import { setTheme, THEMES, useTheme, type ThemeChoice } from "../theme.ts";
import { requestReset, type CloudUser } from "../cloud.ts";
import type { Key, Lang, T } from "../i18n.ts";

export function LangToggle({ lang, onLang, label = "Language" }: { lang: Lang; onLang: (l: Lang) => void; label?: string }) {
  return (
    <div className="seg" role="group" aria-label={label}>
      <button type="button" className={lang === "en" ? "on" : ""} aria-pressed={lang === "en"} onClick={() => onLang("en")}>EN</button>
      <button type="button" className={lang === "es" ? "on" : ""} aria-pressed={lang === "es"} onClick={() => onLang("es")}>ES</button>
    </div>
  );
}

const THEME_KEY: Record<ThemeChoice, Key> = { auto: "themeAuto", light: "themeLight", mist: "themeMist", grey: "themeGrey", black: "themeBlack" };

/** Five round swatches: follow the device, two light themes and two dark ones. */
export function ThemeSwatches({ t }: { t: T }) {
  const { choice } = useTheme();
  return (
    <div className="swatches" role="group" aria-label={t("theme")}>
      {THEMES.map((c) => (
        <button key={c} type="button" className={`swatch ${c}${choice === c ? " on" : ""}`} aria-pressed={choice === c} title={t(THEME_KEY[c])} aria-label={t(THEME_KEY[c])} onClick={() => setTheme(c)} />
      ))}
    </div>
  );
}

/** One button for visitors without an account: each press moves to the next theme. */
export function ThemeButton({ t }: { t: T }) {
  const { choice } = useTheme();
  const next = THEMES[(THEMES.indexOf(choice) + 1) % THEMES.length]!;
  const label = `${t("theme")}: ${t(THEME_KEY[choice])}`;
  return <button type="button" className="icon-btn" title={label} aria-label={label} onClick={() => setTheme(next)}><Palette size={16} /></button>;
}

/** "Ana María Soto" → "AS"; falls back to the first letter of the email. */
export function initials(user: CloudUser): string {
  const words = (user.name ?? "").trim().split(/\s+/).filter(Boolean);
  if (words.length > 1) return (words[0]![0]! + words[words.length - 1]![0]!).toUpperCase();
  const one = words[0] ?? user.email ?? "?";
  return one.slice(0, 1).toUpperCase();
}

/** The signed-in person in the top bar: who they are, and what they can do with their account. */
export function UserMenu({ user, t, lang, onLang, onPlans, onSignOut }: { user: CloudUser; t: T; lang: Lang; onLang: (l: Lang) => void; onPlans?: () => void; onSignOut: () => void }) {
  const [open, setOpen] = useState(false);
  const { choice } = useTheme();
  const [reset, setReset] = useState<"idle" | "sending" | "sent" | Key>("idle");
  const root = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const outside = (e: PointerEvent) => { if (root.current && !root.current.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("pointerdown", outside); document.removeEventListener("keydown", esc); };
  }, [open]);

  const sendReset = async () => {
    if (!user.email || reset === "sending") return;
    setReset("sending");
    const error = await requestReset(user.email).catch((): Key => "errNetwork");
    setReset(error ?? "sent");
  };

  const label = user.name ?? user.email ?? t("userMenu");
  return (
    <div className="user-menu" ref={root}>
      <button type="button" className="user-btn" aria-haspopup="menu" aria-expanded={open} title={t("userMenu")} onClick={() => { setOpen((o) => !o); setReset("idle"); }}>
        <span className="avatar" aria-hidden="true">{initials(user)}</span>
        <span className="user-name">{label}</span>
        <ChevronDown size={14} aria-hidden="true" />
      </button>
      {open && (
        <div className="user-pop" role="menu" aria-label={t("userMenu")}>
          <div className="user-id">
            <span className="avatar big" aria-hidden="true">{initials(user)}</span>
            <div>
              {user.name && <strong>{user.name}</strong>}
              {user.email && <span className="user-mail" title={user.email}>{user.email}</span>}
            </div>
          </div>
          {onPlans && <button type="button" role="menuitem" onClick={() => { setOpen(false); onPlans(); }}><FolderOpen size={15} /> {t("backToPlans")}</button>}
          <div className="user-row"><span><Languages size={15} /> {t("language")}</span><LangToggle lang={lang} onLang={onLang} label={t("language")} /></div>
          <div className="user-row col">
            <span><Palette size={15} /> {t("theme")}<span className="theme-name">{t(THEME_KEY[choice])}</span></span>
            <ThemeSwatches t={t} />
          </div>
          {user.email && <button type="button" role="menuitem" disabled={reset === "sending" || reset === "sent"} onClick={() => void sendReset()}><KeyRound size={15} /> {t("changePassword")}</button>}
          {reset === "sent" && <p className="user-note" role="status">{t("changePasswordSent")}</p>}
          {reset !== "idle" && reset !== "sending" && reset !== "sent" && <p className="user-note bad" role="alert">{t(reset)}</p>}
          <button type="button" role="menuitem" className="danger" onClick={() => { setOpen(false); onSignOut(); }}><LogOut size={15} /> {t("signOut")}</button>
        </div>
      )}
    </div>
  );
}
