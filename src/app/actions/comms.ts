"use server";
import { randomBytes } from "node:crypto";
import { z } from "zod";
import { action, UserError } from "@/server/action";
import { createDraft } from "@/server/comms/email";
import { seal } from "@/server/crypto";
import { fromLocal } from "@/lib/format";

const id = z.uuid(), blank = (v: unknown) => (v === "" ? null : v), optId = z.preprocess(blank, id.nullish());
const local = z.preprocess(blank, z.string().regex(/^\d{4}-\d\d-\d\dT\d\d:\d\d$/).nullish());
const subject = z.string().trim().max(300).regex(/^[^\r\n]*$/, "Use one line"), body = z.string().max(50000);
const draftFields = { subject, body, send_after: local, cancel_on_reply: z.boolean().default(false) };

export const saveDraft = action(z.object({ contact_id: id, mailbox_id: id, thread_id: optId, to_address: z.preprocess(blank, z.email().nullish()), ...draftFields }), "email.write", (tx, i, ctx) =>
  createDraft(tx, ctx, { ...i, send_after: i.send_after ? fromLocal(i.send_after, ctx.timezone) : null }));
export const updateDraft = action(z.object({ id, ...draftFields }), "email.write", async (tx, i, ctx) => {
  const rows = await tx`update email_messages set subject = ${i.subject}, body = ${i.body}, send_after = ${i.send_after ? fromLocal(i.send_after, ctx.timezone) : null}, cancel_on_reply = ${i.cancel_on_reply} where id = ${i.id} and status = 'draft' returning 1`;
  if (!rows.length) throw new UserError("This message can no longer be edited.");
});
export const deleteDraft = action(z.object({ id }), "email.write", async (tx, i) => { await tx`delete from email_messages where id = ${i.id} and status = 'draft'`; });
export const approveEmail = action(z.object({ id }), "email.write", async (tx, i) => { await tx`select app.approve_email(${i.id})`; });
export const reopenEmail = action(z.object({ id }), "email.write", async (tx, i) => { await tx`select app.reopen_email(${i.id})`; });
export const setThreadStatus = action(z.object({ id, status: z.enum(["open", "closed"]) }), "email.write", async (tx, i) => { await tx`update email_threads set status = ${i.status} where id = ${i.id}`; });

export const saveTemplate = action(z.object({ id: optId, name: z.string().trim().min(1, "Enter a name").max(120), business_id: optId, category: z.string().trim().max(60).default(""), subject, body }), "email.write", async (tx, { id: tid, ...i }, ctx) => {
  if (tid) await tx`update email_templates set ${tx({ ...i, business_id: i.business_id ?? null })} where id = ${tid} and org_id = ${ctx.orgId}`;
  else await tx`insert into email_templates ${tx({ ...i, business_id: i.business_id ?? null, org_id: ctx.orgId })}`;
});
export const archiveTemplate = action(z.object({ id }), "email.write", async (tx, i) => { await tx`update email_templates set archived_at = now() where id = ${i.id}`; });

export const connectLocal = action(z.object({ business_id: id, address: z.email() }), "email.write", async (tx, i, ctx) => {
  if (process.env.APP_ENV !== "development") throw new UserError("The test mailbox only exists in development.");
  await tx`insert into mailboxes (org_id, business_id, provider, address) values (${ctx.orgId}, ${i.business_id}, 'local', ${i.address})`;
});
export const disconnectMailbox = action(z.object({ id }), "email.write", async (tx, i) => { await tx`select app.disconnect_mailbox(${i.id})`; });
/** Returns the secret once; only its encrypted form is stored. */
export const createCalWebhook = action(z.object({ business_id: id }), "settings.manage", async (tx, i, ctx) => {
  const secret = randomBytes(24).toString("hex"), [{ id: endpoint }] = await tx`insert into webhook_endpoints (org_id, business_id, kind) values (${ctx.orgId}, ${i.business_id}, 'cal') returning id`;
  await tx`select app.set_webhook_secret(${endpoint}, ${seal(secret, endpoint)})`;
  return { url: `${process.env.APP_URL}/api/webhooks/cal/${endpoint}`, secret };
});
export const deleteWebhook = action(z.object({ id }), "settings.manage", async (tx, i) => { await tx`delete from webhook_endpoints where id = ${i.id}`; });

export const saveMeeting = action(z.object({ id: optId, title: z.string().trim().min(1, "Enter a title").max(300), business_id: id, contact_id: optId, starts_at: local, minutes: z.coerce.number().int().min(5).max(1440), location: z.string().trim().max(500).default(""), notes: z.string().max(20000).default("") }), "tasks.write", async (tx, { id: mid, minutes, starts_at, ...i }, ctx) => {
  if (!starts_at) throw new UserError("Choose when the meeting starts.");
  const start = fromLocal(starts_at, ctx.timezone), row = { ...i, contact_id: i.contact_id ?? null, starts_at: start, ends_at: new Date(start.getTime() + minutes * 60_000) };
  if (mid) await tx`update meetings set ${tx(row)} where id = ${mid} and org_id = ${ctx.orgId}`; else await tx`insert into meetings ${tx({ ...row, org_id: ctx.orgId })}`;
});
export const setMeetingStatus = action(z.object({ id, status: z.enum(["scheduled", "completed", "canceled", "no_show"]) }), "tasks.write", async (tx, i) => {
  const [m] = await tx`update meetings set status = ${i.status} where id = ${i.id} and status <> ${i.status} returning *`;
  if (m && i.status === "completed") await tx`insert into activities (org_id, business_id, contact_id, deal_id, type, subject, occurred_at) values (${m.org_id}, ${m.business_id}, ${m.contact_id}, ${m.deal_id}, 'meeting', ${m.title}, least(${m.starts_at}, now()))`;
});
