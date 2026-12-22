import { expect, test } from "@playwright/test";
import { newWorkspace } from "./helpers";

test("research from a list becomes a deal, a proposal and a PDF, and AI stays unavailable until it is set up", async ({ page }) => {
  await newWorkspace(page);
  await page.goto("/research"); await page.getByRole("button", { name: "New research" }).click();
  const d = page.getByRole("dialog"); await d.getByLabel(/^Name/).fill("Local shops"); await d.getByLabel("Websites").fill("Corner Shop, https://corner-shop.example"); await d.getByLabel("Estimated deal value").fill("1500"); await d.getByRole("button", { name: "Start research" }).click();
  await expect(page.getByRole("heading", { name: "Local shops" })).toBeVisible();
  // Reserved example domains never resolve, so this proves the worker ran and reported the failure instead of guessing.
  await expect(page.getByText("The website address does not exist.")).toBeVisible({ timeout: 20_000 }); await expect(page.getByText("No evidence yet")).toBeVisible();
  await page.getByLabel("Select Corner Shop").check(); await page.getByRole("button", { name: "Add to pipeline" }).click(); await page.getByRole("button", { name: "Confirm" }).click();
  await page.getByRole("link", { name: "Added" }).click(); await expect(page.getByRole("heading", { name: "Corner Shop" })).toBeVisible();
  await page.getByRole("link", { name: "Opportunity for Corner Shop" }).first().click(); await expect(page.getByText("$1,500").first()).toBeVisible();
  await expect(page.getByRole("button", { name: "Draft proposal with AI" })).toHaveCount(0);
  await page.getByRole("button", { name: "Create proposal" }).click(); await expect(page.getByRole("heading", { name: "Proposal for Corner Shop" })).toBeVisible();
  await page.getByLabel("Summary text").fill("We will improve the shop's website."); await page.getByRole("button", { name: "Save changes" }).click(); await expect(page.getByRole("button", { name: "Saved" })).toBeVisible();
  await page.reload(); await expect(page.getByLabel("Summary text")).toHaveValue("We will improve the shop's website.");
  const pdf = await page.request.get(page.url().replace("/proposals/", "/api/pdf/proposal/")); expect(pdf.headers()["content-type"]).toBe("application/pdf"); expect((await pdf.body()).subarray(0, 5).toString()).toBe("%PDF-");
  await page.goto("/scoring"); await page.getByLabel("Target customer fit (points)").fill("30"); await page.getByRole("button", { name: "Save" }).click(); await expect(page.getByText("The five weights must add up to 100")).toBeVisible();
});
