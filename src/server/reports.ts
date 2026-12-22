import "server-only";
import type { Context } from "./context";
import { loadContext } from "./access";
import type { AsUser } from "./action";
import type { Tx } from "./db";
import { UserError } from "./errors";
import { resolveRange } from "./crm/dashboard";
import { attribution } from "./marketing";
import { listSponsorships, sponsorReport } from "./sales/sponsorships";
import { csvCell, fromLocal, fromMinor, today } from "@/lib/format";
import { reportSpec, SOURCES, type Column, type ReportGroup, type ReportResult, type ReportRow, type ReportSpec } from "@/lib/report-spec";

export type ReportCtx = Pick<Context, "orgId" | "userId" | "timezone" | "businessId" | "businesses" | "permissions">;
type Range = { from: string; to: string; a: Date; b: Date };
type Report = { group: ReportGroup; title: string; about: string; needs: string[]; dated: boolean; columns: Column[]; chart?: { label: string; value: string }; run: (tx: Tx, ctx: ReportCtx, r: Range) => Promise<ReportRow[]> };

const biz = (tx: Tx, ctx: ReportCtx, col: string) => (ctx.businessId ? tx`and ${tx(col)} = ${ctx.businessId}` : tx``);
/** Contacts have no business column; they belong to businesses through a relationship. */
const cBiz = (tx: Tx, ctx: ReportCtx) => (ctx.businessId ? tx`and exists (select 1 from contact_business_relationships r where r.contact_id = c.id and r.business_id = ${ctx.businessId})` : tx``);
const share = (part: number, whole: number) => (whole ? part / whole : null);
const query = (path: string, o: Record<string, string | null | undefined>) => `${path}?${new URLSearchParams(Object.entries(o).filter((e): e is [string, string] => !!e[1]))}`;
const t = (key: string, label: string): Column => ({ key, label }), n = (key: string, label: string): Column => ({ key, label, type: "number" }), m = (key: string, label: string): Column => ({ key, label, type: "money" }), pc = (key: string, label: string): Column => ({ key, label, type: "percent" });
const cur = t("currency", "Currency"), days = (key: string, label: string): Column => ({ key, label, type: "days" }), dt = (key: string, label: string): Column => ({ key, label, type: "date" });
/** Payments reach a client through their invoice or their subscription. */
const paid = (tx: Tx) => tx`payments p left join invoices i on i.id = p.invoice_id left join subscriptions s on s.id = p.subscription_id left join companies co on co.id = coalesce(i.company_id, s.company_id) left join contacts k on k.id = coalesce(i.contact_id, s.contact_id)`;
const client = (tx: Tx) => tx`coalesce(co.name, nullif(k.full_name,''), k.primary_email::text, 'Not recorded')`;
const signed = (tx: Tx) => tx`case p.kind when 'payment' then p.amount_minor else -p.amount_minor end`;
const LIVE = "sponsorships agreed or later (agreed, in production, published, completed)";

/** Every ready-made report. "about" is the formula people see, so keep it in step with the query. */
export const REPORTS: Record<string, Report> = {
  pipeline_value: { group: "sales", title: "Pipeline value", dated: false, needs: ["deals.read"], chart: { label: "stage", value: "value" }, columns: [t("pipeline", "Pipeline"), t("stage", "Stage"), n("deals", "Open deals"), cur, m("value", "Value"), m("weighted", "Weighted value")],
    about: "Open deals right now. Value is the one-time deal value. Weighted value is each deal's value multiplied by its stage probability. Recurring value is not included.",
    run: async (tx, ctx) => (await tx`select p.id as pipeline_id, s.id as stage_id, p.name as pipeline, s.name as stage, d.currency, count(*)::int as deals, sum(d.value_minor)::bigint as value, round(sum(d.value_minor * s.probability / 100.0))::bigint as weighted
      from deals d join pipeline_stages s on s.id = d.stage_id join pipelines p on p.id = d.pipeline_id where d.org_id = ${ctx.orgId} and d.archived_at is null and d.status = 'open' ${biz(tx, ctx, "d.business_id")} group by p.id, s.id, d.currency order by p.position, p.name, s.position, d.currency`)
      .map(({ pipeline_id, stage_id, ...r }) => ({ ...r, href: query("/deals", { status: "open", pipeline: pipeline_id, stage: stage_id, currency: r.currency }) })) },
  win_rate: { group: "sales", title: "Win rate and sales cycle", dated: true, needs: ["deals.read"], chart: { label: "pipeline", value: "rate" }, columns: [t("pipeline", "Pipeline"), n("won", "Won"), n("lost", "Lost"), pc("rate", "Win rate"), days("cycle", "Average sales cycle")],
    about: "Win rate is deals won divided by deals won plus deals lost, by closing date in the period. Open deals are not in the denominator. The sales cycle is the average number of days from creating to winning a deal.",
    run: async (tx, ctx, r) => (await tx`select p.id, p.name as pipeline, count(*) filter (where d.status = 'won')::int as won, count(*) filter (where d.status = 'lost')::int as lost, avg(extract(epoch from d.closed_at - d.created_at) / 86400) filter (where d.status = 'won')::float as cycle
      from deals d join pipelines p on p.id = d.pipeline_id where d.org_id = ${ctx.orgId} and d.archived_at is null and d.status <> 'open' and d.closed_at >= ${r.a} and d.closed_at < ${r.b} ${biz(tx, ctx, "d.business_id")} group by p.id order by p.position, p.name`)
      .map((x) => ({ pipeline: x.pipeline, won: x.won, lost: x.lost, rate: share(x.won, x.won + x.lost), cycle: x.cycle, href: query("/deals", { status: "closed", pipeline: x.id, from: r.from, to: r.to }) })) },
  deal_size: { group: "sales", title: "Average deal size", dated: true, needs: ["deals.read"], chart: { label: "pipeline", value: "average" }, columns: [t("pipeline", "Pipeline"), cur, n("deals", "Deals won"), m("value", "Signed value"), m("average", "Average deal"), m("largest", "Largest deal")],
    about: "Deals won in the period with a one-time value above zero. Average is signed value divided by the number of those deals. Signed value is not money received.",
    run: async (tx, ctx, r) => (await tx`select p.id, p.name as pipeline, d.currency, count(*)::int as deals, sum(d.value_minor)::bigint as value, round(avg(d.value_minor))::bigint as average, max(d.value_minor)::bigint as largest from deals d join pipelines p on p.id = d.pipeline_id
      where d.org_id = ${ctx.orgId} and d.archived_at is null and d.status = 'won' and d.value_minor > 0 and d.closed_at >= ${r.a} and d.closed_at < ${r.b} ${biz(tx, ctx, "d.business_id")} group by p.id, d.currency order by p.position, p.name, d.currency`).map(({ id, ...x }) => ({ ...x, href: query("/deals", { status: "won", pipeline: id, currency: x.currency, from: r.from, to: r.to }) })) },
  stage_conversion: { group: "sales", title: "Stage conversion", dated: true, needs: ["deals.read"], columns: [t("pipeline", "Pipeline"), t("stage", "Stage"), n("reached", "Deals that reached it"), pc("step", "From the stage before"), pc("overall", "From the first stage")],
    about: "Deals created in the period that ever reached each stage or a later one. The step rate divides by the stage before, the overall rate by the first stage. Lost is an exit, so it is not a stage here. Recent deals may still move on.",
    run: async (tx, ctx, r) => { const rows = await tx`with reached as (select h.deal_id, s.pipeline_id, max(s.position) as pos from deal_stage_history h join deals d on d.id = h.deal_id join pipeline_stages s on s.id = h.to_stage_id and s.pipeline_id = d.pipeline_id
        where d.org_id = ${ctx.orgId} and d.archived_at is null and s.kind <> 'lost' and d.created_at >= ${r.a} and d.created_at < ${r.b} ${biz(tx, ctx, "d.business_id")} group by 1, 2)
        select p.id, p.name as pipeline, s.name as stage, (select count(*)::int from reached x where x.pipeline_id = p.id and x.pos >= s.position) as reached from pipelines p join pipeline_stages s on s.pipeline_id = p.id where p.id in (select pipeline_id from reached) and s.kind <> 'lost' order by p.position, p.name, s.position`;
      return rows.map((x, i) => { const first = rows.find((y) => y.id === x.id)!, before = rows[i - 1]?.id === x.id ? rows[i - 1] : null; return { pipeline: x.pipeline, stage: x.stage, reached: x.reached, step: before ? share(x.reached, before.reached) : null, overall: share(x.reached, first.reached) }; }); } },
  lost_reasons: { group: "sales", title: "Lost deal reasons", dated: true, needs: ["deals.read"], chart: { label: "reason", value: "deals" }, columns: [t("reason", "Reason"), n("deals", "Deals lost"), pc("share", "Share")],
    about: "Deals lost in the period by the reason recorded on the deal. Share is out of all deals lost in the period.",
    run: async (tx, ctx, r) => { const rows = await tx`select coalesce(nullif(btrim(lost_reason), ''), 'Not recorded') as reason, count(*)::int as deals from deals where org_id = ${ctx.orgId} and archived_at is null and status = 'lost' and closed_at >= ${r.a} and closed_at < ${r.b} ${biz(tx, ctx, "business_id")} group by 1 order by 2 desc, 1`, all = rows.reduce((s, x) => s + x.deals, 0);
      return rows.map((x) => ({ reason: x.reason, deals: x.deals, share: share(x.deals, all), href: query("/deals", { status: "lost", from: r.from, to: r.to }) })); } },
  forecast: { group: "sales", title: "Revenue forecast", dated: false, needs: ["deals.read"], chart: { label: "month", value: "weighted" }, columns: [t("month", "Expected to close"), cur, n("deals", "Open deals"), m("value", "Value"), m("weighted", "Weighted value")],
    about: "Open deals by the month they are expected to close. Weighted value uses each stage's probability. This is an estimate from your own dates and probabilities, not a promise. Past months hold deals whose date has gone by.",
    run: async (tx, ctx) => [...(await tx<ReportRow[]>`select coalesce(to_char(d.expected_close_on, 'YYYY-MM'), 'No date') as month, d.currency, count(*)::int as deals, sum(d.value_minor)::bigint as value, round(sum(d.value_minor * s.probability / 100.0))::bigint as weighted from deals d join pipeline_stages s on s.id = d.stage_id
      where d.org_id = ${ctx.orgId} and d.archived_at is null and d.status = 'open' ${biz(tx, ctx, "d.business_id")} group by 1, 2 order by 1, 2`)] },
  salespeople: { group: "sales", title: "Signed value by salesperson", dated: true, needs: ["deals.read"], chart: { label: "person", value: "value" }, columns: [t("person", "Owner"), cur, n("deals", "Deals won"), m("value", "Signed value"), m("average", "Average deal")],
    about: "Deals won in the period, credited to the person who owns the deal now. Value is signed one-time value, not money received.",
    run: async (tx, ctx, r) => (await tx`select d.owner_id, coalesce(nullif(o.full_name,''), o.email::text, 'No owner') as person, d.currency, count(*)::int as deals, sum(d.value_minor)::bigint as value, round(avg(d.value_minor))::bigint as average from deals d left join profiles o on o.id = d.owner_id
      where d.org_id = ${ctx.orgId} and d.archived_at is null and d.status = 'won' and d.closed_at >= ${r.a} and d.closed_at < ${r.b} ${biz(tx, ctx, "d.business_id")} group by d.owner_id, 2, 3 order by 5 desc`).map(({ owner_id, ...x }) => ({ ...x, href: query("/deals", { status: "won", owner: owner_id, currency: x.currency, from: r.from, to: r.to }) })) },

  collected: { group: "revenue", title: "Revenue by business", dated: true, needs: ["invoices.read"], chart: { label: "business", value: "collected" }, columns: [t("business", "Business"), cur, m("collected", "Collected"), m("refunded", "Refunded"), m("outstanding", "Outstanding now"), m("overdue", "Overdue now")],
    about: "Collected is payments received in the period less refunds made in the period. Outstanding is what is still owed on issued invoices today, and overdue is the part of it past its due date.",
    run: async (tx, ctx, r) => (await tx`select b.id, b.name as business, x.currency, sum(x.c)::bigint as collected, sum(x.r)::bigint as refunded, sum(x.o)::bigint as outstanding, sum(x.d)::bigint as overdue from (
        select p.business_id, p.currency, ${signed(tx)} as c, case p.kind when 'refund' then p.amount_minor else 0 end as r, 0 as o, 0 as d from payments p where p.org_id = ${ctx.orgId} and p.received_at >= ${r.a} and p.received_at < ${r.b}
        union all select business_id, currency, 0, 0, total_minor - paid_minor, case when due_on < ${today(ctx.timezone)}::date then total_minor - paid_minor else 0 end from invoices where org_id = ${ctx.orgId} and status = 'sent' and paid_minor < total_minor) x
      join businesses b on b.id = x.business_id where true ${biz(tx, ctx, "b.id")} group by b.id, x.currency order by 4 desc, 2`).map(({ id: _id, ...x }) => ({ ...x, href: query("/payments", { from: r.from, to: r.to }) })) },
  by_product: { group: "revenue", title: "Invoiced by product", dated: true, needs: ["invoices.read"], chart: { label: "product", value: "net" }, columns: [t("product", "Product"), t("category", "Service"), cur, n("quantity", "Quantity"), m("net", "Invoiced before tax"), n("invoices", "Invoices")],
    about: "Lines on invoices issued in the period, after discount and before tax. Void and draft invoices are left out. This is what was billed, not what was paid.",
    run: async (tx, ctx, r) => [...(await tx<ReportRow[]>`select coalesce(p.name, 'Lines without a product') as product, coalesce(nullif(p.category,''), 'Not set') as category, i.currency, sum(l.quantity)::float8 as quantity, sum(l.net_minor)::bigint as net, count(distinct i.id)::int as invoices
      from invoice_items l join invoices i on i.id = l.invoice_id left join products p on p.id = l.product_id where i.org_id = ${ctx.orgId} and i.status = 'sent' and i.issued_on between ${r.from}::date and ${r.to}::date ${biz(tx, ctx, "i.business_id")} group by 1, 2, 3 order by 5 desc limit 500`)] },
  by_service: { group: "revenue", title: "Invoiced by service", dated: true, needs: ["invoices.read"], chart: { label: "category", value: "net" }, columns: [t("category", "Service"), cur, m("net", "Invoiced before tax"), n("invoices", "Invoices")],
    about: "The same lines as Invoiced by product, added up by the product's category.",
    run: async (tx, ctx, r) => [...(await tx<ReportRow[]>`select coalesce(nullif(p.category,''), 'Not set') as category, i.currency, sum(l.net_minor)::bigint as net, count(distinct i.id)::int as invoices from invoice_items l join invoices i on i.id = l.invoice_id left join products p on p.id = l.product_id
      where i.org_id = ${ctx.orgId} and i.status = 'sent' and i.issued_on between ${r.from}::date and ${r.to}::date ${biz(tx, ctx, "i.business_id")} group by 1, 2 order by 3 desc`)] },
  recurring: { group: "revenue", title: "Recurring revenue and churn", dated: true, needs: ["invoices.read"], chart: { label: "business", value: "mrr" }, columns: [t("business", "Business"), cur, n("active", "Active subscriptions"), m("mrr", "Per month"), m("arr", "Per year"), n("canceled", "Canceled"), n("started", "Running at the start"), pc("churn", "Churn")],
    about: "Per month is every active or past due subscription as a monthly amount before tax: quarterly divided by 3, yearly by 12. Per year is that times 12. Churn is subscriptions running when the period began that were canceled during it, divided by all that were running when it began.",
    run: async (tx, ctx, r) => (await tx`select b.name as business, s.currency, count(*) filter (where s.status in ('active','past_due'))::int as active, coalesce(round(sum(s.amount_minor::numeric / case s.interval when 'month' then 1 when 'quarter' then 3 else 12 end) filter (where s.status in ('active','past_due'))), 0)::bigint as mrr,
        count(*) filter (where s.started_on < ${r.from}::date and (s.canceled_on is null or s.canceled_on >= ${r.from}::date))::int as started, count(*) filter (where s.started_on < ${r.from}::date and s.canceled_on between ${r.from}::date and ${r.to}::date)::int as canceled
      from subscriptions s join businesses b on b.id = s.business_id where s.org_id = ${ctx.orgId} ${biz(tx, ctx, "s.business_id")} group by b.id, s.currency order by 4 desc, 1`).map((x) => ({ business: x.business, currency: x.currency, active: x.active, mrr: x.mrr, arr: x.mrr * 12, canceled: x.canceled, started: x.started, churn: share(x.canceled, x.started), href: "/subscriptions" })) },
  receivables: { group: "revenue", title: "Outstanding receivables", dated: false, needs: ["invoices.read"], chart: { label: "client", value: "total" }, columns: [t("client", "Client"), cur, m("current", "Not due yet"), m("d30", "1 to 30 days late"), m("d60", "31 to 60 days late"), m("older", "Over 60 days late"), m("total", "Total owed")],
    about: "What is still owed today on issued invoices, by how far past the due date it is. Part payments are already taken off.",
    run: async (tx, ctx) => (await tx`select ${client(tx)} as client, x.currency, sum(owed) filter (where late <= 0)::bigint as current, sum(owed) filter (where late between 1 and 30)::bigint as d30, sum(owed) filter (where late between 31 and 60)::bigint as d60, sum(owed) filter (where late > 60)::bigint as older, sum(owed)::bigint as total
      from (select company_id, contact_id, currency, total_minor - paid_minor as owed, coalesce(${today(ctx.timezone)}::date - due_on, 0) as late from invoices where org_id = ${ctx.orgId} and status = 'sent' and paid_minor < total_minor ${biz(tx, ctx, "business_id")}) x
      left join companies co on co.id = x.company_id left join contacts k on k.id = x.contact_id group by 1, 2 order by 7 desc limit 500`).map((x) => ({ client: x.client, currency: x.currency, current: x.current ?? 0, d30: x.d30 ?? 0, d60: x.d60 ?? 0, older: x.older ?? 0, total: x.total, href: "/invoices?state=open" })) },
  lifetime_value: { group: "revenue", title: "Customer lifetime value", dated: false, needs: ["invoices.read"], chart: { label: "client", value: "collected" }, columns: [t("client", "Client"), cur, m("collected", "Collected in total"), n("payments", "Payments"), m("average", "Average payment"), dt("first", "First payment"), dt("last", "Latest payment")],
    about: "Everything collected from each client so far, less refunds. It looks back only: no future payments are guessed. Payments without a client appear as Not recorded. The first 500 clients by amount are shown.",
    run: async (tx, ctx) => (await tx`select co.id as company_id, k.id as contact_id, ${client(tx)} as client, p.currency, sum(${signed(tx)})::bigint as collected, count(*) filter (where p.kind = 'payment')::int as payments, round(avg(p.amount_minor) filter (where p.kind = 'payment'))::bigint as average,
        (min(p.received_at) filter (where p.kind = 'payment') at time zone ${ctx.timezone})::date::text as first, (max(p.received_at) filter (where p.kind = 'payment') at time zone ${ctx.timezone})::date::text as last
      from ${paid(tx)} where p.org_id = ${ctx.orgId} ${biz(tx, ctx, "p.business_id")} group by co.id, k.id, 3, 4 order by 5 desc limit 500`).map(({ company_id, contact_id, ...x }) => ({ ...x, href: company_id ? `/companies/${company_id}` : contact_id ? `/contacts/${contact_id}` : null })) },
  repeat_revenue: { group: "revenue", title: "Repeat customer revenue", dated: true, needs: ["invoices.read"], columns: [cur, m("total", "Collected from known clients"), m("repeat", "From repeat customers"), pc("share", "Repeat share"), n("clients", "Paying clients"), n("repeaters", "Repeat customers")],
    about: "A payment counts as repeat when the same client had already paid at least once before it. Refunds are not taken off here, and payments without a client are left out.",
    run: async (tx, ctx, r) => (await tx`select currency, sum(amount_minor)::bigint as total, coalesce(sum(amount_minor) filter (where nth > 1), 0)::bigint as repeat, count(distinct who)::int as clients, count(distinct who) filter (where nth > 1)::int as repeaters from (
        select p.currency, p.amount_minor, p.received_at, coalesce(co.id, k.id) as who, row_number() over (partition by coalesce(co.id, k.id) order by p.received_at, p.created_at, p.id) as nth from ${paid(tx)} where p.org_id = ${ctx.orgId} and p.kind = 'payment' and coalesce(co.id, k.id) is not null ${biz(tx, ctx, "p.business_id")}) x
      where received_at >= ${r.a} and received_at < ${r.b} group by 1 order by 1`).map((x) => ({ currency: x.currency, total: x.total, repeat: x.repeat, share: share(x.repeat, x.total), clients: x.clients, repeaters: x.repeaters })) },

  lead_sources: { group: "marketing", title: "Leads by source", dated: true, needs: ["contacts.read"], chart: { label: "source", value: "people" }, columns: [t("source", "Source"), n("people", "People added"), n("qualified", "Qualified"), pc("rate", "Qualified share"), n("meetings", "With a meeting"), n("customers", "Customers")],
    about: "Contacts added in the period by their recorded lead source. Qualified means the lead status is Qualified, or the lifecycle stage is sales qualified, opportunity or customer. Customers are counted by lifecycle stage.",
    run: async (tx, ctx, r) => (await tx`select s.id, coalesce(s.name::text, 'Not recorded') as source, count(*)::int as people, count(*) filter (where c.lead_status = 'qualified' or c.lifecycle_stage in ('sql','opportunity','customer','repeat_customer'))::int as qualified,
        count(*) filter (where exists (select 1 from meetings g where g.contact_id = c.id and g.status <> 'canceled'))::int as meetings, count(*) filter (where c.lifecycle_stage in ('customer','repeat_customer'))::int as customers
      from contacts c left join lead_sources s on s.id = c.source_id where c.org_id = ${ctx.orgId} and c.archived_at is null and c.merged_into is null and c.created_at >= ${r.a} and c.created_at < ${r.b} ${cBiz(tx, ctx)} group by s.id order by 3 desc, 2`)
      .map(({ id, ...x }) => ({ ...x, rate: share(x.qualified, x.people), href: id ? query("/contacts", { source: id, from: r.from, to: r.to }) : null }) as ReportRow) },
  campaigns: { group: "marketing", title: "Campaign performance and acquisition cost", dated: false, needs: ["marketing.read", "contacts.read", "invoices.read"], columns: [t("campaign", "Campaign"), t("channel", "Channel"), n("people", "People"), n("customers", "Paying customers"), pc("rate", "Became customers"), cur, m("cost", "Cost"), m("cac", "Cost per customer")],
    about: "People had at least one recorded visit from the campaign. Paying customers are those of them with a payment. Cost per customer is the cost you entered divided by paying customers, and stays empty until there is one. Someone reached by two campaigns counts in both.",
    run: async (tx, ctx) => (await tx`with paying as (select distinct coalesce(i.contact_id, s.contact_id, d.primary_contact_id) as contact_id from payments p left join invoices i on i.id = p.invoice_id left join subscriptions s on s.id = p.subscription_id left join deals d on d.id = i.deal_id where p.org_id = ${ctx.orgId} and p.kind = 'payment')
      select c.id, c.name as campaign, coalesce(nullif(c.channel,''), 'Not set') as channel, c.currency, c.cost_minor as cost, count(distinct e.contact_id)::int as people, count(distinct y.contact_id)::int as customers from campaigns c left join attribution_events e on e.campaign_id = c.id left join paying y on y.contact_id = e.contact_id
      where c.org_id = ${ctx.orgId} ${biz(tx, ctx, "c.business_id")} group by c.id order by 6 desc, 2 limit 500`).map(({ id, ...x }) => ({ ...x, rate: share(x.customers, x.people), cac: x.customers ? Math.round(x.cost / x.customers) : null, href: `/campaigns/${id}` }) as ReportRow) },
  landing_pages: { group: "marketing", title: "Landing page conversion", dated: true, needs: ["marketing.read"], columns: [t("page", "Page"), n("views", "Views"), n("answers", "Form answers"), pc("rate", "Conversion")],
    about: "Conversion is form answers sent from the page divided by page views in the period. Views are counted without cookies, so one person reloading counts twice.",
    run: async (tx, ctx, r) => (await tx`select p.name as page, (select coalesce(sum(v.views), 0)::int from landing_page_views v where v.page_id = p.id and v.day between ${r.from}::date and ${r.to}::date) as views, (select count(*)::int from form_submissions s where s.page_id = p.id and s.created_at >= ${r.a} and s.created_at < ${r.b}) as answers
      from landing_pages p where p.org_id = ${ctx.orgId} ${biz(tx, ctx, "p.business_id")} order by 2 desc, 1 limit 500`).map((x) => ({ page: x.page, views: x.views, answers: x.answers, rate: share(x.answers, x.views), href: "/landing-pages" })) },
  email_response: { group: "marketing", title: "Email response rate", dated: true, needs: ["email.read"], chart: { label: "mailbox", value: "rate" }, columns: [t("mailbox", "Mailbox"), n("sent", "Emails sent"), n("conversations", "Conversations"), n("replied", "Got a reply"), pc("rate", "Response rate")],
    about: "Conversations with at least one email sent in the period. Response rate is conversations where the contact wrote back after that email, divided by all of those conversations. Opens are not tracked.",
    run: async (tx, ctx, r) => (await tx`select b.address::text as mailbox, sum(x.n)::int as sent, count(*)::int as conversations, count(*) filter (where exists (select 1 from email_messages y where y.thread_id = x.thread_id and y.direction = 'in' and y.sent_at > x.first))::int as replied
      from (select thread_id, count(*) as n, min(sent_at) as first from email_messages where org_id = ${ctx.orgId} and direction = 'out' and status = 'sent' and sent_at >= ${r.a} and sent_at < ${r.b} group by 1) x join email_threads h on h.id = x.thread_id join mailboxes b on b.id = h.mailbox_id where true ${biz(tx, ctx, "h.business_id")} group by b.id order by 3 desc`)
      .map((x) => ({ mailbox: x.mailbox, sent: x.sent, conversations: x.conversations, replied: x.replied, rate: share(x.replied, x.conversations), href: "/inbox?view=all" })) },
  booked_meetings: { group: "marketing", title: "Booked meetings by source", dated: true, needs: ["tasks.read", "contacts.read"], chart: { label: "source", value: "booked" }, columns: [t("source", "Lead source"), n("booked", "Booked"), n("completed", "Completed"), n("missed", "Canceled or missed")],
    about: "Meetings added to the CRM in the period, by the lead source of the contact they are with.",
    run: async (tx, ctx, r) => [...(await tx<ReportRow[]>`select coalesce(s.name::text, 'Not recorded') as source, count(*)::int as booked, count(*) filter (where g.status = 'completed')::int as completed, count(*) filter (where g.status in ('canceled','no_show'))::int as missed from meetings g left join contacts c on c.id = g.contact_id left join lead_sources s on s.id = c.source_id
      where g.org_id = ${ctx.orgId} and g.created_at >= ${r.a} and g.created_at < ${r.b} ${biz(tx, ctx, "g.business_id")} group by 1 order by 2 desc, 1`)] },
  attribution: { group: "marketing", title: "Revenue attribution", dated: true, needs: ["marketing.read", "contacts.read", "invoices.read", "deals.read"], chart: { label: "source", value: "collected" }, columns: [t("source", "First known source"), cur, n("people", "People"), n("customers", "Paying customers"), m("won", "Signed value"), m("collected", "Collected")],
    about: "People added since the start of the period, credited to the first visit we know of, and everything they have signed and paid until today. This is single-touch attribution: later visits get no credit. The end of the period is always today.",
    run: async (tx, ctx, r) => (await attribution(tx, ctx, { by: "source", model: "first", days: Math.max(1, Math.ceil((Date.now() - r.a.getTime()) / 864e5)) })).flatMap((x): ReportRow[] => { const all = [...new Set([...Object.keys(x.won), ...Object.keys(x.collected)])].sort(); return (all.length ? all : [""]).map((c) => ({ source: x.key ?? "Not known", currency: c || null, people: x.people, customers: x.customers, won: c ? (x.won[c] ?? 0) : null, collected: c ? (x.collected[c] ?? 0) : null })); }) },

  sponsorship_income: { group: "sponsorship", title: "Sponsorship income", dated: false, needs: ["sponsorships.read", "invoices.read"], columns: [cur, n("deals", "Sponsorships"), m("agreed", "Agreed value"), m("average", "Average deal"), m("collected", "Collected"), m("outstanding", "Outstanding")],
    about: `All ${LIVE}. Average is agreed value divided by sponsorships that have one. Collected and outstanding come from the linked invoices.`,
    run: async (tx, ctx) => sponsorReport(await listSponsorships(tx, ctx)).money.map((x) => ({ currency: x.currency, deals: x.count, agreed: x.agreed, average: x.average, collected: x.collected, outstanding: x.outstanding, href: "/sponsorships" })) },
  sponsorship_conversion: { group: "sponsorship", title: "Sponsorship conversion", dated: true, needs: ["sponsorships.read"], columns: [t("channel", "Channel"), n("inquiries", "Inquiries"), n("agreed", "Agreed"), n("declined", "Declined"), n("open", "Still open"), pc("rate", "Conversion")],
    about: "Sponsorships added in the period. Conversion is those that reached Agreed or later divided by all of them, including the ones still open.",
    run: async (tx, ctx, r) => (await tx`select coalesce(nullif(channel,''), 'No channel') as channel, count(*)::int as inquiries, count(*) filter (where status in ('agreed','in_production','published','completed'))::int as agreed, count(*) filter (where status = 'declined')::int as declined, count(*) filter (where status in ('inquiry','negotiating'))::int as open
      from sponsorships where org_id = ${ctx.orgId} and created_at >= ${r.a} and created_at < ${r.b} ${biz(tx, ctx, "business_id")} group by 1 order by 2 desc, 1`).map((x) => ({ channel: x.channel, inquiries: x.inquiries, agreed: x.agreed, declined: x.declined, open: x.open, rate: share(x.agreed, x.inquiries) })) },
  publishing: { group: "sponsorship", title: "Upcoming publishing commitments", dated: false, needs: ["sponsorships.read"], columns: [dt("due", "Publish by"), t("title", "Sponsorship"), t("sponsor", "Sponsor"), t("channel", "Channel"), t("status", "Status"), days("days", "Days left")],
    about: "Sponsorships agreed or in production that are not published yet. A negative number of days means the date has passed.",
    run: async (tx, ctx) => { const now = Date.parse(today(ctx.timezone)); return (await listSponsorships(tx, ctx)).filter((s) => ["agreed", "in_production"].includes(s.status) && !s.published_on).sort((a, b) => (a.publish_due ?? "9").localeCompare(b.publish_due ?? "9")).map((s) => ({ due: s.publish_due, title: s.title, sponsor: s.sponsor, channel: s.channel, status: s.status.replace("_", " "), days: s.publish_due ? Math.round((Date.parse(s.publish_due) - now) / 864e5) : null, href: `/sponsorships/${s.id}` })); } },
  sponsorship_unpaid: { group: "sponsorship", title: "Unpaid sponsorship invoices", dated: false, needs: ["sponsorships.read", "invoices.read"], columns: [t("title", "Sponsorship"), t("sponsor", "Sponsor"), cur, m("total", "Invoice"), m("owed", "Still owed"), dt("due", "Due")],
    about: "Issued invoices linked to a sponsorship that are not fully paid.",
    run: async (tx, ctx) => (await tx`select s.title, c.name as sponsor, i.id, i.currency, i.total_minor as total, i.total_minor - i.paid_minor as owed, i.due_on::text as due from sponsorships s join invoices i on i.id = s.invoice_id left join companies c on c.id = s.company_id where s.org_id = ${ctx.orgId} and i.status = 'sent' and i.paid_minor < i.total_minor ${biz(tx, ctx, "s.business_id")} order by i.due_on nulls last`).map(({ id, ...x }) => ({ ...x, href: `/invoices/${id}` }) as ReportRow) },
  brands: { group: "sponsorship", title: "Revenue by brand", dated: false, needs: ["sponsorships.read", "invoices.read"], chart: { label: "sponsor", value: "collected" }, columns: [t("sponsor", "Brand"), cur, n("deals", "Sponsorships"), m("agreed", "Agreed value"), m("collected", "Collected")],
    about: `All ${LIVE}, by sponsor. Collected comes from the linked invoices.`,
    run: async (tx, ctx) => { const out = new Map<string, ReportRow & { collected: number }>(); for (const s of await listSponsorships(tx, ctx)) { if (["inquiry", "negotiating", "declined"].includes(s.status)) continue; const k = `${s.company_id}:${s.currency}`, x = out.get(k) ?? { sponsor: s.sponsor ?? "No company", currency: s.currency, deals: 0, agreed: 0, collected: 0, href: s.company_id ? `/companies/${s.company_id}` : null }; x.deals = Number(x.deals) + 1; x.agreed = Number(x.agreed) + (s.agreed_minor ?? 0); x.collected += s.invoice_paid ?? 0; out.set(k, x); } return [...out.values()].sort((a, b) => b.collected - a.collected); } },

  activity_people: { group: "activity", title: "Activity by person", dated: true, needs: ["tasks.read"], chart: { label: "person", value: "total" }, columns: [t("person", "Person"), n("calls", "Calls"), n("emails", "Emails"), n("meetings", "Meetings"), n("messages", "Messages"), n("other", "Other"), n("total", "Total")],
    about: "Activities that happened in the period, by the person who logged them. Emails include those the CRM logged when they were sent or received.",
    run: async (tx, ctx, r) => (await tx`select a.created_by, coalesce(nullif(p.full_name,''), p.email::text, 'System') as person, count(*) filter (where type = 'call')::int as calls, count(*) filter (where type = 'email')::int as emails, count(*) filter (where type = 'meeting')::int as meetings, count(*) filter (where type = 'message')::int as messages, count(*) filter (where type not in ('call','email','meeting','message'))::int as other, count(*)::int as total
      from activities a left join profiles p on p.id = a.created_by where a.org_id = ${ctx.orgId} and a.occurred_at >= ${r.a} and a.occurred_at < ${r.b} ${biz(tx, ctx, "a.business_id")} group by a.created_by, 2 order by 8 desc`).map(({ created_by: _c, ...x }) => ({ ...x, href: "/activities" })) },
  tasks_people: { group: "activity", title: "Tasks by person", dated: true, needs: ["tasks.read"], chart: { label: "person", value: "done" }, columns: [t("person", "Assignee"), n("done", "Completed"), pc("on_time", "On time"), n("open", "Open now"), n("overdue", "Overdue now")],
    about: "Completed counts tasks finished in the period. On time is those finished by their due date divided by those that had one. Open and overdue are as of now.",
    run: async (tx, ctx, r) => (await tx`select t.assignee_id, coalesce(nullif(p.full_name,''), p.email::text, 'Nobody') as person, count(*) filter (where done)::int as done, count(*) filter (where done and due_at is not null)::int as dated, count(*) filter (where done and completed_at <= due_at)::int as punctual, count(*) filter (where completed_at is null)::int as open,
        count(*) filter (where completed_at is null and due_at < now() and (snoozed_until is null or snoozed_until <= now()))::int as overdue from (select *, coalesce(completed_at >= ${r.a} and completed_at < ${r.b}, false) as done from tasks where org_id = ${ctx.orgId} and (completed_at is null or completed_at >= ${r.a})) t left join profiles p on p.id = t.assignee_id
      where true ${biz(tx, ctx, "t.business_id")} group by t.assignee_id, 2 order by 3 desc, 2`).map((x) => ({ person: x.person, done: x.done, on_time: share(x.punctual, x.dated), open: x.open, overdue: x.overdue, href: x.assignee_id ? query("/tasks", { view: "open", assignee: x.assignee_id }) : null })) },
  meetings: { group: "activity", title: "Meetings", dated: true, needs: ["tasks.read"], columns: [t("business", "Business"), n("total", "Meetings"), n("completed", "Completed"), n("missed", "No show"), n("canceled", "Canceled"), pc("rate", "Show rate")],
    about: "Meetings that start in the period. Show rate is completed divided by completed plus no-shows. Mark meetings as completed or no show to make it useful.",
    run: async (tx, ctx, r) => (await tx`select b.name as business, count(*)::int as total, count(*) filter (where g.status = 'completed')::int as completed, count(*) filter (where g.status = 'no_show')::int as missed, count(*) filter (where g.status = 'canceled')::int as canceled from meetings g join businesses b on b.id = g.business_id
      where g.org_id = ${ctx.orgId} and g.starts_at >= ${r.a} and g.starts_at < ${r.b} ${biz(tx, ctx, "g.business_id")} group by b.id order by 2 desc, 1`).map((x) => ({ business: x.business, total: x.total, completed: x.completed, missed: x.missed, canceled: x.canceled, rate: share(x.completed, x.completed + x.missed), href: "/meetings" })) },

  ai_usage: { group: "ai", title: "AI usage and cost", dated: true, needs: ["ai.use"], chart: { label: "feature", value: "cost" }, columns: [t("feature", "Feature"), t("model", "Model"), n("calls", "Calls"), n("failed", "Failed"), n("input", "Tokens in"), n("output", "Tokens out"), m("cost", "Estimated cost")],
    about: "Calls to Claude made by this workspace. Cost is tokens multiplied by the public list price, so your bill can differ. Without the settings permission you see only your own calls.",
    run: async (tx, ctx, r) => (await tx`select feature, model, count(*)::int as calls, count(*) filter (where outcome <> 'ok')::int as failed, sum(input_tokens)::bigint as input, sum(output_tokens)::bigint as output, sum(cost_micros)::float8 / 10000 as cost from ai_usage where org_id = ${ctx.orgId} and created_at >= ${r.a} and created_at < ${r.b} ${biz(tx, ctx, "business_id")} group by 1, 2 order by 3 desc`).map((x) => ({ ...x, currency: "USD" }) as ReportRow) },
  automation: { group: "ai", title: "Automation results", dated: true, needs: ["workflows.read"], chart: { label: "workflow", value: "runs" }, columns: [t("workflow", "Workflow"), n("runs", "Runs"), n("ok", "Succeeded"), n("failed", "Failed"), pc("rate", "Success rate"), n("minutes", "Minutes saved per run"), n("hours", "Estimated hours saved")],
    about: "Runs started in the period, without tests. Success rate is succeeded divided by succeeded plus failed. Hours saved is succeeded runs multiplied by the minutes you entered in the workflow's settings, and stays empty until you enter them.",
    run: async (tx, ctx, r) => (await tx`select w.id, w.name as workflow, w.minutes_saved::float8 as minutes, count(*)::int as runs, count(*) filter (where r.status = 'succeeded')::int as ok, count(*) filter (where r.status = 'failed')::int as failed from workflow_runs r join workflows w on w.id = r.workflow_id
      where r.org_id = ${ctx.orgId} and not r.test and r.created_at >= ${r.a} and r.created_at < ${r.b} ${biz(tx, ctx, "r.business_id")} group by w.id order by 4 desc, 2`).map((x) => ({ workflow: x.workflow, runs: x.runs, ok: x.ok, failed: x.failed, rate: share(x.ok, x.ok + x.failed), minutes: x.minutes, hours: x.minutes === null ? null : Math.round((x.ok * x.minutes) / 6) / 10, href: `/runs?workflow=${x.id}` })) },
};
const allowed = (ctx: ReportCtx, needs: string[]) => needs.every((p) => ctx.permissions.includes(p));
export const reportsFor = (ctx: ReportCtx, group?: string) => Object.entries(REPORTS).filter(([, r]) => (!group || r.group === group) && allowed(ctx, r.needs)).map(([key, r]) => ({ key, group: r.group, title: r.title, about: r.about, dated: r.dated }));

// ---------------------------------------------------------------- custom reports
const person = (tx: Tx, a: string) => tx`coalesce(nullif(${tx(a)}.full_name,''), ${tx(a)}.email::text, 'Nobody')`;
const _frag = (tx: Tx) => tx``;
type Sql = ReturnType<typeof _frag>;
type Built = { needs: string; from: Sql; where: Sql; currency?: Sql; measures: Record<string, [Sql, Column["type"]]>; dates: Record<string, Sql>; plain?: string[]; groups: Record<string, Sql>; status: Record<string, Sql> };
/** Each choice from SOURCES as fixed SQL. Dates listed in plain are calendar days, the others are instants. */
function build(tx: Tx, ctx: ReportCtx, source: keyof typeof SOURCES): Built {
  const day = today(ctx.timezone), is = (col: string, list: string[]) => Object.fromEntries(list.map((v) => [v, tx`${tx(col)} = ${v}`])), all = (tx_: string) => tx`${tx(`${tx_}.org_id`)} = ${ctx.orgId}`;
  switch (source) {
    case "deals": return { needs: "deals.read", currency: tx`d.currency`, from: tx`deals d join pipeline_stages s on s.id = d.stage_id join pipelines p on p.id = d.pipeline_id join businesses b on b.id = d.business_id left join profiles o on o.id = d.owner_id left join lead_sources q on q.id = d.source_id`, where: tx`${all("d")} and d.archived_at is null ${biz(tx, ctx, "d.business_id")}`,
      measures: { count: [tx`count(*)::int`, "number"], value: [tx`sum(d.value_minor)::bigint`, "money"], average: [tx`round(avg(d.value_minor))::bigint`, "money"], weighted: [tx`round(sum(d.value_minor * s.probability / 100.0))::bigint`, "money"] }, dates: { created: tx`d.created_at`, closed: tx`d.closed_at`, close: tx`d.expected_close_on` }, plain: ["close"],
      groups: { business: tx`b.name`, pipeline: tx`p.name`, stage: tx`p.name || ': ' || s.name`, owner: person(tx, "o"), source: tx`coalesce(q.name::text, 'Not recorded')`, status: tx`initcap(d.status)`, priority: tx`initcap(d.priority)` }, status: is("d.status", ["open", "won", "lost"]) };
    case "contacts": return { needs: "contacts.read", from: tx`contacts c left join profiles o on o.id = c.owner_id left join lead_sources q on q.id = c.source_id`, where: tx`${all("c")} and c.archived_at is null and c.merged_into is null ${cBiz(tx, ctx)}`, measures: { count: [tx`count(*)::int`, "number"], score: [tx`round(avg(c.lead_score), 1)::float8`, "number"] }, dates: { created: tx`c.created_at` },
      groups: { source: tx`coalesce(q.name::text, 'Not recorded')`, stage: tx`c.lifecycle_stage`, status: tx`c.lead_status`, owner: person(tx, "o"), country: tx`coalesce(nullif(c.country,''), 'Not recorded')` }, status: is("c.lead_status", ["new", "working", "qualified", "nurture", "unqualified"]) };
    case "payments": return { needs: "invoices.read", currency: tx`p.currency`, from: tx`${paid(tx)} join businesses b on b.id = p.business_id`, where: tx`${all("p")} ${biz(tx, ctx, "p.business_id")}`, measures: { net: [tx`sum(${signed(tx)})::bigint`, "money"], count: [tx`count(*)::int`, "number"] }, dates: { received: tx`p.received_at` },
      groups: { business: tx`b.name`, client: client(tx), method: tx`initcap(replace(p.method, '_', ' '))` }, status: is("p.kind", ["payment", "refund"]) };
    case "invoices": return { needs: "invoices.read", currency: tx`i.currency`, from: tx`invoices i join businesses b on b.id = i.business_id left join companies co on co.id = i.company_id left join contacts k on k.id = i.contact_id`, where: tx`${all("i")} and i.status = 'sent' ${biz(tx, ctx, "i.business_id")}`,
      measures: { total: [tx`sum(i.total_minor)::bigint`, "money"], owed: [tx`sum(greatest(i.total_minor - i.paid_minor, 0))::bigint`, "money"], count: [tx`count(*)::int`, "number"] }, dates: { issued: tx`i.issued_on`, due: tx`i.due_on` }, plain: ["issued", "due"], groups: { business: tx`b.name`, client: client(tx) },
      status: { open: tx`i.paid_minor < i.total_minor`, paid: tx`i.paid_minor >= i.total_minor`, overdue: tx`i.paid_minor < i.total_minor and i.due_on < ${day}::date` } };
    case "tasks": return { needs: "tasks.read", from: tx`tasks t left join businesses b on b.id = t.business_id left join profiles o on o.id = t.assignee_id`, where: tx`${all("t")} ${biz(tx, ctx, "t.business_id")}`, measures: { count: [tx`count(*)::int`, "number"] }, dates: { created: tx`t.created_at`, due: tx`t.due_at`, completed: tx`t.completed_at` },
      groups: { business: tx`coalesce(b.name, 'No business')`, assignee: person(tx, "o"), priority: tx`initcap(t.priority)` }, status: { open: tx`t.completed_at is null`, done: tx`t.completed_at is not null`, overdue: tx`t.completed_at is null and t.due_at < now()` } };
    case "activities": return { needs: "tasks.read", from: tx`activities a left join businesses b on b.id = a.business_id left join profiles o on o.id = a.created_by`, where: tx`${all("a")} ${biz(tx, ctx, "a.business_id")}`, measures: { count: [tx`count(*)::int`, "number"] }, dates: { happened: tx`a.occurred_at` }, groups: { business: tx`coalesce(b.name, 'No business')`, type: tx`initcap(a.type)`, person: person(tx, "o") }, status: {} };
    case "meetings": return { needs: "tasks.read", from: tx`meetings g join businesses b on b.id = g.business_id`, where: tx`${all("g")} ${biz(tx, ctx, "g.business_id")}`, measures: { count: [tx`count(*)::int`, "number"], hours: [tx`round(sum(extract(epoch from g.ends_at - g.starts_at)) / 3600, 1)::float8`, "number"] }, dates: { starts: tx`g.starts_at` }, groups: { business: tx`b.name`, status: tx`initcap(replace(g.status, '_', ' '))` }, status: is("g.status", ["scheduled", "completed", "canceled", "no_show"]) };
  }
}
const LIMIT = 500;
async function custom(tx: Tx, ctx: ReportCtx, s: Extract<ReportSpec, { kind: "custom" }>, r: Range): Promise<Omit<ReportResult, "range">> {
  const d = SOURCES[s.source], b = build(tx, ctx, s.source), label = (o: Record<string, string>, k: string) => o[k], on = b.dates[s.date], plain = b.plain?.includes(s.date);
  if (!allowed(ctx, [b.needs])) throw new UserError("You do not have permission to see this report.");
  const pick = (g: string) => (g === "month" ? (plain ? tx`to_char(${on}, 'YYYY-MM')` : tx`to_char(${on} at time zone ${ctx.timezone}, 'YYYY-MM')`) : b.groups[g]);
  const [measure, type] = b.measures[s.measure], split = !!s.split, coin = type === "money" && b.currency;
  const rows = await tx<ReportRow[]>`select ${pick(s.group)} as a ${split ? tx`, ${pick(s.split)} as b` : tx``} ${coin ? tx`, ${coin} as currency` : tx``}, ${measure} as value from ${b.from}
    where ${b.where} ${s.status ? tx`and ${b.status[s.status]}` : tx``} and ${plain ? tx`${on} between ${r.from}::date and ${r.to}::date` : tx`${on} >= ${r.a} and ${on} < ${r.b}`}
    group by 1 ${split ? tx`, 2` : tx``} ${coin ? (split ? tx`, 3` : tx`, 2`) : tx``} order by ${s.group === "month" ? tx`a` : tx`value desc nulls last, a`} ${split ? tx`, b` : tx``} limit ${LIMIT}`;
  const title = `${label(d.measures, s.measure)} by ${label(d.groups, s.group).toLowerCase()}${split ? ` and ${label(d.groups, s.split).toLowerCase()}` : ""}`;
  return { title, about: `${d.label}${s.status ? `, ${label(d.status, s.status).toLowerCase()} only` : ""}, by ${label(d.dates, s.date).toLowerCase()} date. ${coin ? "Each currency is its own row. " : ""}The first ${LIMIT} rows are shown.`, chart: split ? null : { label: "a", value: "value" },
    columns: [t("a", label(d.groups, s.group)), ...(split ? [t("b", label(d.groups, s.split))] : []), ...(coin ? [cur] : []), { key: "value", label: label(d.measures, s.measure), type }], rows: [...rows] };
}

/** The one way to produce a report: pages, exports, schedules, the API and MCP all come through here. */
export async function runReport(tx: Tx, ctx: ReportCtx, spec: ReportSpec): Promise<ReportResult> {
  const { from, to } = resolveRange(spec, ctx.timezone), next = new Date(Date.parse(`${to}T00:00Z`) + 864e5).toISOString().slice(0, 10);
  const r: Range = { from, to, a: fromLocal(`${from}T00:00`, ctx.timezone), b: fromLocal(`${next}T00:00`, ctx.timezone) };
  if (spec.kind === "custom") return { ...(await custom(tx, ctx, spec, r)), range: { from, to } };
  const d = Object.hasOwn(REPORTS, spec.key) ? REPORTS[spec.key] : null;
  if (!d) throw new UserError("That report does not exist.");
  if (!allowed(ctx, d.needs)) throw new UserError("You do not have permission to see this report.");
  return { title: d.title, about: d.about, columns: d.columns, chart: d.chart ?? null, rows: await d.run(tx, ctx, r), range: d.dated ? { from, to } : null };
}

/** Plain values for a spreadsheet: money in major units with its currency in its own column, shares as fractions. */
export function reportCsv(r: ReportResult): string {
  const line = (l: unknown[]) => l.map(csvCell).join(",");
  return [line(r.columns.map((c) => (c.type === "percent" ? `${c.label} (fraction)` : c.label))), ...r.rows.map((x) => line(r.columns.map((c) => { const v = x[c.key]; return c.type === "money" && v !== null && v !== undefined && x.currency ? Number(fromMinor(Number(v), String(x.currency))) : v; })))].join("\r\n") + "\r\n";
}
export const slug = (r: ReportResult) => r.title.toLowerCase().replace(/[^a-z0-9]+/g, "-");

const HOUR = "07:00";
/** The next time a scheduled report is due: seven in the morning in the owner's time zone. */
export function nextRun(schedule: "daily" | "weekly" | "monthly", tz: string, now = new Date()): Date {
  const d = new Date(`${today(tz, now)}T00:00Z`);
  if (schedule === "daily") d.setUTCDate(d.getUTCDate() + 1);
  else if (schedule === "weekly") d.setUTCDate(d.getUTCDate() + (((8 - d.getUTCDay()) % 7) || 7)); // next Monday
  else d.setUTCMonth(d.getUTCMonth() + 1, 1);
  return fromLocal(`${d.toISOString().slice(0, 10)}T${HOUR}`, tz);
}

export type Schedule = "daily" | "weekly" | "monthly";
export type Saved = { id: string; org_id: string; name: string; business_id: string | null; spec: ReportSpec; shared: boolean; schedule: Schedule | null; next_run_at: Date | null; created_by: string; by: string };
export const listSaved = async (tx: Tx, org: string, id?: string): Promise<Saved[]> => [...(await tx<Saved[]>`select r.id, r.org_id, r.name, r.business_id, r.spec, r.shared, r.schedule, r.next_run_at, r.created_by, coalesce(nullif(p.full_name,''), p.email::text, 'A former member') as by from saved_reports r left join profiles p on p.id = r.created_by where r.org_id = ${org} ${id ? tx`and r.id = ${id}` : tx``} order by lower(r.name) limit 200`)];
/** A saved report keeps the business it was made for. Falling back to every business would show the wrong totals under its name. */
export function runSaved(tx: Tx, ctx: ReportCtx, r: Pick<Saved, "business_id" | "spec">): Promise<ReportResult> {
  if (r.business_id && !ctx.businesses.some((b) => b.id === r.business_id)) throw new UserError("You cannot see the business this report is about.");
  return runReport(tx, { ...ctx, businessId: r.business_id }, reportSpec.parse(r.spec));
}
const KEEP = 24;
/** Runs a due report as the person who scheduled it and tells them. A report that can no longer run says why and stays on its schedule. */
export async function runScheduled(asUser: AsUser, org: string, id: string, now = new Date()) {
  const [r] = await asUser((tx) => listSaved(tx, org, id));
  if (!r?.schedule || !r.next_run_at || new Date(r.next_run_at) > now) return;
  const ctx = await loadContext(r.created_by, org);
  if (!ctx || ctx.orgId !== org) return;
  let problem: string | null = null, result: ReportResult | null = null;
  try { result = await asUser((tx) => runSaved(tx, ctx, r)); } catch (e) { if (!(e instanceof UserError)) throw e; problem = e.message; }
  await asUser(async (tx) => {
    // The old date in the condition makes a second attempt at the same run do nothing.
    if (!(await tx`update saved_reports set next_run_at = ${nextRun(r.schedule!, ctx.timezone, now)} where id = ${id} and date_trunc('milliseconds', next_run_at) = ${r.next_run_at} returning 1`).length) return;
    if (result) { await tx`insert into report_runs (org_id, report_id, result) values (${org}, ${id}, ${tx.json(result as never)})`; await tx`delete from report_runs where report_id = ${id} and id not in (select id from report_runs where report_id = ${id} order by created_at desc limit ${KEEP})`; }
    await tx`select app.notify_self(${org}, ${problem ? `${r.name} could not run` : `${r.name} is ready`}, ${problem ?? `${result!.rows.length} rows`}, ${`/reports/saved/${id}`})`;
  });
}
/** A report for a page: a person without access to its data reads why instead of an error page. */
export async function show(tx: Tx, ctx: ReportCtx, spec: ReportSpec): Promise<{ spec: ReportSpec; result: ReportResult | null; error?: string }> {
  try { return { spec, result: await runReport(tx, ctx, spec) }; } catch (e) { if (e instanceof UserError) return { spec, result: null, error: e.message }; throw e; }
}
export const groupsFor = (ctx: ReportCtx) => [...new Set(reportsFor(ctx).map((r) => r.group))];
