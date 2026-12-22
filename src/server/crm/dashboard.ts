import "server-only";
import type { Tx } from "../db";
import type { ListParams, Scope } from "./contacts";
import { fromLocal, today } from "@/lib/format";

export const RANGES = {
  today: "Today", yesterday: "Yesterday", "7d": "Last 7 days", "30d": "Last 30 days", month: "Current month", last_month: "Previous month",
  quarter: "Current quarter", year: "Current year", custom: "Custom range",
} as const;
const DAY = /^\d{4}-\d\d-\d\d$/;
/** Inclusive local calendar days. */
export function resolveRange(p: ListParams, tz: string, now = new Date()): { key: string; from: string; to: string } {
  const t = today(tz, now);
  const shift = (d: string, n: number) => new Date(Date.parse(`${d}T00:00Z`) + n * 864e5).toISOString().slice(0, 10);
  const [y, m] = [Number(t.slice(0, 4)), Number(t.slice(5, 7))];
  const first = (yy: number, mm: number) => new Date(Date.UTC(yy, mm - 1, 1)).toISOString().slice(0, 10);
  switch (p.range) {
    case "today": return { key: "today", from: t, to: t };
    case "yesterday": return { key: "yesterday", from: shift(t, -1), to: shift(t, -1) };
    case "7d": return { key: "7d", from: shift(t, -6), to: t };
    case "month": return { key: "month", from: first(y, m), to: t };
    case "last_month": return { key: "last_month", from: first(y, m - 1), to: shift(first(y, m), -1) };
    case "quarter": return { key: "quarter", from: first(y, Math.floor((m - 1) / 3) * 3 + 1), to: t };
    case "year": return { key: "year", from: first(y, 1), to: t };
    case "custom": if (DAY.test(p.from ?? "") && DAY.test(p.to ?? "") && p.from! <= p.to!) return { key: "custom", from: p.from!, to: p.to! };
  }
  return { key: "30d", from: shift(t, -29), to: t };
}

export type MoneyBy = { currency: string; minor: number };
export type Dashboard = {
  counts: { contacts: number; new_leads: number; qualified: number; open_deals: number; won: number; lost: number; overdue_tasks: number; follow_up: number; stalled: number; no_action: number };
  money: { currency: string; pipeline: number; weighted: number; won: number; avg_won: number }[];
  leadsOverTime: { day: string; n: number }[];
  wonOverTime: { day: string; currency: string; minor: number }[];
  stages: { pipeline: string; stage: string; color: string; n: number }[];
  byBusiness: { business: string; currency: string; minor: number }[];
  sources: { source: string; leads: number; won: number }[];
  funnel: { stage: string; reached: number }[];
  cycle: { bucket: string; n: number }[];
  avgCycleDays: number | null;
};

/**
 * Metric definitions are documented in DATABASE.md. Deal value is one-time value only; recurring value is never added to it,
 * and currencies are never combined.
 */
export async function loadDashboard(tx: Tx, ctx: Scope, range: { from: string; to: string }, pipelineId?: string): Promise<Dashboard> {
  const from = fromLocal(`${range.from}T00:00`, ctx.timezone);
  const to = fromLocal(`${new Date(Date.parse(`${range.to}T00:00Z`) + 864e5).toISOString().slice(0, 10)}T00:00`, ctx.timezone);
  const org = ctx.orgId, biz = ctx.businessId, tz = ctx.timezone;
  const cBiz = biz ? tx`and exists (select 1 from contact_business_relationships r where r.contact_id = c.id and r.business_id = ${biz})` : tx``;
  const dBiz = biz ? tx`and d.business_id = ${biz}` : tx``;
  const live = tx`c.org_id = ${org} and c.archived_at is null ${cBiz}`;
  const deals = tx`d.org_id = ${org} and d.archived_at is null ${dBiz}`;
  const isLead = tx`c.lifecycle_stage in ('lead','mql','sql','opportunity') and c.lead_status <> 'none'`;
  const stalled = tx`d.status = 'open' and d.last_activity_at < now() - make_interval(days => coalesce(s.stalled_after_days, b.stalled_after_days))`;

  const [cc] = await tx`select count(*) as contacts, count(*) filter (where ${isLead} and c.created_at >= ${from} and c.created_at < ${to}) as new_leads,
    count(*) filter (where ${isLead} and c.lead_status = 'qualified') as qualified,
    count(*) filter (where c.next_follow_up_at <= now()) as follow_up from contacts c where ${live}`;
  const [dc] = await tx`select count(*) filter (where d.status = 'open') as open_deals,
    count(*) filter (where d.status = 'won' and d.closed_at >= ${from} and d.closed_at < ${to}) as won,
    count(*) filter (where d.status = 'lost' and d.closed_at >= ${from} and d.closed_at < ${to}) as lost,
    count(*) filter (where ${stalled}) as stalled, count(*) filter (where d.status = 'open' and coalesce(d.next_action,'') = '') as no_action
    from deals d join pipeline_stages s on s.id = d.stage_id join businesses b on b.id = d.business_id where ${deals}`;
  const [{ overdue_tasks }] = await tx`select count(*) as overdue_tasks from tasks t where t.org_id = ${org} and t.completed_at is null and t.due_at < now()
    and (t.snoozed_until is null or t.snoozed_until <= now()) ${biz ? tx`and t.business_id = ${biz}` : tx``}`;
  const inRange = tx`d.closed_at >= ${from} and d.closed_at < ${to}`;
  const money = await tx<Dashboard["money"]>`select d.currency,
      coalesce(sum(d.value_minor) filter (where d.status = 'open'), 0)::bigint as pipeline,
      coalesce(round(sum(d.value_minor * s.probability / 100.0) filter (where d.status = 'open')), 0)::bigint as weighted,
      coalesce(sum(d.value_minor) filter (where d.status = 'won' and ${inRange}), 0)::bigint as won,
      coalesce(round(avg(d.value_minor) filter (where d.status = 'won' and d.value_minor > 0 and ${inRange})), 0)::bigint as avg_won
    from deals d join pipeline_stages s on s.id = d.stage_id where ${deals} group by d.currency
    having sum(d.value_minor) filter (where d.status = 'open' or (d.status = 'won' and ${inRange})) > 0 order by 2 desc, 1`;
  const leadsOverTime = await tx<Dashboard["leadsOverTime"]>`select g::date::text as day, coalesce(x.n, 0) as n
    from generate_series(${range.from}::date, ${range.to}::date, '1 day') g
    left join (select (c.created_at at time zone ${tz})::date as day, count(*) as n from contacts c where ${live} and ${isLead} and c.created_at >= ${from} and c.created_at < ${to} group by 1) x on x.day = g::date order by g`;
  const wonOverTime = await tx<Dashboard["wonOverTime"]>`select (d.closed_at at time zone ${tz})::date::text as day, d.currency, sum(d.value_minor)::bigint as minor
    from deals d where ${deals} and d.status = 'won' and ${inRange} group by 1, 2 order by 1`;
  const stages = await tx<Dashboard["stages"]>`select p.name as pipeline, s.name as stage, s.color, count(*) as n from deals d join pipeline_stages s on s.id = d.stage_id
    join pipelines p on p.id = d.pipeline_id where ${deals} and d.status = 'open' group by p.id, s.id order by p.position, s.position`;
  const byBusiness = await tx<Dashboard["byBusiness"]>`select b.name as business, d.currency, sum(d.value_minor)::bigint as minor from deals d join businesses b on b.id = d.business_id
    where ${deals} and d.status = 'won' and ${inRange} group by b.id, d.currency order by 3 desc`;
  const sources = await tx<Dashboard["sources"]>`select coalesce(s.name::text, 'Not recorded') as source, count(*) as leads,
      count(*) filter (where exists (select 1 from deals d where d.primary_contact_id = c.id and d.status = 'won' and d.archived_at is null)) as won
    from contacts c left join lead_sources s on s.id = c.source_id where ${live} and c.created_at >= ${from} and c.created_at < ${to} group by 1 order by 2 desc limit 8`;
  // Deals created in range that ever reached at least each stage of the chosen pipeline. Lost is excluded: it is an exit, not a step.
  const funnel = pipelineId ? await tx<Dashboard["funnel"]>`
    with reached as (select h.deal_id, max(s.position) as pos from deal_stage_history h join deals d on d.id = h.deal_id join pipeline_stages s on s.id = h.to_stage_id
      where ${deals} and d.pipeline_id = ${pipelineId} and s.pipeline_id = ${pipelineId} and s.kind <> 'lost' and d.created_at >= ${from} and d.created_at < ${to} group by 1)
    select s.name as stage, (select count(*) from reached r where r.pos >= s.position) as reached from pipeline_stages s
    where s.pipeline_id = ${pipelineId} and s.kind <> 'lost' order by s.position` : [];
  const cycle = await tx<Dashboard["cycle"]>`select bucket, count(*) as n from (select case when x < 8 then '0-7 days' when x < 31 then '8-30 days' when x < 91 then '31-90 days' else '90+ days' end as bucket, x
    from (select extract(epoch from d.closed_at - d.created_at) / 86400 as x from deals d where ${deals} and d.status = 'won' and ${inRange}) q) z group by 1 order by min(x)`;
  const [{ avg }] = await tx`select avg(extract(epoch from d.closed_at - d.created_at) / 86400)::float as avg from deals d where ${deals} and d.status = 'won' and ${inRange}`;
  return {
    counts: { ...cc, ...dc, overdue_tasks } as Dashboard["counts"], money: [...money], leadsOverTime: [...leadsOverTime], wonOverTime: [...wonOverTime],
    stages: [...stages], byBusiness: [...byBusiness], sources: [...sources], funnel: [...funnel], cycle: [...cycle], avgCycleDays: avg,
  };
}
