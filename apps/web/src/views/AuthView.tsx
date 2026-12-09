import { useState } from "react";
import { signIn, signUp, type CloudUser } from "../cloud.ts";
import type { Key, T } from "../i18n.ts";

/** Sign in, create an account, or go on without one (the plan then stays in the browser). */
export function AuthView({ t, onUser, onLocal }: { t: T; onUser: (u: CloudUser) => void; onLocal: () => void }) {
  const [mode, setMode] = useState<"in" | "up">("in");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<Key | null>(null);
  const [info, setInfo] = useState<Key | null>(null);

  const submit = async () => {
    setBusy(true); setError(null); setInfo(null);
    try {
      const r = mode === "in" ? await signIn(email.trim(), password) : await signUp(name.trim(), email.trim(), password);
      if ("user" in r) onUser(r.user);
      else if ("verify" in r) { setInfo("checkEmail"); setMode("in"); setPassword(""); }
      else setError(r.error);
    } catch {
      setError("errNetwork");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="auth">
      <form className="auth-card" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
        <div className="brand big"><img src="/favicon.svg" alt="" width={34} height={34} /><span>Alinear <em>Community</em></span></div>
        <p className="lead center">{t("tagline")}</p>
        {mode === "up" && (
          <label className="field col">{t("yourName")}
            <input className="cell boxed" required maxLength={80} autoComplete="name" value={name} onChange={(e) => setName(e.target.value)} />
          </label>
        )}
        <label className="field col">{t("email")}
          <input className="cell boxed" type="email" required autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} />
        </label>
        <label className="field col">{t("password")}
          <input className="cell boxed" type="password" required minLength={8} autoComplete={mode === "in" ? "current-password" : "new-password"} value={password} onChange={(e) => setPassword(e.target.value)} />
        </label>
        {error && <div className="notice bad" role="alert">{t(error)}</div>}
        {info && <div className="notice" role="status">{t(info)}</div>}
        <button type="submit" className="btn primary wide" disabled={busy}>{busy ? t("loading") : t(mode === "in" ? "signIn" : "signUp")}</button>
        <button type="button" className="link center" onClick={() => { setMode(mode === "in" ? "up" : "in"); setError(null); }}>{t(mode === "in" ? "needAccount" : "haveAccount")}</button>
        <p className="small center">{t("cloudNote")}</p>
        <hr />
        <button type="button" className="btn wide" onClick={onLocal}>{t("tryWithout")}</button>
        <p className="small center">{t("localNote")}</p>
      </form>
    </div>
  );
}
