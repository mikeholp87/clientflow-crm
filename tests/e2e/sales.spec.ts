import { expect, test, type Page } from "@playwright/test";
import Stripe from "stripe";
import { create, newWorkspace } from "./helpers";

const confirm = async (page: Page, name: string) => { await page.getByRole("button", { name, exact: true }).click(); await page.getByRole("button", { name: "Confirm" }).click(); };
async function company(page: Page, name: string) { const d = await create(page, "Company"); await d.getByLabel("Name", { exact: false }).first().fill(name); await d.getByRole("button", { name: "Create company" }).click(); await expect(page.getByRole("heading", { name })).toBeVisible(); }
async function choose(page: Page, label: RegExp, name: string) { await page.getByRole("dialog").getByLabel(label).click(); await page.getByPlaceholder("Name or domain").fill(name); await page.getByRole("option", { name }).click(); }

test("scenario 4: a sponsorship inquiry is tracked through agreement, deliverables, invoice and payment", async ({ page, browser }) => {
  await newWorkspace(page); await company(page, "Brightmug");
  await page.goto("/sponsorships"); await page.getByRole("button", { name: "New sponsorship" }).click();
  const d = page.getByRole("dialog"); await d.getByLabel(/^Title/).fill("Brightmug spring video"); await choose(page, /^Sponsor/, "Brightmug"); await d.getByLabel("Inquiry text").fill("We would like a 60-second spot."); await d.getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("heading", { name: "Brightmug spring video" })).toBeVisible(); await expect(page.getByText("We would like a 60-second spot.")).toBeVisible();
  await page.getByRole("button", { name: "Edit", exact: true }).click(); await d.getByLabel("Status").selectOption("agreed"); await d.getByRole("button", { name: "Save" }).click(); await expect(page.getByText("Enter the agreed compensation")).toBeVisible();
  await d.getByLabel("Agreed").fill("2500"); for (const [l, v] of [["Approval due", "2030-01-05"], ["Publishing due", "2030-01-15"], ["Rounds of changes", "2"], ["Usage rights", "None"], ["Exclusivity", "None"]]) await d.getByLabel(l).fill(v); await d.getByRole("button", { name: "Save" }).click(); await expect(d).toBeHidden();
  await page.getByLabel(/^Deliverable/).fill("Script for approval"); await page.getByRole("button", { name: "Add deliverable" }).click(); await page.getByLabel("Script for approval done").check(); await expect(page.getByLabel("Script for approval done")).toBeChecked();
  const deal = page.url();

  await page.getByRole("button", { name: "Draft contract" }).click(); await page.getByRole("link", { name: "Draft", exact: true }).click(); await expect(page.getByRole("heading", { name: /Sponsorship agreement/ })).toBeVisible();
  await confirm(page, "Send"); await expect(page.getByText("Fill in [Add your reviewed contract terms] before sending.")).toBeVisible(); await page.keyboard.press("Escape");
  await page.getByLabel("Terms text").fill("Payment within 14 days."); await page.getByRole("button", { name: "Save changes" }).click(); await expect(page.getByRole("button", { name: "Saved" })).toBeVisible(); await confirm(page, "Send");
  const link = await page.getByRole("link", { name: "Preview" }).or(page.getByRole("button", { name: "Preview" })).getAttribute("href");
  // The sponsor has no account.
  const sponsor = await (await browser.newContext()).newPage(); await sponsor.goto(link!); await expect(sponsor.getByText("Payment within 14 days.")).toBeVisible(); await sponsor.getByLabel("Full name").fill("Sam Sponsor"); await sponsor.getByLabel("Email").fill("sam@brightmug.example"); await sponsor.getByRole("button", { name: "Accept contract" }).click(); await expect(sponsor.getByText(/Accepted by Sam Sponsor/)).toBeVisible();

  await page.goto(deal); await expect(page.getByRole("link", { name: "Accepted" })).toBeVisible();
  await page.getByRole("button", { name: "Draft invoice" }).click(); await page.getByRole("link", { name: "Draft, Draft" }).click(); await confirm(page, "Issue"); await expect(page.getByRole("heading", { name: "Invoice INV-0001" })).toBeVisible();
  await page.getByRole("button", { name: "Record payment" }).click(); await expect(d.getByLabel(/^Amount/)).toHaveValue("2500.00"); await d.getByRole("button", { name: "Save" }).click(); await expect(page.getByText("Paid", { exact: true }).first()).toBeVisible();
  await page.goto("/sponsorships?view=report"); await expect(page.getByText("$2,500").first()).toBeVisible();
});

test("scenario 5: the same payment webhook sent twice records revenue once", async ({ page, request }) => {
  await newWorkspace(page); await company(page, "Payer Co");
  await page.goto("/integrations"); await page.getByRole("button", { name: "Connect Stripe for Automojic" }).click();
  const d = page.getByRole("dialog"); await d.getByLabel(/^Restricted key/).fill("rk_live_notallowedhere"); await d.getByRole("button", { name: "Save" }).click(); await expect(page.getByText("Live Stripe keys work only on a production server.")).toBeVisible();
  await d.getByLabel(/^Restricted key/).fill("rk_test_simulated"); await d.getByRole("button", { name: "Save" }).click(); await page.getByRole("button", { name: "Webhook", exact: true }).click();
  const hook = (await d.locator("code").innerText()).trim(), secret = "whsec_simulated"; await d.getByLabel(/^Signing secret/).fill(secret); await d.getByRole("button", { name: "Save" }).click(); await expect(page.getByText("Waiting for first event, test mode")).toBeVisible();

  await page.goto("/invoices"); await page.getByRole("button", { name: "New invoice" }).click(); await d.getByLabel("Business").selectOption({ label: "Automojic" }); await d.getByRole("button", { name: "Create draft" }).click(); await expect(page.getByRole("heading", { name: "Draft invoice" })).toBeVisible();
  await page.getByRole("button", { name: "Choose client" }).click(); await choose(page, /^Company/, "Payer Co"); await d.getByRole("button", { name: "Save" }).click(); await expect(page.getByRole("link", { name: "Payer Co" })).toBeVisible();
  await page.getByRole("button", { name: "Add line" }).click(); await page.getByLabel("Description, line 1").fill("Consulting"); await page.getByLabel("Quantity, line 1").fill("2"); await page.getByLabel("Price, line 1").fill("600"); await page.getByRole("button", { name: "Save changes" }).click(); await expect(page.getByRole("button", { name: "Saved" })).toBeVisible(); await confirm(page, "Issue"); await expect(page.getByRole("heading", { name: "Invoice INV-0001" })).toBeVisible();
  const invoice = page.url().split("/").pop()!, payload = JSON.stringify({ id: "evt_1", object: "event", type: "checkout.session.completed", livemode: false, created: Math.floor(Date.now() / 1000), data: { object: { mode: "payment", payment_status: "paid", payment_intent: "pi_1", amount_total: 120_000, currency: "usd", metadata: { invoice_id: invoice } } } });
  const send = async (s = secret) => { const r = await request.post(hook, { data: payload, headers: { "content-type": "application/json", "stripe-signature": Stripe.webhooks.generateTestHeaderString({ payload, secret: s }) } }); return [r.status(), (await r.json()).result]; };
  expect(await send("whsec_wrong")).toEqual([401, "bad signature"]); expect(await send()).toEqual([200, "recorded"]); expect(await send()).toEqual([200, "duplicate"]);
  await page.reload(); await expect(page.getByText("Stripe", { exact: true })).toHaveCount(1); await page.goto("/payments"); await expect(page.getByRole("row")).toHaveCount(2); await page.goto("/dashboard"); await expect(page.getByRole("link", { name: /^Collected \$1,200/ })).toBeVisible();
});
