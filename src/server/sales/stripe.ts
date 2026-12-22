import "server-only";
import Stripe from "stripe";
import type { AsUser } from "../action";
import { open } from "../crypto";
import { sql, type Tx } from "../db";
import { UserError } from "../errors";

export const stripeClient = (key: string) => new Stripe(key, { maxNetworkRetries: 1, timeout: 20_000 });
export type StripeLike = Pick<Stripe, "checkout" | "refunds" | "invoicePayments">;
type Make = (key: string) => StripeLike;
export const asPublic = <T>(fn: (tx: Tx) => Promise<T>) => sql.begin(async (tx) => { await tx`select set_config('role', 'anon', true)`; return fn(tx); }) as Promise<T>;
export type PublicInvoice = { id: string; number: string; status: string; currency: string; issued_on: string; due_on: string; note: string; subtotal_minor: number; tax_minor: number; total_minor: number; paid_minor: number; bill_to: string | null; payable: boolean;
  items: { description: string; quantity: number; unit_minor: number; discount_bp: number; tax_bp: number; net_minor: number }[]; brand: { name: string; color: string; website: string | null; booking_url: string | null }; from: { legal_name: string | null; address: string | null; tax_number: string | null; footer: string | null } };
const TOKEN = /^[0-9a-f]{64}$/;
export const publicInvoice = async (token: string): Promise<PublicInvoice | null> => (TOKEN.test(token) ? asPublic(async (tx) => (await tx`select app.public_invoice(${token}) as r`)[0].r) : null);
export type PublicDocument = { id: string; kind: "proposal" | "quote" | "contract"; title: string; sections: { heading: string; body: string }[]; items: import("@/lib/billing").Line[]; schedule: import("@/lib/billing").Milestone[]; currency: string; total_minor: number; status: string; version: number; created_at: string; expires_on: string | null; expired: boolean | null; answered_at: string | null; answered_name: string | null; client: string | null; brand: PublicInvoice["brand"] };
export const publicDocument = async (token: string, seen = false): Promise<PublicDocument | null> => (TOKEN.test(token) ? asPublic(async (tx) => (await tx`select app.public_document(${token}, ${seen}) as r`)[0].r) : null);
export const answerDocument = (token: string, yes: boolean, name: string, email: string, version: number): Promise<string> => asPublic(async (tx) => (await tx`select app.answer_document(${token}, ${yes}, ${name}, ${email}, ${version}) as r`)[0].r);

/** Stripe-hosted Checkout for the open balance. Card details never reach this app. */
export async function payInvoice(token: string, base: string, make: Make = stripeClient): Promise<string> {
  const inv = await publicInvoice(token);
  const [a] = inv?.payable ? await asPublic((tx) => tx`select * from app.stripe_for_invoice(${token})`) : [];
  if (!inv || !a) throw new UserError("This invoice cannot be paid online.");
  // Two tabs opened within the same half hour get the same Checkout page, so a customer cannot pay the same balance in both.
  const slot = Math.floor(Date.now() / 1_800_000), balance = inv.total_minor - inv.paid_minor, meta = { invoice_id: inv.id };
  const s = await make(open(a.cipher, a.account_id)).checkout.sessions.create({
    mode: "payment", client_reference_id: inv.id, metadata: meta, payment_intent_data: { metadata: meta }, integration_identifier: "automojic-crm-qhwmzktr", expires_at: (slot + 2) * 1800 + 60,
    line_items: [{ quantity: 1, price_data: { currency: inv.currency.toLowerCase(), unit_amount: balance, product_data: { name: `Invoice ${inv.number}` } } }], success_url: `${base}/i/${token}?paid=1`, cancel_url: `${base}/i/${token}`,
  }, { idempotencyKey: `${inv.id}:${inv.paid_minor}:${balance}:${slot}` });
  if (!s.url) throw new UserError("Stripe did not return a payment page. Try again.");
  return s.url;
}
/** Asks Stripe to refund. The signed event that follows is what records it. */
export async function refundStripe(asUser: AsUser, id: string, amount: number, make: Make = stripeClient) {
  const [p] = await asUser((tx) => tx`select p.external_id, p.amount_minor, (select coalesce(sum(amount_minor), 0)::bigint from payments r where r.refund_of = p.id) as refunded, s.account_id, s.cipher from payments p, app.stripe_for_payment(p.id) s where p.id = ${id}`);
  if (!p) throw new UserError("This payment cannot be refunded from here.");
  if (amount > p.amount_minor - p.refunded) throw new UserError("The refund is larger than what is left of the payment.");
  if (!String(p.external_id).startsWith("pi_")) throw new UserError("Refund this payment in the Stripe dashboard.");
  await make(open(p.cipher, p.account_id)).refunds.create({ payment_intent: p.external_id, amount }, { idempotencyKey: `refund:${id}:${p.refunded}:${amount}` });
}

const ref = (x: string | { id: string } | null | undefined) => (typeof x === "string" ? x : x?.id) ?? null;
const day = (s: number | null | undefined) => (s ? new Date(s * 1000).toISOString().slice(0, 10) : null);
type Mapped = Record<string, string | number | null> | null;
async function map(e: Stripe.Event, api: () => StripeLike): Promise<Mapped> {
  switch (e.type) {
    case "checkout.session.completed": case "checkout.session.async_payment_succeeded": {
      const s = e.data.object; // "completed" also arrives before slow payment methods have paid
      if (s.mode !== "payment" || s.payment_status !== "paid" || !s.metadata?.invoice_id || !/^[0-9a-f-]{36}$/.test(s.metadata.invoice_id)) return null;
      return { type: "payment", ref: ref(s.payment_intent), amount: s.amount_total, currency: s.currency!.toUpperCase(), invoice: s.metadata.invoice_id };
    }
    case "refund.created": case "refund.updated": { const r = e.data.object; return r.status === "succeeded" && r.payment_intent ? { type: "refund", ref: r.id, payment: ref(r.payment_intent), amount: r.amount, currency: r.currency.toUpperCase() } : null; }
    case "invoice.paid": {
      const i = e.data.object, sub = ref(i.parent?.subscription_details?.subscription); if (!sub || !i.amount_paid) return null;
      const paid = (await api().invoicePayments.list({ invoice: i.id!, status: "paid", limit: 1 })).data[0]; // the payment id is what refunds refer to
      return { type: "payment", ref: ref(paid?.payment.payment_intent) ?? i.id!, amount: i.amount_paid, currency: i.currency.toUpperCase(), subscription: sub, note: i.number ? `Stripe invoice ${i.number}` : "" };
    }
    case "invoice.payment_failed": return e.data.object.parent?.subscription_details ? { type: "failed", name: e.data.object.customer_name ?? e.data.object.number } : null;
    case "customer.subscription.created": case "customer.subscription.updated": case "customer.subscription.deleted": {
      const s = e.data.object, items = s.items.data, r = items[0]?.price.recurring, months = r?.interval === "year" ? 12 * r.interval_count : r?.interval === "month" ? r.interval_count : 0;
      const interval = ({ 1: "month", 3: "quarter", 12: "year" } as Record<number, string>)[months], status = ({ active: "active", trialing: "trialing", past_due: "past_due", unpaid: "past_due", paused: "paused", canceled: "canceled", incomplete_expired: "canceled" } as Record<string, string>)[s.status];
      if (!interval || !status) return null;
      return { type: "subscription", ref: s.id, name: items[0].price.nickname ?? "Stripe subscription", amount: items.reduce((n, x) => n + (x.price.unit_amount ?? 0) * (x.quantity ?? 1), 0), currency: s.currency.toUpperCase(), interval, status, started_on: day(s.start_date), renews_on: status === "canceled" ? null : day(items[0].current_period_end), canceled_on: day(s.canceled_at) };
    }
    default: return null;
  }
}
/** Verifies the signature, then records the event. Returns the HTTP status and a short result. */
export async function receiveStripe(account: string, body: string, signature: string | null, make: Make = stripeClient): Promise<[number, string]> {
  if (!/^[0-9a-f-]{36}$/i.test(account)) return [404, "unknown"];
  const [a] = await asPublic((tx) => tx`select * from app.stripe_webhook(${account})`);
  if (!a) return [404, "unknown"];
  let e: Stripe.Event;
  try { e = Stripe.webhooks.constructEvent(body, signature ?? "", open(a.cipher, account)); } catch { return [401, "bad signature"]; }
  if (e.livemode !== a.live) return [200, "wrong mode"];
  const m = await map(e, () => make(open(a.key_cipher, account)));
  if (!m) return [200, "ignored"];
  return [200, await asPublic(async (tx) => (await tx`select app.receive_stripe(${account}, ${e.id}, ${new Date(e.created * 1000)}, ${tx.json(m)}) as r`)[0].r)];
}
