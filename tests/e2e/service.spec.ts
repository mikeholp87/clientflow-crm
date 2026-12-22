import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { expect, test } from "@playwright/test";
import { create, mailLink, newWorkspace, PASSWORD, unique } from "./helpers";

let site: Server, html = "";
test.beforeAll(async () => { site = createServer((_, r) => { r.setHeader("content-type", "text/html"); r.end(html); }); await new Promise<void>((ok) => site.listen(0, "127.0.0.1", ok)); });
test.afterAll(() => { site.close(); });

test("a form on another website creates a lead, and the video that brought the visitor is credited", async ({ page, browser }) => {
  await newWorkspace(page);
  await page.goto("/campaigns"); await page.getByRole("button", { name: "New campaign" }).click();
  let dialog = page.getByRole("dialog"); await dialog.getByLabel(/^Name/).fill("Launch"); await dialog.getByLabel("Tracking name").fill("launch"); await dialog.getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("heading", { name: "Launch" })).toBeVisible();
  const home = `http://127.0.0.1:${(site.address() as AddressInfo).port}/pricing`;
  await page.getByRole("button", { name: "New link" }).click(); dialog = page.getByRole("dialog");
  await dialog.getByLabel("Where it will be used").fill("Tutorial description"); await dialog.getByLabel("Page it opens").fill("https://placeholder.example/pricing"); await dialog.getByLabel("YouTube video").fill("https://youtu.be/abc123"); await dialog.getByRole("button", { name: "Save" }).click();
  const link = new URL(await page.getByLabel("Tracked link Tutorial description", { exact: true }).inputValue());

  await page.goto("/forms"); await page.getByRole("button", { name: "New form" }).click(); dialog = page.getByRole("dialog");
  await dialog.getByLabel("Name").fill("Contact form"); await dialog.getByLabel("Start from").selectOption({ label: "Blank form" }); await dialog.getByRole("button", { name: "Create" }).click();
  await expect(page.getByRole("heading", { name: "Contact form" })).toBeVisible();
  await page.getByLabel("Add a question").selectOption({ label: "Choice" }); await page.getByLabel("Label of question 4").fill("Team size"); await page.getByLabel(/^Choices, one per line/).fill("1 to 5\n6 or more");
  await page.getByRole("button", { name: "Save", exact: true }).click(); await expect(page.getByText("Form saved")).toBeVisible();
  await page.getByRole("button", { name: "Publish" }).click(); await expect(page.getByRole("button", { name: "Pause" })).toBeVisible();
  html = `<!doctype html><title>Other site</title><h1>Pricing</h1>${await page.getByLabel("Embed code", { exact: true }).inputValue()}`;

  const visitor = await (await browser.newContext()).newPage(), mail = `lead-${unique()}@x.example`;
  await visitor.goto(home + link.search); const frame = visitor.frameLocator("iframe");
  await frame.getByRole("button", { name: "Send" }).click(); await expect(frame.getByText("Check the marked answers.")).toBeVisible();
  await frame.getByLabel("Name").fill("Vera Visitor"); await frame.getByLabel("Email").fill(mail); await frame.getByLabel("Message").fill("Please call"); await frame.getByLabel("Team size").selectOption("6 or more");
  await frame.getByRole("button", { name: "Send" }).click(); await expect(frame.getByText("Thank you. We received your message.")).toBeVisible();
  expect(await visitor.evaluate(() => localStorage.length)).toBe(0); // no consent was given, so nothing stays in the browser
  await visitor.context().close();

  await page.reload(); await expect(page.getByRole("link", { name: "Vera Visitor" })).toBeVisible();
  await page.goto("/attribution?by=video"); await expect(page.getByRole("row", { name: /youtu\.be\/abc123/ })).toBeVisible(); await expect(page.getByText("This is single-touch attribution.")).toBeVisible();
});

test("a customer uses the portal, and another customer cannot reach their ticket", async ({ page, browser }) => {
  await newWorkspace(page);
  const join = async (first: string) => {
    const email = `portal-${unique()}@test.example`;
    await page.goto("/contacts"); const d = await create(page, "Contact"); await d.getByLabel("First name").fill(first); await d.getByLabel("Email addresses").fill(email); await d.getByRole("button", { name: "Create contact" }).click();
    await page.getByRole("button", { name: "Invite to portal" }).click(); await page.getByRole("dialog").getByRole("button", { name: "Create link" }).click();
    const link = await page.getByLabel("Invitation link", { exact: true }).inputValue(), p = await (await browser.newContext()).newPage();
    await p.goto(link); await p.getByRole("link", { name: "Create an account" }).click(); await p.getByLabel("Name").fill(first); await p.getByLabel("Email").fill(email); await p.getByLabel(/Password/).fill(PASSWORD); await p.getByRole("button", { name: "Create account" }).click();
    await expect(p.getByText("Check your email")).toBeVisible(); await p.goto(await mailLink(email)); await p.getByRole("button", { name: "Open portal" }).click(); await expect(p.getByRole("heading", { name: "Support requests" })).toBeVisible();
    return p;
  };
  const ann = await join("Ann"), bob = await join("Bob");
  await ann.getByText("New support request").click(); await ann.getByLabel("Subject").fill("Export is empty"); await ann.getByLabel("How can we help?").fill("The file has no rows.");
  await ann.getByLabel("Files").setInputFiles({ name: "export.csv", mimeType: "text/csv", buffer: Buffer.from("a,b\n") }); await ann.getByRole("button", { name: "Send request" }).click();
  await expect(ann.getByRole("heading", { name: /Export is empty/ })).toBeVisible(); const url = ann.url(), file = (await ann.getByRole("link", { name: /export\.csv/ }).getAttribute("href"))!;
  expect((await ann.request.get(file)).status()).toBe(200);

  // Bob changes the address by hand: Ann's page, Ann's ticket under his own access, her file, and the staff app.
  const own = new URL(bob.url()).pathname.split("/")[2], ticket = url.split("/").pop();
  for (const path of [new URL(url).pathname, `/portal/${own}/tickets/${ticket}`, file]) expect((await bob.request.get(path)).status(), path).toBe(404);
  await bob.goto("/contacts"); await expect(bob).toHaveURL(/\/portal/);

  await page.goto("/tickets"); await page.getByRole("link", { name: /Export is empty/ }).click(); await expect(page.getByText("The file has no rows.")).toBeVisible();
  await page.getByLabel("Internal note").check(); await page.getByRole("textbox", { name: "Message" }).fill("Known bug, do not tell"); await page.getByRole("button", { name: "Add note" }).click(); await expect(page.getByRole("list", { name: "Conversation" }).getByText("Known bug, do not tell")).toBeVisible();
  await page.getByLabel("Reply in the portal").check(); await page.getByRole("textbox", { name: "Message" }).fill("Please try again now."); await page.getByRole("button", { name: "Send reply" }).click();
  await page.getByRole("button", { name: "Confirm" }).click(); await expect(page.getByLabel("Status")).toHaveValue("awaiting");
  await ann.reload(); await expect(ann.getByText("Please try again now.")).toBeVisible(); await expect(ann.getByText("do not tell")).toHaveCount(0); await expect(ann.getByText("Waiting for your reply")).toBeVisible();
});
