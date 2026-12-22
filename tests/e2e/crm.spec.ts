import { expect, test } from "@playwright/test";
import { create, mailLink, newWorkspace, PASSWORD } from "./helpers";

test("scenario 1: contact, company, deal through stages, task, close", async ({ page }) => {
  await newWorkspace(page);
  let d = await create(page, "Company");
  await d.getByLabel(/Company name/).fill("Larkspur Dental"); await d.getByLabel("Website").fill("larkspur.example"); await d.getByRole("button", { name: "Create company" }).click();
  await expect(page.getByRole("heading", { name: "Larkspur Dental" })).toBeVisible();
  d = await create(page, "Contact");
  await d.getByLabel("First name").fill("Nora"); await d.getByLabel("Last name").fill("Quill"); await d.getByLabel("Email addresses").fill("nora@larkspur.example");
  await d.getByText("Search companies").click(); await page.getByPlaceholder("Name or domain").fill("larks"); await page.getByRole("option", { name: /Larkspur/ }).click();
  await d.getByRole("button", { name: "Create contact" }).click();
  await expect(page.getByRole("heading", { name: "Nora Quill" })).toBeVisible(); await expect(page.getByRole("link", { name: "Larkspur Dental" })).toBeVisible();
  await page.getByRole("button", { name: "New deal" }).click(); d = page.getByRole("dialog");
  await d.getByLabel(/Deal title/).fill("Automation audit"); await d.getByLabel("One-time value").fill("2500.50"); await d.getByRole("button", { name: "Create deal" }).click();
  await expect(page.getByRole("heading", { name: "Automation audit" })).toBeVisible(); await expect(page.getByText("$2,500.50").first()).toBeVisible();
  // Drag on the board, then confirm the move survived a reload.
  await page.goto("/pipelines");
  const card = page.getByRole("button", { name: "Move Automation audit" }), target = page.locator('[data-stage="Qualified"]');
  const from = (await card.boundingBox())!, to = (await target.boundingBox())!;
  await page.mouse.move(from.x + 5, from.y + 5); await page.mouse.down(); await page.mouse.move(from.x + 40, from.y + 20, { steps: 5 }); await page.mouse.move(to.x + 100, to.y + 120, { steps: 10 }); await page.mouse.up();
  await expect(target.getByText("Automation audit")).toBeVisible(); await page.waitForLoadState("networkidle"); await page.reload(); await expect(target.getByText("Automation audit")).toBeVisible();
  await page.getByRole("link", { name: "Automation audit" }).click(); await page.getByRole("button", { name: "Add task" }).click(); d = page.getByRole("dialog");
  await d.getByLabel(/^Task/).fill("Send scope"); await d.getByRole("button", { name: "Create task" }).click(); await page.getByRole("button", { name: "Complete Send scope" }).click(); await expect(page.getByText("Completed: Send scope")).toBeVisible();
  await page.getByRole("button", { name: "Closed Won" }).click(); await expect(page.getByLabel("Delivery status")).toBeVisible(); await expect(page.getByText(/Qualified to Closed Won/)).toBeVisible();
  await page.goto("/dashboard"); await expect(page.getByRole("link", { name: /Signed deal value/ })).toContainText("$2,500.50"); await expect(page.getByRole("link", { name: /Conversion rate/ })).toContainText("100%");
});

test("scenario 2: import a CSV with duplicates", async ({ page }) => {
  await newWorkspace(page);
  const d = await create(page, "Contact"); await d.getByLabel("First name").fill("Original"); await d.getByLabel("Email addresses").fill("dup@import.example"); await d.getByRole("button", { name: "Create contact" }).click(); await expect(page.getByRole("heading", { name: "Original" })).toBeVisible();
  await page.goto("/contacts/import");
  await page.getByLabel("CSV file").setInputFiles({ name: "people.csv", mimeType: "text/csv", buffer: Buffer.from("First Name,Email,City\nReplaced,dup@import.example,Oslo\nFresh,fresh@import.example,Bergen\nAgain,FRESH@import.example,\nBroken,not-an-email,\n") });
  await page.getByRole("button", { name: "Check rows" }).click(); await expect(page.getByText("Row 4: Invalid email address")).toBeVisible();
  await page.getByRole("button", { name: "Import 3 rows" }).click(); await expect(page.getByText(/Import completed\. 1 created, 2 updated, 0 skipped, 1 failed of 4/)).toBeVisible({ timeout: 20_000 });
  await page.goto("/contacts?sort=email&dir=asc"); await expect(page.getByRole("row")).toHaveCount(3); await expect(page.getByRole("link", { name: "Original" })).toBeVisible(); await expect(page.getByRole("link", { name: "Fresh" })).toBeVisible();
  const [file] = await Promise.all([page.waitForEvent("download"), page.getByRole("link", { name: "Export" }).click()]);
  const csv = (await (await file.createReadStream()).toArray()).join(""); expect(csv).toContain("dup@import.example"); expect(csv.trim().split("\r\n")).toHaveLength(3);
});

test("scenario 6: another organization's records are not reachable", async ({ browser }) => {
  const [a, b] = await Promise.all([browser.newPage(), browser.newPage()]);
  await Promise.all([newWorkspace(a), newWorkspace(b)]);
  const d = await create(a, "Contact"); await d.getByLabel("First name").fill("Secretperson"); await d.getByRole("button", { name: "Create contact" }).click(); await a.waitForURL(/contacts\/[0-9a-f-]{36}/);
  const url = new URL(a.url()).pathname;
  await b.goto(url); await expect(b.getByText("Not found")).toBeVisible(); await expect(b.getByText("Secretperson")).toHaveCount(0);
  expect(await (await b.request.get("/api/search?q=secret")).json()).toEqual([]); expect(await (await b.request.get("/api/contacts/export")).text()).not.toContain("Secretperson");
  const anon = await browser.newContext(); expect((await anon.request.get("http://localhost:3000/api/search?q=secret")).status()).toBe(401);
});

test("authentication: sign out, wrong password, reset, sign in, command palette, theme", async ({ page }) => {
  const email = await newWorkspace(page);
  await page.getByRole("button", { name: "Account menu" }).click(); await page.getByRole("menuitem", { name: "Sign out" }).click(); await expect(page).toHaveURL(/login/);
  await page.goto("/contacts"); await expect(page).toHaveURL(/login\?next=%2Fcontacts/);
  await page.getByLabel("Email").fill(email); await page.getByLabel("Password", { exact: true }).fill("wrong-password"); await page.getByRole("button", { name: "Sign in" }).click(); await expect(page.getByText("Email or password is incorrect.")).toBeVisible();
  await page.goto("/forgot-password"); await page.getByLabel("Email").fill(email); await page.getByRole("button", { name: "Send reset link" }).click(); await expect(page.getByText("a reset link is on its way")).toBeVisible();
  await expect.poll(async () => (await (await fetch(`http://127.0.0.1:54333/api/v1/search?query=${encodeURIComponent(`to:${email}`)}`)).json()).messages.length).toBe(2);
  await page.goto(await mailLink(email)); await page.getByLabel(/New password/).fill(`${PASSWORD}-2`); await page.getByRole("button", { name: "Save password" }).click(); await expect(page.getByRole("heading", { name: "All businesses" })).toBeVisible();
  await page.keyboard.press("Control+k"); await page.getByPlaceholder(/Search contacts/).fill("tasks"); await page.getByRole("option", { name: "Tasks" }).click(); await expect(page).toHaveURL(/tasks/);
});

test("every built page renders for a new workspace", async ({ page }) => {
  test.setTimeout(120_000);
  await newWorkspace(page);
  const errors: string[] = []; page.on("pageerror", (e) => errors.push(e.message)); page.on("console", (m) => { if (m.type() === "error") errors.push(`${page.url()} ${m.text()}`); });
  for (const p of ["forms", "landing-pages", "campaigns", "lead-sources", "segments", "attribution", "tickets", "knowledge", "portal-access", "dashboard", "my-day", "notifications", "contacts", "contacts/duplicates", "companies", "leads", "deals", "pipelines", "pipelines?view=forecast", "pipelines/settings", "activities", "tasks", "businesses", "team", "settings", "audit-logs", "inbox", "templates", "meetings", "calendar", "integrations", "products", "quotes", "contracts", "proposals", "invoices", "payments", "subscriptions", "sponsorships", "sponsorships?view=report", "workflows", "sequences", "runs", "jobs", "jobs?view=failed", "webhooks", "assistant", "assistant/usage", "reports", "reports/sales", "reports/revenue", "reports/marketing", "reports/activity", "api-keys", "ai-agents"]) { await page.goto(`/${p}`); await expect(page.locator("main h1")).toBeVisible(); await expect(page.getByText("This page could not load")).toHaveCount(0); }
  expect(errors).toEqual([]);
});
