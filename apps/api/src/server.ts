/**
 * The server side of Alinear Community: the two things a browser cannot be trusted with. One endpoint emails a
 * person their tasks through Amazon SES; the other asks a model on Amazon Bedrock to draft a plan (see ai.ts).
 *
 * The browser cannot be trusted with mail, so nothing it sends becomes the message. It names a plan and people; the
 * server reads that plan from the backend with the caller's own session (row level security answers only to the
 * owner), builds the notice itself and records it before sending, which is where the daily limits are enforced.
 */

import { timingSafeEqual } from "node:crypto";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { createClient } from "@aws-amplifygen3/backend-client-js";
import { fromNodeProviderChain } from "@aws-sdk/credential-providers";
import { utcMsToLocal } from "@alinear/scheduling";
import { isPlan } from "../../web/src/model.ts";
import { alertsFor, diffAlerts, type StoredAlert } from "../../web/src/vigia-alerts.ts";
import { SESv2Client, SendEmailCommand } from "@aws-sdk/client-sesv2";
import { PROMPT_MAX, PROMPT_MIN } from "../../web/src/draft.ts";
import { draftPlan } from "./ai.ts";
import { MAX_RECIPIENTS, buildNotice, oneLine, usablePlan, validEmail } from "./mail.ts";

const BACKEND = (process.env.AMPLIFY_BACKEND_URL ?? "").replace(/\/+$/, "");
const KEY = process.env.AMPLIFY_BACKEND_PUBLISHABLE_KEY ?? "";
const FROM = process.env.MAIL_FROM ?? "";
const SITE = (process.env.PUBLIC_URL ?? "").replace(/\/+$/, "");
const DRY = process.env.MAIL_DRY_RUN === "1";
/** The Bedrock model that drafts plans, such as amazon.nova-lite-v1:0. Without it the feature is off. */
const AI_MODEL = (process.env.AI_MODEL ?? "").trim();
const aiReady = BACKEND !== "" && KEY !== "" && /^[\w.:-]{3,120}$/.test(AI_MODEL);
const ready = BACKEND !== "" && KEY !== "" && validEmail(FROM) && /^https:\/\/[^\s/]+$/.test(SITE);

/** Shared secret of the scheduled check (the caller sends it in x-vigia-key). Without it the check is off. */
const VIGIA_KEY = (process.env.VIGIA_CRON_KEY ?? "").trim();
const vigiaReady = BACKEND !== "" && VIGIA_KEY.length >= 24;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
type Status = "sent" | "no_email" | "limit" | "address_limit" | "not_allowed" | "failed";

let ses: SESv2Client | undefined;

function send(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
  res.end(JSON.stringify(body));
}

async function readJson(req: IncomingMessage, max: number): Promise<unknown> {
  let size = 0;
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > max) throw new Error("too large");
    chunks.push(chunk as Buffer);
  }
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}

/** The Data API of the backend, called as the signed-in user: what comes back is what their policies allow. */
async function data(jwt: string, path: string, init?: { method: string; body: unknown }): Promise<{ status: number; body: unknown }> {
  const r = await fetch(`${BACKEND}/rest/${path}`, {
    method: init?.method ?? "GET",
    headers: { apikey: KEY, authorization: `Bearer ${jwt}`, ...(init ? { "content-type": "application/json", prefer: "return=minimal" } : {}) },
    ...(init ? { body: JSON.stringify(init.body) } : {}),
    signal: AbortSignal.timeout(15000),
  });
  const text = await r.text();
  let body: unknown = null;
  try { body = text ? JSON.parse(text) : null; } catch { /* not JSON */ }
  return { status: r.status, body };
}

/** Who is signed in, from the token the backend has just accepted. Only used to say who sent the notice. */
function senderOf(jwt: string): { name: string; email: string | null } {
  try {
    const claims = JSON.parse(Buffer.from(jwt.split(".")[1] ?? "", "base64url").toString("utf8")) as Record<string, unknown>;
    const email = validEmail(claims.email) ? claims.email : null;
    const name = typeof claims.name === "string" && claims.name.trim() ? claims.name : email ?? "Alinear Community";
    return { name, email };
  } catch { return { name: "Alinear Community", email: null }; }
}

async function notify(req: IncomingMessage, res: ServerResponse): Promise<void> {
  if (!ready) return send(res, 503, { error: "mail_off" });
  const jwt = /^Bearer (\S+)$/.exec(req.headers.authorization ?? "")?.[1];
  if (!jwt || jwt.split(".").length !== 3) return send(res, 401, { error: "sign_in" });
  let input: { planId?: unknown; resourceIds?: unknown; lang?: unknown; today?: unknown };
  try { input = (await readJson(req, 4096)) as typeof input; } catch { return send(res, 400, { error: "bad_request" }); }
  const { planId, resourceIds, today } = input;
  const lang = input.lang === "es" ? "es" : "en";
  if (typeof planId !== "string" || !UUID.test(planId) || typeof today !== "string" || !DATE.test(today)
    || !Array.isArray(resourceIds) || resourceIds.length < 1 || resourceIds.length > MAX_RECIPIENTS
    || !resourceIds.every((x): x is string => typeof x === "string" && x.length >= 1 && x.length <= 40)) return send(res, 400, { error: "bad_request" });
  // The caller's own date, as long as it is a day the world is in right now.
  if (Math.abs(Date.parse(`${today}T12:00:00Z`) - Date.now()) > 36 * 3600 * 1000) return send(res, 400, { error: "bad_request" });

  const plans = await data(jwt, `plans?id=eq.${planId}&select=id,doc`);
  if (plans.status === 401 || plans.status === 403) return send(res, 401, { error: "sign_in" });
  const row = Array.isArray(plans.body) ? (plans.body[0] as { doc?: unknown } | undefined) : undefined;
  if (plans.status !== 200 || !row) return send(res, 404, { error: "not_found" });
  if (!usablePlan(row.doc)) return send(res, 422, { error: "bad_plan" });
  const plan = row.doc;

  const linkRows = await data(jwt, `member_links?plan_id=eq.${planId}&select=token,resource_id`);
  const links = new Map<string, string>();
  if (Array.isArray(linkRows.body)) for (const l of linkRows.body as Array<{ token: string; resource_id: string }>) if (UUID.test(l.token)) links.set(l.resource_id, l.token);

  const sender = senderOf(jwt);
  const results: Record<string, Status> = {};
  for (const id of [...new Set(resourceIds)]) {
    const token = links.get(id);
    const notice = buildNotice(plan, id, today, lang, token ? `${SITE}/?member=${token}` : null, sender.name);
    if ("error" in notice) { results[id] = "no_email"; continue; }
    const recorded = await data(jwt, "notices", { method: "POST", body: { plan_id: planId, resource_id: id, email: notice.to } });
    if (recorded.status >= 300) {
      const message = String((recorded.body as { message?: unknown } | null)?.message ?? "");
      results[id] = message.includes("address limit") ? "address_limit" : message.includes("daily limit") ? "limit" : "failed";
      if (results[id] === "failed") console.error("notice not recorded", recorded.status, message);
      continue;
    }
    try {
      if (DRY) console.log(`[dry run] to ${notice.to}: ${notice.subject}\n${notice.text}`);
      else {
        ses ??= new SESv2Client({});
        await ses.send(new SendEmailCommand({
          FromEmailAddress: `"${oneLine(sender.name, 60).replace(/["\\<>]/g, "")} (Alinear Community)" <${FROM}>`,
          Destination: { ToAddresses: [notice.to] },
          ...(sender.email ? { ReplyToAddresses: [sender.email] } : {}),
          Content: { Simple: {
            Subject: { Data: notice.subject, Charset: "UTF-8" },
            Body: { Text: { Data: notice.text, Charset: "UTF-8" }, Html: { Data: notice.html, Charset: "UTF-8" } },
          } },
        }));
      }
      results[id] = "sent";
    } catch (e) {
      const err = e as { name?: string; message?: string };
      // In the SES sandbox only verified addresses can be written to.
      results[id] = err.name === "MessageRejected" && /not verified/i.test(err.message ?? "") ? "not_allowed" : "failed";
      console.error("notice not sent", err.name, err.message);
    }
  }
  send(res, 200, { results });
}

async function draft(req: IncomingMessage, res: ServerResponse): Promise<void> {
  if (!aiReady) return send(res, 503, { error: "ai_off" });
  const jwt = /^Bearer (\S+)$/.exec(req.headers.authorization ?? "")?.[1];
  if (!jwt || jwt.split(".").length !== 3) return send(res, 401, { error: "sign_in" });
  let input: { prompt?: unknown; lang?: unknown };
  try { input = (await readJson(req, 4096)) as typeof input; } catch { return send(res, 400, { error: "bad_request" }); }
  const request = typeof input.prompt === "string" ? input.prompt.replace(/\s+/g, " ").trim() : "";
  if (request.length < PROMPT_MIN || request.length > PROMPT_MAX) return send(res, 400, { error: "bad_request" });

  // Recording the request as the caller proves the session and applies the daily limit before anything is spent.
  const recorded = await data(jwt, "ai_drafts", { method: "POST", body: { chars: request.length } });
  if (recorded.status === 401 || recorded.status === 403) return send(res, 401, { error: "sign_in" });
  if (recorded.status >= 300) {
    const message = String((recorded.body as { message?: unknown } | null)?.message ?? "");
    if (message.includes("daily limit")) return send(res, 429, { error: "limit" });
    console.error("draft not recorded", recorded.status, message);
    return send(res, 500, { error: "failed" });
  }
  try {
    const result = await draftPlan(AI_MODEL, request, input.lang === "es" ? "es" : "en");
    if (!result) return send(res, 502, { error: "bad_draft" });
    send(res, 200, { draft: result });
  } catch (e) {
    const err = e as { name?: string; message?: string };
    console.error("draft failed", err.name, err.message);
    send(res, 502, { error: "failed" });
  }
}

/**
 * Vigía's scheduled check: looks at every saved plan with the browser closed and keeps the inbox in step. It is the
 * only place where the server reads across accounts, so it answers only to the scheduler's secret, signs to the
 * backend as this environment's own role (no key is stored) and writes each notice under the owner of its plan.
 */
async function vigiaCheck(req: IncomingMessage, res: ServerResponse): Promise<void> {
  if (!vigiaReady) return send(res, 503, { error: "vigia_off" });
  const given = Buffer.from(String(req.headers["x-vigia-key"] ?? ""));
  const want = Buffer.from(VIGIA_KEY);
  if (given.length !== want.length || !timingSafeEqual(given, want)) return send(res, 401, { error: "not_allowed" });

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const admin = createClient<any>(BACKEND, { awsCredentialsProvider: fromNodeProviderChain() });
  const plans = await admin.from("plans").select("id, owner_id, doc").limit(1000);
  const alerts = await admin.from("vigia_alerts").select("plan_id, commitment_id, status, fingerprint, detail").limit(5000);
  if (plans.error || alerts.error) { console.error("vigia read failed", plans.error?.message, alerts.error?.message); return send(res, 502, { error: "failed" }); }

  const stored = new Map<string, StoredAlert[]>();
  for (const r of alerts.data as Array<{ plan_id: string; commitment_id: string; status: string; fingerprint: string; detail: unknown }>) {
    (stored.get(r.plan_id) ?? stored.set(r.plan_id, []).get(r.plan_id)!).push({ commitmentId: r.commitment_id, status: r.status, fingerprint: r.fingerprint, detail: r.detail });
  }
  const clock = utcMsToLocal(Date.now(), "America/Santiago");
  const total = { plans: 0, watched: 0, inserted: 0, renewed: 0, refreshed: 0, removed: 0, failed: 0 };
  for (const row of plans.data as Array<{ id: string; owner_id: string; doc: unknown }>) {
    total.plans++;
    const had = stored.get(row.id) ?? [];
    if (!isPlan(row.doc)) continue;
    if (!row.doc.commitments?.length && !had.length) continue;
    total.watched++;
    try {
      // An example plan carries its own clock; a real one is looked at now, in the plan's time zone.
      const c = diffAlerts(had, alertsFor(row.doc, row.doc.demoNow ?? clock));
      const stamp = new Date().toISOString();
      for (const a of c.insert) {
        const r = await admin.from("vigia_alerts").insert({ plan_id: row.id, owner_id: row.owner_id, commitment_id: a.commitmentId, status: a.status, fingerprint: a.fingerprint, detail: a.detail, source: "schedule" });
        if (r.error) total.failed++; else total.inserted++;
      }
      for (const a of c.renew) {
        const r = await admin.from("vigia_alerts").update({ status: a.status, fingerprint: a.fingerprint, detail: a.detail, source: "schedule", updated_at: stamp, seen_at: null }).eq("plan_id", row.id).eq("commitment_id", a.commitmentId);
        if (r.error) total.failed++; else total.renewed++;
      }
      for (const a of c.refresh) {
        const r = await admin.from("vigia_alerts").update({ detail: a.detail }).eq("plan_id", row.id).eq("commitment_id", a.commitmentId);
        if (r.error) total.failed++; else total.refreshed++;
      }
      for (const id of c.remove) {
        const r = await admin.from("vigia_alerts").delete().eq("plan_id", row.id).eq("commitment_id", id);
        if (r.error) total.failed++; else total.removed++;
      }
    } catch (e) { total.failed++; console.error("vigia plan failed", row.id, (e as Error).message); }
  }
  console.log("vigia check", JSON.stringify(total));
  send(res, total.failed ? 207 : 200, total);
}

const server = createServer((req, res) => {
  const path = (req.url ?? "").split("?")[0];
  if (req.method === "GET" && path === "/api/health") return send(res, 200, { mail: ready, ai: aiReady, vigia: vigiaReady });
  if (req.method === "POST" && path === "/api/vigia/check") {
    vigiaCheck(req, res).catch((e: unknown) => { console.error("vigia check failed", e); if (!res.headersSent) send(res, 500, { error: "failed" }); });
    return;
  }
  if (req.method === "POST" && path === "/api/draft") {
    draft(req, res).catch((e: unknown) => { console.error("draft failed", e); if (!res.headersSent) send(res, 500, { error: "failed" }); });
    return;
  }
  if (req.method === "POST" && path === "/api/notify") {
    notify(req, res).catch((e: unknown) => { console.error("notify failed", e); if (!res.headersSent) send(res, 500, { error: "failed" }); });
    return;
  }
  send(res, 404, { error: "not_found" });
});

server.listen(Number(process.env.PORT ?? 3001), process.env.HOST ?? "127.0.0.1");
