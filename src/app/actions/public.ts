"use server";
import { redirect } from "next/navigation";
import { z } from "zod";
import type { Result } from "@/server/action";
import { UserError } from "@/server/errors";
import { limited } from "@/server/limit";
import { readAnswers, readVisits } from "@/lib/forms";
import { publicForm, submitForm } from "@/server/marketing";
import { answerDocument, asPublic, payInvoice } from "@/server/sales/stripe";

const token = z.string().regex(/^[0-9a-f]{64}$/), SLOW = "Too many attempts. Wait 15 minutes and try again.";
const RESULT: Record<string, string> = { closed: "This document was already answered or withdrawn. Reload the page.", expired: "This document has expired. Ask for a new one.", changed: "This document has changed. Reload the page and read it again.", invalid: "Enter your full name." };
const answer = z.object({ token, yes: z.boolean(), version: z.number().int(), name: z.string().trim().min(2, "Enter your full name").max(200), email: z.email("Enter a valid email address").max(254) });
export async function answerPublic(input: z.input<typeof answer>): Promise<Result<null>> {
  const p = answer.safeParse(input); if (!p.success) return { ok: false, error: p.error.issues[0].message };
  if (await limited("answer", p.data.token, 10)) return { ok: false, error: SLOW };
  const r = await answerDocument(p.data.token, p.data.yes, p.data.name, p.data.email, p.data.version);
  return RESULT[r] ? { ok: false, error: RESULT[r] } : { ok: true, data: null };
}
export async function payPublic(input: string): Promise<Result<null>> {
  const t = token.safeParse(input); if (!t.success) return { ok: false, error: "Invoice not found." };
  if (await limited("pay", t.data, 10)) return { ok: false, error: SLOW };
  let url: string;
  try { url = await payInvoice(t.data, process.env.APP_URL ?? "http://localhost:3000"); }
  catch (e) { if (!(e instanceof UserError)) console.error("checkout failed:", e instanceof Error ? e.message : e); return { ok: false, error: e instanceof UserError ? e.message : "The payment page could not be opened. Try again or contact the sender." }; }
  redirect(url);
}
export async function unsubscribePublic(input: string): Promise<Result<null>> {
  const t = z.uuid().safeParse(input); if (!t.success) return { ok: false, error: "This link is not valid." };
  if (await limited("unsubscribe", t.data, 10)) return { ok: false, error: SLOW };
  return (await asPublic(async (tx) => (await tx`select app.unsubscribe(${t.data}) as n`)[0].n)) ? { ok: true, data: null } : { ok: false, error: "This link is not valid." };
}

const submission = z.object({ form: z.uuid(), key: z.uuid(), page: z.uuid().nullable(), answers: z.record(z.string().max(60), z.union([z.string().max(6000), z.boolean()])), visits: z.unknown(), trap: z.string().max(500) });
export async function submitPublic(input: z.input<typeof submission>): Promise<Result<null>> {
  const p = submission.safeParse(input); if (!p.success) return { ok: false, error: "Something in the form is too long." };
  if (p.data.trap) return { ok: true, data: null }; // only software fills in the hidden box
  const form = await publicForm(p.data.form); if (!form) return { ok: false, error: "This form is closed." };
  const a = readAnswers(form.fields, p.data.answers); if (!a.ok) return { ok: false, error: "Check the marked answers.", fields: a.errors };
  if (await limited("form", `${form.id}:${a.data.email}`, 5)) return { ok: false, error: SLOW };
  try { return (await submitForm(form.id, p.data.key, a.data, readVisits(p.data.visits), p.data.page)) === "closed" ? { ok: false, error: "This form is closed." } : { ok: true, data: null }; }
  catch (e) { console.error("form submission failed:", e instanceof Error ? e.message : e); return { ok: false, error: "Your answers could not be saved. Try again." }; }
}
export async function countView(page: string): Promise<void> {
  if (z.uuid().safeParse(page).success && !(await limited("view", page, 1000))) await asPublic((tx) => tx`select app.count_view(${page})`);
}
