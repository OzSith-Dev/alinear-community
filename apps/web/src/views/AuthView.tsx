import { useState } from "react";
import { cloudEnabled, requestReset, resetPassword, signIn, signUp, type CloudUser } from "../cloud.ts";
import type { Key, T } from "../i18n.ts";

type Mode = "in" | "up" | "forgot" | "reset";

/**
 * Sign in, create an account, recover a password, or go on without an account (the plan then stays in the browser).
 * `resetToken` comes from the emailed link and opens the "new password" step.
 */
export function AuthView({ t, onUser, onLocal, resetToken, onResetDone }: {
  t: T; onUser: (u: CloudUser) => void; onLocal: () => void; resetToken?: string | null; onResetDone?: () => void;
}) {
  const [mode, setMode] = useState<Mode>(resetToken ? "reset" : "in");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<Key | null>(null);
  const [info, setInfo] = useState<Key | null>(null);

  const go = (m: Mode) => { setMode(m); setError(null); setInfo(null); setPassword(""); };

  const submit = async () => {
    setBusy(true); setError(null); setInfo(null);
    try {
      if (mode === "forgot") {
        const e = await requestReset(email.trim());
        if (e) setError(e); else { setMode("in"); setInfo("resetSent"); }
      } else if (mode === "reset") {
        const e = await resetPassword(resetToken ?? "", password);
        if (e) setError(e); else { setMode("in"); setPassword(""); setInfo("resetDone"); onResetDone?.(); }
      } else {
        const r = mode === "in" ? await signIn(email.trim(), password) : await signUp(name.trim(), email.trim(), password);
        if ("user" in r) onUser(r.user);
        else if ("verify" in r) { setInfo("checkEmail"); setMode("in"); setPassword(""); }
        else setError(r.error);
      }
    } catch {
      setError("errNetwork");
    } finally {
      setBusy(false);
    }
  };

  if (!cloudEnabled) {
    return (
      <div className="auth-card">
        <button type="button" className="btn primary wide" onClick={onLocal}>{t("landTry")}</button>
        <p className="small center">{t("localNote")}</p>
      </div>
    );
  }

  const action: Key = mode === "in" ? "signIn" : mode === "up" ? "signUp" : mode === "forgot" ? "sendLink" : "savePassword";
  return (
    <form className="auth-card" id="account" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
      <h2 className="auth-title">{t(mode === "reset" ? "newPassword" : mode === "forgot" ? "forgot" : action)}</h2>
      {mode === "forgot" && <p className="small">{t("forgotLead")}</p>}
      {mode === "reset" && <p className="small">{t("resetLead")}</p>}
      {mode === "up" && (
        <label className="field col">{t("yourName")}
          <input className="cell boxed" required maxLength={80} autoComplete="name" value={name} onChange={(e) => setName(e.target.value)} />
        </label>
      )}
      {mode !== "reset" && (
        <label className="field col">{t("email")}
          <input className="cell boxed" type="email" required autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} />
        </label>
      )}
      {mode !== "forgot" && (
        <label className="field col">{t(mode === "reset" ? "newPassword" : "password")}
          <input className="cell boxed" type="password" required minLength={8} autoComplete={mode === "in" ? "current-password" : "new-password"} value={password} onChange={(e) => setPassword(e.target.value)} />
        </label>
      )}
      {error && <div className="notice bad" role="alert">{t(error)}</div>}
      {info && <div className="notice" role="status">{t(info)}</div>}
      <button type="submit" className="btn primary wide" disabled={busy}>{busy ? t("loading") : t(action)}</button>
      {mode === "in" && <button type="button" className="link center" onClick={() => go("up")}>{t("needAccount")}</button>}
      {mode === "in" && <button type="button" className="link center muted" onClick={() => go("forgot")}>{t("forgot")}</button>}
      {mode === "up" && <button type="button" className="link center" onClick={() => go("in")}>{t("haveAccount")}</button>}
      {(mode === "forgot" || mode === "reset") && <button type="button" className="link center" onClick={() => { if (mode === "reset") onResetDone?.(); go("in"); }}>{t("backToSignIn")}</button>}
      <p className="small center">{t("cloudNote")}</p>
      <hr />
      <button type="button" className="btn wide" onClick={onLocal}>{t("tryWithout")}</button>
      <p className="small center">{t("localNote")}</p>
    </form>
  );
}
