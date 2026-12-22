import { expect, test } from "@playwright/test";
import { create, newWorkspace, unique } from "./helpers";

test("scenario 7: email needs approval, and a follow-up is canceled when the contact replies", async ({ page }) => {
  await newWorkspace(page);
  const tag = unique(), me = `me-${tag}@biz.example`, them = `pat-${tag}@client.example`;
  const caught = async (q: string) => ((await (await fetch(`http://127.0.0.1:54333/api/v1/search?query=${encodeURIComponent(q)}`)).json()).messages as { Subject: string }[]).map((m) => m.Subject);
  await page.goto("/integrations"); await page.getByLabel("Test mailbox address").fill(me); await page.getByRole("button", { name: "Add test mailbox" }).click(); await expect(page.getByText("Connected", { exact: true })).toBeVisible();
  const d = await create(page, "Contact"); await d.getByLabel("First name").fill("Pat"); await d.getByLabel("Email addresses").fill(them); await d.getByRole("button", { name: "Create contact" }).click(); await expect(page.getByRole("heading", { name: "Pat" })).toBeVisible();
  const write = async (subject: string, after?: string) => { const w = page.getByRole("dialog"); await w.getByLabel("Subject").fill(subject); await w.getByLabel("Message").fill("Hi {{first_name}}, a short note."); if (after) { await w.getByLabel("Send after").fill(after); await w.getByLabel("Cancel if they reply first").check(); } await w.getByRole("button", { name: "Save draft" }).click(); await expect(page).toHaveURL(/inbox/); };
  const contact = page.url();
  await page.getByRole("button", { name: "Write email" }).click(); await write("Intro"); await expect(page.getByText("Hi Pat, a short note.")).toBeVisible(); expect(await caught(`to:${them}`)).toEqual([]);
  const approve = async () => { await page.getByRole("button", { name: "Approve and send" }).click(); await page.getByRole("button", { name: "Confirm" }).click(); };
  await approve(); await expect.poll(() => caught(`to:${them}`), { timeout: 15_000 }).toEqual(["Intro"]);
  await page.goto(contact); await page.getByRole("button", { name: "Write email" }).click(); await write("Following up", "2030-01-01T09:00"); await approve(); await expect(page.getByText("Approved, waiting to send")).toBeVisible();
  const followUp = page.url();
  await fetch("http://127.0.0.1:54333/api/v1/send", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ From: { Email: them }, To: [{ Email: me }], Subject: "Re: Intro", Text: "Sounds good" }) });
  await expect(async () => { await page.goto(followUp); await expect(page.getByText("Canceled because the contact replied")).toBeVisible({ timeout: 1000 }); }).toPass({ timeout: 35_000 });
  expect(await caught(`to:${them}`)).toEqual(["Intro"]); await page.goto("/inbox"); await expect(page.getByRole("link", { name: /Pat[\s\S]*Re: Intro/ })).toBeVisible();
});
