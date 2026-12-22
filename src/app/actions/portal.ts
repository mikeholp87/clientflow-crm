"use server";
import { createHash } from "node:crypto";
import { redirect } from "next/navigation";
import { z } from "zod";
import { toMessage, type Result } from "@/server/action";
import { getVerifiedUser } from "@/server/context";
import { withUser, type Tx } from "@/server/db";
import { limited } from "@/server/limit";
import type { FormState } from "./auth";

const id = z.uuid(), body = z.string().trim().min(1, "Write a message").max(20000, "Use 20,000 characters or fewer");
async function run<S extends z.ZodType, T>(schema: S, raw: unknown, fn: (tx: Tx, i: z.output<S>) => Promise<T>): Promise<Result<T>> {
  const user = await getVerifiedUser(), p = schema.safeParse(raw);
  if (!user) return { ok: false, error: "Your session has expired. Sign in again." };
  if (!p.success) return { ok: false, error: p.error.issues[0].message };
  if (await limited("portal", user.id, 40)) return { ok: false, error: "Too many messages. Wait 15 minutes and try again." };
  try { return { ok: true, data: await withUser(user.id, (tx) => fn(tx, p.data)) }; } catch (e) { return { ok: false, error: toMessage(e) }; }
}
const open = z.object({ access: id, key: id, subject: z.string().trim().min(1, "Enter a subject").max(300), body });
export const openTicket = async (raw: z.input<typeof open>) => run(open, raw, async (tx, i) => {
  const t = (await tx`select app.portal_open_ticket(${i.access}, ${i.key}, ${i.subject}, ${i.body}) as r`)[0].r as string;
  return { ticket: t, message: (await tx`select app.portal_ticket(${i.access}, ${t}) as r`)[0].r.messages[0].id as string };
});
const reply = z.object({ access: id, ticket: id, body });
export const replyTicket = async (raw: z.input<typeof reply>) => run(reply, raw, async (tx, i) => ({ message: (await tx`select app.portal_reply(${i.access}, ${i.ticket}, ${i.body}) as r`)[0].r as string }));

export async function acceptPortal(_: FormState, form: FormData): Promise<FormState> {
  const user = await getVerifiedUser();
  if (!user) redirect("/login");
  let access: string;
  try { access = await withUser(user.id, async (tx) => (await tx`select app.accept_portal(${createHash("sha256").update(String(form.get("token") ?? "")).digest("hex")}) as r`)[0].r); }
  catch (e) { return { error: toMessage(e) }; }
  redirect(`/portal/${access}`);
}
