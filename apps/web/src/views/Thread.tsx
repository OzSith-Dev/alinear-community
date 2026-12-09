import { Check, Clock } from "lucide-react";
import type { Update } from "../cloud.ts";
import { shortDate, type Lang, type T } from "../i18n.ts";
import { hoursText } from "../model.ts";

/** The conversation of one task: messages and reports, oldest first. `me` says which side is drawn on the right. */
export function Thread({ items, me, memberName, t, lang }: { items: Update[]; me: "member" | "owner"; memberName: string; t: T; lang: Lang }) {
  if (!items.length) return <p className="empty small">{t("thEmpty")}</p>;
  return (
    <ol className="thread">
      {items.map((u) => {
        const report = u.minutes > 0 || u.percent !== null;
        return (
          <li key={u.id} className={`msg ${u.author === me ? "mine" : ""}`}>
            <div className="msg-head">
              <strong>{u.author === "owner" ? t("thLead") : memberName}</strong>
              <span>{shortDate(lang, u.createdAt)} {new Date(u.createdAt).toLocaleTimeString(lang, { hour: "2-digit", minute: "2-digit" })}</span>
            </div>
            {report && (
              <div className="msg-report">
                {u.minutes > 0 && <span><Clock size={12} /> {hoursText(u.minutes)} h{u.date ? ` · ${shortDate(lang, u.date)}` : ""}</span>}
                {u.percent !== null && <span>{t("colDone")}: {u.percent}%</span>}
                <span className={`pill ${u.applied ? "ok" : "warn"}`}>{u.applied ? <><Check size={11} /> {t("thApplied")}</> : t("thPending")}</span>
              </div>
            )}
            {u.body && <p>{u.body}</p>}
          </li>
        );
      })}
    </ol>
  );
}
