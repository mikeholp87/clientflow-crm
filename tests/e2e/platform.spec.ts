import { readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { create, newWorkspace } from "./helpers";

async function makeKey(page: Page, name: string, extra: string[] = []): Promise<string> {
  await page.goto("/api-keys"); await page.getByRole("button", { name: "New key" }).click(); const d = page.getByRole("dialog");
  await d.getByLabel("Name").fill(name); for (const x of extra) await d.getByLabel(x).check(); await d.getByRole("button", { name: "Create key" }).click();
  const token = await d.getByLabel("New API key").inputValue(); await page.keyboard.press("Escape"); return token;
}
test("an API key reads by default, writes when allowed, and stops when revoked", async ({ page, request }) => {
  await newWorkspace(page); const reader = await makeKey(page, "Reader"), writer = await makeKey(page, "Writer", ["Add and change contacts and companies"]);
  const call = (token: string, data?: object) => { const o = { headers: { authorization: `Bearer ${token}` } }; return data ? request.post("/api/v1/contacts", { ...o, data }) : request.get("/api/v1/contacts", o); };
  expect((await call(reader)).status()).toBe(200); expect((await call(reader, { first_name: "No" })).status()).toBe(403); expect((await call(writer, { first_name: "Remote", last_name: "Person" })).status()).toBe(201);
  expect((await request.get("/api/v1/contacts")).status()).toBe(401); expect((await page.request.get("/api/v1/contacts")).status()).toBe(401);
  await page.goto("/contacts"); await expect(page.getByText("Remote Person")).toBeVisible();
  await page.goto("/ai-agents"); await expect(page.getByText("Writer added to contacts").first()).toBeVisible(); await expect(page.getByText("claude mcp add --transport http")).toBeVisible();
  const mcp = await request.post("/api/mcp", { headers: { authorization: `Bearer ${reader}`, accept: "application/json, text/event-stream" }, data: { jsonrpc: "2.0", id: 1, method: "tools/list", params: {} } }); expect(mcp.status()).toBe(200); expect(await mcp.text()).toContain("search_contacts"); expect(await mcp.text()).not.toContain("create_contact");
  await page.goto("/api-keys"); await page.getByRole("button", { name: "Revoke Writer" }).click(); await page.getByRole("button", { name: "Confirm" }).click(); await expect(page.getByRole("dialog")).toBeHidden(); await expect(page.getByText("Reader", { exact: false }).first()).toBeVisible(); await expect(page.locator("li", { hasText: "Writer" })).toHaveCount(0);
  expect((await call(writer)).status()).toBe(401);
  await page.getByText("Search contacts").click(); await expect(page.getByText("Needs contacts.read").first()).toBeVisible();
});
test("builds a custom report, saves it, exports it and opens ready-made ones", async ({ page }) => {
  await newWorkspace(page); await page.goto("/deals");
  for (const [title, value] of [["Alpha", "1200"], ["Beta", "800"]]) { const d = await create(page, "Deal"); await d.getByLabel("Title").fill(title); await d.getByLabel("Value", { exact: false }).first().fill(value); await d.getByRole("button", { name: "Create deal" }).click(); await expect(d).toBeHidden(); }
  await page.goto("/reports"); await page.getByRole("combobox", { name: "Per", exact: true }).selectOption("pipeline"); await page.getByRole("button", { name: "Show" }).click();
  await expect(page.getByRole("heading", { name: "Deal value by pipeline" })).toBeVisible(); await expect(page.getByRole("cell", { name: "$2,000.00" })).toBeVisible();
  const got = page.waitForEvent("download"); await page.getByRole("link", { name: "Download Deal value by pipeline as CSV" }).click(); expect(readFileSync((await (await got).path())!, "utf8")).toContain("2000");
  const pdf = page.waitForEvent("download"); await page.getByRole("link", { name: "Download Deal value by pipeline as PDF" }).click(); expect(readFileSync((await (await pdf).path())!).subarray(0, 5).toString()).toBe("%PDF-");
  await page.getByRole("button", { name: "Save Deal value by pipeline" }).click(); await page.getByRole("dialog").getByLabel("Name").fill("Weekly value"); await page.getByRole("dialog").getByLabel("Run by itself").selectOption("weekly"); await page.getByRole("dialog").getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("heading", { name: "Weekly value" })).toBeVisible(); await expect(page.getByText(/Every week, next/)).toBeVisible();
  for (const g of ["Sales analytics", "Revenue analytics", "Marketing reports", "Sponsorship reports", "Activity reports", "AI and automation reports"]) { await page.goto("/reports"); await page.getByRole("navigation", { name: "Views" }).getByRole("link", { name: g }).click(); await expect(page.getByRole("heading", { level: 1, name: g })).toBeVisible(); expect(await page.getByRole("link", { name: /as CSV$/ }).count()).toBeGreaterThan(1); }
});
test("shows honest integration states, and an owner can export and delete the workspace", async ({ page }) => {
  await newWorkspace(page); await page.goto("/integrations");
  await expect(page.getByText("Connected", { exact: true })).toHaveCount(0); await page.getByText("Slack", { exact: true }).click(); await expect(page.getByText("Needs a Slack app.")).toBeVisible();
  await page.goto("/webhooks"); await page.getByRole("button", { name: "Approve an address" }).click(); const d = page.getByRole("dialog"); await d.getByLabel("Name").fill("Hook"); await d.getByLabel("Address").fill("https://hook.example.com/in"); await d.getByRole("button", { name: "Save" }).click(); await page.getByRole("button", { name: "Events for Hook" }).click(); await page.getByLabel("Contact created").check(); await page.getByRole("dialog").getByRole("button", { name: "Save" }).click(); await expect(page.getByText("Events: Contact created")).toBeVisible();
  await page.goto("/team"); await expect(page.getByText("Role permissions")).toBeVisible();
  await page.goto("/settings"); const got = page.waitForEvent("download"); await page.getByRole("link", { name: "Download export" }).click(); const text = readFileSync((await (await got).path())!, "utf8"); expect(text).toContain('"table":"businesses"'); expect(text).not.toContain("token_hash");
  await page.getByLabel("Type E2E Org to confirm").fill("Wrong"); await page.getByRole("button", { name: "Delete workspace" }).click(); await expect(page.getByText("The name does not match")).toBeVisible();
  await page.getByLabel("Type E2E Org to confirm").fill("E2E Org"); await page.getByRole("button", { name: "Delete workspace" }).click(); await expect(page.getByLabel("Organization name")).toBeVisible();
});
