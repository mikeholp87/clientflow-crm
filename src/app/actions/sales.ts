"use server";
import { z } from "zod";
import { action, slowAction, UserError } from "@/server/action";
import { seal } from "@/server/crypto";
import { createInvoice as addInvoice, invoiceDocument, updateInvoice } from "@/server/sales/billing";
import { createDraft } from "@/server/comms/email";
import { ASSIST, assistSponsorship, sponsorContract, sponsorInvoice } from "@/server/sales/sponsorships";
import { refundStripe } from "@/server/sales/stripe";
import { DOCUMENT, FORMATS, lineTotals, METHODS, SPONSOR_STATUS, SUBSCRIPTION, type Line } from "@/lib/billing";
import { fromLocal, toMinor, today } from "@/lib/format";

const id = z.uuid(), optId = z.preprocess((v) => v || null, id.nullable()), text = (n: number) => z.string().trim().max(n), currency = z.string().regex(/^[A-Z]{3}$/), one = z.object({ id });
const day = z.preprocess((v) => v || null, z.iso.date("Enter a valid date").nullable()), keys = <T extends object>(o: T) => z.enum(Object.keys(o) as [Extract<keyof T, string>, ...Extract<keyof T, string>[]]);
const percent = z.preprocess((v) => (v === "" || v == null ? "0" : String(v)), z.string().trim().regex(/^\d{1,3}(\.\d{1,2})?$/, "Enter a percentage").transform((v) => Math.round(Number(v) * 100)).refine((v) => v <= 10_000, "Use 100% or less"));
const interval = z.preprocess((v) => v || null, z.enum(["month", "quarter", "year"]).nullable());
function amount(v: string, cur: string, what = "amount"): number { const n = toMinor(v, cur); if (n === null) throw new UserError(`Enter the ${what} as a number, such as 1500.`); return n; }

const line = z.object({ product_id: optId, description: text(500).min(1, "Every line needs a description"), quantity: z.string().trim().regex(/^\d{1,8}(\.\d{1,3})?$/, "Enter a quantity").transform(Number).refine((n) => n > 0, "Quantity must be above zero"), price: text(20), discount: percent, tax: percent, interval });
const lines = z.array(line).max(100);
const toLines = (l: z.output<typeof lines>, cur: string): Line[] => l.map(({ price, discount, tax, ...x }) => ({ ...x, unit_minor: amount(price, cur, "price"), discount_bp: discount, tax_bp: tax }));

const product = z.object({ business_id: id, name: text(200).min(1, "Enter a name"), description: text(2000), category: text(100), pricing: z.enum(["one_time", "recurring", "hourly", "package"]), interval, price: text(20), currency, tax: percent });
const productRow = ({ price, tax, interval: every, ...i }: z.output<typeof product>) => { if (i.pricing === "recurring" && !every) throw new UserError("Choose how often it recurs."); return { ...i, interval: i.pricing === "recurring" ? every : null, unit_minor: amount(price, i.currency, "price"), tax_bp: tax }; };
export const saveProduct = action(product.extend({ id: optId }), "products.write", async (tx, { id: p, ...i }, ctx) => {
  const row = productRow(i);
  if (p) await tx`update products set ${tx(row)} where id = ${p} and org_id = ${ctx.orgId}`; else await tx`insert into products ${tx({ ...row, org_id: ctx.orgId })}`;
});
export const archiveProduct = action(one.extend({ archived: z.boolean() }), "products.write", async (tx, i, ctx) => { await tx`update products set archived_at = ${i.archived ? new Date() : null} where id = ${i.id} and org_id = ${ctx.orgId}`; });

const invoice = z.object({ business_id: id, company_id: optId, contact_id: optId, currency, due_on: day, note: text(2000), items: lines });
export const saveInvoice = action(invoice.extend({ id: optId, deal_id: optId }), "invoices.write", async (tx, { id: inv, items, deal_id, ...i }, ctx) => {
  const row = { ...i, items: toLines(items, i.currency).map((l) => ({ ...l, interval: null })) };
  if (!inv) return addInvoice(tx, ctx.orgId, { ...row, deal_id });
  await updateInvoice(tx, ctx.orgId, inv, row); return inv;
});
export const deleteInvoice = action(one, "invoices.write", async (tx, i, ctx) => { await tx`delete from invoices where id = ${i.id} and org_id = ${ctx.orgId} and status = 'draft'`; });
export const issueInvoice = action(one, "invoices.write", async (tx, i) => { await tx`select app.issue_invoice(${i.id})`; });
export const voidInvoice = action(one, "invoices.write", async (tx, i) => { await tx`select app.void_invoice(${i.id})`; });
export const recordPayment = action(z.object({ invoice_id: id, amount: text(20), method: keys(METHODS), received_on: day, note: text(500) }), "invoices.write", async (tx, i, ctx) => {
  const [v] = await tx`select business_id, currency from invoices where id = ${i.invoice_id} and org_id = ${ctx.orgId}`; if (!v) throw new UserError("Invoice not found.");
  const n = amount(i.amount, v.currency), on = i.received_on ?? today(ctx.timezone); if (!n) throw new UserError("Enter an amount above zero.");
  if (on > today(ctx.timezone)) throw new UserError("The payment date is in the future.");
  await tx`insert into payments (org_id, business_id, invoice_id, amount_minor, currency, method, note, received_at) values (${ctx.orgId}, ${v.business_id}, ${i.invoice_id}, ${n}, ${v.currency}, ${i.method}, ${i.note}, ${on === today(ctx.timezone) ? new Date() : fromLocal(`${on}T12:00`, ctx.timezone)})`;
});
export const refundPayment = slowAction(one.extend({ amount: text(20), note: text(500) }), "invoices.write", async (asUser, i, ctx) => {
  const [p] = await asUser((tx) => tx`select business_id, currency, method from payments where id = ${i.id} and org_id = ${ctx.orgId} and kind = 'payment'`); if (!p) throw new UserError("Payment not found.");
  const n = amount(i.amount, p.currency); if (!n) throw new UserError("Enter an amount above zero.");
  if (p.method === "stripe") await refundStripe(asUser, i.id, n);
  else await asUser((tx) => tx`insert into payments (org_id, business_id, refund_of, kind, amount_minor, currency, method, note) values (${ctx.orgId}, ${p.business_id}, ${i.id}, 'refund', ${n}, ${p.currency}, ${p.method}, ${i.note})`);
});
export const saveBillingProfile = action(z.object({ business_id: id, legal_name: text(200), address: text(1000), tax_number: text(100), footer: text(1000), terms_days: z.coerce.number().int().min(0).max(365), tax: percent, prefix: text(12).regex(/^[A-Za-z0-9/_-]*$/, "Use letters, numbers, / _ or -") }), "settings.manage", async (tx, { tax, ...i }, ctx) => {
  const { business_id, ...row } = { ...i, tax_bp: tax };
  await tx`insert into billing_profiles ${tx({ ...row, business_id, org_id: ctx.orgId })} on conflict (business_id) do update set ${tx(row)}`;
});

const subscription = z.object({ business_id: id, company_id: optId, name: text(200).min(1, "Enter a name"), amount: text(20), currency, tax: percent, interval: z.enum(["month", "quarter", "year"]), started_on: day });
export const createSubscription = action(subscription, "invoices.write", async (tx, { amount: a, tax, started_on, ...i }, ctx) => {
  if (!i.company_id) throw new UserError("Choose a company.");
  const start = started_on ?? today(ctx.timezone), n = amount(a, i.currency); if (start < today(ctx.timezone)) throw new UserError("Choose today or a later date for the first invoice.");
  await tx`insert into subscriptions ${tx({ ...i, org_id: ctx.orgId, amount_minor: n, tax_bp: tax, started_on: start, renews_on: start })}`;
});
export const setSubscription = action(one.extend({ status: keys(SUBSCRIPTION) }), "invoices.write", async (tx, i, ctx) => {
  const t = today(ctx.timezone);
  // Resuming skips the periods that passed while paused, so no backlog of invoices appears.
  await tx`update subscriptions set status = ${i.status}, canceled_on = ${i.status === "canceled" ? t : null}, renews_on = case when ${i.status === "active"} then greatest(renews_on, ${t}::date) else renews_on end where id = ${i.id} and org_id = ${ctx.orgId} and source = 'manual' and status <> 'canceled'`;
});
export const linkSubscription = action(one.extend({ company_id: optId }), "invoices.write", async (tx, i) => { await tx`select app.link_subscription(${i.id}, ${i.company_id})`; });

const sections = z.array(z.object({ heading: text(200).min(1, "Every section needs a heading"), body: z.string().max(20_000) })).min(1).max(30), kind = keys(DOCUMENT);
const milestones = z.array(z.object({ label: text(100).min(1, "Every payment needs a name"), percent: z.coerce.number().min(1).max(100), days: z.coerce.number().int().min(0).max(730) })).max(12);
export const saveDocument = action(one.extend({ title: text(200).min(1, "Enter a title"), sections, items: lines, schedule: milestones, currency, expires_on: day }), "proposals.write", async (tx, { id: d, ...i }, ctx) => {
  const items = toLines(i.items, i.currency);
  if (i.schedule.length && Math.round(i.schedule.reduce((n, m) => n + m.percent, 0) * 100) !== 10_000) throw new UserError("The payment schedule must add up to 100%.");
  const row = { title: i.title, sections: tx.json(i.sections), items: tx.json(items), schedule: tx.json(i.schedule), currency: i.currency, total_minor: lineTotals(items).total, expires_on: i.expires_on };
  if (!(await tx`update proposals set ${tx(row as never)} where id = ${d} and org_id = ${ctx.orgId} and status = 'draft' returning 1`).length) throw new UserError("Only drafts can be edited. Revise it first.");
});
export const sendDocument = action(one, "proposals.write", async (tx, i, ctx) => {
  const [p] = await tx`select sections, company_id, contact_id from proposals where id = ${i.id} and org_id = ${ctx.orgId}`, gap = (p?.sections as { body: string }[] | undefined)?.map((s) => s.body.match(/\[[^\]\n]{2,120}\]/)?.[0]).find(Boolean);
  if (p && !p.company_id && !p.contact_id) throw new UserError("Choose the client first.");
  if (gap) throw new UserError(`Fill in ${gap} before sending.`);
  await tx`select app.send_document(${i.id})`;
});
export const setClient = action(one.extend({ kind: z.enum(["document", "invoice"]), company_id: optId, contact_id: optId }), "contacts.read", async (tx, i, ctx) => {
  if (!i.company_id && !i.contact_id) throw new UserError("Choose a company or a contact.");
  const row = { company_id: i.company_id, contact_id: i.contact_id }; // row-level security checks write access to the document or invoice
  if (!(await tx`update ${tx(i.kind === "invoice" ? "invoices" : "proposals")} set ${tx(row)} where id = ${i.id} and org_id = ${ctx.orgId} and status = 'draft' returning 1`).length) throw new UserError("The client can only be changed on a draft you can edit.");
});
/** A draft with the customer link. It is sent only after someone approves it in the inbox. */
export const emailLink = action(one.extend({ kind: z.enum(["document", "invoice"]) }), "email.write", async (tx, i, ctx) => {
  const [r] = i.kind === "invoice" ? await tx`select business_id, contact_id, company_id, share_token, 'invoice ' || number as what, '/i/' as path from invoices where id = ${i.id} and org_id = ${ctx.orgId} and status = 'sent'`
    : await tx`select business_id, contact_id, company_id, share_token, kind || ': ' || title as what, '/d/' as path from proposals where id = ${i.id} and org_id = ${ctx.orgId} and status = 'sent'`;
  if (!r) throw new UserError("Send or issue it first.");
  const contact = r.contact_id ?? (await tx`select id from contacts where company_id = ${r.company_id} and org_id = ${ctx.orgId} and archived_at is null and primary_email is not null order by created_at limit 1`)[0]?.id;
  if (!contact) throw new UserError("Add a contact with an email address first.");
  const [box] = await tx`select id from mailboxes where org_id = ${ctx.orgId} and status = 'connected' order by business_id = ${r.business_id} desc, created_at limit 1`;
  if (!box) throw new UserError("Connect a mailbox on the Integrations page first.");
  return (await createDraft(tx, ctx, { contact_id: contact, mailbox_id: box.id, subject: `Your ${r.what}`.slice(0, 300), body: `Hi {{first_name}},\n\nHere is your ${r.what}:\n${process.env.APP_URL ?? "http://localhost:3000"}${r.path}${r.share_token}\n\n{{signature}}`, send_after: null, cancel_on_reply: false })).thread_id;
});
export const reviseDocument = action(one, "proposals.write", async (tx, i) => { await tx`select app.revise_document(${i.id})`; });
export const createInvoices = action(one, "invoices.write", (tx, i, ctx) => invoiceDocument(tx, ctx, i.id));
export const createDocument = action(z.object({ kind, business_id: id, company_id: optId, contact_id: optId, title: text(200).min(1, "Enter a title"), template_id: optId }), "proposals.write", async (tx, { template_id, ...i }, ctx) => {
  const [t] = template_id ? await tx`select sections from document_templates where id = ${template_id} and org_id = ${ctx.orgId} and kind = ${i.kind}` : [], [b] = await tx`select currency from businesses where id = ${i.business_id}`;
  return (await tx`insert into proposals ${tx({ ...i, org_id: ctx.orgId, currency: b?.currency ?? "USD", sections: tx.json(t?.sections ?? START[i.kind]) } as never)} returning id`)[0].id as string;
});
const s = (heading: string, body: string) => ({ heading, body });
const START = { quote: [s("Summary", "[Describe what this quote covers]"), s("Terms", "[Add your payment terms]")],
  proposal: [s("Client information", "[Who this is for]"), s("Executive summary", "[Two or three sentences]"), s("Current situation", "[What you verified]"), s("Recommended solution", "[What you suggest]"), s("Scope of work", "[What is included and what is not]"), s("Deliverables", "[What the client receives]"), s("Timeline", "[Steps and dates]"), s("Terms", "[Your terms]")],
  contract: [s("Parties", "[Legal names of both parties]"), s("Scope of work", "[What is included]"), s("Payment", "[When and how payment is due]"), s("Terms", "[Add your reviewed contract terms]")] };
export const saveTemplate = action(z.object({ kind, name: text(120).min(1, "Enter a name"), sections }), "proposals.write", async (tx, i, ctx) => { await tx`insert into document_templates (org_id, kind, name, sections) values (${ctx.orgId}, ${i.kind}, ${i.name}, ${tx.json(i.sections)}) on conflict (org_id, kind, name) do update set sections = excluded.sections`; });
export const deleteTemplate = action(one, "proposals.write", async (tx, i, ctx) => { await tx`delete from document_templates where id = ${i.id} and org_id = ${ctx.orgId}`; });

const sponsor = z.object({ business_id: id, company_id: optId, contact_id: optId, title: text(200).min(1, "Enter a title"), agency: text(200), channel: text(200), product: text(200), campaign: text(200), format: keys(FORMATS), status: keys(SPONSOR_STATUS), currency, proposed: text(20), agreed: text(20), affiliate: z.string().trim(), usage_rights: text(1000), exclusivity: text(1000),
  revision_limit: z.preprocess((v) => (v === "" || v == null ? null : v), z.coerce.number().int().min(0).max(100).nullable()), inquiry: text(20_000), approval_due: day, publish_due: day, published_on: day, video_url: z.union([z.literal("").transform(() => null), z.null(), z.url({ protocol: /^https?$/, error: "Enter a full web address" }).max(500)]) });
export const saveSponsorship = action(sponsor.extend({ id: optId }), "sponsorships.write", async (tx, { id: sid, proposed, agreed, affiliate, ...i }, ctx) => {
  const row = { ...i, proposed_minor: proposed ? amount(proposed, i.currency) : null, agreed_minor: agreed ? amount(agreed, i.currency) : null, affiliate_bp: affiliate ? percent.parse(affiliate) : null };
  if (["agreed", "in_production", "published", "completed"].includes(i.status) && row.agreed_minor === null && row.affiliate_bp === null) throw new UserError("Enter the agreed compensation or affiliate commission first.");
  if (sid) { await tx`update sponsorships set ${tx(row)} where id = ${sid} and org_id = ${ctx.orgId}`; return sid; }
  return (await tx`insert into sponsorships ${tx({ ...row, org_id: ctx.orgId })} returning id`)[0].id as string;
});
export const deleteSponsorship = action(one, "sponsorships.write", async (tx, i, ctx) => { await tx`delete from sponsorships where id = ${i.id} and org_id = ${ctx.orgId}`; });
export const addDeliverable = action(z.object({ sponsorship_id: id, label: text(300).min(1, "Describe the deliverable"), due_on: day }), "sponsorships.write", async (tx, i, ctx) => { await tx`insert into sponsorship_deliverables ${tx({ ...i, org_id: ctx.orgId })}`; });
export const setDeliverable = action(one.extend({ done: z.boolean() }), "sponsorships.write", async (tx, i, ctx) => { await tx`update sponsorship_deliverables set done_at = ${i.done ? new Date() : null} where id = ${i.id} and org_id = ${ctx.orgId}`; });
export const deleteDeliverable = action(one, "sponsorships.write", async (tx, i, ctx) => { await tx`delete from sponsorship_deliverables where id = ${i.id} and org_id = ${ctx.orgId}`; });
export const createSponsorContract = action(one, "proposals.write", (tx, i, ctx) => sponsorContract(tx, ctx, i.id));
export const createSponsorInvoice = action(one, "invoices.write", (tx, i, ctx) => sponsorInvoice(tx, ctx, i.id));
export const assist = slowAction(one.extend({ kind: keys(ASSIST), mailbox_id: optId }), "ai.use", (asUser, i, ctx) => assistSponsorship(asUser, ctx, i));

/** Live keys are refused outside production. */
export const connectStripe = action(z.object({ business_id: id, key: text(300).regex(/^(rk|sk)_(test|live)_[A-Za-z0-9_]+$/, "Enter a Stripe key that starts with rk_ or sk_") }), "settings.manage", async (tx, i) => {
  const live = i.key.includes("_live_"), account = crypto.randomUUID();
  if (live && process.env.APP_ENV !== "production") throw new UserError("Live Stripe keys work only on a production server. Use a test key here.");
  await tx`select app.save_stripe(${i.business_id}, ${account}, ${live}, ${seal(i.key, account)}, null)`;
});
export const saveStripeWebhook = action(one.extend({ secret: text(300).regex(/^whsec_\S+$/, "The signing secret starts with whsec_") }), "settings.manage", async (tx, i) => { await tx`select app.save_stripe_webhook(${i.id}, ${seal(i.secret, i.id)})`; });
export const disconnectStripe = action(one, "settings.manage", async (tx, i, ctx) => { await tx`delete from stripe_accounts where id = ${i.id} and org_id = ${ctx.orgId}`; });
