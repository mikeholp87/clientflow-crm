import { expect, test, type Page } from "@playwright/test";
import { create, newWorkspace } from "./helpers";

async function addContact(page: Page, first: string, email: string) {
  await page.goto("/contacts"); const d = await create(page, "Contact");
  await d.getByLabel("First name").fill(first); await d.getByLabel("Email addresses").fill(email); await d.getByRole("button", { name: "Create contact" }).click(); await expect(d).toBeHidden();
}
const choose = async (page: Page, label: string, text: string) => { await page.getByRole("dialog").getByLabel(label, { exact: true }).click(); await page.getByPlaceholder("Name or email").fill(text); await page.getByRole("option", { name: new RegExp(text) }).click(); };

test("builds a workflow, tests it, publishes it, and it runs in the background", async ({ page }) => {
  await newWorkspace(page); await addContact(page, "Tess", "tess@client.example");
  await page.goto("/workflows"); await page.getByRole("button", { name: "New workflow" }).click();
  await page.getByRole("dialog").getByLabel("Name").fill("Welcome"); await page.getByRole("dialog").getByRole("button", { name: "Create" }).click();
  await expect(page.getByText("Connect the start to a first step.")).toBeVisible();
  await page.getByLabel("Add a step after this one").selectOption("create_task"); await expect(page.getByRole("button", { name: 'Fill in "Tasks, one per line".' })).toBeVisible();
  await page.getByLabel("Tasks, one per line").fill("Welcome {{contact.first_name}}");
  await page.getByLabel("Add a step after this one").selectOption("condition"); await page.getByLabel("Fact").selectOption("contact.email"); await page.getByLabel("Comparison").selectOption("contains"); await page.getByLabel("Value", { exact: true }).fill("vip");
  await page.getByLabel("Add a step when yes").selectOption("add_tag"); await page.getByLabel("Tag", { exact: false }).last().fill("vip");
  await expect(page.getByText("Ready to publish")).toBeVisible(); await expect(page.locator(".react-flow__node")).toHaveCount(4); await expect(page.locator(".react-flow__edge")).toHaveCount(3);
  await page.getByRole("button", { name: "Test", exact: true }).click(); await choose(page, "Contact", "Tess"); await page.getByRole("button", { name: "Run test" }).click();
  await expect(page.getByText("Test, nothing was changed")).toBeVisible(); await expect(page.getByText("Welcome Tess")).toBeVisible();
  await page.goto("/tasks"); await expect(page.getByText("Welcome Tess")).toHaveCount(0);
  await page.goto("/workflows"); await page.getByRole("link", { name: "Welcome" }).click(); await page.getByRole("button", { name: "Publish" }).click(); await expect(page.getByText("Active, version 1")).toBeVisible();
  await addContact(page, "Vera", "vera@vip.example");
  await expect(async () => { await page.goto("/runs"); await expect(page.getByText("Finished")).toBeVisible({ timeout: 1000 }); }).toPass({ timeout: 30_000 });
  await page.goto("/tasks"); await expect(page.getByText("Welcome Vera")).toBeVisible();
});

test("a sequence waits for approval and an unsubscribe ends it", async ({ page, browser }) => {
  await newWorkspace(page);
  await page.goto("/integrations"); await page.getByLabel("Test mailbox address").fill(`me-${Date.now()}@business.example`); await page.getByRole("button", { name: "Add test mailbox" }).click(); await expect(page.getByText("local test mailbox")).toBeVisible();
  await addContact(page, "Nora", "nora@client.example");
  await page.goto("/sequences"); await page.getByRole("button", { name: "New sequence" }).click(); await page.getByRole("dialog").getByLabel("Business").selectOption({ index: 1 }); await page.getByRole("dialog").getByRole("button", { name: "Create" }).click();
  await page.getByLabel("Editing").selectOption({ index: 1 }); await page.getByLabel("Message").fill("Hi {{contact.first_name}}, is there one task you would like to stop doing by hand?"); await page.getByLabel("Subject").fill("A question");
  await page.getByRole("button", { name: "Publish" }).click(); await expect(page.getByText("Active, version 1")).toBeVisible();
  await page.getByRole("button", { name: "Add contact" }).click(); await choose(page, "Contact", "Nora"); await page.getByRole("dialog").getByRole("button", { name: "Add" }).click(); await expect(page.getByText("Added")).toBeVisible();
  await expect(async () => { await page.goto("/runs?view=approval"); await expect(page.getByText("Approve the email in the inbox")).toBeVisible({ timeout: 1000 }); }).toPass({ timeout: 30_000 });
  await page.goto("/inbox?view=drafts"); await page.getByRole("link", { name: /Nora/ }).first().click(); const body = await page.getByText(/To stop these emails/).first().innerText().catch(() => page.locator("textarea").first().inputValue());
  const link = /\/u\/[0-9a-f-]{36}/.exec(body)![0], guest = await (await browser.newContext()).newPage();
  await guest.goto(link); await guest.getByRole("button", { name: "Unsubscribe" }).click(); await expect(guest.getByText("will not send you more email")).toBeVisible();
  await page.goto("/runs"); await expect(page.getByText("The contact opted out")).toBeVisible();
});

test("scenario 3: a consulting inquiry gets a lead score, a reply draft and a follow-up task", async ({ page, request }) => {
  await newWorkspace(page);
  await page.goto("/integrations"); await page.getByLabel("Test mailbox address").fill(`me-${Date.now()}@business.example`); await page.getByRole("button", { name: "Add test mailbox" }).click(); await expect(page.getByText("local test mailbox")).toBeVisible();
  await page.goto("/workflows"); await page.getByRole("button", { name: "New workflow" }).click(); const d = page.getByRole("dialog");
  await d.getByLabel("Start from").selectOption("consulting_lead"); await d.getByLabel("Business").selectOption({ index: 1 }); await d.getByRole("button", { name: "Create" }).click();
  await page.getByRole("button", { name: "Create secret" }).click(); const url = await page.getByLabel("Webhook address", { exact: true }).inputValue(), secret = await page.getByLabel("Webhook secret", { exact: true }).inputValue();
  const post = (token: string) => request.post(url, { headers: { authorization: `Bearer ${token}`, "idempotency-key": "inquiry-1" }, data: { name: "Ida Berg", email: "ida@inquiry.example", company: "Berg Studio" } });
  expect((await post(secret)).status()).toBe(409); await page.getByRole("button", { name: "Publish" }).click(); await expect(page.getByText("Active, version 1")).toBeVisible();
  expect((await post("x".repeat(43))).status()).toBe(401); expect((await post(secret)).status()).toBe(202); expect((await post(secret)).status()).toBe(200);
  await expect(async () => { await page.goto("/runs"); await expect(page.locator("main tbody").getByText("Finished")).toHaveCount(1, { timeout: 1000 }); }).toPass({ timeout: 30_000 });
  await page.locator('main tbody a[href^="/runs/"]').first().click(); await expect(page.getByText("Score", { exact: true })).toBeVisible();
  await page.goto("/tasks"); await expect(page.getByText("Follow up on the consulting inquiry from Ida")).toBeVisible();
  await page.goto("/inbox?view=drafts"); await expect(page.getByText("Ida Berg").first()).toBeVisible();
  await page.goto("/deals"); await expect(page.getByText("Consulting inquiry from Ida Berg").first()).toBeVisible(); await page.goto("/leads"); await expect(page.getByText("Ida Berg").first()).toBeVisible();
});
