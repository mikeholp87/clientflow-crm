import { expect, type Page } from "@playwright/test";

const MAIL = `http://127.0.0.1:${process.env.DEV_MAIL_UI_PORT ?? 54333}/api/v1`;
export const PASSWORD = "correct-horse-battery";
export const unique = () => `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
export async function mailLink(to: string): Promise<string> {
  let link = "";
  await expect.poll(async () => {
    const list = await (await fetch(`${MAIL}/search?query=${encodeURIComponent(`to:${to}`)}`)).json();
    if (!list.messages?.length) return "";
    const m = await (await fetch(`${MAIL}/message/${list.messages[0].ID}`)).json();
    return (link = /href="([^"]*verify[^"]*)"/.exec(m.HTML)?.[1].replace(/&amp;/g, "&") ?? "");
  }, { timeout: 15_000 }).not.toBe("");
  return link;
}
/** Real sign-up: form, confirmation email, onboarding. */
export async function newWorkspace(page: Page): Promise<string> {
  const email = `e2e-${unique()}@test.example`;
  await page.goto("/signup");
  await page.getByLabel("Name").fill("Eve Tester"); await page.getByLabel("Email").fill(email); await page.getByLabel(/Password/).fill(PASSWORD);
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page.getByText("Check your email")).toBeVisible();
  await page.goto(await mailLink(email));
  await page.getByLabel("Organization name").fill("E2E Org");
  await page.getByRole("button", { name: "Create workspace" }).click();
  await expect(page.getByRole("heading", { name: "All businesses" })).toBeVisible();
  return email;
}
export async function create(page: Page, kind: string) {
  await page.getByRole("button", { name: "Create", exact: true }).click();
  await page.getByRole("menuitem", { name: kind }).click();
  return page.getByRole("dialog");
}
