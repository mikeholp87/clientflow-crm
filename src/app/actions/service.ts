"use server";
import { createHash, randomBytes } from "node:crypto";
import { z } from "zod";
import { action, slowAction, UserError } from "@/server/action";
import { TICKET_PRIORITY, TICKET_STATUS } from "@/lib/forms";
import { createDraft } from "@/server/comms/email";
import { draftTicketReply, listTickets } from "@/server/service";

const id = z.uuid(), blank = (v: unknown) => (v === "" ? null : v), optId = z.preprocess(blank, id.nullish()), text = (n: number) => z.string().trim().max(n), body = text(50000).min(1, "Write a message");
const saved = (rows: { length: number }) => { if (!rows.length) throw new UserError("That record was not found, or you cannot change it."); };
const priority = z.enum(Object.keys(TICKET_PRIORITY) as [keyof typeof TICKET_PRIORITY]), status = z.enum(Object.keys(TICKET_STATUS) as [keyof typeof TICKET_STATUS]);

export const createTicket = action(z.object({ subject: text(300).min(1, "Enter a subject"), business_id: id, contact_id: optId, company_id: optId, product_id: optId, assignee_id: optId, priority, body: text(50000), from_customer: z.boolean() }), "tickets.write", async (tx, { body: first, from_customer, ...i }, ctx) => {
  const company = i.company_id ?? (i.contact_id ? (await tx`select company_id from contacts where id = ${i.contact_id}`)[0]?.company_id : null) ?? null;
  const [{ id: t }] = await tx`insert into customer_tickets ${tx({ ...i, contact_id: i.contact_id ?? null, company_id: company, product_id: i.product_id ?? null, assignee_id: i.assignee_id ?? null, org_id: ctx.orgId })} returning id`;
  // Typed in by our team, so it is stored as theirs: a note that says whether it repeats what the customer said.
  if (first) await tx`insert into ticket_messages (org_id, ticket_id, kind, body) values (${ctx.orgId}, ${t}, 'note', ${from_customer ? `The customer said:\n${first}` : first})`;
  return t as string;
});
export const updateTicket = action(z.object({ id, status: status.optional(), priority: priority.optional(), assignee_id: optId, product_id: optId }), "tickets.write", async (tx, { id: t, ...i }, ctx) => {
  const row = Object.fromEntries(Object.entries(i).filter(([, v]) => v !== undefined));
  if (Object.keys(row).length) saved(await tx`update customer_tickets set ${tx(row)} where id = ${t} and org_id = ${ctx.orgId} returning 1`);
});
export const editTicket = action(z.object({ id, subject: text(300).min(1, "Enter a subject"), contact_id: optId, company_id: optId }), "tickets.write", async (tx, i, ctx) => saved(await tx`update customer_tickets set subject = ${i.subject}, contact_id = ${i.contact_id ?? null}, company_id = ${i.company_id ?? null} where id = ${i.id} and org_id = ${ctx.orgId} returning 1`));
/** A note stays inside. A reply shows in the portal. Returns the message so files can be attached to it. */
export const addTicketMessage = action(z.object({ id, kind: z.enum(["note", "reply"]), body }), "tickets.write", async (tx, i, ctx) => {
  if (i.kind === "reply" && !(await tx`select 1 from customer_tickets t join portal_access a on a.contact_id = t.contact_id and a.business_id = t.business_id and a.revoked_at is null and a.accepted_at is not null where t.id = ${i.id}`).length) throw new UserError("This customer has not joined the portal, so they would not see the reply. Send it by email.");
  return (await tx`insert into ticket_messages (org_id, ticket_id, kind, body) values (${ctx.orgId}, ${i.id}, ${i.kind}, ${i.body}) returning id`)[0].id as string;
});
/** The person pressing Send is the approval. The email joins the ticket when it has really been sent. */
export const emailTicketReply = action(z.object({ id, mailbox_id: id, body }), "email.write", async (tx, i, ctx) => {
  if (!ctx.permissions.includes("tickets.write")) throw new UserError("You do not have permission to do that.");
  const [t] = await listTickets(tx, ctx, { id: i.id });
  if (!t?.contact_id) throw new UserError("Link this ticket to a contact with an email address first.");
  const d = await createDraft(tx, ctx, { contact_id: t.contact_id, mailbox_id: t.mailbox_id ?? i.mailbox_id, thread_id: t.thread_id, subject: t.thread_id ? `Re: ${t.subject}` : `[#${t.number}] ${t.subject}`, body: i.body, send_after: null, cancel_on_reply: false });
  if (!t.thread_id) await tx`update customer_tickets set thread_id = ${d.thread_id} where id = ${t.id}`;
  await tx`select app.approve_email(${d.id})`;
});
export const draftReply = slowAction(z.object({ id }), "ai.use", (asUser, i, ctx) => draftTicketReply(asUser, ctx, i.id));
export const ticketFromThread = action(z.object({ thread_id: id }), "tickets.write", async (tx, i) => (await tx`select app.ticket_from_thread(${i.thread_id}) as r`)[0].r as string);
export const setMailboxTickets = action(z.object({ id, on: z.boolean() }), "email.write", async (tx, i, ctx) => saved(await tx`update mailboxes set create_tickets = ${i.on} where id = ${i.id} and org_id = ${ctx.orgId} returning 1`));

export const saveArticle = action(z.object({ id: optId, title: text(200).min(1, "Enter a title"), business_id: id, product_id: optId, category: text(60), body: text(100000).min(1, "Write the article"), visibility: z.enum(["internal", "public"]), status: z.enum(["draft", "published", "archived"]) }), "knowledge.write", async (tx, { id: a, ...i }, ctx) => {
  const row = { ...i, product_id: i.product_id ?? null };
  if (row.product_id && !(await tx`select 1 from products where id = ${row.product_id} and business_id = ${row.business_id}`).length) throw new UserError("Choose a product of the same business.");
  if (a) { saved(await tx`update knowledge_articles set ${tx(row)} where id = ${a} and org_id = ${ctx.orgId} returning 1`); return a; }
  return (await tx`insert into knowledge_articles ${tx({ ...row, org_id: ctx.orgId })} returning id`)[0].id as string;
});

/** Returns the link once. Only its hash is stored, and only the invited address can use it. */
export const invitePortal = action(z.object({ contact_id: id, business_id: id, email: z.email("Choose an email address"), whole_company: z.boolean() }), "portal.manage", async (tx, i) => {
  const token = randomBytes(32).toString("base64url");
  await tx`select app.invite_to_portal(${i.contact_id}, ${i.business_id}, ${i.email}, ${i.whole_company}, ${createHash("sha256").update(token).digest("hex")})`;
  return `${process.env.APP_URL}/portal/invite/${token}`;
});
export const revokePortal = action(z.object({ id }), "portal.manage", async (tx, i) => { await tx`select app.revoke_portal(${i.id})`; });
export const postUpdate = action(z.object({ deal_id: id, body: text(5000).min(1, "Write an update") }), "portal.manage", async (tx, i, ctx) => {
  const [d] = await tx`select business_id from deals where id = ${i.deal_id} and org_id = ${ctx.orgId}`;
  if (!d) throw new UserError("Deal not found.");
  await tx`insert into project_updates (org_id, business_id, deal_id, body) values (${ctx.orgId}, ${d.business_id}, ${i.deal_id}, ${i.body})`;
});
export const deleteUpdate = action(z.object({ id }), "portal.manage", async (tx, i, ctx) => saved(await tx`delete from project_updates where id = ${i.id} and org_id = ${ctx.orgId} returning 1`));
export const shareFile = action(z.object({ id, shared: z.boolean() }), "portal.manage", async (tx, i, ctx) => saved(await tx`update files set shared = ${i.shared} where id = ${i.id} and org_id = ${ctx.orgId} returning 1`));
export const deleteFile = action(z.object({ id }), "contacts.write", async (tx, i, ctx) => saved(await tx`delete from files where id = ${i.id} and org_id = ${ctx.orgId} returning 1`));
