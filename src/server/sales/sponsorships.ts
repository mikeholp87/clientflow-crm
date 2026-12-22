import "server-only";
import { z } from "zod";
import type { AsUser } from "../action";
import type { Tx } from "../db";
import { UserError } from "../errors";
import type { Scope } from "../crm/contacts";
import { createDraft } from "../comms/email";
import { ask, type AiCall } from "../revenue/ai";
import { FORMATS } from "@/lib/billing";
import { money, today } from "@/lib/format";
import { createInvoice } from "./billing";

export type Sponsorship = { id: string; business_id: string; business: string; company_id: string | null; sponsor: string | null; contact_id: string | null; contact: string | null; deal_id: string | null; contract_id: string | null; contract_status: string | null; invoice_id: string | null; invoice_number: string | null; invoice_status: string | null; invoice_total: number | null; invoice_paid: number | null; invoice_due: string | null; paid_on: Date | null;
  title: string; agency: string; channel: string; product: string; campaign: string; format: keyof typeof FORMATS; status: string; currency: string; proposed_minor: number | null; agreed_minor: number | null; affiliate_bp: number | null; usage_rights: string; exclusivity: string; revision_limit: number | null; inquiry: string; approval_due: string | null; publish_due: string | null; published_on: string | null; video_url: string | null; created_at: Date; open_deliverables: number };
export type Deliverable = { id: string; label: string; due_on: string | null; done_at: Date | null };
export const listSponsorships = async (tx: Tx, ctx: Scope, id?: string): Promise<Sponsorship[]> => [...(await tx<Sponsorship[]>`select s.*, s.approval_due::text, s.publish_due::text, s.published_on::text, b.name as business, c.name as sponsor, coalesce(nullif(k.full_name,''), k.primary_email::text) as contact, d.status as contract_status,
    i.number as invoice_number, i.status as invoice_status, i.total_minor as invoice_total, i.paid_minor as invoice_paid, i.due_on::text as invoice_due, (select max(received_at) from payments p where p.invoice_id = i.id and p.kind = 'payment') as paid_on,
    (select count(*) from sponsorship_deliverables x where x.sponsorship_id = s.id and x.done_at is null) as open_deliverables
  from sponsorships s join businesses b on b.id = s.business_id left join companies c on c.id = s.company_id left join contacts k on k.id = s.contact_id left join proposals d on d.id = s.contract_id left join invoices i on i.id = s.invoice_id
  where s.org_id = ${ctx.orgId} ${id ? tx`and s.id = ${id}` : ctx.businessId ? tx`and s.business_id = ${ctx.businessId}` : tx``} order by s.created_at desc limit 500`)];
export const deliverables = async (tx: Tx, id: string): Promise<Deliverable[]> => [...(await tx<Deliverable[]>`select id, label, due_on::text, done_at from sponsorship_deliverables where sponsorship_id = ${id} order by due_on nulls last, created_at`)];
export const upcoming = async (tx: Tx, ctx: Scope) => [...(await tx<{ id: string; label: string; due_on: string; sponsorship_id: string; title: string }[]>`select x.id, x.label, x.due_on::text, x.sponsorship_id, s.title from sponsorship_deliverables x join sponsorships s on s.id = x.sponsorship_id
  where s.org_id = ${ctx.orgId} ${ctx.businessId ? tx`and s.business_id = ${ctx.businessId}` : tx``} and x.done_at is null and x.due_on is not null and s.status not in ('completed','declined') order by x.due_on limit 20`)];

export type SponsorReport = { currency: string; agreed: number; count: number; average: number; collected: number; outstanding: number; videos: number; perVideo: number | null; sponsors: { name: string; minor: number }[]; channels: { name: string; minor: number }[] };
/** Money per currency. Revenue means collected on linked invoices; agreed value is a separate figure. */
export function sponsorReport(list: Sponsorship[]): { money: SponsorReport[]; repeat: { name: string; n: number }[] } {
  const live = list.filter((s) => !["inquiry", "negotiating", "declined"].includes(s.status));
  const group = (l: Sponsorship[], key: (s: Sponsorship) => string) => { const m = new Map<string, number>(); for (const s of l) if (s.invoice_paid) m.set(key(s), (m.get(key(s)) ?? 0) + s.invoice_paid); return [...m].map(([name, minor]) => ({ name, minor })).sort((a, b) => b.minor - a.minor); };
  const n = new Map<string, number>(); for (const s of live) if (s.sponsor) n.set(s.sponsor, (n.get(s.sponsor) ?? 0) + 1);
  return { repeat: [...n].filter(([, c]) => c > 1).map(([name, c]) => ({ name, n: c })), money: [...new Set(live.map((s) => s.currency))].sort().map((currency) => {
    const l = live.filter((s) => s.currency === currency), priced = l.filter((s) => s.agreed_minor), sum = (f: (s: Sponsorship) => number) => l.reduce((t, s) => t + f(s), 0), collected = sum((s) => s.invoice_paid ?? 0), published = l.filter((s) => s.published_on);
    return { currency, count: l.length, agreed: sum((s) => s.agreed_minor ?? 0), average: priced.length ? Math.round(sum((s) => s.agreed_minor ?? 0) / priced.length) : 0, collected, outstanding: sum((s) => (s.invoice_status === "sent" ? (s.invoice_total ?? 0) - (s.invoice_paid ?? 0) : 0)),
      videos: published.length, perVideo: published.length ? Math.round(published.reduce((t, s) => t + (s.invoice_paid ?? 0), 0) / published.length) : null, sponsors: group(l, (s) => s.sponsor ?? "No company"), channels: group(l, (s) => s.channel || "No channel") };
  }) };
}

async function one(tx: Tx, ctx: Scope, id: string) { const [s] = await listSponsorships(tx, ctx, id); if (!s) throw new UserError("Sponsorship not found."); return s; }
export async function sponsorContract(tx: Tx, ctx: Scope, id: string): Promise<string> {
  const s = await one(tx, ctx, id), list = await deliverables(tx, id); if (s.contract_id) return s.contract_id;
  if (!s.agreed_minor) throw new UserError("Enter the agreed compensation first.");
  const or = (v: string | number | null | undefined, ask: string) => (v || v === 0 ? String(v) : `[${ask}]`);
  const sections = [
    { heading: "Parties", body: `${s.business} (the creator)\n${s.sponsor ?? "[Sponsor's legal name]"} (the sponsor)${s.agency ? `\n${s.agency} (agency for the sponsor)` : ""}` },
    { heading: "Work", body: `${FORMATS[s.format]}${s.channel ? ` on ${s.channel}` : ""}${s.product ? ` for ${s.product}` : ""}.\n${list.length ? list.map((d) => `- ${d.label}${d.due_on ? `, due ${d.due_on}` : ""}`).join("\n") : "- [List the deliverables]"}` },
    { heading: "Dates and approval", body: `Approval due: ${or(s.approval_due, "date")}\nPublishing due: ${or(s.publish_due, "date")}\nRounds of changes included: ${or(s.revision_limit, "number")}` },
    { heading: "Usage rights and exclusivity", body: `Usage rights: ${or(s.usage_rights, "agreed usage rights, or none")}\nExclusivity: ${or(s.exclusivity, "agreed exclusivity, or none")}` },
    { heading: "Terms", body: "[Add your reviewed contract terms]" }];
  const items = [{ product_id: null, description: s.title, quantity: 1, unit_minor: s.agreed_minor, discount_bp: 0, tax_bp: 0, interval: null }];
  const [{ id: d }] = await tx`insert into proposals (org_id, business_id, company_id, contact_id, deal_id, kind, title, sections, items, currency, total_minor) values (${ctx.orgId}, ${s.business_id}, ${s.company_id}, ${s.contact_id}, ${s.deal_id}, 'contract', ${`Sponsorship agreement: ${s.title}`.slice(0, 200)}, ${tx.json(sections)}, ${tx.json(items)}, ${s.currency}, ${s.agreed_minor}) returning id`;
  await tx`update sponsorships set contract_id = ${d} where id = ${id}`;
  return d;
}
export async function sponsorInvoice(tx: Tx, ctx: Scope, id: string): Promise<string> {
  const s = await one(tx, ctx, id); if (s.invoice_id && s.invoice_status !== "void") return s.invoice_id;
  if (!s.agreed_minor) throw new UserError("Enter the agreed compensation first.");
  const inv = await createInvoice(tx, ctx.orgId, { business_id: s.business_id, company_id: s.company_id, contact_id: s.contact_id, deal_id: s.deal_id, currency: s.currency, due_on: null, note: "", items: [{ product_id: null, description: s.title, quantity: 1, unit_minor: s.agreed_minor, discount_bp: 0, tax_bp: 0, interval: null }] });
  await tx`update sponsorships set invoice_id = ${inv} where id = ${id}`;
  return inv;
}

export const ASSIST = { summary: "Summarize the inquiry", reply: "Draft a reply", negotiation: "Suggest negotiation points", rate: "Suggest a rate", checklist: "Suggest deliverables", reminder: "Draft a payment reminder" } as const;
const TASK: Record<keyof typeof ASSIST, string> = {
  summary: "Summarize this sponsorship inquiry: what is offered, what is asked for, the dates, and which facts are missing. Put it in text.", reply: "Write a short, friendly reply to the sponsor in text, with a subject. Ask for the facts that are still missing. Do not accept terms or name a price that is not in the data.",
  negotiation: "List up to six negotiation points in text, each tied to a fact in the data such as usage rights, exclusivity, revisions or dates.", rate: "Compare this offer with the past sponsorships in the data and suggest a rate or range in text, showing which past deals it rests on. If there are fewer than two comparable past deals in the same currency, say there is not enough history and suggest no number.",
  checklist: "List the deliverables this sponsorship needs in items, at most ten, each under 150 characters. Use only what the inquiry and format call for.", reminder: "Write a short, polite payment reminder in text, with a subject, using the invoice number, balance and due date in the data.",
};
const shape = z.object({ subject: z.string().nullable(), text: z.string(), items: z.array(z.string()) });
/** Replies and reminders become drafts to approve, deliverables are added to the list, and the rest is shown. */
export async function assistSponsorship(asUser: AsUser, ctx: Scope, i: { id: string; kind: keyof typeof ASSIST; mailbox_id: string | null }, call?: AiCall): Promise<{ text: string; thread: string | null }> {
  const mail = i.kind === "reply" || i.kind === "reminder";
  const d = await asUser(async (tx) => {
    const s = await one(tx, ctx, i.id);
    if (mail && (!s.contact_id || !i.mailbox_id)) throw new UserError("Add a contact and connect a mailbox first.");
    if (i.kind === "reminder" && !(s.invoice_status === "sent" && (s.invoice_total ?? 0) > (s.invoice_paid ?? 0))) throw new UserError("There is no issued invoice with a balance to remind about.");
    const m = (v: number | null) => (v === null ? null : money(v, s.currency));
    const past = await tx`select title, format, channel, currency, agreed_minor from sponsorships where org_id = ${ctx.orgId} and business_id = ${s.business_id} and id <> ${i.id} and agreed_minor > 0 and status <> 'declined' order by created_at desc limit 20`;
    return { s, data: { today: today(ctx.timezone), business: s.business, sponsor: s.sponsor, contact: s.contact, title: s.title, inquiry: s.inquiry, format: FORMATS[s.format], channel: s.channel, product: s.product, campaign: s.campaign, offered: m(s.proposed_minor), agreed: m(s.agreed_minor), usage_rights: s.usage_rights, exclusivity: s.exclusivity, revision_limit: s.revision_limit, approval_due: s.approval_due, publish_due: s.publish_due,
      invoice: s.invoice_id ? { number: s.invoice_number, due: s.invoice_due, balance: m((s.invoice_total ?? 0) - (s.invoice_paid ?? 0)) } : null, deliverables: (await deliverables(tx, i.id)).map((x) => x.label), past_deals: past.map((x) => ({ title: x.title, format: x.format, channel: x.channel, agreed: money(x.agreed_minor, x.currency) })) } };
  });
  const r = await ask(asUser, { org: ctx.orgId, business: d.s.business_id, feature: `sponsorship.${i.kind}`, schema: shape, data: d.data, task: `${TASK[i.kind]} Leave the fields you do not need empty.` }, call);
  if (mail) return { text: "", thread: (await asUser((tx) => createDraft(tx, ctx, { contact_id: d.s.contact_id!, mailbox_id: i.mailbox_id!, subject: (r.subject || d.s.title).slice(0, 300), body: r.text.slice(0, 20_000), send_after: null, cancel_on_reply: false }))).thread_id };
  if (i.kind === "checklist") { const items = r.items.map((x) => x.trim().slice(0, 300)).filter(Boolean).slice(0, 10); await asUser(async (tx) => { for (const label of items) await tx`insert into sponsorship_deliverables (org_id, sponsorship_id, label) values (${ctx.orgId}, ${i.id}, ${label})`; }); return { text: "", thread: null }; }
  return { text: r.text, thread: null };
}
