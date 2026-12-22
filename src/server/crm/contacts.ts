import "server-only";
import type { z } from "zod";
import { UserError } from "../errors";
import type { Context } from "../context";
import type { Tx } from "../db";
import { fromLocal } from "@/lib/format";
import type { bulkInput, contactInput } from "@/lib/schemas";

export type Scope = Pick<Context, "orgId" | "userId" | "timezone" | "businessId" | "businesses">;
export type ContactRow = {
  id: string; full_name: string; primary_email: string | null; job_title: string | null; company_id: string | null; company_name: string | null;
  lifecycle_stage: string; lead_status: string; lead_score: number | null; owner_name: string | null; source_name: string | null;
  country: string | null; city: string | null; last_contacted_at: Date | null; next_follow_up_at: Date | null; created_at: Date; archived_at: Date | null;
  phone: string | null; tags: { name: string; color: string }[]; business_ids: string[];
};
export type ListParams = Record<string, string | undefined>;
export const PAGE_SIZES = [25, 50, 100];
const LEAD_STAGES = ["lead", "mql", "sql", "opportunity"];
const UUID = /^[0-9a-f-]{36}$/i;

export function paging(p: ListParams) {
  const size = PAGE_SIZES.includes(Number(p.size)) ? Number(p.size) : 25;
  const page = Math.min(Math.max(1, Math.floor(Number(p.page)) || 1), 100000);
  return { size, page, offset: (page - 1) * size };
}

export function contactWhere(tx: Tx, ctx: Scope, p: ListParams, leadsOnly = false) {
  const uuid = (v?: string) => (v && UUID.test(v) ? v : null);
  const biz = ctx.businessId ?? uuid(p.business);
  return tx`c.org_id = ${ctx.orgId}
    and c.archived_at is ${p.archived === "1" ? tx`not null` : tx`null`} and c.merged_into is null
    ${leadsOnly ? tx`and c.lifecycle_stage = any(${LEAD_STAGES}) and c.lead_status <> 'none'` : tx``}
    ${p.q?.trim() ? tx`and c.id in (select app.search_contacts(${ctx.orgId}, ${p.q.trim().slice(0, 100)}))` : tx``}
    ${biz ? tx`and exists (select 1 from contact_business_relationships r where r.contact_id = c.id and r.business_id = ${biz})` : tx``}
    ${p.stage ? tx`and c.lifecycle_stage = ${p.stage}` : tx``}
    ${p.status ? tx`and c.lead_status = ${p.status}` : tx``}
    ${p.owner === "none" ? tx`and c.owner_id is null` : uuid(p.owner) ? tx`and c.owner_id = ${p.owner!}` : tx``}
    ${uuid(p.source) ? tx`and c.source_id = ${p.source!}` : tx``}
    ${uuid(p.tag) ? tx`and exists (select 1 from entity_tags t where t.contact_id = c.id and t.tag_id = ${p.tag!})` : tx``}
    ${uuid(p.company) ? tx`and c.company_id = ${p.company!}` : tx``}
    ${p.country ? tx`and lower(c.country) = lower(${p.country})` : tx``}
    ${p.consent === "opted_in" || p.consent === "opted_out" || p.consent === "unknown" ? tx`and exists (select 1 from contact_business_relationships r where r.contact_id = c.id and r.email_consent = ${p.consent} ${biz ? tx`and r.business_id = ${biz}` : tx``})` : tx``}
    ${/^\d{1,3}$/.test(p.score ?? "") ? tx`and c.lead_score >= ${Number(p.score)}` : tx``}
    ${uuid(p.form) ? tx`and exists (select 1 from form_submissions s where s.contact_id = c.id and s.form_id = ${p.form!})` : tx``}
    ${uuid(p.campaign) ? tx`and exists (select 1 from attribution_events e where e.contact_id = c.id and e.campaign_id = ${p.campaign!})` : tx``}
    ${p.follow_up === "due" ? tx`and c.next_follow_up_at <= now()` : tx``}
    ${/^\d{4}-\d\d-\d\d$/.test(p.from ?? "") ? tx`and c.created_at >= ${fromLocal(`${p.from}T00:00`, ctx.timezone)}` : tx``}
    ${/^\d{4}-\d\d-\d\d$/.test(p.to ?? "") ? tx`and c.created_at < ${new Date(fromLocal(`${p.to}T00:00`, ctx.timezone).getTime() + 864e5)}` : tx``}`;
}

export async function listContacts(tx: Tx, ctx: Scope, p: ListParams, leadsOnly = false) {
  const { size, page, offset } = paging(p);
  const dir = p.dir === "asc" ? tx`asc` : tx`desc`;
  const order = {
    name: tx`lower(c.last_name) ${dir}, lower(c.first_name) ${dir}`, email: tx`c.primary_email ${dir} nulls last`,
    score: tx`c.lead_score ${dir} nulls last`, follow_up: tx`c.next_follow_up_at ${dir} nulls last`,
    contacted: tx`c.last_contacted_at ${dir} nulls last`, updated: tx`c.updated_at ${dir}`,
  }[p.sort ?? ""] ?? tx`c.created_at ${dir}`;
  const where = contactWhere(tx, ctx, p, leadsOnly);
  const [{ total }] = await tx<{ total: number }[]>`select count(*) as total from contacts c where ${where}`;
  // Page first, then decorate only the visible rows.
  const rows = await tx<ContactRow[]>`
    with page as (select c.id, row_number() over () as n from (select c.id from contacts c where ${where} order by ${order}, c.id limit ${size} offset ${offset}) c)
    select c.id, c.full_name, c.primary_email, c.job_title, c.company_id, co.name as company_name, c.lifecycle_stage, c.lead_status, c.lead_score,
      coalesce(nullif(o.full_name,''), o.email::text) as owner_name, s.name as source_name, c.country, c.city, c.last_contacted_at, c.next_follow_up_at,
      c.created_at, c.archived_at,
      (select phone from contact_phones ph where ph.contact_id = c.id order by ph.created_at limit 1) as phone,
      coalesce((select jsonb_agg(jsonb_build_object('name', t.name, 'color', t.color) order by t.name) from entity_tags et join tags t on t.id = et.tag_id where et.contact_id = c.id), '[]') as tags,
      array(select business_id from contact_business_relationships r where r.contact_id = c.id) as business_ids
    from page join contacts c using (id)
    left join companies co on co.id = c.company_id left join profiles o on o.id = c.owner_id left join lead_sources s on s.id = c.source_id
    order by page.n`;
  return { rows: [...rows], total, page, size };
}

function columns(input: z.output<typeof contactInput>, ctx: Scope) {
  const { emails: _e, phones: _p, business_ids: _b, next_follow_up_at, ...rest } = input;
  return { ...rest, next_follow_up_at: next_follow_up_at ? fromLocal(next_follow_up_at, ctx.timezone) : null };
}
const uniq = (l: string[]) => [...new Set(l.map((e) => e.trim().toLowerCase()).filter(Boolean))];

async function setEmails(tx: Tx, ctx: Scope, contactId: string, emails: string[], phones: string[]) {
  const wanted = uniq(emails);
  // Add before removing: a contact identified only by email must never be momentarily empty.
  await tx`update contact_emails set is_primary = false where contact_id = ${contactId} and is_primary and email <> ${wanted[0] ?? ""}`;
  for (const email of wanted)
    await tx`insert into contact_emails (org_id, contact_id, email) select ${ctx.orgId}, ${contactId}, ${email}
      where not exists (select 1 from contact_emails where contact_id = ${contactId} and email = ${email})`;
  if (wanted[0]) await tx`update contact_emails set is_primary = true where contact_id = ${contactId} and email = ${wanted[0]} and not is_primary`;
  await tx`delete from contact_emails where contact_id = ${contactId} and not (email = any(${wanted}::citext[]))`;
  await tx`delete from contact_phones where contact_id = ${contactId} and not (phone = any(${phones}))`;
  for (const phone of new Set(phones))
    await tx`insert into contact_phones (org_id, contact_id, phone) select ${ctx.orgId}, ${contactId}, ${phone}
      where not exists (select 1 from contact_phones where contact_id = ${contactId} and phone = ${phone})`;
}

/** Restricted users must place new records in a business they can access, or nobody else on their team would see them. */
export function targetBusinesses(ctx: Scope, chosen: string[]): string[] {
  if (chosen.length) return [...new Set(chosen)];
  return ctx.businessId ? [ctx.businessId] : ctx.businesses.length === 1 ? [ctx.businesses[0].id] : [];
}

export async function createContact(tx: Tx, ctx: Scope, input: z.output<typeof contactInput>): Promise<string> {
  const id = crypto.randomUUID();
  // The name/email check needs one of them present; emails_text is filled for real by the contact_emails trigger.
  await tx`insert into contacts ${tx({ id, org_id: ctx.orgId, emails_text: input.emails.join(" "), ...columns(input, ctx), custom: tx.json(input.custom) } as never)}`;
  for (const business_id of targetBusinesses(ctx, input.business_ids))
    await tx`insert into contact_business_relationships (org_id, contact_id, business_id) values (${ctx.orgId}, ${id}, ${business_id})`;
  await setEmails(tx, ctx, id, input.emails, input.phones);
  return id;
}

export async function updateContact(tx: Tx, ctx: Scope, id: string, input: z.output<typeof contactInput>) {
  const r = await tx`update contacts set ${tx({ ...columns(input, ctx), custom: tx.json(input.custom) } as never)} where id = ${id} and org_id = ${ctx.orgId} returning id`;
  if (!r.length) throw new UserError("Contact not found.");
  await setEmails(tx, ctx, id, input.emails, input.phones);
}

export async function upsertTag(tx: Tx, orgId: string, name: string): Promise<string> {
  await tx`insert into tags (org_id, name) values (${orgId}, ${name}) on conflict (org_id, name) do nothing`;
  return (await tx`select id from tags where org_id = ${orgId} and name = ${name}`)[0].id;
}

export async function bulkContacts(tx: Tx, ctx: Scope, { ids, change }: z.output<typeof bulkInput>): Promise<number> {
  const mine = tx`id = any(${ids}) and org_id = ${ctx.orgId}`;
  switch (change.kind) {
    case "owner": return (await tx`update contacts set owner_id = ${change.value} where ${mine}`).count;
    case "lifecycle_stage": return (await tx`update contacts set lifecycle_stage = ${change.value} where ${mine}`).count;
    case "lead_status": return (await tx`update contacts set lead_status = ${change.value} where ${mine}`).count;
    case "archive": return (await tx`update contacts set archived_at = now() where ${mine} and archived_at is null`).count;
    case "restore": return (await tx`update contacts set archived_at = null where ${mine} and merged_into is null`).count;
    case "untag": return (await tx`delete from entity_tags where tag_id = ${change.value} and contact_id = any(${ids})`).count;
    case "tag": {
      const tag = await upsertTag(tx, ctx.orgId, change.value);
      await tx`insert into entity_tags (org_id, tag_id, contact_id) select org_id, ${tag}, id from contacts where ${mine} on conflict do nothing`;
      return ids.length;
    }
  }
}

export type DuplicatePair = { a: string; b: string; a_name: string; b_name: string; a_email: string | null; b_email: string | null; reason: string; strong: boolean };
/** Candidates for human review. Nothing is ever merged automatically. */
export async function findDuplicates(tx: Tx, ctx: Scope, contactId?: string): Promise<DuplicatePair[]> {
  const only = contactId ? tx`and (a.id = ${contactId} or b.id = ${contactId})` : tx``;
  const pick = tx`a.id as a, b.id as b, a.full_name as a_name, b.full_name as b_name, a.primary_email as a_email, b.primary_email as b_email`;
  const live = tx`a.org_id = ${ctx.orgId} and b.org_id = ${ctx.orgId} and a.archived_at is null and b.archived_at is null ${only}`;
  const rows = await tx<DuplicatePair[]>`
    select distinct on (a, b) * from (
      select ${pick}, 'Same phone number' as reason, true as strong
      from contact_phones pa join contact_phones pb on pa.org_id = pb.org_id and pa.digits = pb.digits and pa.contact_id < pb.contact_id and length(pa.digits) >= 7
      join contacts a on a.id = pa.contact_id join contacts b on b.id = pb.contact_id where pa.org_id = ${ctx.orgId} and ${live}
      union all
      select ${pick}, case when a.company_id = b.company_id then 'Same name and company' else 'Same name only' end, coalesce(a.company_id = b.company_id, false)
      from contacts a join contacts b on a.org_id = b.org_id and lower(a.last_name) = lower(b.last_name) and lower(a.first_name) = lower(b.first_name) and a.id < b.id
      where ${live} and a.full_name <> ''
    ) x order by a, b, strong desc limit 200`;
  return [...rows].sort((x, y) => Number(y.strong) - Number(x.strong));
}
