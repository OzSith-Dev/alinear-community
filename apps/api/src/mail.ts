/**
 * The notice one person gets by email: their late, current and coming tasks in a plan. Pure: the server passes the
 * plan it read with the owner's session, and gets back the message to hand to Amazon SES.
 */

import { shortDate, translator, type Lang } from "../../web/src/i18n.ts";
import { compute, hoursText, isPlan, type Plan } from "../../web/src/model.ts";
import { STATE_KEY, digest, memberTasks } from "../../web/src/team.ts";

export const MAX_RECIPIENTS = 20;
export const MAX_TASKS = 1000;
const EMAIL = /^[^\s@<>"',;:\\]+@[^\s@<>"',;:\\]+\.[a-z]{2,}$/i;

export const validEmail = (x: unknown): x is string => typeof x === "string" && x.length <= 254 && EMAIL.test(x);
/** One line of plain text: no control characters, so nothing typed in a plan can add a header or break the subject. */
export const oneLine = (s: string, max: number): string => s.replace(/[\u0000-\u001f\u007f\u2028\u2029]+/g, " ").trim().slice(0, max);
const esc = (s: string): string => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

export interface Notice { to: string; subject: string; text: string; html: string }
export type NoticeError = "no_person" | "no_email";

/** A plan is safe to schedule on the server when it has the shape the app writes and a size the app allows. */
export function usablePlan(doc: unknown): doc is Plan {
  return isPlan(doc) && doc.input.tasks.length <= MAX_TASKS && Array.isArray(doc.input.resources) && Array.isArray(doc.input.assignments);
}

export function buildNotice(plan: Plan, resourceId: string, today: string, lang: Lang, link: string | null, sender: string): Notice | { error: NoticeError } {
  const person = plan.input.resources.find((r) => r.id === resourceId);
  if (!person) return { error: "no_person" };
  const to = plan.contacts?.[resourceId];
  if (!validEmail(to)) return { error: "no_email" };
  const t = translator(lang);
  const { result } = compute(plan);
  const message = digest(plan, result, resourceId, today, t, lang, link);
  const footer = t("mailFooter", { sender: oneLine(sender, 120) });
  const tasks = memberTasks(plan, result, resourceId, today).filter((x) => x.state !== "done");

  const tone = { overdue: "#c93a3a", active: "#0f766e", upcoming: "#64707f" } as const;
  let rows = "";
  for (const state of ["overdue", "active", "upcoming"] as const) {
    const group = tasks.filter((x) => x.state === state);
    if (!group.length) continue;
    rows += `<h3 style="margin:22px 0 8px;font-size:13px;text-transform:uppercase;letter-spacing:.04em;color:${tone[state]}">${esc(t(STATE_KEY[state]))}</h3>`;
    for (const x of group) {
      rows += `<div style="border:1px solid #e1e5ea;border-left:4px solid ${tone[state]};border-radius:8px;padding:10px 12px;margin:0 0 8px">`
        + `<div style="font-weight:600;color:#18212c">${esc(x.name || t("taskNamePlaceholder"))}</div>`
        + `<div style="font-size:13px;color:#5f6b7a">${esc(x.projectName)} · ${esc(shortDate(lang, x.start))} – ${esc(shortDate(lang, x.finish))} · ${hoursText(x.plannedMinutes)} h · ${x.percent}%</div></div>`;
    }
  }
  if (!tasks.length) rows = `<p style="color:#5f6b7a">${esc(t("digestNone"))}</p>`;
  const button = link
    ? `<p style="margin:22px 0 6px"><a href="${esc(link)}" style="display:inline-block;background:#0f766e;color:#ffffff;text-decoration:none;font-weight:600;padding:11px 18px;border-radius:8px">${esc(t("mailButton"))}</a></p>`
    : "";
  const html = `<!doctype html><html lang="${lang}"><body style="margin:0;background:#f4f6f8;font-family:system-ui,-apple-system,'Segoe UI',Roboto,sans-serif;font-size:15px;line-height:1.5;color:#18212c">`
    + `<div style="max-width:560px;margin:0 auto;padding:24px 16px"><div style="background:#ffffff;border:1px solid #e1e5ea;border-radius:14px;padding:22px 24px">`
    + `<div style="font-weight:700;font-size:16px">Alinear <span style="color:#0f766e;font-weight:500">Community</span></div>`
    + `<p style="margin:16px 0 0">${esc(t("digestHello", { name: person.name }))}</p>`
    + `<p style="margin:4px 0 0;color:#5f6b7a">${esc(oneLine(plan.name, 150))}</p>${rows}${button}</div>`
    + `<p style="font-size:12px;color:#5f6b7a;text-align:center;margin:14px 0 0">${esc(footer)}<br>Desarrollado por OmniSoft | www.omnisoft.cl</p></div></body></html>`;

  return { to, subject: oneLine(message.subject, 150), text: `${message.body}\n\n--\n${footer}\nDesarrollado por OmniSoft | www.omnisoft.cl`, html };
}
