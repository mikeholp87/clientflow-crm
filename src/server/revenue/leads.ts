import "server-only";
import type { Tx } from "../db";
import type { Scope } from "../crm/contacts";
import { DEFAULT_SCORING, score, type Facts, type Factor, type ScoringConfig } from "@/lib/scoring";

export type ScoreRow = { id: string; score: number; factors: Factor[]; override_reason: string | null; created_at: Date; by: string | null };
export async function scoringConfig(tx: Tx, org: string): Promise<ScoringConfig> {
  return ((await tx`select config from scoring_models where org_id = ${org}`)[0]?.config as ScoringConfig) ?? DEFAULT_SCORING;
}
const BATCH = 500;
/** Rescores contacts that have no manual override. Pass one id to score one contact, even if overridden when force is set. Writes history only when something changed. */
export async function scoreContacts(tx: Tx, org: string, o: { id?: string; after?: string; force?: boolean } = {}): Promise<string | null> {
  const config = await scoringConfig(tx, org);
  const rows = await tx<(Facts & { id: string; last_factors: Factor[] | null })[]>`
    select c.id, co.industry, coalesce(co.country, c.country) as country, co.employee_range as size, c.lifecycle_stage as lifecycle,
      c.primary_email is not null as email, exists (select 1 from contact_phones p where p.contact_id = c.id) as phone, coalesce(c.job_title, '') <> '' as title, c.company_id is not null as company,
      (select count(*)::int from jsonb_array_elements(s.findings) f where f->>'state' = 'not_seen') as gaps, v.visibility_score as visibility,
      (select extract(day from now() - max(m.sent_at))::int from email_messages m join email_threads t on t.id = m.thread_id where t.contact_id = c.id and m.direction = 'in') as "repliedDays",
      (select extract(day from now() - max(m.starts_at))::int from meetings m where m.contact_id = c.id and m.status = 'completed' and m.starts_at <= now()) as "metDays",
      (select extract(day from now() - max(a.occurred_at))::int from activities a where a.contact_id = c.id and a.occurred_at <= now()) as "activeDays",
      (select count(*)::int from deals d where d.primary_contact_id = c.id and d.status = 'open' and d.archived_at is null) as "openDeals",
      (select count(*)::int from meetings m where m.contact_id = c.id and m.status = 'scheduled' and m.starts_at > now()) as upcoming, last.factors as last_factors
    from contacts c left join companies co on co.id = c.company_id
      left join lateral (select findings from assessments a where a.company_id = c.company_id and a.kind = 'site' and a.status = 'completed' order by a.created_at desc limit 1) s on true
      left join lateral (select visibility_score from assessments a where a.company_id = c.company_id and a.kind = 'visiscan' and a.status = 'completed' order by a.created_at desc limit 1) v on true
      left join lateral (select factors, override_reason from lead_scores l where l.contact_id = c.id order by l.created_at desc limit 1) last on true
    where c.org_id = ${org} and c.archived_at is null ${o.id ? tx`and c.id = ${o.id}` : tx`and app.can_link('contact', c.org_id, c.id)`} ${o.after ? tx`and c.id > ${o.after}` : tx``} ${o.force ? tx`` : tx`and last.override_reason is null`}
    order by c.id limit ${BATCH}`;
  const out = rows.map((f) => ({ id: f.id, ...score(config, f), old: f.last_factors })).filter((r) => JSON.stringify(r.old?.map((x) => [x.key, x.points, x.state])) !== JSON.stringify(r.factors.map((x) => [x.key, x.points, x.state])));
  if (out.length) {
    await tx`insert into lead_scores (org_id, contact_id, score, factors) select ${org}, x.id, x.score, x.factors from jsonb_to_recordset(${tx.json(out.map(({ id, score: s, factors }) => ({ id, score: s, factors })) as never)}) x(id uuid, score int, factors jsonb)`;
    await tx`update contacts c set lead_score = x.score from jsonb_to_recordset(${tx.json(out.map(({ id, score: s }) => ({ id, score: s })) as never)}) x(id uuid, score int) where c.id = x.id and c.lead_score is distinct from x.score`;
  }
  return rows.length === BATCH ? rows.at(-1)!.id : null;
}
export async function overrideScore(tx: Tx, org: string, contact: string, value: number, reason: string) {
  await tx`insert into lead_scores (org_id, contact_id, score, override_reason) values (${org}, ${contact}, ${value}, ${reason})`;
  await tx`update contacts set lead_score = ${value} where id = ${contact} and org_id = ${org}`;
}
export const scoreHistory = async (tx: Tx, contact: string): Promise<ScoreRow[]> => [...(await tx<ScoreRow[]>`select l.id, l.score, l.factors, l.override_reason, l.created_at, coalesce(nullif(p.full_name,''), p.email::text) as by from lead_scores l left join profiles p on p.id = l.created_by where l.contact_id = ${contact} order by l.created_at desc limit 20`)];

export type Recommendation = { id: string; title: string; detail: string; evidence: string[]; source: "rule" | "ai"; status: string; business_id: string; company_id: string | null; contact_id: string | null; deal_id: string | null; assessment_id: string | null; subject: string; href: string; created_at: Date };
export const listRecommendations = async (tx: Tx, ctx: Scope, status = "open", company?: string): Promise<Recommendation[]> => [...(await tx<Recommendation[]>`
  select r.*, coalesce(d.title, co.name, nullif(c.full_name,''), c.primary_email::text, 'Record') as subject, case when r.deal_id is not null then '/deals/' || r.deal_id when r.company_id is not null then '/companies/' || r.company_id else '/contacts/' || r.contact_id end as href
  from recommendations r left join deals d on d.id = r.deal_id left join companies co on co.id = r.company_id left join contacts c on c.id = r.contact_id
  where r.org_id = ${ctx.orgId} and r.status = ${status} ${ctx.businessId ? tx`and r.business_id = ${ctx.businessId}` : tx``} ${company ? tx`and r.company_id = ${company}` : tx``} order by r.created_at desc limit 200`)];
/** Facts already in the CRM that usually need someone to act. Running it again adds nothing twice, and a dismissed item stays dismissed until the facts change. */
export async function findRecommendations(tx: Tx, ctx: Scope): Promise<number> {
  const biz = ctx.businessId ? tx`and d.business_id = ${ctx.businessId}` : tx``;
  const r = await tx`with found as (
      select d.org_id, d.business_id, d.id as deal_id, 'stalled:' || d.id || ':' || d.last_activity_at::date as k, 'Follow up on a quiet deal' as title, 'Decide the next step, or close the deal.' as detail,
        jsonb_build_array('Last activity on ' || d.last_activity_at::date) as evidence from deals d join businesses b on b.id = d.business_id
        where d.org_id = ${ctx.orgId} ${biz} and d.status = 'open' and d.archived_at is null and d.last_activity_at < now() - make_interval(days => b.stalled_after_days)
      union all select d.org_id, d.business_id, d.id, 'overdue:' || d.id || ':' || d.expected_close_on, 'Update an expected close date', 'The date has passed and the deal is still open.', jsonb_build_array('Expected to close on ' || d.expected_close_on)
        from deals d where d.org_id = ${ctx.orgId} ${biz} and d.status = 'open' and d.archived_at is null and d.expected_close_on < current_date
      union all select d.org_id, d.business_id, d.id, 'nonext:' || d.id || ':' || d.stage_id, 'Set a next action', 'This deal has no next action recorded.', jsonb_build_array('The next action field is empty')
        from deals d where d.org_id = ${ctx.orgId} ${biz} and d.status = 'open' and d.archived_at is null and coalesce(d.next_action, '') = '' and d.last_activity_at < now() - interval '3 days')
    insert into recommendations (org_id, business_id, deal_id, source, dedupe_key, title, detail, evidence) select org_id, business_id, deal_id, 'rule', k, title, detail, evidence from found where app.in_business(org_id, business_id, 'research.write') limit 200 on conflict (org_id, dedupe_key) do nothing returning 1`;
  return r.length;
}
