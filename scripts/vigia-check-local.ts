/**
 * Proves the scheduled check end to end against the local backend, with no browser anywhere:
 *   1. `aws amplifygen3 local run` (the backend on localhost)
 *   2. `npm run build -w @alinear/api`
 *   3. `node --experimental-strip-types scripts/vigia-check-local.ts`
 * It starts the server itself, saves the example plan for a new user and calls the check as the scheduler would.
 * Invented data only; the user and the plan are removed at the end.
 */
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { createClient } from "@aws-amplifygen3/backend-client-js";
import { createServerAdmin } from "@aws-amplifygen3/auth-js/server";
import { applyOption, assess } from "../apps/web/src/vigia.ts";
import { CASE, reportSlip, vigiaCase } from "../apps/web/src/vigia-case.ts";

const BACKEND = process.env.AMPLIFY_BACKEND_URL ?? "http://localhost:3001";
const PORT = 3099;
const key = randomBytes(24).toString("hex");
const api = `http://127.0.0.1:${PORT}/api`;
const results: Array<[string, boolean, string]> = [];
const check = (name: string, ok: boolean, got: unknown) => { results.push([name, ok, JSON.stringify(got)]); };

const server = spawn(process.execPath, ["apps/api/dist/server.js"], {
  env: { ...process.env, PORT: String(PORT), AMPLIFY_BACKEND_URL: BACKEND, AMPLIFY_BACKEND_PUBLISHABLE_KEY: "hpk_v1.local", VIGIA_CRON_KEY: key, AWS_REGION: "us-east-2" },
  stdio: ["ignore", "inherit", "inherit"],
});
const run = async (k = key) => {
  const r = await fetch(`${api}/vigia/check`, { method: "POST", headers: { "x-vigia-key": k } });
  return { status: r.status, body: (await r.json()) as Record<string, number> };
};

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = createClient<any>(BACKEND, { awsCredentialsProvider: async () => ({ accessKeyId: "local", secretAccessKey: "local" }) });
const admin = createServerAdmin({ baseUrl: `${BACKEND}/auth` });
let userId = "";
let planId = "";
try {
  for (let i = 0; i < 40; i++) { if (await fetch(`${api}/health`).then((r) => r.ok).catch(() => false)) break; await new Promise((r) => setTimeout(r, 250)); }
  const health = (await (await fetch(`${api}/health`)).json()) as { vigia?: boolean };
  check("the server has the check switched on", health.vigia === true, health);

  const email = `vigia-${Date.now()}@example.test`;
  const made = await admin.createUser({ email, password: randomBytes(12).toString("hex"), name: "Vigía check" });
  userId = (made.data as { user?: { id: string } } | null)?.user?.id ?? (made.data as { id?: string } | null)?.id ?? "";
  if (!userId) throw new Error(`user not created: ${JSON.stringify(made.error)}`);

  const { plan, ids } = vigiaCase("es");
  const calm = await db.from("plans").insert({ owner_id: userId, name: plan.name, doc: plan }).select("id");
  planId = (calm.data as Array<{ id: string }> | null)?.[0]?.id ?? "";
  if (!planId) throw new Error(`plan not saved: ${JSON.stringify(calm.error)}`);
  const mine = () => db.from("vigia_alerts").select("commitment_id, status, source, seen_at, owner_id, detail").eq("plan_id", planId);

  check("a wrong key is refused", (await run("x".repeat(48))).status === 401, 401);
  const quiet = await run();
  check("a plan on track gets no notice", quiet.status === 200 && ((await mine()).data as unknown[]).length === 0, quiet.body);

  // The news arrives while nobody is looking: only the saved plan changes.
  const slipped = reportSlip(plan, ids);
  await db.from("plans").update({ doc: slipped }).eq("id", planId);
  const first = await run();
  const rows = (await mine()).data as Array<{ commitment_id: string; status: string; source: string; seen_at: string | null; owner_id: string; detail: { gapMinutes: number; decideEstimate: string } }>;
  check("the check writes one notice, unread, under the plan's owner", first.body.inserted === 1 && rows.length === 1 && rows[0]!.status === "at_risk" && rows[0]!.source === "schedule" && rows[0]!.seen_at === null && rows[0]!.owner_id === userId, { run: first.body, rows: rows.length });
  check("the notice carries the 6 h gap and the limit", rows[0]!.detail.gapMinutes === 360 && rows[0]!.detail.decideEstimate === "2027-01-13T11:00", rows[0]!.detail);

  const again = await run();
  check("the next run repeats nothing", again.body.inserted === 0 && again.body.renewed === 0 && again.body.refreshed === 0 && ((await mine()).data as unknown[]).length === 1, again.body);

  const anon = createClient<any>(BACKEND, "hpk_v1.local");   // eslint-disable-line @typescript-eslint/no-explicit-any
  const peek = await anon.from("vigia_alerts").select("commitment_id");
  check("a visitor without a session reads no notice", !peek.data || (peek.data as unknown[]).length === 0, peek.error?.message ?? peek.data);

  const a = assess(slipped, slipped.commitments![0]!, CASE.now);
  if (a.status !== "at_risk") throw new Error("the case should be at risk");
  await db.from("plans").update({ doc: applyOption(slipped, ids.commitmentA, a.options[0]!) }).eq("id", planId);
  const closed = await run();
  check("once the option is applied the notice goes away", closed.body.removed === 1 && ((await mine()).data as unknown[]).length === 0, closed.body);
} catch (e) {
  check("the run finished", false, (e as Error).message);
} finally {
  if (planId) await db.from("plans").delete().eq("id", planId);
  if (userId) await admin.deleteUser({ userId });
  server.kill();
}
for (const [name, ok, got] of results) console.log(`${ok ? "ok  " : "FAIL"} ${name}${ok ? "" : `  -> ${got}`}`);
process.exit(results.every((r) => r[1]) ? 0 : 1);
