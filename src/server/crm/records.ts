import "server-only";
import type { z } from "zod";
import { UserError } from "../errors";
import type { Tx } from "../db";
import { paging, targetBusinesses, type ListParams, type Scope } from "./contacts";
import { fromLocal, normalizeDomain, toMinor } from "@/lib/format";
import type { activityInput, companyInput, dealInput, moveDeal, noteInput, pipelineInput, taskInput } from "@/lib/schemas";

const UUID = /^[0-9a-f-]{36}$/i;
const uuid = (v?: string) => (v && UUID.test(v) ? v : null);
const when = (v: string | null, ctx: Scope) => (v ? fromLocal(v, ctx.timezone) : null);

// ---------------------------------------------------------------- companies
export type CompanyRow = {
  id: string; name: string; domain: string | null; industry: string | null; employee_range: string | null; country: string | null; city: string | null;
  owner_name: string | null; contacts: number; open_deals: number; created_at: Date; archived_at: Date | null;
};
export async function listCompanies(tx: Tx, ctx: Scope, p: ListParams) {
  const { size, page, offset } = paging(p);
  const biz = ctx.businessId ?? uuid(p.business);
  const dir = p.dir === "desc" ? tx`desc` : tx`asc`;
  const order = { created: tx`c.created_at ${dir}`, industry: tx`c.industry ${dir} nulls last` }[p.sort ?? ""] ?? tx`lower(c.name) ${dir}`;
  const where = tx`c.org_id = ${ctx.orgId} and c.archived_at is ${p.archived === "1" ? tx`not null` : tx`null`}
    ${p.q?.trim() ? tx`and c.id in (select app.search_companies(${ctx.orgId}, ${p.q.trim().slice(0, 100)}))` : tx``}
    ${biz ? tx`and exists (select 1 from company_businesses r where r.company_id = c.id and r.business_id = ${biz})` : tx``}
    ${p.industry ? tx`and lower(c.industry) = lower(${p.industry})` : tx``}
    ${uuid(p.owner) ? tx`and c.owner_id = ${p.owner!}` : tx``}`;
  const [{ total }] = await tx<{ total: number }[]>`select count(*) as total from companies c where ${where}`;
  const rows = await tx<CompanyRow[]>`
    select c.id, c.name, c.domain, c.industry, c.employee_range, c.country, c.city, c.created_at, c.archived_at,
      coalesce(nullif(o.full_name,''), o.email::text) as owner_name,
      (select count(*) from contacts k where k.company_id = c.id and k.archived_at is null) as contacts,
      (select count(*) from deals d where d.company_id = c.id and d.status = 'open' and d.archived_at is null) as open_deals
    from companies c left join profiles o on o.id = c.owner_id where ${where} order by ${order}, c.id limit ${size} offset ${offset}`;
  return { rows: [...rows], total, page, size };
}
function companyColumns(i: z.output<typeof companyInput>, tx: Tx) {
  const { business_ids: _b, custom, ...rest } = i;
  return { ...rest, domain: normalizeDomain(i.website), custom: tx.json(custom) };
}
export async function createCompany(tx: Tx, ctx: Scope, i: z.output<typeof companyInput>): Promise<string> {
  const id = crypto.randomUUID();
  await tx`insert into companies ${tx({ id, org_id: ctx.orgId, ...companyColumns(i, tx) } as never)}`;
  for (const b of targetBusinesses(ctx, i.business_ids)) await tx`insert into company_businesses values (${ctx.orgId}, ${id}, ${b})`;
  return id;
}
export async function updateCompany(tx: Tx, ctx: Scope, id: string, i: z.output<typeof companyInput>) {
  if (i.parent_id) {
    const [loop] = await tx`with recursive up as (select id, parent_id from companies where id = ${i.parent_id}
      union select c.id, c.parent_id from companies c join up on c.id = up.parent_id) select 1 from up where id = ${id}`;
    if (loop) throw new UserError("That parent company is already a subsidiary of this one.");
  }
  const r = await tx`update companies set ${tx(companyColumns(i, tx) as never)} where id = ${id} and org_id = ${ctx.orgId} returning id`;
  if (!r.length) throw new UserError("Company not found.");
}

// ---------------------------------------------------------------- pipelines
export type Stage = {
  id: string; name: string; color: string; kind: "open" | "won" | "lost"; probability: number; position: number;
  required_fields: string[]; stalled_after_days: number | null; auto_task_title: string | null; auto_task_due_days: number;
};
export type Pipeline = { id: string; name: string; stages: Stage[] };
export async function listPipelines(tx: Tx, orgId: string): Promise<Pipeline[]> {
  return [...(await tx<Pipeline[]>`
    select p.id, p.name, coalesce(jsonb_agg(to_jsonb(s) - 'org_id' - 'created_at' - 'updated_at' order by s.position) filter (where s.id is not null), '[]') as stages
    from pipelines p left join pipeline_stages s on s.pipeline_id = p.id
    where p.org_id = ${orgId} and p.archived_at is null group by p.id order by p.position, p.created_at`)];
}
export async function savePipeline(tx: Tx, ctx: Scope, i: z.output<typeof pipelineInput>): Promise<string> {
  let id = i.id;
  if (id) {
    const r = await tx`update pipelines set name = ${i.name} where id = ${id} and org_id = ${ctx.orgId} returning id`;
    if (!r.length) throw new UserError("Pipeline not found.");
    const keep = i.stages.flatMap((s) => s.id ?? []);
    const [used] = await tx`select s.name from pipeline_stages s where s.pipeline_id = ${id} and not (s.id = any(${keep}))
      and exists (select 1 from deals d where d.stage_id = s.id) limit 1`;
    if (used) throw new UserError(`Stage "${used.name}" still has deals. Move them before removing it.`);
    await tx`delete from pipeline_stages where pipeline_id = ${id} and not (id = any(${keep}))`;
  } else {
    [{ id }] = await tx`insert into pipelines (org_id, name, position)
      select ${ctx.orgId}, ${i.name}, coalesce(max(position) + 1, 0) from pipelines where org_id = ${ctx.orgId} returning id`;
  }
  for (const [position, { id: stageId, ...s }] of i.stages.entries()) {
    if (stageId) {
      const [prev] = await tx`select kind from pipeline_stages where id = ${stageId} and pipeline_id = ${id!}`;
      if (!prev) throw new UserError("Stage not found.");
      if (prev.kind !== s.kind && (await tx`select 1 from deals where stage_id = ${stageId} limit 1`).length)
        throw new UserError(`"${s.name}" has deals, so its open/won/lost type cannot change.`);
      await tx`update pipeline_stages set ${tx({ ...s, position } as never)} where id = ${stageId}`;
    } else await tx`insert into pipeline_stages ${tx({ ...s, position, org_id: ctx.orgId, pipeline_id: id } as never)}`;
  }
  return id!;
}

// ---------------------------------------------------------------- deals
export type DealRow = {
  id: string; title: string; business_id: string; pipeline_id: string; stage_id: string; stage_name: string; stage_color: string; probability: number;
  company_id: string | null; company_name: string | null; primary_contact_id: string | null; contact_name: string | null; owner_id: string | null; owner_name: string | null;
  value_minor: number; recurring_minor: number; recurring_interval: string; currency: string; priority: string; status: string;
  expected_close_on: string | null; next_action: string | null; next_action_at: Date | null; last_activity_at: Date; stage_entered_at: Date;
  closed_at: Date | null; created_at: Date; lost_reason: string | null; stalled: boolean;
};
const dealSelect = (tx: Tx) => tx`d.id, d.title, d.business_id, d.pipeline_id, d.stage_id, s.name as stage_name, s.color as stage_color, s.probability,
  d.company_id, co.name as company_name, d.primary_contact_id, coalesce(nullif(c.full_name,''), c.primary_email::text) as contact_name,
  d.owner_id, coalesce(nullif(o.full_name,''), o.email::text) as owner_name, d.value_minor, d.recurring_minor, d.recurring_interval, d.currency, d.priority, d.status,
  d.expected_close_on::text, d.next_action, d.next_action_at, d.last_activity_at, d.stage_entered_at, d.closed_at, d.created_at, d.lost_reason,
  (d.status = 'open' and d.last_activity_at < now() - make_interval(days => coalesce(s.stalled_after_days, b.stalled_after_days))) as stalled`;
const dealFrom = (tx: Tx) => tx`from deals d join pipeline_stages s on s.id = d.stage_id join businesses b on b.id = d.business_id
  left join companies co on co.id = d.company_id left join contacts c on c.id = d.primary_contact_id left join profiles o on o.id = d.owner_id`;

export function dealWhere(tx: Tx, ctx: Scope, p: ListParams) {
  const biz = ctx.businessId ?? uuid(p.business);
  const day = (v?: string) => (/^\d{4}-\d\d-\d\d$/.test(v ?? "") ? fromLocal(`${v}T00:00`, ctx.timezone) : null);
  const from = day(p.from), to = day(p.to);
  return tx`d.org_id = ${ctx.orgId} and d.archived_at is ${p.archived === "1" ? tx`not null` : tx`null`}
    ${biz ? tx`and d.business_id = ${biz}` : tx``} ${uuid(p.pipeline) ? tx`and d.pipeline_id = ${p.pipeline!}` : tx``}
    ${uuid(p.stage) ? tx`and d.stage_id = ${p.stage!}` : tx``} ${uuid(p.owner) ? tx`and d.owner_id = ${p.owner!}` : tx``}
    ${uuid(p.company) ? tx`and d.company_id = ${p.company!}` : tx``}
    ${["open", "won", "lost"].includes(p.status ?? "") ? tx`and d.status = ${p.status!}` : p.status === "closed" ? tx`and d.status <> 'open'` : tx``}
    ${p.currency ? tx`and d.currency = ${p.currency}` : tx``}
    ${p.q?.trim() ? tx`and (position(lower(${p.q.trim()}) in lower(d.title)) > 0 or position(lower(${p.q.trim()}) in lower(coalesce(co.name,''))) > 0)` : tx``}
    ${p.stalled === "1" ? tx`and d.status = 'open' and d.last_activity_at < now() - make_interval(days => coalesce(s.stalled_after_days, b.stalled_after_days))` : tx``}
    ${p.no_action === "1" ? tx`and d.status = 'open' and coalesce(d.next_action,'') = ''` : tx``}
    ${from ? tx`and d.closed_at >= ${from}` : tx``} ${to ? tx`and d.closed_at < ${new Date(to.getTime() + 864e5)}` : tx``}`;
}
export async function listDeals(tx: Tx, ctx: Scope, p: ListParams) {
  const { size, page, offset } = paging(p);
  const dir = p.dir === "asc" ? tx`asc` : tx`desc`;
  const order = { title: tx`lower(d.title) ${dir}`, value: tx`d.value_minor ${dir}`, close: tx`d.expected_close_on ${dir} nulls last`, activity: tx`d.last_activity_at ${dir}` }[p.sort ?? ""] ?? tx`d.created_at ${dir}`;
  const where = dealWhere(tx, ctx, p);
  const [{ total }] = await tx<{ total: number }[]>`select count(*) as total ${dealFrom(tx)} where ${where}`;
  const rows = await tx<DealRow[]>`select ${dealSelect(tx)} ${dealFrom(tx)} where ${where} order by ${order}, d.id limit ${size} offset ${offset}`;
  return { rows: [...rows], total, page, size };
}
/** Open deals plus those closed in the last 30 days, in board order. */
export async function boardDeals(tx: Tx, ctx: Scope, pipelineId: string): Promise<DealRow[]> {
  return [...(await tx<DealRow[]>`select ${dealSelect(tx)} ${dealFrom(tx)} where ${dealWhere(tx, ctx, { pipeline: pipelineId })}
    and (d.status = 'open' or d.closed_at > now() - interval '30 days') order by d.position, d.created_at desc limit 1000`)];
}
export async function getDeal(tx: Tx, ctx: Scope, id: string) {
  if (!uuid(id)) return null;
  const [d] = await tx<(DealRow & { source_id: string | null; project_status: string | null; archived_at: Date | null; custom: Record<string, unknown> })[]>`
    select ${dealSelect(tx)}, d.source_id, d.project_status, d.archived_at, d.custom ${dealFrom(tx)} where d.id = ${id} and d.org_id = ${ctx.orgId}`;
  return d ?? null;
}
function dealColumns(tx: Tx, ctx: Scope, i: z.output<typeof dealInput>) {
  const { value, recurring, next_action_at, custom, ...rest } = i;
  const value_minor = toMinor(value, i.currency), recurring_minor = toMinor(recurring, i.currency);
  if (value_minor === null || recurring_minor === null) throw new UserError(`Enter a valid ${i.currency} amount.`);
  return { ...rest, value_minor, recurring_minor, next_action_at: when(next_action_at, ctx), custom: tx.json(custom) };
}
export async function createDeal(tx: Tx, ctx: Scope, i: z.output<typeof dealInput>): Promise<string> {
  const id = crypto.randomUUID();
  await tx`insert into deals ${tx({ id, org_id: ctx.orgId, ...dealColumns(tx, ctx, i), position: -Date.now() } as never)}`;
  // A deal for a business means the contact and company belong to that business too.
  if (i.primary_contact_id) {
    await tx`insert into contact_business_relationships (org_id, contact_id, business_id) values (${ctx.orgId}, ${i.primary_contact_id}, ${i.business_id}) on conflict do nothing`;
    await tx`insert into deal_contacts (org_id, deal_id, contact_id) values (${ctx.orgId}, ${id}, ${i.primary_contact_id})`;
  }
  if (i.company_id) await tx`insert into company_businesses values (${ctx.orgId}, ${i.company_id}, ${i.business_id}) on conflict do nothing`;
  return id;
}
export async function updateDeal(tx: Tx, ctx: Scope, id: string, i: z.output<typeof dealInput>) {
  const r = await tx`update deals set ${tx(dealColumns(tx, ctx, i) as never)} where id = ${id} and org_id = ${ctx.orgId} returning id`;
  if (!r.length) throw new UserError("Deal not found.");
  if (i.primary_contact_id) await tx`insert into deal_contacts (org_id, deal_id, contact_id) values (${ctx.orgId}, ${id}, ${i.primary_contact_id}) on conflict do nothing`;
}
/** Moves a deal to a stage, placing it before another card or at the end of the column. */
export async function move(tx: Tx, ctx: Scope, i: z.output<typeof moveDeal>) {
  const [d] = await tx`select stage_id from deals where id = ${i.id} and org_id = ${ctx.orgId} and archived_at is null for update`;
  if (!d) throw new UserError("Deal not found.");
  if (i.expected_stage_id && d.stage_id !== i.expected_stage_id) throw new UserError("Someone else just moved this deal. The board has been refreshed.");
  const [{ position }] = i.before_id
    ? await tx`select (t.position + coalesce((select max(position) from deals p where p.stage_id = t.stage_id and p.position < t.position and p.id <> ${i.id}), t.position - 2)) / 2 as position
        from deals t where t.id = ${i.before_id} and t.stage_id = ${i.stage_id} union all select extract(epoch from now()) limit 1`
    : await tx`select coalesce(max(position), 0) + 1 as position from deals where stage_id = ${i.stage_id} and id <> ${i.id}`;
  await tx`update deals set stage_id = ${i.stage_id}, position = ${Number(position)}, lost_reason = coalesce(${i.lost_reason}, lost_reason) where id = ${i.id}`;
}

// ---------------------------------------------------------------- tasks, notes, activities
export type TaskRow = {
  id: string; title: string; description: string; priority: string; due_at: Date | null; snoozed_until: Date | null; completed_at: Date | null; assignee_id: string | null;
  assignee_name: string | null; business_id: string | null; contact_id: string | null; contact_name: string | null; company_id: string | null; company_name: string | null;
  deal_id: string | null; deal_title: string | null;
};
type Link = Partial<Record<"contact_id" | "company_id" | "deal_id", string>>;
const linkWhere = (tx: Tx, a: "t" | "n" | "a", l: Link) =>
  Object.entries(l).reduce((q, [k, v]) => tx`${q} and ${tx(a)}.${tx(k)} = ${v!}`, tx``);
export async function listTasks(tx: Tx, ctx: Scope, p: ListParams, link: Link = {}) {
  const { size, page, offset } = paging(p);
  const eod = new Date(fromLocal(`${new Date(Date.now()).toLocaleDateString("en-CA", { timeZone: ctx.timezone })}T00:00`, ctx.timezone).getTime() + 864e5);
  const where = tx`t.org_id = ${ctx.orgId} ${ctx.businessId ? tx`and t.business_id = ${ctx.businessId}` : tx``} ${linkWhere(tx, "t", link)}
    ${p.q?.trim() ? tx`and position(lower(${p.q.trim()}) in lower(t.title)) > 0` : tx``}
    ${p.assignee === "me" ? tx`and t.assignee_id = ${ctx.userId}` : uuid(p.assignee) ? tx`and t.assignee_id = ${p.assignee!}` : tx``}
    ${p.view === "done" ? tx`and t.completed_at is not null` : p.view === "all" ? tx`` : tx`and t.completed_at is null`}
    ${p.view === "overdue" ? tx`and t.due_at < now() and (t.snoozed_until is null or t.snoozed_until <= now())` : p.view === "today" ? tx`and t.due_at < ${eod} and (t.snoozed_until is null or t.snoozed_until < ${eod})` : tx``}`;
  const [{ total }] = await tx<{ total: number }[]>`select count(*) as total from tasks t where ${where}`;
  const rows = await tx<TaskRow[]>`select t.id, t.title, t.description, t.priority, t.due_at, t.snoozed_until, t.completed_at, t.assignee_id, t.business_id,
      coalesce(nullif(o.full_name,''), o.email::text) as assignee_name, t.contact_id, coalesce(nullif(c.full_name,''), c.primary_email::text) as contact_name,
      t.company_id, co.name as company_name, t.deal_id, d.title as deal_title
    from tasks t left join profiles o on o.id = t.assignee_id left join contacts c on c.id = t.contact_id left join companies co on co.id = t.company_id left join deals d on d.id = t.deal_id
    where ${where} order by ${p.view === "done" ? tx`t.completed_at desc` : tx`t.completed_at nulls first, t.due_at nulls last, t.created_at desc`}, t.id limit ${size} offset ${offset}`;
  return { rows: [...rows], total, page, size };
}
export async function createTask(tx: Tx, ctx: Scope, i: z.output<typeof taskInput>): Promise<string> {
  const id = crypto.randomUUID();
  await tx`insert into tasks ${tx({ id, org_id: ctx.orgId, ...i, business_id: i.business_id ?? (await inferBusiness(tx, ctx, i.deal_id)), due_at: when(i.due_at, ctx) } as never)}`;
  return id;
}
/** A record created from a deal belongs to the deal's business; otherwise to the business being viewed. */
async function inferBusiness(tx: Tx, ctx: Scope, dealId: string | null): Promise<string | null> {
  if (dealId) {
    const [d] = await tx`select business_id from deals where id = ${dealId}`;
    if (d) return d.business_id;
  }
  return targetBusinesses(ctx, [])[0] ?? null;
}
export async function addNote(tx: Tx, ctx: Scope, i: z.output<typeof noteInput>) {
  await tx`insert into notes ${tx({ org_id: ctx.orgId, ...i, business_id: i.business_id ?? (await inferBusiness(tx, ctx, i.deal_id)) } as never)}`;
  if (i.deal_id) await tx`update deals set last_activity_at = now() where id = ${i.deal_id}`;
}
export async function logActivity(tx: Tx, ctx: Scope, i: z.output<typeof activityInput>) {
  await tx`insert into activities ${tx({ org_id: ctx.orgId, ...i, business_id: i.business_id ?? (await inferBusiness(tx, ctx, i.deal_id)), occurred_at: when(i.occurred_at, ctx) ?? new Date() } as never)}`;
}
export type TimelineItem = { id: string; kind: "note" | "activity"; type: string; subject: string; body: string; at: Date; actor: string | null; mine: boolean; pinned: boolean; deal_id: string | null; deal_title: string | null; business_id: string | null };
export async function timeline(tx: Tx, ctx: Scope, link: Link, limit = 100, offset = 0): Promise<TimelineItem[]> {
  const biz = (a: "n" | "a") => (ctx.businessId ? tx`and (${tx(a)}.business_id = ${ctx.businessId} or ${tx(a)}.business_id is null)` : tx``);
  return [...(await tx<TimelineItem[]>`select x.*, coalesce(nullif(p.full_name,''), p.email::text) as actor, d.title as deal_title, coalesce(x.created_by = ${ctx.userId}, false) as mine from (
      select n.id, 'note' as kind, 'note' as type, 'Note' as subject, n.body, n.created_at as at, n.created_by, n.pinned, n.deal_id, n.business_id from notes n where n.org_id = ${ctx.orgId} ${linkWhere(tx, "n", link)} ${biz("n")}
      union all
      select a.id, 'activity', a.type, a.subject, a.body, a.occurred_at, a.created_by, false, a.deal_id, a.business_id from activities a where a.org_id = ${ctx.orgId} ${linkWhere(tx, "a", link)} ${biz("a")}
      order by at desc limit ${limit} offset ${offset}
    ) x left join profiles p on p.id = x.created_by left join deals d on d.id = x.deal_id order by x.pinned desc, x.at desc`)];
}

// ---------------------------------------------------------------- shared lookups and search
export type Option = { id: string; name: string };
export type Lookups = { members: Option[]; sources: Option[]; tags: (Option & { color: string })[]; fields: CustomField[] };
export type CustomField = { id: string; entity: string; key: string; label: string; type: string; options: string[] };
export async function lookups(tx: Tx, orgId: string): Promise<Lookups> {
  const [r] = await tx<Lookups[]>`select
    coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'name', coalesce(nullif(p.full_name,''), p.email::text)) order by p.full_name) from memberships m join profiles p on p.id = m.user_id where m.org_id = ${orgId}), '[]') as members,
    coalesce((select jsonb_agg(jsonb_build_object('id', id, 'name', name) order by name) from lead_sources where org_id = ${orgId}), '[]') as sources,
    coalesce((select jsonb_agg(jsonb_build_object('id', id, 'name', name, 'color', color) order by name) from tags where org_id = ${orgId}), '[]') as tags,
    coalesce((select jsonb_agg(jsonb_build_object('id', id, 'entity', entity, 'key', key, 'label', label, 'type', type, 'options', options) order by created_at) from custom_fields where org_id = ${orgId}), '[]') as fields`;
  return r;
}
export type SearchHit = { kind: "contact" | "company" | "deal" | "task"; id: string; title: string; detail: string | null };
export async function globalSearch(tx: Tx, ctx: Scope, q: string, kinds: string[] = ["contact", "company", "deal", "task"]): Promise<SearchHit[]> {
  const biz = ctx.businessId;
  return [...(await tx<SearchHit[]>`
    (select 'contact' as kind, c.id, coalesce(nullif(c.full_name,''), c.primary_email::text) as title, c.primary_email::text as detail from contacts c
      where 'contact' = any(${kinds}) and c.id in (select app.search_contacts(${ctx.orgId}, ${q})) and c.archived_at is null
      ${biz ? tx`and exists (select 1 from contact_business_relationships r where r.contact_id = c.id and r.business_id = ${biz})` : tx``} order by c.updated_at desc limit 8)
    union all (select 'company', c.id, c.name, c.domain from companies c where 'company' = any(${kinds}) and c.id in (select app.search_companies(${ctx.orgId}, ${q})) and c.archived_at is null
      ${biz ? tx`and exists (select 1 from company_businesses r where r.company_id = c.id and r.business_id = ${biz})` : tx``} order by c.updated_at desc limit 6)
    union all (select 'deal', d.id, d.title, s.name from deals d join pipeline_stages s on s.id = d.stage_id where 'deal' = any(${kinds}) and d.org_id = ${ctx.orgId} and d.archived_at is null
      and position(lower(${q}) in lower(d.title)) > 0 ${biz ? tx`and d.business_id = ${biz}` : tx``} order by d.updated_at desc limit 6)
    union all (select 'task', t.id, t.title, null from tasks t where 'task' = any(${kinds}) and t.org_id = ${ctx.orgId} and t.completed_at is null
      and position(lower(${q}) in lower(t.title)) > 0 ${biz ? tx`and t.business_id = ${biz}` : tx``} order by t.updated_at desc limit 5)`)];
}
/** Checks custom values against their definitions; drops unknown keys. */
export async function checkCustom(tx: Tx, orgId: string, entity: string, values: Record<string, unknown>) {
  const defs = await tx<CustomField[]>`select key, label, type, options from custom_fields where org_id = ${orgId} and entity = ${entity}`;
  const out: Record<string, string | number | boolean> = {};
  for (const d of defs) {
    const v = values[d.key];
    if (v === undefined || v === null || v === "") continue;
    const good = d.type === "number" ? Number.isFinite(Number(v)) : d.type === "boolean" ? typeof v === "boolean"
      : d.type === "date" ? /^\d{4}-\d\d-\d\d$/.test(String(v)) : d.type === "select" ? d.options.includes(String(v)) : true;
    if (!good) throw new UserError(`"${d.label}" has an invalid value.`);
    out[d.key] = d.type === "number" ? Number(v) : d.type === "boolean" ? (v as boolean) : String(v);
  }
  return out;
}
