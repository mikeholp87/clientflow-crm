import "server-only";
import type { AsUser } from "../action";
import type { Tx } from "../db";
import { UserError } from "../errors";
import { createContact, type Scope } from "../crm/contacts";
import { createCompany, createDeal, createTask } from "../crm/records";
import { companyInput, contactInput, dealInput, taskInput } from "@/lib/schemas";
import { fromMinor, normalizeDomain, toLocal } from "@/lib/format";
import { gaps, suggestService, type Finding } from "@/lib/findings";
import { score, type Factor } from "@/lib/scoring";
import { scoringConfig } from "./leads";
import { dataforseo, discoveryCeiling, secretFor, ServiceError, type Discover, type Found } from "./services";
import { checkSite, type SiteResult } from "./site";
import { FetchError, fetchPublic, type Fetcher } from "./web";

export type Criteria = { industry?: string; country?: string; city?: string; size?: string; list?: string };
export type Campaign = { id: string; org_id: string; business_id: string; name: string; provider: "list" | "crm" | "dataforseo"; criteria: Criteria; max_prospects: number; budget_micros: number; spent_micros: number; target_service: string; est_value_minor: number | null; currency: string; status: string; discovered_at: Date | null; error: string | null; created_at: Date; prospects: number };
export type Prospect = { id: string; name: string; domain: string | null; website: string | null; industry: string | null; country: string | null; region: string | null; city: string | null; phone: string | null; email: string | null; source: string; company_id: string | null; already_known: boolean; score: number | null; factors: Factor[]; suggested_service: string | null; status: string; researched_at: Date | null; note: string | null; findings: Finding[] | null; visibility_score: number | null; scan_status: string | null };

export const listCampaigns = async (tx: Tx, ctx: Scope, id?: string): Promise<Campaign[]> => [...(await tx<Campaign[]>`select c.*, (select count(*)::int from prospects p where p.campaign_id = c.id) as prospects from research_campaigns c where c.org_id = ${ctx.orgId} ${id ? tx`and c.id = ${id}` : ctx.businessId ? tx`and c.business_id = ${ctx.businessId}` : tx``} order by c.created_at desc limit 100`)];
export const listProspects = async (tx: Tx, campaign: string): Promise<Prospect[]> => [...(await tx<Prospect[]>`select p.*, p.email::text, s.findings, v.visibility_score, v.status as scan_status from prospects p
  left join lateral (select findings from assessments a where a.prospect_id = p.id and a.kind = 'site' and a.status = 'completed' order by created_at desc limit 1) s on true
  left join lateral (select visibility_score, status from assessments a where a.prospect_id = p.id and a.kind = 'visiscan' order by created_at desc limit 1) v on true where p.campaign_id = ${campaign} order by p.status = 'dismissed', p.score desc nulls last, p.name limit 200`)];

/** One business per line: "Name, website" or just a website. */
export function parseList(text: string): Found[] {
  return text.split(/\r?\n/).flatMap((line) => {
    const parts = line.split(/[,\t;]/).map((x) => x.trim().replace(/^"|"$/g, "")).filter(Boolean), site = parts.find((x) => normalizeDomain(x) && !/\s|@/.test(x));
    if (!site) return [];
    return [{ name: (parts.find((x) => x !== site) ?? normalizeDomain(site)!).slice(0, 200), website: /^https?:/i.test(site) ? site : `https://${site}` }];
  });
}
async function discover(asUser: AsUser, c: Campaign, live?: Discover): Promise<{ items: Found[]; costMicros: number }> {
  const q = c.criteria;
  if (c.provider === "list") return { items: parseList(q.list ?? ""), costMicros: 0 };
  if (c.provider === "crm") return { costMicros: 0, items: await asUser(async (tx) => [...(await tx<Found[]>`select co.name, coalesce(co.website, 'https://' || co.domain) as website, co.industry, co.country, co.city, co.phone, co.id::text as ref from companies co where co.org_id = ${c.org_id} and co.archived_at is null and co.domain is not null
    and exists (select 1 from company_businesses b where b.company_id = co.id and b.business_id = ${c.business_id})
    ${q.industry ? tx`and co.industry ilike ${`%${q.industry.replace(/[%_\\]/g, "\\$&")}%`}` : tx``} ${q.country ? tx`and lower(co.country) = lower(${q.country})` : tx``} ${q.city ? tx`and lower(co.city) = lower(${q.city})` : tx``} ${q.size ? tx`and co.employee_range = ${q.size}` : tx``} order by co.created_at desc limit ${c.max_prospects}`)]) };
  if (discoveryCeiling(c.max_prospects) > c.budget_micros) throw new UserError(`The research budget is too small. This search may cost up to $${(discoveryCeiling(c.max_prospects) / 1e6).toFixed(2)}.`);
  return (live ?? dataforseo(await secretFor(asUser, c.org_id, "dataforseo")))({ query: q.industry ?? "", city: q.city, country: q.country, limit: c.max_prospects });
}

export async function runResearch(asUser: AsUser, id: string, deps: { fetcher?: Fetcher; discover?: Discover } = {}): Promise<void> {
  const [c] = await asUser((tx) => tx<Campaign[]>`update research_campaigns set status = 'running', error = null where id = ${id} and status in ('queued','running') returning *`);
  if (!c) return;
  try {
    if (!c.discovered_at) {
      // Claimed before paying: if the process dies here the campaign fails instead of buying the same search again.
      if (c.provider === "dataforseo" && c.spent_micros > 0) throw new UserError("The search was interrupted after it was sent, so it may have been charged. Start a new campaign to search again.");
      if (c.provider === "dataforseo" && discoveryCeiling(c.max_prospects) <= c.budget_micros) await asUser(async (tx) => { await tx`update research_campaigns set spent_micros = 1 where id = ${id}`; });
      const found = await discover(asUser, c, deps.discover);
      await asUser(async (tx) => {
        const seen = new Set<string>();
        for (const f of found.items) {
          const domain = normalizeDomain(f.website); if (!domain || seen.has(domain) || seen.size >= c.max_prospects) continue;
          seen.add(domain);
          const [known] = await tx`select id from companies where org_id = ${c.org_id} and domain = ${domain} and archived_at is null`;
          await tx`insert into prospects (org_id, business_id, campaign_id, name, domain, website, industry, country, region, city, phone, source, source_ref, company_id, already_known)
            values (${c.org_id}, ${c.business_id}, ${id}, ${f.name.trim().slice(0, 200) || domain}, ${domain}, ${f.website}, ${f.industry ?? null}, ${f.country ?? null}, ${f.region ?? null}, ${f.city ?? null}, ${f.phone ?? null}, ${c.provider}, ${f.ref ?? null}, ${known?.id ?? null}, ${!!known}) on conflict do nothing`;
        }
        await tx`update research_campaigns set discovered_at = now(), spent_micros = ${found.costMicros} where id = ${id}`;
      });
    }
    const todo = await asUser((tx) => tx<Prospect[]>`select * from prospects where campaign_id = ${id} and researched_at is null order by id`);
    for (let i = 0; i < todo.length; i += 4) await Promise.all(todo.slice(i, i + 4).map((p) => researchOne(asUser, c, p, deps.fetcher ?? fetchPublic)));
    await asUser(async (tx) => { await tx`update research_campaigns set status = 'completed' where id = ${id}`; await tx`select app.notify_self(${c.org_id}, 'Lead research finished', ${c.name}, ${`/research/${id}`})`; });
  } catch (e) {
    if (!(e instanceof UserError || e instanceof ServiceError)) throw e;
    await asUser(async (tx) => { await tx`update research_campaigns set status = 'failed', error = ${e.message.slice(0, 500)} where id = ${id}`; });
  }
}
async function researchOne(asUser: AsUser, c: Campaign, p: Prospect, fetcher: Fetcher) {
  let site: SiteResult | null = null, note: string | null = null;
  try { site = await checkSite(p.website!, fetcher); } catch (e) { if (!(e instanceof FetchError)) throw e; note = e.message; }
  await asUser(async (tx) => {
    const email = site?.email ?? null, phone = p.phone ?? site?.phone ?? null;
    const s = score(await scoringConfig(tx, c.org_id), { industry: p.industry, country: p.country, size: null, gaps: site ? gaps(site.findings).length : null, visibility: null, repliedDays: null, metDays: null, activeDays: null, openDeals: 0, upcoming: 0, lifecycle: null, email: !!email, phone: !!phone, title: false, company: true });
    if (site) await tx`insert into assessments (org_id, business_id, prospect_id, kind, url, status, findings, limits, completed_at) values (${c.org_id}, ${c.business_id}, ${p.id}, 'site', ${site.url}, 'completed', ${tx.json(site.findings)}, ${tx.json(site.limits)}, now())`;
    await tx`update prospects set email = ${email}, phone = ${phone}, score = ${s.score}, factors = ${tx.json(s.factors)}, suggested_service = ${site ? suggestService(site.findings, c.target_service) : null}, note = ${note}, status = 'researched', researched_at = now() where id = ${p.id}`;
  });
}

/** Turns a reviewed prospect into CRM records: company, shared-mailbox contact, deal and review task. Existing records are linked, not duplicated. */
export async function acceptProspect(tx: Tx, ctx: Scope, id: string, pipelineId: string): Promise<string> {
  const [p] = await tx<(Prospect & { business_id: string; campaign_id: string })[]>`select * from prospects where id = ${id} and org_id = ${ctx.orgId} and status in ('new','researched') for update`;
  if (!p) throw new UserError("This prospect was already handled.");
  const [c] = await tx<Campaign[]>`select * from research_campaigns where id = ${p.campaign_id}`;
  const [stage] = await tx`select id from pipeline_stages where pipeline_id = ${pipelineId} and org_id = ${ctx.orgId} and kind = 'open' order by position limit 1`;
  if (!stage) throw new UserError("Choose a pipeline.");
  const [known] = p.domain ? await tx`select id from companies where org_id = ${ctx.orgId} and domain = ${p.domain} and archived_at is null` : [];
  const company = known?.id ?? (await createCompany(tx, ctx, companyInput.parse({ name: p.name, website: p.website, industry: p.industry?.slice(0, 100), country: p.country, city: p.city, phone: p.phone, business_ids: [p.business_id] })));
  if (known) await tx`insert into company_businesses values (${ctx.orgId}, ${company}, ${p.business_id}) on conflict do nothing`;
  let contact: string | null = null;
  if (p.email) {
    contact = (await tx`select contact_id from contact_emails where org_id = ${ctx.orgId} and email = ${p.email}`)[0]?.contact_id ?? null;
    contact ??= await createContact(tx, ctx, contactInput.parse({ first_name: "", last_name: "", emails: [p.email], company_id: company, business_ids: [p.business_id] }));
  }
  const deal = await createDeal(tx, ctx, dealInput.parse({ title: `${p.suggested_service ?? (c.target_service || "Opportunity")} for ${p.name}`.slice(0, 200), business_id: p.business_id, pipeline_id: pipelineId, stage_id: stage.id, company_id: company, primary_contact_id: contact, currency: c.currency,
    value: c.est_value_minor ? fromMinor(c.est_value_minor, c.currency) : "0", next_action: c.est_value_minor ? "Confirm the value: it is the campaign's estimate, not a quote" : "Review the research" }));
  await createTask(tx, ctx, taskInput.parse({ title: `Review research for ${p.name}`.slice(0, 300), description: "Check the findings and the contact details before writing to them.", due_at: toLocal(new Date(Date.now() + 864e5), ctx.timezone), business_id: p.business_id, company_id: company, deal_id: deal, contact_id: contact, assignee_id: ctx.userId }));
  await tx`update prospects set status = 'accepted', company_id = ${company} where id = ${id}`;
  await tx`update assessments set company_id = ${company} where prospect_id = ${id}`;
  return deal;
}
