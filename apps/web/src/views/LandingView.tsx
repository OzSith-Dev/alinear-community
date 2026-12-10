import { BellRing, CalendarRange, Code2, Flame, LineChart, Lock, Play, Share2, Users } from "lucide-react";
import type { CloudUser } from "../cloud.ts";
import type { Key, Lang, T } from "../i18n.ts";
import { isDark, useTheme } from "../theme.ts";
import { AuthView } from "./AuthView.tsx";
import { ThemeButton } from "./UserMenu.tsx";

const FEATURES: Array<{ icon: typeof Users; title: Key; body: Key }> = [
  { icon: CalendarRange, title: "landF1", body: "landF1b" },
  { icon: Users, title: "landF2", body: "landF2b" },
  { icon: Flame, title: "landF3", body: "landF3b" },
  { icon: LineChart, title: "landF4", body: "landF4b" },
  { icon: Share2, title: "landF5", body: "landF5b" },
  { icon: Lock, title: "landF6", body: "landF6b" },
];
const SHOTS: Array<{ file: string; caption: Key }> = [
  { file: "team-load", caption: "landShotTeam" },
  { file: "conflicts", caption: "landShotConflicts" },
  { file: "tracking", caption: "landShotTracking" },
];

/** Public front page: what the app is, a way in without an account, and the account form. */
export function LandingView({ t, lang, onLang, repo, onUser, onLocal, onCase, resetToken, onResetDone }: {
  t: T; lang: Lang; onLang: (l: Lang) => void; repo: string; onUser: (u: CloudUser) => void; onLocal: () => void; onCase: () => void; resetToken: string | null; onResetDone: () => void;
}) {
  const { theme } = useTheme();
  return (
    <div className="landing">
      <header className="top">
        <div className="brand"><img src="/favicon.svg" alt="" width={24} height={24} /><span>Alinear <em>Community</em></span></div>
        <span className="spacer" />
        <a className="btn ghost-link" href={repo} target="_blank" rel="noreferrer"><Code2 size={15} /> GitHub</a>
        <ThemeButton t={t} />
        <div className="seg" role="group" aria-label="Language">
          <button type="button" className={lang === "en" ? "on" : ""} onClick={() => onLang("en")}>EN</button>
          <button type="button" className={lang === "es" ? "on" : ""} onClick={() => onLang("es")}>ES</button>
        </div>
      </header>

      <section className="hero">
        <div className="hero-text">
          <span className="pill-tag">{t("tagline")}</span>
          <h1>{t("landTitle")}</h1>
          <p>{t("landLead")}</p>
          <div className="hero-actions">
            <button type="button" className="btn primary big" onClick={onLocal}><Play size={16} /> {t("landTry")}</button>
            <button type="button" className="btn big" onClick={onCase}><BellRing size={16} /> {t("landCase")}</button>
            <a className="btn big" href={repo} target="_blank" rel="noreferrer"><Code2 size={16} /> {t("landSource")}</a>
          </div>
          <p className="small">{t("landFree")}</p>
        </div>
        <AuthView t={t} onUser={onUser} onLocal={onLocal} resetToken={resetToken} onResetDone={onResetDone} />
      </section>

      <figure className="shot wide">
        <img src={isDark(theme) ? "/shots/plan-dark.png" : "/shots/plan.png"} alt={t("landShotPlan")} loading="lazy" width={1440} height={760} />
        <figcaption>{t("landShotPlan")}</figcaption>
      </figure>

      <section className="land-section">
        <h2>{t("landWhat")}</h2>
        <div className="features">
          {FEATURES.map((f) => (
            <div key={f.title} className="feature">
              <span className="feature-icon"><f.icon size={18} /></span>
              <h3>{t(f.title)}</h3>
              <p>{t(f.body)}</p>
            </div>
          ))}
        </div>
      </section>

      <section className="land-section shots">
        {SHOTS.map((s) => (
          <figure key={s.file} className="shot">
            <img src={`/shots/${s.file}.png`} alt={t(s.caption)} loading="lazy" />
            <figcaption>{t(s.caption)}</figcaption>
          </figure>
        ))}
      </section>

      <section className="land-section cta">
        <button type="button" className="btn primary big" onClick={onLocal}><Play size={16} /> {t("landTry")}</button>
        <p className="small">{t("builtOn")} · {t("openSource")}</p>
      </section>
    </div>
  );
}
