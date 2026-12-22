import { beforeAll, describe, expect, it } from "vitest";
import Stripe from "stripe";
import { withUser, type Tx } from "@/server/db";
import { seal } from "@/server/crypto";
import { createWorker } from "@/server/jobs";
import { createContact } from "@/server/crm/contacts";
import { createCompany } from "@/server/crm/records";
import type { AiCall } from "@/server/revenue/ai";
import { invoicePdf, proposalPdf } from "@/server/revenue/pdf";
import { billSubscription, createInvoice, invoiceDocument, listInvoices, listPayments, revenue } from "@/server/sales/billing";
import { assistSponsorship, listSponsorships, sponsorContract, sponsorInvoice, sponsorReport } from "@/server/sales/sponsorships";
import { answerDocument, payInvoice, publicDocument, publicInvoice, receiveStripe, refundStripe, type StripeLike } from "@/server/sales/stripe";
import type { Line } from "@/lib/billing";
import { companyInput } from "@/lib/schemas";
import { addMember, admin, newOrg, person, type Org } from "./helpers";

let o: Org, co: string;
const as = <T,>(fn: (tx: Tx) => Promise<T>, user = o.owner) => withUser(user, fn) as Promise<T>;
const l = (x: Partial<Line> = {}): Line => ({ product_id: null, description: "Work", quantity: 1, unit_minor: 10_000, discount_bp: 0, tax_bp: 0, interval: null, ...x });
beforeAll(async () => { o = await newOrg(); co = await as((tx) => createCompany(tx, o.ctx, companyInput.parse({ name: "Client", business_ids: [o.a] }))); });
const range = { from: "2000-01-01", to: "2100-01-01" };
async function invoice(items = [l()], issue = true, x: object = {}) {
  const id = await as((tx) => createInvoice(tx, o.org, { business_id: o.a, company_id: co, contact_id: null, currency: "USD", due_on: null, note: "", items, ...x }));
  if (issue) await as((tx) => tx`select app.issue_invoice(${id})`);
  return id;
}
const get = async (id: string) => (await as((tx) => listInvoices(tx, o.ctx, { id })))[0];
const pay = (id: string, n: number, x: object = {}) => as((tx) => tx`insert into payments ${tx({ org_id: o.org, business_id: o.a, invoice_id: id, amount_minor: n, currency: "USD", method: "cash", ...x })} returning id`);
async function document(x: object = {}) {
  const [{ id }] = await as((tx) => tx`insert into proposals ${tx({ org_id: o.org, business_id: o.a, company_id: co, title: "Offer", sections: tx.json([{ heading: "Scope", body: "Work" }]), items: tx.json([l({ unit_minor: 100_000 }), l({ description: "Support", unit_minor: 5_000, interval: "month" })]), schedule: tx.json([{ label: "Deposit", percent: 50, days: 0 }, { label: "Rest", percent: 50, days: 30 }]), currency: "USD", total_minor: 100_000, ...x } as never)} returning id`);
  const send = async () => (await as((tx) => tx`select app.send_document(${id}) as t`))[0].t as string;
  return { id: id as string, send };
}

describe("documents", () => {
  it("sends, locks, is accepted by link once, and becomes draft invoices and a subscription once", async () => {
    const d = await document(), token = await d.send();
    await expect(as((tx) => tx`update proposals set title = 'Changed' where id = ${d.id}`)).rejects.toThrow("Revise it first");
    expect((await publicDocument(token, true))!).toMatchObject({ title: "Offer", client: "Client", status: "sent", version: 1 });
    expect(await answerDocument(token, true, "Dana Client", "d@client.example", 2)).toBe("changed");
    expect(await answerDocument(token, true, "Dana Client", "d@client.example", 1)).toBe("accepted"); expect(await answerDocument(token, false, "Eve", "e@x.example", 1)).toBe("closed");
    expect(await as((tx) => invoiceDocument(tx, o.ctx, d.id))).toBe(2);
    await expect(as((tx) => invoiceDocument(tx, o.ctx, d.id))).rejects.toThrow("already created");
    const list = await as((tx) => tx`select total_minor, status, number from invoices where proposal_id = ${d.id}`); expect(list.map((x) => x.total_minor)).toEqual([50_000, 50_000]); expect(list.every((x) => x.status === "draft" && !x.number)).toBe(true);
    expect(await as((tx) => tx`select amount_minor, interval from subscriptions where name = 'Support' and org_id = ${o.org}`)).toMatchObject([{ amount_minor: 5_000, interval: "month" }]);
  });
  it("kills the old link on revision, keeps what was sent, and refuses expired links", async () => {
    const d = await document(), old = await d.send();
    await as((tx) => tx`select app.revise_document(${d.id})`); expect(await publicDocument(old)).toBeNull(); expect(await answerDocument(old, true, "Dana Client", "", 1)).toBe("closed");
    await as((tx) => tx`update proposals set title = 'Offer 2' where id = ${d.id}`); const token = await d.send();
    expect((await as((tx) => tx`select version, content->>'title' as t from document_versions where proposal_id = ${d.id} order by version`)).map((x) => [x.version, x.t])).toEqual([[1, "Offer"], [2, "Offer 2"]]);
    await admin`update proposals set expires_on = current_date - 1 where id = ${d.id}`; expect(await answerDocument(token, true, "Dana Client", "", 2)).toBe("expired");
  });
  it("cannot be marked accepted by the team, and drafts have no public page", async () => {
    const d = await document(); await expect(as((tx) => tx`update proposals set status = 'accepted' where id = ${d.id}`)).rejects.toThrow("permission denied");
    expect(await publicDocument("0".repeat(64))).toBeNull(); expect(await publicDocument("' or 1=1")).toBeNull();
    const rep = await addMember(o, "read_only", "all"); await expect(as((tx) => tx`select app.send_document(${d.id})`, rep.id)).rejects.toThrow("Not permitted");
  });
});

describe("invoices and payments", () => {
  it("numbers in order without gaps, and locks an issued invoice and its lines", async () => {
    const [a, b] = [await get(await invoice()), await get(await invoice())]; expect(Number(b.number!.slice(4)) - Number(a.number!.slice(4))).toBe(1);
    const both = await Promise.all([invoice(), invoice(), invoice()]); expect(new Set((await Promise.all(both.map(get))).map((x) => x.number)).size).toBe(3);
    await expect(as((tx) => tx`update invoices set subtotal_minor = 1 where id = ${a.id}`)).rejects.toThrow("cannot be edited"); await expect(as((tx) => tx`delete from invoice_items where invoice_id = ${a.id}`)).rejects.toThrow("cannot be edited"); await expect(as((tx) => tx`delete from invoices where id = ${a.id}`)).rejects.toThrow("voided, not deleted");
    await expect(as((tx) => tx`update invoices set paid_minor = 1 where id = ${a.id}`)).rejects.toThrow("permission denied");
  });
  it("refuses to issue an invoice whose total does not match its lines", async () => {
    const id = await invoice([l()], false); await as((tx) => tx`update invoices set subtotal_minor = 5 where id = ${id}`); await expect(as((tx) => tx`select app.issue_invoice(${id})`)).rejects.toThrow("do not match");
  });
  it("tracks part payments and refunds, and refuses overpayment, other currencies and edits", async () => {
    const id = await invoice(); await pay(id, 4_000); expect((await get(id)).paid_minor).toBe(4_000);
    await expect(pay(id, 6_001)).rejects.toThrow("larger than the balance"); await expect(pay(id, 100, { currency: "EUR" })).rejects.toThrow("different currencies"); await expect(pay(id, 100, { method: "stripe", external_id: "pi_fake" })).rejects.toThrow("row-level security");
    const [p] = await pay(id, 6_000), refund = (n: number) => as((tx) => tx`insert into payments ${tx({ org_id: o.org, business_id: o.a, refund_of: p.id, kind: "refund", amount_minor: n, currency: "USD", method: "cash" })}`);
    await refund(1_000); await expect(refund(5_001)).rejects.toThrow("larger than what is left"); expect((await get(id)).paid_minor).toBe(9_000);
    await expect(as((tx) => tx`update payments set amount_minor = 1 where id = ${p.id}`)).rejects.toThrow("permission denied"); await expect(as((tx) => tx`select app.void_invoice(${id})`)).rejects.toThrow("without payments");
  });
  it("lets only one of two simultaneous full payments through", async () => {
    const id = await invoice(), r = await Promise.allSettled([pay(id, 10_000), pay(id, 10_000)]); expect(r.filter((x) => x.status === "fulfilled")).toHaveLength(1); expect((await get(id)).paid_minor).toBe(10_000);
  });
  it("keeps the four money figures and the currencies apart", async () => {
    const m = await newOrg(), run = <T,>(fn: (tx: Tx) => Promise<T>) => withUser(m.owner, fn) as Promise<T>;
    await run(async (tx) => {
      const c = await createCompany(tx, m.ctx, companyInput.parse({ name: "C", business_ids: [m.a] }));
      for (const [currency, amount] of [["USD", 10_000], ["EUR", 7_000]] as const) { const id = await createInvoice(tx, m.org, { business_id: m.a, company_id: c, contact_id: null, currency, due_on: currency === "EUR" ? "2020-01-01" : null, note: "", items: [l({ unit_minor: amount })] }); await tx`select app.issue_invoice(${id})`; if (currency === "USD") await tx`insert into payments ${tx({ org_id: m.org, business_id: m.a, invoice_id: id, amount_minor: 4_000, currency, method: "cash" })}`; }
      await tx`insert into subscriptions ${tx([{ org_id: m.org, business_id: m.a, name: "Y", amount_minor: 120_000, currency: "USD", interval: "year" }, { org_id: m.org, business_id: m.a, name: "Q", amount_minor: 3_000, currency: "USD", interval: "quarter" }])}`;
      expect(await revenue(tx, m.ctx, range)).toEqual([{ currency: "EUR", collected: 0, outstanding: 7_000, overdue: 7_000, recurring: 0 }, { currency: "USD", collected: 4_000, outstanding: 6_000, overdue: 0, recurring: 11_000 }]);
    });
  });
  it("hides invoices from roles and businesses without access", async () => {
    const id = await invoice(), sup = await addMember(o, "support", "all"), other = await addMember(o, "sales_manager", [o.b]), acc = await addMember(o, "accountant", [o.a]);
    for (const [m, n] of [[sup, 0], [other, 0], [acc, 1]] as const) expect(await as((tx) => tx`select 1 from invoices where id = ${id}`, m.id)).toHaveLength(n);
  });
  it("renders invoice and document PDFs", async () => {
    const i = await get(await invoice([l({ tax_bp: 700, description: "Café €" })])), v = (await publicInvoice(i.share_token!))!; expect((await invoicePdf(v, v.brand)).subarray(0, 5).toString()).toBe("%PDF-");
    const d = (await publicDocument(await (await document()).send()))!; expect((await proposalPdf(d, d.brand)).subarray(0, 5).toString()).toBe("%PDF-");
  });
});

describe("recurring invoices", () => {
  it("writes one draft per period, keeps month ends, and ignores paused subscriptions", async () => {
    const [{ id }] = await as((tx) => tx`insert into subscriptions ${tx({ org_id: o.org, business_id: o.a, company_id: co, name: "Plan", amount_minor: 900, currency: "USD", interval: "month", started_on: "2026-01-31", renews_on: "2026-01-31" })} returning id`);
    await Promise.all([billSubscription(as, id), billSubscription(as, id)]); await billSubscription(as, id);
    const rows = await as((tx) => tx`select period_on::text as p, status from invoices where subscription_id = ${id} order by 1`); expect(rows.map((r) => r.p)).toEqual(["2026-01-31", "2026-02-28", "2026-03-31"]); expect(rows.every((r) => r.status === "draft")).toBe(true);
    await as((tx) => tx`update subscriptions set status = 'paused' where id = ${id}`); await billSubscription(as, id); expect(await as((tx) => tx`select 1 from invoices where subscription_id = ${id}`)).toHaveLength(3);
  });
  it("is queued by the worker when due", async () => {
    const [{ id }] = await as((tx) => tx`insert into subscriptions ${tx({ org_id: o.org, business_id: o.a, company_id: co, name: "Due", amount_minor: 900, currency: "USD", interval: "year" , renews_on: "2020-01-01" })} returning id`), w = createWorker(process.env.DATABASE_ADMIN_URL!, "subscription");
    try { await w.schedule(); await w.schedule(); expect(await admin`select 1 from background_jobs where payload->>'subscription_id' = ${id}`).toHaveLength(1); } finally { await w.close(); }
  });
});

const SECRET = "whsec_test_secret";
async function connect(business = o.a, live = false) { const id = crypto.randomUUID(); await as((tx) => tx`select app.save_stripe(${business}, ${id}, ${live}, ${seal("rk_test_x", id)}, ${seal(SECRET, id)})`); return id; }
const event = (type: string, object: object, x: object = {}) => JSON.stringify({ id: `evt_${crypto.randomUUID()}`, object: "event", type, livemode: false, created: Math.floor(Date.now() / 1000), data: { object }, ...x });
const sign = (payload: string, secret = SECRET) => Stripe.webhooks.generateTestHeaderString({ payload, secret });
const calls: { params: unknown; options: unknown }[] = [];
const fake = () => ({ checkout: { sessions: { create: async (params: unknown, options: unknown) => { calls.push({ params, options }); return { url: "https://checkout.stripe.com/x" }; } } }, refunds: { create: async (params: unknown, options: unknown) => { calls.push({ params, options }); return {}; } }, invoicePayments: { list: async () => ({ data: [{ payment: { payment_intent: "pi_sub" } }] }) } }) as unknown as StripeLike;
const session = (invoice: string, x: object = {}) => ({ mode: "payment", payment_status: "paid", payment_intent: `pi_${invoice}`, amount_total: 10_000, currency: "usd", metadata: { invoice_id: invoice }, ...x });

describe("Stripe", () => {
  let account: string; beforeAll(async () => { account = await connect(); });
  const post = (body: string, sig = sign(body)) => receiveStripe(account, body, sig, fake);
  it("records a payment once, whether the event is repeated, raced or sent under a new id", async () => {
    const id = await invoice(), body = event("checkout.session.completed", session(id));
    expect((await Promise.all([post(body), post(body)])).map((r) => r[1]).sort()).toEqual(["duplicate", "recorded"]); expect(await post(body)).toEqual([200, "duplicate"]); expect(await post(event("checkout.session.async_payment_succeeded", session(id)))).toEqual([200, "duplicate"]);
    expect((await get(id)).paid_minor).toBe(10_000); expect(await as((tx) => listPayments(tx, o.ctx, { invoice: id }))).toHaveLength(1);
  });
  it("refuses forged, unsigned, live-mode and unpaid events", async () => {
    const id = await invoice(), body = event("checkout.session.completed", session(id));
    expect((await post(body, sign(body, "whsec_other")))[0]).toBe(401); expect((await receiveStripe(account, body, null, fake))[0]).toBe(401); expect((await post(body.replace("10000", "1"), sign(body)))[0]).toBe(401);
    expect(await post(event("checkout.session.completed", session(id), { livemode: true }))).toEqual([200, "wrong mode"]); expect(await post(event("checkout.session.completed", session(id, { payment_status: "unpaid" })))).toEqual([200, "ignored"]);
    expect((await receiveStripe(crypto.randomUUID(), body, sign(body), fake))[0]).toBe(404); expect((await get(id)).paid_minor).toBe(0);
  });
  it("does not credit another business's invoice", async () => {
    const id = await invoice([l()], true, { business_id: o.b }); expect(await post(event("checkout.session.completed", session(id)))).toEqual([200, "unknown invoice"]); expect((await get(id)).paid_minor).toBe(0);
  });
  it("opens Checkout for the balance only, and matches refunds to the payment", async () => {
    const id = await invoice(); await pay(id, 2_500); const i = await get(id); calls.length = 0;
    expect(await payInvoice(i.share_token!, "https://crm.example", fake)).toBe("https://checkout.stripe.com/x"); await payInvoice(i.share_token!, "https://crm.example", fake);
    expect(calls[0].params).toMatchObject({ mode: "payment", metadata: { invoice_id: id }, line_items: [{ price_data: { unit_amount: 7_500, currency: "usd" } }] }); expect(calls[0].params).not.toHaveProperty("payment_method_types"); expect(calls[1].options).toEqual(calls[0].options);
    const early = event("refund.created", { id: "re_1", status: "succeeded", payment_intent: `pi_${id}`, amount: 500, currency: "usd" }); await expect(post(early)).rejects.toThrow("before its payment");
    await post(event("checkout.session.completed", session(id, { amount_total: 7_500 }))); expect(await post(early)).toEqual([200, "recorded"]); expect((await get(id)).paid_minor).toBe(9_500);
    const p = (await as((tx) => listPayments(tx, o.ctx, { invoice: id }))).find((x) => x.method === "stripe" && x.kind === "payment")!; await refundStripe(as, p.id, 1_000, fake); expect(calls.at(-1)!.params).toEqual({ payment_intent: `pi_${id}`, amount: 1_000 }); await expect(refundStripe(as, p.id, 7_001, fake)).rejects.toThrow("larger than what is left");
  });
  it("tracks subscriptions, ignores older events, and records their payments without an invoice here", async () => {
    const at = Math.floor(Date.now() / 1000), sub = (status: string) => ({ id: "sub_1", status, currency: "usd", start_date: at, canceled_at: status === "canceled" ? at : null, items: { data: [{ quantity: 2, current_period_end: at + 864e3, price: { nickname: "Pro", unit_amount: 1_500, recurring: { interval: "month", interval_count: 1 } } }] } });
    await post(event("customer.subscription.created", sub("active"), { created: at - 50 })); await post(event("customer.subscription.deleted", sub("canceled"), { created: at })); await post(event("customer.subscription.updated", sub("active"), { created: at - 20 }));
    expect(await as((tx) => tx`select name, amount_minor, status, source from subscriptions where external_id = 'sub_1'`)).toMatchObject([{ name: "Pro", amount_minor: 3_000, status: "canceled", source: "stripe" }]);
    const paid = { id: "in_1", number: "A-1", amount_paid: 3_000, currency: "usd", parent: { subscription_details: { subscription: "sub_1" } } }; expect(await post(event("invoice.paid", paid))).toEqual([200, "recorded"]); expect(await post(event("invoice.paid", paid))).toEqual([200, "duplicate"]);
    expect(await as((tx) => tx`select amount_minor, invoice_id, subscription_id is not null as linked from payments where external_id = 'pi_sub'`)).toMatchObject([{ amount_minor: 3_000, invoice_id: null, linked: true }]);
  });
  it("is refused for demonstration workspaces, and its keys cannot be read", async () => {
    const d = await newOrg(); await withUser(d.owner, (tx) => tx`select app.mark_demo(${d.org})`); await expect(withUser(d.owner, (tx) => tx`select app.save_stripe(${d.a}, ${crypto.randomUUID()}, false, 'x', 'y')`)).rejects.toThrow("Demonstration");
    await expect(as((tx) => tx`select * from stripe_secrets`)).rejects.toThrow("permission denied"); await expect(as((tx) => tx`select * from app.stripe_webhook(${account})`)).rejects.toThrow("permission denied"); await expect(as((tx) => tx`select app.receive_stripe(${account}, 'e', now(), '{}')`)).rejects.toThrow("permission denied");
  });
});

describe("sponsorships", () => {
  it("goes from inquiry to contract, invoice and reports, with AI help kept as drafts", async () => {
    const contact = await as((tx) => createContact(tx, o.ctx, person({ first_name: "Sam", emails: ["sam@sponsor.example"], business_ids: [o.a] })));
    const [{ id }] = await as((tx) => tx`insert into sponsorships ${tx({ org_id: o.org, business_id: o.a, company_id: co, contact_id: contact, title: "Spring video", channel: "Main", currency: "USD", inquiry: "Can you feature us?" })} returning id`);
    await expect(as((tx) => sponsorContract(tx, o.ctx, id))).rejects.toThrow("agreed compensation"); await as((tx) => tx`update sponsorships set agreed_minor = 200000, status = 'published', published_on = current_date where id = ${id}`);
    const c = await as((tx) => sponsorContract(tx, o.ctx, id)); expect(await as((tx) => sponsorContract(tx, o.ctx, id))).toBe(c); expect((await as((tx) => tx`select kind, status, sections::text as s from proposals where id = ${c}`))[0]).toMatchObject({ kind: "contract", status: "draft", s: expect.stringContaining("[Add your reviewed contract terms]") });
    const i = await as((tx) => sponsorInvoice(tx, o.ctx, id)); await as((tx) => tx`select app.issue_invoice(${i})`); await pay(i, 50_000);
    const r = sponsorReport(await as((tx) => listSponsorships(tx, o.ctx, id))); expect(r.money).toMatchObject([{ currency: "USD", agreed: 200_000, collected: 50_000, outstanding: 150_000, perVideo: 50_000, channels: [{ name: "Main", minor: 50_000 }] }]);

    await as(async (tx) => { await tx`insert into ai_settings (org_id, enabled) values (${o.org}, true)`; const [{ id: k }] = await tx`insert into integrations (org_id, provider) values (${o.org}, 'anthropic') returning id`; await tx`select app.set_integration_secret(${k}, ${seal("k", k)})`; });
    const seen: string[] = [], call = (async (x: { data?: unknown }) => { seen.push(JSON.stringify(x)); return { stop: "end_turn", model: "claude-opus-5-6", input: 10, output: 10, parsed: { subject: "Payment", text: "Hello, the balance is open.", items: ["Script", "Video"] } }; }) as unknown as AiCall;
    const [box] = await as((tx) => tx`insert into mailboxes (org_id, business_id, provider, address) values (${o.org}, ${o.a}, 'local', 'me@a.example') returning id`);
    await assistSponsorship(as, o.ctx, { id, kind: "checklist", mailbox_id: null }, call); expect(await as((tx) => tx`select 1 from sponsorship_deliverables where sponsorship_id = ${id}`)).toHaveLength(2);
    const m = await assistSponsorship(as, o.ctx, { id, kind: "reminder", mailbox_id: box.id }, call); expect(await as((tx) => tx`select status from email_messages where thread_id = ${m.thread}`)).toMatchObject([{ status: "draft" }]); expect(seen.at(-1)).toContain("$1,500");
  });
});
