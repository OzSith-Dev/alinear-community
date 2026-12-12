// One-off check of the Vigía inbox against the deployed preview, with a preview test account.
// Usage: node scripts/vigia-check-preview.mjs <accounts.json> <env file with VIGIA_CRON_KEY>
import { chromium } from "@playwright/test";
import { readFileSync } from "node:fs";

const acc = JSON.parse(readFileSync(process.argv[2], "utf8"));
const key = /^VIGIA_CRON_KEY=(.+)$/m.exec(readFileSync(process.argv[3], "utf8"))[1].trim();
const url = acc.url, user = acc.users[0];
const out = [];
const ok = (name, pass, extra = "") => { out.push(`${pass ? "PASS" : "FAIL"} ${name}${extra ? " — " + extra : ""}`); };
const check = async () => (await fetch(`${url}/api/vigia/check`, { method: "POST", headers: { "x-vigia-key": key } })).json();

const b = await chromium.launch();
const p = await (await b.newContext({ viewport: { width: 1500, height: 1000 }, locale: "en-US" })).newPage();
p.setDefaultTimeout(20000);
try {
  await p.addInitScript(() => localStorage.setItem("alinear.tour", "1"));
  await p.goto(url);
  await p.getByRole("button", { name: /sign in|already have an account/i }).first().click();
  await p.locator('input[type="email"]').fill(user.email);
  await p.locator('input[type="password"]').fill(user.password);
  await p.locator('input[type="password"]').press("Enter");
  await p.getByRole("button", { name: "New plan", exact: true }).first().click();
  await p.getByRole("button", { name: "Lookout" }).click();
  p.once("dialog", (d) => void d.accept());
  await p.getByRole("button", { name: "Load the example" }).click();
  const delivery = p.locator(".vg-card").nth(0);
  await delivery.locator("summary").click();
  const left = delivery.locator(".vg-left input").first();
  await left.fill("10");
  await left.press("Enter");
  await delivery.getByText("You are still in time").waitFor();
  ok("card at risk on the deployed app", true);
  await p.waitForTimeout(5000); // let the save and the alert sync finish
  const before = await check();
  ok("scheduled check sees the commitment and adds no duplicate", before.watched >= 1 && before.inserted === 0 && before.failed === 0, JSON.stringify(before));
  await p.locator(".avatar").first().click();
  await p.getByRole("menuitem", { name: "My plans" }).click();
  const inbox = p.locator(".panel.inbox");
  await inbox.waitFor();
  const text = await inbox.innerText();
  ok("inbox lists the notice", /6 h do not fit/.test(text) && /Found when the plan changed/.test(text), text.replace(/\s+/g, " ").slice(0, 260));
  await p.screenshot({ path: "test-results/preview-inbox.png", fullPage: true });
  await inbox.getByRole("button", { name: "See the options" }).first().click();
  const card = p.locator(".vg-card").nth(0);
  await card.getByRole("button", { name: "Approve" }).first().click();
  await card.getByText("On track").waitFor();
  await p.waitForTimeout(5000);
  const after = await check();
  ok("after approving, the scheduled check has nothing to add", after.inserted === 0 && after.failed === 0, JSON.stringify(after));
  await p.locator(".avatar").first().click();
  await p.getByRole("menuitem", { name: "My plans" }).click();
  await p.locator("table.plans").waitFor();
  await p.waitForTimeout(1500);
  ok("the notice is gone from the inbox", (await p.locator(".panel.inbox li, .panel.inbox .vg-kicker").count()) === 0);
} catch (e) {
  ok("run", false, String(e).split("\n")[0]);
  await p.screenshot({ path: "test-results/preview-fail.png", fullPage: true }).catch(() => {});
}
await b.close();
console.log(out.join("\n"));
process.exit(out.some((l) => l.startsWith("FAIL")) ? 1 : 0);
