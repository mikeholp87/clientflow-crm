import "server-only";
import type { DIMENSIONS, FormField, Submission, Visit } from "@/lib/forms";
import { asPublic } from "./sales/stripe";
import { contactWhere, type ListParams, type Scope } from "./crm/contacts";
import type { Tx } from "./db";
import { UserError } from "./errors";

export const isUuid = (v: unknown): v is string => typeof v === "string" && /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(v);
const biz = (tx: Tx, ctx: Scope, t: string) => (ctx.businessId ? tx`and ${tx(t)}.business_id = ${ctx.businessId}` : tx``);

// ---------------------------------------------------------------- public pages
export type Brand = { id: string; name: string; color: string; website: string | null; booking_url: string | null };
export type PublicForm = { id: string; title: string; intro: string; fields: FormField[]; button: string; thanks: string; brand: Brand };
export type PublicPage = { id: string; headline: string; body: string; brand: Brand; form: PublicForm | null };
export const publicForm = async (id: string): Promise<PublicForm | null> => (isUuid(id) ? asPublic(async (tx) => (await tx`select app.public_form(${id}) as r`)[0].r) : null);
export const publicPage = async (slug: string): Promise<PublicPage | null> => (/^[a-z0-9-]{3,80}$/.test(slug) ? asPublic(async (tx) => (await tx`select app.public_page(${slug}) as r`)[0].r) : null);
export const submitForm = (form: string, key: string, d: Submission, visits: Visit[], page: string | null): Promise<string> =>
  asPublic(async (tx) => (await tx`select app.submit_form(${form}, ${key}, ${tx.json(d)}, ${tx.json(visits)}, ${page}) as r`)[0].r);

// ---------------------------------------------------------------- forms, pages, campaigns
export type FormRow = { id: string; business_id: string; name: string; template: string; title: string; intro: string; fields: FormField[]; button: string; thanks: string; status: "draft" | "active" | "paused"; source_id: string | null; notify_id: string | null; submissions: number; last_at: Date | null };
export const listForms = async (tx: Tx, ctx: Scope, id?: string): Promise<FormRow[]> => [...(await tx<FormRow[]>`select f.id, f.business_id, f.name, f.template, f.title, f.intro, f.fields, f.button, f.thanks, f.status, f.source_id, f.notify_id, s.n as submissions, s.last_at
  from forms f, lateral (select count(*)::int as n, max(created_at) as last_at from form_submissions x where x.form_id = f.id) s where f.org_id = ${ctx.orgId} ${id ? tx`and f.id = ${id}` : biz(tx, ctx, "f")} order by f.created_at desc limit 200`)];
export type SubmissionRow = { id: string; contact_id: string | null; contact: string | null; answers: { label: string; value: string }[]; consent: boolean | null; new_contact: boolean; page: string | null; created_at: Date };
export const listSubmissions = async (tx: Tx, form: string): Promise<SubmissionRow[]> => [...(await tx<SubmissionRow[]>`select s.id, s.contact_id, coalesce(nullif(c.full_name,''), c.primary_email::text) as contact, s.answers, s.consent, s.new_contact, p.name as page, s.created_at
  from form_submissions s left join contacts c on c.id = s.contact_id left join landing_pages p on p.id = s.page_id where s.form_id = ${form} order by s.created_at desc limit 200`)];
export type PageRow = { id: string; business_id: string; form_id: string | null; form: string | null; form_active: boolean | null; slug: string; name: string; headline: string; body: string; status: "draft" | "published"; views: number; submissions: number };
export const listPages = async (tx: Tx, ctx: Scope): Promise<PageRow[]> => [...(await tx<PageRow[]>`select p.id, p.business_id, p.form_id, f.name as form, f.status = 'active' as form_active, p.slug, p.name, p.headline, p.body, p.status,
  (select coalesce(sum(views), 0)::int from landing_page_views v where v.page_id = p.id) as views, (select count(*)::int from form_submissions s where s.page_id = p.id) as submissions
  from landing_pages p left join forms f on f.id = p.form_id where p.org_id = ${ctx.orgId} ${biz(tx, ctx, "p")} order by p.created_at desc limit 200`)];
export type CampaignRow = { id: string; business_id: string; name: string; utm: string; channel: string; status: "planned" | "active" | "finished"; starts_on: string | null; ends_on: string | null; goal: string; cost_minor: number; currency: string; people: number; links: number };
export const listMarketing = async (tx: Tx, ctx: Scope, id?: string): Promise<CampaignRow[]> => [...(await tx<CampaignRow[]>`select c.id, c.business_id, c.name, c.utm, c.channel, c.status, c.starts_on::text, c.ends_on::text, c.goal, c.cost_minor, c.currency,
  (select count(distinct contact_id)::int from attribution_events e where e.campaign_id = c.id) as people, (select count(*)::int from campaign_links l where l.campaign_id = c.id) as links
  from campaigns c where c.org_id = ${ctx.orgId} ${id ? tx`and c.id = ${id}` : biz(tx, ctx, "c")} order by c.status = 'finished', c.created_at desc limit 200`)];
export type LinkRow = { id: string; code: string; label: string; destination: string; source: string; medium: string; content: string; video_url: string | null; article_url: string | null; people: number };
export const campaignLinks = async (tx: Tx, id: string): Promise<LinkRow[]> => [...(await tx<LinkRow[]>`select l.id, l.code, l.label, l.destination, l.source, l.medium, l.content, l.video_url, l.article_url, (select count(distinct contact_id)::int from attribution_events e where e.link_id = l.id) as people from campaign_links l where l.campaign_id = ${id} order by l.created_at desc`)];
export type SourceRow = { id: string; name: string; contacts: number; qualified: number; customers: number };
export const listSources = async (tx: Tx, ctx: Scope): Promise<{ rows: SourceRow[]; none: number }> => {
  const mine = ctx.businessId ? tx`and exists (select 1 from contact_business_relationships r where r.contact_id = c.id and r.business_id = ${ctx.businessId})` : tx``;
  return {
    rows: [...(await tx<SourceRow[]>`select s.id, s.name::text, count(c.id)::int as contacts, count(c.id) filter (where c.lead_status = 'qualified')::int as qualified, count(c.id) filter (where c.lifecycle_stage in ('customer','repeat_customer'))::int as customers
      from lead_sources s left join contacts c on c.source_id = s.id and c.archived_at is null ${mine} where s.org_id = ${ctx.orgId} group by s.id order by contacts desc, lower(s.name::text)`)],
    none: (await tx`select count(*)::int as n from contacts c where c.org_id = ${ctx.orgId} and c.source_id is null and c.archived_at is null ${mine}`)[0].n,
  };
};

// ---------------------------------------------------------------- segments
export type SegmentRow = { id: string; business_id: string | null; name: string; rules: ListParams; people: number; reachable: number };
/** The saved rules as list filters. The business is part of the rules, so consent is read for that business. */
export const segmentParams = (s: { business_id: string | null; rules: ListParams }): ListParams => ({ ...s.rules, ...(s.business_id ? { business: s.business_id } : {}) });
export async function listSegments(tx: Tx, ctx: Scope, id?: string): Promise<SegmentRow[]> {
  const rows = [...(await tx<SegmentRow[]>`select id, business_id, name, rules from segments s where org_id = ${ctx.orgId} ${id ? tx`and id = ${id}` : ctx.businessId ? tx`and (business_id = ${ctx.businessId} or business_id is null)` : tx``} order by lower(name) limit 100`)];
  const all = { ...ctx, businessId: null }, out: SegmentRow[] = [];
  for (const s of rows) {
    const p = segmentParams(s), [n] = await tx`select count(*)::int as people, count(*) filter (where c.primary_email is not null and ${consentIs(tx, "opted_in", s.business_id)} and not ${consentIs(tx, "opted_out", s.business_id)})::int as reachable from contacts c where ${contactWhere(tx, all, p)}`;
    out.push({ ...s, people: n.people, reachable: n.reachable });
  }
  return out;
}
const consentIs = (tx: Tx, v: string, business: string | null) => tx`exists (select 1 from contact_business_relationships r where r.contact_id = c.id and r.email_consent = ${v} ${business ? tx`and r.business_id = ${business}` : tx``})`;
/** Starts a published sequence for everyone in the segment who has not opted out. People already in it are skipped by the database. */
export async function enrollSegment(tx: Tx, ctx: Scope, segment: string, workflow: string): Promise<{ started: number; skipped: number }> {
  const [s] = await tx<SegmentRow[]>`select id, business_id, name, rules from segments where id = ${segment} and org_id = ${ctx.orgId}`, [w] = await tx`select id, business_id, kind from workflows where id = ${workflow} and org_id = ${ctx.orgId}`;
  if (!s || w?.kind !== "sequence") throw new UserError("Choose a published sequence.");
  const people = await tx`select c.id from contacts c where ${contactWhere(tx, { ...ctx, businessId: null }, segmentParams(s))} and c.primary_email is not null and not ${consentIs(tx, "opted_out", w.business_id ?? s.business_id)} order by c.created_at limit 501`;
  if (people.length > 500) throw new UserError("Start a sequence for at most 500 people at a time. Narrow the segment first.");
  let started = 0;
  for (const p of people) if ((await tx`select app.start_workflow(${w.id}, ${tx.json({ contact_id: p.id })}) as r`)[0].r) started++;
  return { started, skipped: people.length - started };
}

// ---------------------------------------------------------------- attribution
export type AttributionRow = { key: string | null; people: number; qualified: number; opportunities: number; customers: number; won: Record<string, number>; collected: Record<string, number> };
/**
 * Single-touch attribution: each person counts once, under one interaction, also when they deal with several of the businesses in view.
 * "first" is the earliest interaction we know of. "last" is the most recent one we know of before their first payment, or the most recent one if they have not paid.
 * People without a recorded interaction stay in the result with a null key, so the totals are everyone added in the period.
 */
export async function attribution(tx: Tx, ctx: Scope, f: { by: keyof typeof DIMENSIONS; model: "first" | "last"; days: number }): Promise<AttributionRow[]> {
  const key = {
    source: tx`case when t.id is null then null else coalesce(lower(t.source), substring(t.referrer from '^https?://(?:www\\.)?([^/:]+)'), 'Direct or not shared') end`,
    campaign: tx`coalesce((select name from campaigns where id = t.campaign_id), t.campaign)`, video: tx`t.video`, article: tx`t.article`, website: tx`substring(t.landing_page from '^https?://(?:www\\.)?([^/:]+)')`, landing: tx`t.landing_page`,
  }[f.by];
  return [...(await tx<AttributionRow[]>`
    with people as (select r.contact_id, c.lead_status, c.lifecycle_stage from contact_business_relationships r join contacts c on c.id = r.contact_id
        where r.org_id = ${ctx.orgId} and c.merged_into is null and c.archived_at is null ${biz(tx, ctx, "r")}
        group by r.contact_id, c.lead_status, c.lifecycle_stage having min(r.started_at) > now() - make_interval(days => ${f.days})),
      -- Each payment belongs to one person: the invoice's contact, the subscription's contact, or the deal's primary contact.
      paid as (select coalesce(i.contact_id, s.contact_id, d.primary_contact_id) as contact_id, p.currency, sum(case p.kind when 'payment' then p.amount_minor else -p.amount_minor end)::bigint as amount, min(p.received_at) as first_at
        from payments p left join invoices i on i.id = p.invoice_id left join subscriptions s on s.id = p.subscription_id left join deals d on d.id = i.deal_id where p.org_id = ${ctx.orgId} ${biz(tx, ctx, "p")} group by 1, 2),
      deal as (select d.primary_contact_id as contact_id, d.currency, coalesce(sum(value_minor) filter (where status = 'won'), 0)::bigint as won from deals d where d.org_id = ${ctx.orgId} and d.archived_at is null and d.primary_contact_id is not null ${biz(tx, ctx, "d")} group by 1, 2),
      each as (select p.*, ${key} as key,
          exists (select 1 from deal d where d.contact_id = p.contact_id) as has_deal,
          exists (select 1 from paid x where x.contact_id = p.contact_id and x.amount > 0) as has_paid
        from people p left join lateral (select e.* from attribution_events e where e.contact_id = p.contact_id ${biz(tx, ctx, "e")}
          ${f.model === "first" ? tx`order by e.occurred_at` : tx`and e.occurred_at <= coalesce((select min(first_at) from paid x where x.contact_id = p.contact_id), 'infinity') order by e.occurred_at desc`} limit 1) t on true)
    select e.key, count(*)::int as people, count(*) filter (where e.lead_status = 'qualified' or e.lifecycle_stage in ('sql','opportunity','customer','repeat_customer') or e.has_deal)::int as qualified,
      count(*) filter (where e.has_deal)::int as opportunities, count(*) filter (where e.has_paid)::int as customers,
      coalesce((select jsonb_object_agg(currency, n) from (select d.currency, sum(d.won) as n from deal d join each y on y.contact_id = d.contact_id where y.key is not distinct from e.key and d.won > 0 group by 1) z), '{}') as won,
      coalesce((select jsonb_object_agg(currency, n) from (select x.currency, sum(x.amount) as n from paid x join each y on y.contact_id = x.contact_id where y.key is not distinct from e.key group by 1) z), '{}') as collected
    from each e group by e.key order by e.key is null, customers desc, qualified desc, people desc, e.key limit 200`)];
}
/** Payments that no person can be credited with. */
export const unlinkedPayments = async (tx: Tx, ctx: Scope): Promise<number> => (await tx`select count(*)::int as n from payments p left join invoices i on i.id = p.invoice_id left join subscriptions s on s.id = p.subscription_id left join deals d on d.id = i.deal_id
  where p.org_id = ${ctx.orgId} and p.kind = 'payment' and coalesce(i.contact_id, s.contact_id, d.primary_contact_id) is null ${biz(tx, ctx, "p")}`)[0].n;
