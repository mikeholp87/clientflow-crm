import "server-only";
import type { AsUser } from "../action";
import type { Tx } from "../db";
import { UserError } from "../errors";
import type { Scope } from "../crm/contacts";
import { fromLocal, today } from "@/lib/format";
import { lineNet, MONTHS, recurring, split, totals, type InvoiceState, type Line, type Milestone } from "@/lib/billing";

export type InvoiceInput = { business_id: string; company_id: string | null; contact_id: string | null; deal_id?: string | null; proposal_id?: string | null; subscription_id?: string | null; period_on?: string | null; currency: string; due_on: string | null; note: string; items: Line[] };
export type Invoice = { id: string; business_id: string; business: string; company_id: string | null; contact_id: string | null; deal_id: string | null; proposal_id: string | null; client: string | null; number: string | null; status: string; currency: string; issued_on: string | null; due_on: string | null; note: string; subtotal_minor: number; tax_minor: number; total_minor: number; paid_minor: number; share_token: string | null; created_at: Date };
export type Payment = { id: string; invoice_id: string | null; number: string | null; client: string | null; business: string; kind: "payment" | "refund"; amount_minor: number; refunded: number; currency: string; method: string; note: string; received_at: Date; refund_of: string | null };

const itemRows = (org: string, invoice: string, items: Line[]) => items.map((l, position) => ({ org_id: org, invoice_id: invoice, product_id: l.product_id, position, description: l.description, quantity: l.quantity, unit_minor: l.unit_minor, discount_bp: l.discount_bp, tax_bp: l.tax_bp, net_minor: lineNet(l) }));
const sums = (items: Line[]) => { const t = totals(items.map((l) => ({ net: lineNet(l), tax_bp: l.tax_bp }))); return { subtotal_minor: t.subtotal, tax_minor: t.tax }; };
export async function createInvoice(tx: Tx, org: string, { items, ...i }: InvoiceInput): Promise<string> {
  const [{ id }] = await tx`insert into invoices ${tx({ ...i, org_id: org, ...sums(items) } as never)} returning id`;
  if (items.length) await tx`insert into invoice_items ${tx(itemRows(org, id, items))}`;
  return id;
}
export async function updateInvoice(tx: Tx, org: string, id: string, { items, currency, due_on, note, company_id, contact_id }: InvoiceInput) {
  const r = await tx`update invoices set ${tx({ currency, due_on, note, company_id, contact_id, ...sums(items) })} where id = ${id} and org_id = ${org} and status = 'draft' returning 1`;
  if (!r.length) throw new UserError("Only drafts can be edited.");
  await tx`delete from invoice_items where invoice_id = ${id}`;
  if (items.length) await tx`insert into invoice_items ${tx(itemRows(org, id, items))}`;
}
const UUID = /^[0-9a-f-]{36}$/i, DAY = /^\d{4}-\d\d-\d\d$/;
export type InvoiceFilter = { state?: string; from?: string; to?: string; company?: string; product?: string; id?: string };
export async function listInvoices(tx: Tx, ctx: Scope, f: InvoiceFilter = {}): Promise<Invoice[]> {
  const t = today(ctx.timezone), open = tx`i.status = 'sent' and i.paid_minor < i.total_minor`;
  const state = ({ draft: tx`and i.status = 'draft'`, void: tx`and i.status = 'void'`, paid: tx`and i.status = 'sent' and i.paid_minor >= i.total_minor`, open: tx`and ${open}`, overdue: tx`and ${open} and i.due_on < ${t}`, partial: tx`and ${open} and i.paid_minor > 0`, sent: tx`and ${open} and i.paid_minor = 0` } as Partial<Record<InvoiceState | "open", ReturnType<Tx>>>)[f.state as "open"] ?? tx``;
  return [...(await tx<Invoice[]>`select i.*, i.issued_on::text, i.due_on::text, b.name as business, coalesce(c.name, nullif(k.full_name,''), k.primary_email::text) as client
    from invoices i join businesses b on b.id = i.business_id left join companies c on c.id = i.company_id left join contacts k on k.id = i.contact_id
    where i.org_id = ${ctx.orgId} ${f.id ? tx`and i.id = ${f.id}` : ctx.businessId ? tx`and i.business_id = ${ctx.businessId}` : tx``} ${state}
      ${DAY.test(f.from ?? "") ? tx`and coalesce(i.issued_on, i.created_at::date) >= ${f.from!}` : tx``} ${DAY.test(f.to ?? "") ? tx`and coalesce(i.issued_on, i.created_at::date) <= ${f.to!}` : tx``}
      ${UUID.test(f.company ?? "") ? tx`and i.company_id = ${f.company!}` : tx``} ${UUID.test(f.product ?? "") ? tx`and exists (select 1 from invoice_items x where x.invoice_id = i.id and x.product_id = ${f.product!})` : tx``}
    order by i.created_at desc limit 500`)];
}
export const invoiceItems = async (tx: Tx, id: string): Promise<Line[]> => (await tx`select product_id, description, quantity::float8 as quantity, unit_minor, discount_bp, tax_bp from invoice_items where invoice_id = ${id} order by position`).map((r) => ({ ...r, interval: null })) as Line[];
export const listPayments = async (tx: Tx, ctx: Scope, f: { invoice?: string; from?: string; to?: string } = {}): Promise<Payment[]> => [...(await tx<Payment[]>`select p.*, i.number, b.name as business, coalesce(c.name, nullif(k.full_name,''), sc.name) as client, (select coalesce(sum(r.amount_minor), 0)::bigint from payments r where r.refund_of = p.id) as refunded
  from payments p join businesses b on b.id = p.business_id left join invoices i on i.id = p.invoice_id left join companies c on c.id = i.company_id left join contacts k on k.id = i.contact_id left join subscriptions s on s.id = p.subscription_id left join companies sc on sc.id = s.company_id
  where p.org_id = ${ctx.orgId} ${f.invoice ? tx`and p.invoice_id = ${f.invoice}` : ctx.businessId ? tx`and p.business_id = ${ctx.businessId}` : tx``}
    ${DAY.test(f.from ?? "") ? tx`and p.received_at >= ${fromLocal(`${f.from}T00:00`, ctx.timezone)}` : tx``} ${DAY.test(f.to ?? "") ? tx`and p.received_at < ${fromLocal(`${new Date(Date.parse(`${f.to}T00:00Z`) + 864e5).toISOString().slice(0, 10)}T00:00`, ctx.timezone)}` : tx``}
  order by p.received_at desc, p.created_at desc limit 500`)];

export type Money = { currency: string; collected: number; outstanding: number; overdue: number; recurring: number };
/** Four separate facts per currency. Collected is money received less refunds; recurring is active subscriptions as a monthly amount before tax. */
export async function revenue(tx: Tx, ctx: Scope, range: { from: string; to: string }): Promise<Money[]> {
  const from = fromLocal(`${range.from}T00:00`, ctx.timezone), to = fromLocal(`${new Date(Date.parse(`${range.to}T00:00Z`) + 864e5).toISOString().slice(0, 10)}T00:00`, ctx.timezone), b = ctx.businessId ? tx`and business_id = ${ctx.businessId}` : tx``;
  return [...(await tx<Money[]>`select currency, sum(collected)::bigint as collected, sum(outstanding)::bigint as outstanding, sum(overdue)::bigint as overdue, round(sum(recurring))::bigint as recurring from (
      select currency, case when kind = 'payment' then amount_minor else -amount_minor end as collected, 0 as outstanding, 0 as overdue, 0::numeric as recurring from payments where org_id = ${ctx.orgId} ${b} and received_at >= ${from} and received_at < ${to}
      union all select currency, 0, total_minor - paid_minor, case when due_on < ${today(ctx.timezone)} then total_minor - paid_minor else 0 end, 0 from invoices where org_id = ${ctx.orgId} ${b} and status = 'sent' and paid_minor < total_minor
      union all select currency, 0, 0, 0, amount_minor::numeric / case interval when 'month' then 1 when 'quarter' then 3 else 12 end from subscriptions where org_id = ${ctx.orgId} ${b} and status in ('active','past_due')) x
    group by currency order by currency`)];
}

export type Revenue = { money: Money[]; renewals: number; canceled: number; started: number };
/** Churn is subscriptions canceled in the range, out of those that were running when it began. */
export async function revenueSummary(tx: Tx, ctx: Scope, range: { from: string; to: string }): Promise<Revenue> {
  const t = today(ctx.timezone), [c] = await tx`select count(*) filter (where status in ('active','past_due') and renews_on between ${t}::date and ${t}::date + 30) as renewals, count(*) filter (where started_on < ${range.from}::date and (canceled_on is null or canceled_on >= ${range.from}::date)) as started,
    count(*) filter (where started_on < ${range.from}::date and canceled_on between ${range.from}::date and ${range.to}::date) as canceled from subscriptions where org_id = ${ctx.orgId} ${ctx.businessId ? tx`and business_id = ${ctx.businessId}` : tx``}`;
  return { money: await revenue(tx, ctx, range), renewals: c.renewals, canceled: c.canceled, started: c.started };
}

export type Subscription = { id: string; business_id: string; business: string; company_id: string | null; client: string | null; name: string; amount_minor: number; currency: string; tax_bp: number; interval: keyof typeof MONTHS; status: string; source: "manual" | "stripe"; started_on: string; renews_on: string | null; canceled_on: string | null };
export const listSubscriptions = async (tx: Tx, ctx: Scope): Promise<Subscription[]> => [...(await tx<Subscription[]>`select s.*, s.started_on::text, s.renews_on::text, s.canceled_on::text, b.name as business, coalesce(c.name, nullif(k.full_name,'')) as client from subscriptions s join businesses b on b.id = s.business_id left join companies c on c.id = s.company_id left join contacts k on k.id = s.contact_id
  where s.org_id = ${ctx.orgId} ${ctx.businessId ? tx`and s.business_id = ${ctx.businessId}` : tx``} order by s.status = 'canceled', s.renews_on nulls last, s.name limit 500`)];
/** Writes the next draft invoice and moves the date on, together, so running it twice changes nothing. Dates count from the start, so the 31st does not drift to the 28th. */
export const billSubscription = (asUser: AsUser, id: string) => asUser(async (tx) => {
  const [s] = await tx`select s.*, s.renews_on::text, (now() at time zone b.timezone)::date::text as today from subscriptions s join businesses b on b.id = s.business_id where s.id = ${id} and s.source = 'manual' and s.status = 'active' for update of s`;
  if (!s?.renews_on || s.renews_on > s.today) return;
  await createInvoice(tx, s.org_id, { business_id: s.business_id, company_id: s.company_id, contact_id: s.contact_id, subscription_id: id, period_on: s.renews_on, currency: s.currency, due_on: null, note: "", items: [{ product_id: s.product_id, description: `${s.name}, from ${s.renews_on}`, quantity: 1, unit_minor: s.amount_minor, discount_bp: 0, tax_bp: s.tax_bp, interval: null }] });
  await tx`update subscriptions set renews_on = (select min((started_on + make_interval(months => n * ${MONTHS[s.interval as "month"]}))::date) from generate_series(1, 1200) n where (started_on + make_interval(months => n * ${MONTHS[s.interval as "month"]}))::date > renews_on) where id = ${id}`;
  await tx`select app.notify_self(${s.org_id}, 'Recurring invoice ready to review', ${s.name}, '/invoices?state=draft')`;
});

/** Draft invoices for the payment schedule, and a subscription for each recurring line. Nothing is issued. */
export async function invoiceDocument(tx: Tx, ctx: Scope, id: string): Promise<number> {
  const [p] = await tx`select * from proposals where id = ${id} and org_id = ${ctx.orgId}`;
  if (p?.status !== "accepted") throw new UserError("Only an accepted document can be invoiced.");
  if (!(await tx`select app.claim_invoicing(${id}) as ok`)[0].ok) throw new UserError("Invoices were already created for this document, or you do not have permission.");
  const day = today(ctx.timezone), base = { business_id: p.business_id as string, company_id: p.company_id as string | null, contact_id: p.contact_id as string | null, currency: p.currency as string };
  const parts = split(p.title, p.items as Line[], p.schedule as Milestone[]);
  for (const m of parts) await createInvoice(tx, ctx.orgId, { ...base, deal_id: p.deal_id, proposal_id: id, note: "", due_on: m.days ? new Date(Date.parse(`${day}T00:00Z`) + m.days * 864e5).toISOString().slice(0, 10) : null, items: m.lines });
  for (const l of recurring(p.items as Line[])) await tx`insert into subscriptions ${tx({ ...base, org_id: ctx.orgId, product_id: l.product_id, name: l.description.slice(0, 200), amount_minor: lineNet(l), tax_bp: l.tax_bp, interval: l.interval, started_on: day, renews_on: day } as never)}`;
  return parts.length;
}
