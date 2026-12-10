/**
 * Accounts and saved plans on the AWS Amplify backend (managed Postgres with row level security, sign-in and the Data
 * API). The publishable key in the bundle only grants what the policies in `migrations/` allow: each signed-in user
 * reads and writes their own rows. Without the two build variables the app runs in local mode only.
 */

import { createClient } from "@aws-amplifygen3/backend-client-js";
import type { Key } from "./i18n.ts";
import { sanitizeDraft, type Draft } from "./draft.ts";
import { describeSave, readChanges, readSnapshot, type HistoryEvent } from "./history.ts";
import { isPlan, type Plan } from "./model.ts";
import { alertsFor, diffAlerts, type AlertDetail, type AlertStatus } from "./vigia-alerts.ts";

const url: string = import.meta.env.AMPLIFY_BACKEND_URL ?? "";
const key: string = import.meta.env.AMPLIFY_BACKEND_PUBLISHABLE_KEY ?? "";

export const cloudEnabled = url !== "" && key !== "";
export const MAX_PLANS = 3;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
let client: ReturnType<typeof createClient<any>> | undefined;
function backend() {
  client ??= createClient(url, key);
  return client;
}

export interface CloudUser { id: string; email: string | null; name: string | null }
export interface PlanInfo { id: string; name: string; version: number; updatedAt: string }

interface ErrorLike { code?: string | undefined; status?: number | undefined; message?: string | undefined }
function authError(e: ErrorLike): Key {
  if (e.status === 0) return "errNetwork";
  if (e.code === "INVALID_EMAIL_OR_PASSWORD") return "errCredentials";
  if (e.code === "USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL") return "errExists";
  if (e.code === "PASSWORD_TOO_SHORT") return "errPassword";
  return "errGeneric";
}

function toUser(u: { id: string; email?: string | null; name?: string | null } | null | undefined): CloudUser | null {
  return u ? { id: u.id, email: u.email ?? null, name: u.name ?? null } : null;
}

export async function currentUser(): Promise<CloudUser | null> {
  if (!cloudEnabled) return null;
  const { data } = await backend().auth.getSession();
  return toUser(data?.session?.user);
}

export type AuthResult = { user: CloudUser } | { verify: true } | { error: Key };

export async function signIn(email: string, password: string): Promise<AuthResult> {
  const { error } = await backend().auth.signIn.email({ email, password });
  if (error) return { error: authError(error) };
  const user = await currentUser();
  return user ? { user } : { error: "errGeneric" };
}

export async function signUp(name: string, email: string, password: string): Promise<AuthResult> {
  const { data, error } = await backend().auth.signUp.email({ name, email, password, callbackURL: window.location.origin });
  if (error) return { error: authError(error) };
  // With email verification on, there is no session until the link is opened.
  if (!data?.session) return { verify: true };
  const user = await currentUser();
  return user ? { user } : { verify: true };
}

/** Emails a link to choose a new password. The answer is the same whether or not the address has an account. */
export async function requestReset(email: string): Promise<Key | null> {
  const { error } = await backend().auth.requestPasswordReset({ email, redirectTo: `${window.location.origin}/` });
  return error && (error as ErrorLike).status === 0 ? "errNetwork" : null;
}

/** Sets the new password with the token of the emailed link (valid for one hour, single use). */
export async function resetPassword(token: string, newPassword: string): Promise<Key | null> {
  const { error } = await backend().auth.resetPassword({ token, newPassword });
  if (!error) return null;
  const e = error as ErrorLike;
  return e.status === 0 ? "errNetwork" : e.code === "PASSWORD_TOO_SHORT" ? "errPassword" : "errResetLink";
}

export async function signOut(): Promise<void> {
  await backend().auth.signOut();
}

interface PlanRow { id: string; name: string; version: number; updated_at: string; doc?: unknown }

export async function listPlans(): Promise<PlanInfo[] | null> {
  const { data, error } = await backend().from("plans").select("id, name, version, updated_at").order("updated_at", { ascending: false });
  if (error) return null;
  return (data as PlanRow[]).map((r) => ({ id: r.id, name: r.name, version: r.version, updatedAt: r.updated_at }));
}

/** The account has at most MAX_PLANS plans, so the list can carry each document to show its figures. */
export async function listPlansWithDocs(): Promise<Array<PlanInfo & { plan: Plan | null }> | null> {
  const { data, error } = await backend().from("plans").select("id, name, version, updated_at, doc").order("updated_at", { ascending: false });
  if (error) return null;
  return (data as PlanRow[]).map((r) => ({ id: r.id, name: r.name, version: r.version, updatedAt: r.updated_at, plan: isPlan(r.doc) ? r.doc : null }));
}

export async function loadPlan(id: string): Promise<{ plan: Plan; version: number; shareToken: string | null } | null> {
  const { data, error } = await backend().from("plans").select("id, name, version, updated_at, doc, share_token").eq("id", id).maybeSingle();
  const row = data as (PlanRow & { share_token?: string | null }) | null;
  if (error || !row || !isPlan(row.doc)) return null;
  return { plan: row.doc, version: row.version, shareToken: row.share_token ?? null };
}

/** Turns the read-only link of a plan on (a new random token) or off. The version is not touched: it is not an edit. */
export async function setSharing(id: string, on: boolean): Promise<{ token: string | null } | { error: true }> {
  const token = on ? crypto.randomUUID() : null;
  const { data, error } = await backend().from("plans").update({ share_token: token }).eq("id", id).select("id");
  return error || !(data as unknown[] | null)?.length ? { error: true } : { token };
}

/** A plan shared by link, for a visitor with or without an account. Null when the link is not shared (any more). */
export async function loadShared(token: string): Promise<Plan | null> {
  if (!cloudEnabled || !/^[0-9a-f-]{36}$/i.test(token)) return null;
  const { data, error } = await backend().rpc("shared_plan", { token });
  const row = (Array.isArray(data) ? data[0] : data) as { doc?: unknown } | null | undefined;
  return !error && row && isPlan(row.doc) ? row.doc : null;
}

/** Creates a plan; `limit` when the account already has MAX_PLANS (the database enforces it too). */
export async function createPlan(plan: Plan): Promise<{ id: string } | { error: "limit" | "failed" }> {
  const existing = await listPlans();
  if (existing && existing.length >= MAX_PLANS) return { error: "limit" };
  const { data, error } = await backend().from("plans").insert({ name: plan.name, doc: plan }).select("id");
  const row = (data as Array<{ id: string }> | null)?.[0];
  return error || !row ? { error: "failed" } : { id: row.id };
}

/**
 * Saves with optimistic concurrency: the row is updated only if it still has the version this tab loaded. No row
 * updated means someone else saved first (another tab or device), and nothing is overwritten.
 */
export async function savePlan(id: string, expectedVersion: number, plan: Plan): Promise<{ version: number } | { error: "conflict" | "failed" }> {
  const { data, error } = await backend().from("plans")
    .update({ name: plan.name, doc: plan, version: expectedVersion + 1 })
    .eq("id", id).eq("version", expectedVersion).select("version");
  if (error) return { error: "failed" };
  const row = (data as Array<{ version: number }> | null)?.[0];
  return row ? { version: row.version } : { error: "conflict" };
}

export async function deletePlan(id: string): Promise<boolean> {
  const { error } = await backend().from("plans").delete().eq("id", id);
  return !error;
}

// ------------------------------------------------------------------ team progress

/** A message or a report on a task, from the person it is assigned to or from the plan's owner. */
export interface Update {
  id: string; taskId: string; resourceId: string; author: "member" | "owner"; body: string;
  minutes: number; percent: number | null; date: string | null; applied: boolean; createdAt: string;
}
interface UpdateRow { id: string; task_id: string; resource_id?: string; author: "member" | "owner"; body: string; minutes: number; percent: number | null; work_date: string | null; applied: boolean; created_at: string }
const toUpdate = (r: UpdateRow, resourceId = ""): Update => ({
  id: r.id, taskId: r.task_id, resourceId: r.resource_id ?? resourceId, author: r.author, body: r.body, minutes: r.minutes, percent: r.percent,
  date: r.work_date, applied: r.applied, createdAt: r.created_at,
});

export type NoticeStatus = "sent" | "no_email" | "limit" | "address_limit" | "not_allowed" | "failed";

let health: Promise<{ mail: boolean; ai: boolean }> | undefined;
/** What the server of this deployment can do. Asked once; a deployment without the server answers no to both. */
function serverHealth(): Promise<{ mail: boolean; ai: boolean }> {
  const off = { mail: false, ai: false };
  health ??= !cloudEnabled ? Promise.resolve(off)
    : fetch("/api/health", { headers: { accept: "application/json" } }).then((r) => (r.ok ? r.json() : null))
      .then((j: { mail?: unknown; ai?: unknown } | null) => ({ mail: j?.mail === true, ai: j?.ai === true })).catch(() => off);
  return health;
}
/** Whether notices are emailed by the server; without it the app opens the user's own mail program. */
export const mailAvailable = (): Promise<boolean> => serverHealth().then((h) => h.mail);
/** Whether plans can be drafted with AI (Amazon Bedrock, called by the server). */
export const aiAvailable = (): Promise<boolean> => serverHealth().then((h) => h.ai);

/** Asks the server for a draft of a plan from a description in plain words. Nothing is saved: the caller decides. */
export async function requestDraft(prompt: string, lang: string): Promise<{ draft: Draft } | { error: "limit" | "sign_in" | "failed" }> {
  const { data } = await backend().auth.getSession();
  const token = (data?.session as { access_token?: string } | null | undefined)?.access_token;
  if (!token) return { error: "sign_in" };
  const r = await fetch("/api/draft", { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${token}` }, body: JSON.stringify({ prompt, lang }), signal: AbortSignal.timeout(70000) }).catch(() => null);
  if (!r) return { error: "failed" };
  if (r.status === 429) return { error: "limit" };
  if (r.status === 401) return { error: "sign_in" };
  const body = r.ok ? ((await r.json().catch(() => null)) as { draft?: unknown } | null) : null;
  const draft = sanitizeDraft(body?.draft);
  return draft ? { draft } : { error: "failed" };
}

/** Asks the server to email each person their tasks. The server reads the saved plan itself, so save before calling. */
export async function sendNotices(planId: string, resourceIds: string[], lang: string, today: string): Promise<Record<string, NoticeStatus> | null> {
  const { data } = await backend().auth.getSession();
  const token = (data?.session as { access_token?: string } | null | undefined)?.access_token;
  if (!token) return null;
  const r = await fetch("/api/notify", { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${token}` }, body: JSON.stringify({ planId, resourceIds, lang, today }) }).catch(() => null);
  if (!r || !r.ok) return null;
  const body = (await r.json().catch(() => null)) as { results?: Record<string, NoticeStatus> } | null;
  return body?.results ?? null;
}

export const memberUrl = (token: string): string => `${window.location.origin}/?member=${token}`;

/** Personal links of a plan, by resource id. */
export async function listMemberLinks(planId: string): Promise<Record<string, string> | null> {
  const { data, error } = await backend().from("member_links").select("token, resource_id").eq("plan_id", planId);
  if (error) return null;
  return Object.fromEntries((data as Array<{ token: string; resource_id: string }>).map((r) => [r.resource_id, r.token]));
}

export async function createMemberLink(planId: string, resourceId: string): Promise<string | null> {
  const { data, error } = await backend().from("member_links").insert({ plan_id: planId, resource_id: resourceId }).select("token");
  const row = (data as Array<{ token: string }> | null)?.[0];
  return error || !row ? null : row.token;
}

export async function removeMemberLink(planId: string, resourceId: string): Promise<boolean> {
  const { error } = await backend().from("member_links").delete().eq("plan_id", planId).eq("resource_id", resourceId);
  return !error;
}

export async function listUpdates(planId: string): Promise<Update[] | null> {
  const { data, error } = await backend().from("updates").select("id, task_id, resource_id, author, body, minutes, percent, work_date, applied, created_at").eq("plan_id", planId).order("created_at", { ascending: true });
  return error ? null : (data as UpdateRow[]).map((r) => toUpdate(r));
}

/** The owner's answer in the conversation of a task with the person it is assigned to. */
export async function postAnswer(planId: string, resourceId: string, taskId: string, body: string): Promise<boolean> {
  const { error } = await backend().from("updates").insert({ plan_id: planId, resource_id: resourceId, task_id: taskId, author: "owner", body: body.trim().slice(0, 1000) });
  return !error;
}

/** Marks reports as taken into the plan. */
export async function markApplied(ids: string[]): Promise<boolean> {
  let ok = true;
  for (const id of ids) {
    const { error } = await backend().from("updates").update({ applied: true }).eq("id", id);
    if (error) ok = false;
  }
  return ok;
}

const isToken = (token: string): boolean => /^[0-9a-f-]{36}$/i.test(token);

/** The plan behind a personal link and whose link it is. Null when the link was revoked. */
export async function memberPlan(link: string): Promise<{ plan: Plan; resourceId: string } | null> {
  if (!cloudEnabled || !isToken(link)) return null;
  const { data, error } = await backend().rpc("member_plan", { link });
  const row = (Array.isArray(data) ? data[0] : data) as { doc?: unknown; resource_id?: string } | null | undefined;
  return !error && row && isPlan(row.doc) && row.resource_id ? { plan: row.doc, resourceId: row.resource_id } : null;
}

export async function memberUpdates(link: string, resourceId: string): Promise<Update[] | null> {
  const { data, error } = await backend().rpc("member_updates", { link });
  return error || !Array.isArray(data) ? null : (data as UpdateRow[]).map((r) => toUpdate(r, resourceId));
}

export async function memberPost(link: string, r: { taskId: string; body: string; minutes: number; percent: number | null; date: string | null }): Promise<boolean> {
  const { error } = await backend().rpc("member_post", { link, task: r.taskId, message: r.body.trim().slice(0, 1000), worked: r.minutes, progress: r.percent, worked_on: r.date });
  return !error;
}

// ------------------------------------------------------------------ history

/** Records what a save changed. Best effort: the plan is already saved, so a failure here is not shown as an error. */
export async function addEvent(planId: string, actor: string, e: Pick<HistoryEvent, "changes" | "more" | "after">): Promise<boolean> {
  const { error } = await backend().from("plan_events").insert({ plan_id: planId, actor: actor.slice(0, 120), changes: e.changes, more: e.more, after: e.after });
  return !error;
}

/** The history of a plan, newest first. */
export async function listEvents(planId: string, limit = 200): Promise<HistoryEvent[] | null> {
  const { data, error } = await backend().from("plan_events").select("id, actor, changes, more, after, created_at").eq("plan_id", planId).order("id", { ascending: false }).limit(limit);
  if (error) return null;
  return (data as Array<{ id: number; actor: string; changes: unknown; more: number; after: unknown; created_at: string }>)
    .map((r) => ({ id: String(r.id), actor: r.actor, at: r.created_at, changes: readChanges(r.changes), more: r.more, after: readSnapshot(r.after) }));
}

/** Renames a plan from the list, without opening it: the name lives in the row and in the document, so both change. */
export async function renamePlan(id: string, name: string, actor: string): Promise<boolean> {
  const clean = name.trim().slice(0, 120);
  const cur = await loadPlan(id);
  if (!clean || !cur) return false;
  if (cur.plan.name === clean) return true;
  const next: Plan = { ...cur.plan, name: clean };
  const r = await savePlan(id, cur.version, next);
  if ("error" in r) return false;
  const e = describeSave(cur.plan, next);
  if (e) await addEvent(id, actor, e).catch(() => false);
  return true;
}

// ------------------------------------------------------------------ Vigía's inbox

export interface Alert { planId: string; commitmentId: string; status: AlertStatus; detail: AlertDetail; source: "change" | "schedule"; firstSeen: string; updatedAt: string; seen: boolean }
interface AlertRow { plan_id: string; commitment_id: string; status: AlertStatus; fingerprint: string; detail: AlertDetail; source: "change" | "schedule"; first_seen: string; updated_at: string; seen_at: string | null }

/** The notices of the account, newest first. */
export async function listAlerts(): Promise<Alert[] | null> {
  const { data, error } = await backend().from("vigia_alerts").select("plan_id, commitment_id, status, fingerprint, detail, source, first_seen, updated_at, seen_at").order("updated_at", { ascending: false });
  if (error) return null;
  return (data as AlertRow[]).map((r) => ({ planId: r.plan_id, commitmentId: r.commitment_id, status: r.status, detail: r.detail, source: r.source, firstSeen: r.first_seen, updatedAt: r.updated_at, seen: r.seen_at !== null }));
}

/** Brings the inbox of a plan in step with the plan just saved. Best effort: the scheduled check does the same. */
export async function syncAlerts(planId: string, plan: Plan, now: string): Promise<boolean> {
  const { data, error } = await backend().from("vigia_alerts").select("commitment_id, status, fingerprint, detail").eq("plan_id", planId);
  if (error) return false;
  const stored = (data as Array<{ commitment_id: string; status: string; fingerprint: string; detail: unknown }>).map((r) => ({ commitmentId: r.commitment_id, status: r.status, fingerprint: r.fingerprint, detail: r.detail }));
  if (!stored.length && !plan.commitments?.length) return true;
  const c = diffAlerts(stored, alertsFor(plan, now));
  let ok = true;
  const stamp = new Date().toISOString();
  const at = () => backend().from("vigia_alerts");
  // Whoever is looking at the plan while it changes has seen the news: notices written here are born read.
  for (const a of c.insert) { const r = await at().insert({ plan_id: planId, commitment_id: a.commitmentId, status: a.status, fingerprint: a.fingerprint, detail: a.detail, source: "change", seen_at: stamp }); if (r.error) ok = false; }
  for (const a of c.renew) { const r = await at().update({ status: a.status, fingerprint: a.fingerprint, detail: a.detail, source: "change", updated_at: stamp, seen_at: stamp }).eq("plan_id", planId).eq("commitment_id", a.commitmentId); if (r.error) ok = false; }
  for (const a of c.refresh) { const r = await at().update({ detail: a.detail }).eq("plan_id", planId).eq("commitment_id", a.commitmentId); if (r.error) ok = false; }
  for (const id of c.remove) { const r = await at().delete().eq("plan_id", planId).eq("commitment_id", id); if (r.error) ok = false; }
  return ok;
}

/** Marks the notices of a plan as read, when its owner opens it. */
export async function markAlertsSeen(planId: string): Promise<void> {
  await backend().from("vigia_alerts").update({ seen_at: new Date().toISOString() }).eq("plan_id", planId).is("seen_at", null);
}
