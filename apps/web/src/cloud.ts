/**
 * Accounts and saved plans on the AWS Amplify backend (managed Postgres with row level security, sign-in and the Data
 * API). The publishable key in the bundle only grants what the policies in `migrations/` allow: each signed-in user
 * reads and writes their own rows. Without the two build variables the app runs in local mode only.
 */

import { createClient } from "@aws-amplifygen3/backend-client-js";
import type { Key } from "./i18n.ts";
import { isPlan, type Plan } from "./model.ts";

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
