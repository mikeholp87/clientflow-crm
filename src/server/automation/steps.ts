import "server-only";
import { createHmac } from "node:crypto";
import { z } from "zod";
import type { AsUser } from "../action";
import type { Tx } from "../db";
import { UserError } from "../errors";
import { open } from "../crypto";
import { createDraft } from "../comms/email";
import { createContact, upsertTag, type Scope } from "../crm/contacts";
import { addNote, createCompany, createDeal, createTask, listPipelines, move } from "../crm/records";
import { ask, type AiCall } from "../revenue/ai";
import { queueAssessment } from "../revenue/assess";
import { scoreContacts } from "../revenue/leads";
import { createProposal, draftOutreach, recommendFrom } from "../revenue/propose";
import { ServiceError } from "../revenue/services";
import { FetchError, postJson } from "../revenue/web";
import { createInvoice } from "../sales/billing";
import { addBusinessDays, check, readSponsorEmail, render, STEPS, type Facts, type FlowNode } from "@/lib/flow";
import { fromMinor, normalizeDomain, toLocal, toMinor } from "@/lib/format";
import { companyInput, contactInput, dealInput, taskInput } from "@/lib/schemas";

export type Run = {
  id: string; org_id: string; workflow_id: string; business_id: string | null; kind: "workflow" | "sequence"; version: number; test: boolean; status: string; event: string; data: Record<string, unknown>;
  contact_id: string | null; company_id: string | null; deal_id: string | null; node_id: string | null; attempts: number; wait_for: string | null; resume_at: Date | null; run_as: string; created_at: Date;
};
export type Deps = { ai?: AiCall; post?: typeof postJson };
/** What a step did. set changes the run's records; data is remembered for later steps; the rest says how to continue. */
export type Outcome = { output?: Record<string, unknown>; set?: Partial<Pick<Run, "contact_id" | "company_id" | "deal_id">>; data?: Record<string, unknown>; when?: "yes" | "no"; until?: Date; waitFor?: string; ask?: boolean; stop?: boolean };
export type Env = { run: Run; node: FlowNode; ctx: Scope; facts: Facts; stepId: string; deps: Deps };
const str = (v: unknown) => (typeof v === "string" && v ? v : null);
const base = () => process.env.APP_URL ?? "http://localhost:3000";

export async function scopeOf(tx: Tx, run: Pick<Run, "org_id" | "run_as" | "business_id">): Promise<Scope> {
  const [p] = await tx`select timezone from profiles where id = ${run.run_as}`;
  const businesses = await tx`select id, name, slug, color, currency, timezone, stalled_after_days from businesses where org_id = ${run.org_id} and archived_at is null order by created_at, name`;
  if (!businesses.length) throw new UserError("The person who published this can no longer see this workspace. Publish it again.");
  return { orgId: run.org_id, userId: run.run_as, timezone: p?.timezone ?? "UTC", businessId: run.business_id, businesses: [...businesses] as unknown as Scope["businesses"] };
}
/** Everything conditions and {{facts}} can read, loaded fresh before each step so a decision never rests on old data. */
export async function loadFacts(tx: Tx, run: Run): Promise<Facts> {
  const d = run.data, id = (k: string) => str(d[k]), at = new Date(run.created_at);
  const [r] = await tx`select c.first_name, c.last_name, c.primary_email::text as email, c.job_title, c.lead_score, c.lead_status, c.lifecycle_stage, c.owner_id,
      (select string_agg(t.name::text, ', ' order by t.name) from entity_tags e join tags t on t.id = e.tag_id where e.contact_id = c.id) as tags, co.name as company, coalesce(co.website, 'https://' || co.domain) as website, co.industry,
      d.title, d.value_minor, d.currency, d.stage_id, d.status, d.expected_close_on::text as close_on, d.owner_id as deal_owner, b.id as business_id, b.name as business, b.booking_url, b.email_signature, p.full_name as sender,
      m.subject as mail_subject, m.body as mail_body, g.title as meeting, g.starts_at, q.title as proposal, q.status as proposal_status, i.number, i.total_minor - i.paid_minor as balance, i.currency as invoice_currency, i.status as invoice_status, i.due_on::text as due_on, i.share_token,
      a.id as assessment_id, (select count(*)::int from jsonb_array_elements(a.findings) f where f->>'state' = 'not_seen') as gaps, s.proposed_minor, s.currency as sponsor_currency, cr.unsubscribe_token,
      exists (select 1 from email_messages x join email_threads t on t.id = x.thread_id where t.contact_id = c.id and x.direction = 'in' and x.created_at > ${at}) as replied,
      exists (select 1 from meetings x where x.contact_id = c.id and x.status in ('scheduled','completed') and x.created_at > ${at}) as met, (select max(occurred_at) from activities x where x.contact_id = c.id) as last_at
    from (select 1) one left join contacts c on c.id = ${run.contact_id} and c.org_id = ${run.org_id} left join deals d on d.id = ${run.deal_id} and d.org_id = ${run.org_id}
      left join companies co on co.id = coalesce(${run.company_id}::uuid, d.company_id, c.company_id) and co.org_id = ${run.org_id}
      left join businesses b on b.id = coalesce(${run.business_id}::uuid, d.business_id) and b.org_id = ${run.org_id} left join profiles p on p.id = ${run.run_as}
      left join email_messages m on m.id = ${id("message_id")} left join meetings g on g.id = ${id("meeting_id")} left join proposals q on q.id = ${id("proposal_id")} left join invoices i on i.id = ${id("invoice_id")}
      left join assessments a on a.id = ${id("assessment_id")} left join sponsorships s on s.id = ${id("sponsorship_id")} left join contact_business_relationships cr on cr.contact_id = c.id and cr.business_id = b.id`;
  const major = (n: number | null, c: string | null) => (n === null || !c ? null : Number(fromMinor(n, c)));
  const payload: Facts = {};
  const flat = (v: unknown, path: string, depth: number) => { if (v && typeof v === "object") { if (depth < 5) for (const [k, x] of Object.entries(v).slice(0, 100)) flat(x, `${path}.${k}`, depth + 1); } else if (v !== null && v !== undefined) payload[path] = String(v).slice(0, 5000); };
  if (d.payload) flat(d.payload, "payload", 0);
  return { ...payload, "contact.first_name": r.first_name, "contact.last_name": r.last_name, "contact.email": r.email, "contact.job_title": r.job_title, "contact.tags": r.tags, "contact.lead_score": r.lead_score, "contact.lead_status": r.lead_status, "contact.lifecycle_stage": r.lifecycle_stage, "contact.owner_id": r.owner_id,
    "company.name": r.company, "company.website": r.website, "company.industry": r.industry, "deal.title": r.title, "deal.value": major(r.value_minor, r.currency), "deal.stage_id": r.stage_id, "deal.status": r.status, "deal.expected_close_on": r.close_on, "deal.owner_id": r.deal_owner,
    "business.id": r.business_id, "business.name": r.business, "email.subject": r.mail_subject, "email.body": r.mail_body, "meeting.title": r.meeting, "meeting.starts_at": r.starts_at, "proposal.title": r.proposal, "proposal.status": r.proposal_status,
    "invoice.number": r.number, "invoice.balance": r.invoice_status === "sent" ? major(r.balance, r.invoice_currency) : r.number ? 0 : null, "invoice.due_on": r.due_on, "invoice.link": r.share_token && `${base()}/i/${r.share_token}`,
    "assessment.gaps": r.gaps, "assessment.report": r.assessment_id && `${base()}/audits/${r.assessment_id}`, "sponsorship.budget": major(r.proposed_minor, r.sponsor_currency), "ai.text": str(d.ai), "activity.replied": r.replied, "activity.met": r.met, "activity.last_at": r.last_at,
    signature: r.email_signature || r.sender, booking_link: r.booking_url, sender_name: r.sender, unsubscribe_link: r.unsubscribe_token && `${base()}/u/${r.unsubscribe_token}` };
}

const need = (run: Run, what: "contact" | "company" | "deal") => run[`${what}_id`] ?? (() => { throw new UserError(`This run has no ${what}, so the step cannot work.`); })();
const owner = (e: Env) => str(e.facts["deal.owner_id"]) ?? str(e.facts["contact.owner_id"]) ?? e.run.run_as;
const business = (e: Env) => str(e.facts["business.id"]) ?? (e.ctx.businesses.length === 1 ? e.ctx.businesses[0].id : (() => { throw new UserError("Choose a business for this workflow in its settings."); })());
const say = (e: Env, k: string, max = 300) => render(e.node.config[k] ?? "", e.facts).trim().slice(0, max);
/** Which record page a notification or log entry should open. */
export const hrefOf = (r: Pick<Run, "id" | "deal_id" | "contact_id" | "company_id">) => (r.deal_id ? `/deals/${r.deal_id}` : r.contact_id ? `/contacts/${r.contact_id}` : r.company_id ? `/companies/${r.company_id}` : `/runs/${r.id}`);

async function mailbox(tx: Tx, e: Env): Promise<{ id: string; thread: string | null }> {
  const thread = str(e.run.data.thread_id), chosen = e.node.config.mailbox_id || null, own = str(e.run.data.mailbox_id);
  // A sequence stays in the conversation it started, so later emails arrive as replies to the first.
  if (thread && own && (!chosen || chosen === own)) return { id: own, thread };
  const [b] = await tx`select id from mailboxes where org_id = ${e.run.org_id} and status = 'connected' ${chosen ? tx`and id = ${chosen}` : tx`and business_id = ${business(e)}`} order by created_at limit 1`;
  if (!b) throw new UserError("Connect a mailbox for this business on the Integrations page first.");
  return { id: b.id, thread: null };
}
const aiOn = (asUser: AsUser, org: string) => asUser(async (tx) => (await tx`select 1 from ai_settings s where s.org_id = ${org} and s.enabled and exists (select 1 from integrations i where i.org_id = s.org_id and i.provider = 'anthropic')`).length > 0);
async function email(asUser: AsUser, e: Env) {
  const contact = need(e.run, "contact"), c = e.node.config, box = await asUser((tx) => mailbox(tx, e));
  if (c.write === "ai" && e.run.kind !== "sequence" && (e.deps.ai || (await aiOn(asUser, e.run.org_id)))) return { ...(await draftOutreach(asUser, e.ctx, { contact_id: contact, mailbox_id: box.id, goal: render(c.goal || "Follow up helpfully.", e.facts) }, e.deps.ai)), by: "Claude", box: box.id };
  return asUser(async (tx) => {
    const [t] = c.template_id ? await tx`select subject, body from email_templates where id = ${c.template_id} and org_id = ${e.run.org_id}` : [{ subject: c.subject ?? "", body: c.body ?? "" }];
    if (!t) throw new UserError("The chosen email template no longer exists.");
    let body = render(t.body, e.facts, true);
    if (e.run.kind === "sequence") {
      await tx`insert into contact_business_relationships (org_id, contact_id, business_id) values (${e.run.org_id}, ${contact}, ${business(e)}) on conflict do nothing`;
      const [{ token }] = await tx`select unsubscribe_token as token from contact_business_relationships where contact_id = ${contact} and business_id = ${business(e)}`;
      body = `${body.replace(/\{\{\s*unsubscribe_link\s*\}\}/g, `${base()}/u/${token}`)}${/unsubscribe_link/.test(t.body) ? "" : `\n\nTo stop these emails: ${base()}/u/${token}`}`;
    }
    const m = await createDraft(tx, e.ctx, { contact_id: contact, mailbox_id: box.id, thread_id: box.thread, subject: render(t.subject, e.facts, true).replace(/\s+/g, " ").slice(0, 300), body: body.slice(0, 200_000), send_after: null, cancel_on_reply: e.run.kind === "sequence" });
    return { ...m, by: "template", box: box.id };
  });
}

type Inside = (tx: Tx, e: Env) => Promise<Outcome>;
type Outside = (asUser: AsUser, e: Env) => Promise<Outcome>;
/** Saved in the same transaction as their log entry, so a crash leaves either both or neither. */
export const INSIDE: Record<string, Inside> = {
  condition: async (_, e) => { const yes = check(e.facts, e.node.config); return { when: yes ? "yes" : "no", output: { answer: yes ? "Yes" : "No", value: e.facts[e.node.config.field] ?? null } }; },
  delay: async (tx, e) => {
    const n = Number(e.node.config.amount), unit = e.node.config.unit, tz = e.ctx.businesses.find((b) => b.id === e.run.business_id)?.timezone ?? e.ctx.timezone;
    const until = unit === "business_days" ? addBusinessDays(new Date(), n, tz) : new Date(Date.now() + n * ({ minutes: 60e3, hours: 3600e3, days: 864e5 }[unit] ?? 864e5));
    return { until, output: { until } };
  },
  approval: async (tx, e) => { const q = say(e, "question", 500); await tx`select app.notify_run(${e.run.id}, 'A workflow needs your approval', ${q})`; return { ask: true, output: { question: q } }; },
  stop: async (_, e) => ({ stop: true, output: { reason: say(e, "reason") } }),
  create_contact: async (tx, e) => {
    const org = e.run.org_id, biz = business(e), addr = say(e, "email", 254).toLowerCase(), site = say(e, "website"), company = say(e, "company", 200), [first, ...rest] = say(e, "name", 200).split(/\s+/);
    if (!z.email().safeParse(addr).success) throw new UserError("The inquiry has no valid email address.");
    let companyId: string | null = null; const domain = normalizeDomain(site);
    if (company || domain) {
      companyId = (await tx`select id from companies where org_id = ${org} and archived_at is null and (${domain}::text is not null and domain = ${domain} or ${domain}::text is null and lower(name) = ${company.toLowerCase()}) limit 1`)[0]?.id ?? null;
      companyId ??= await createCompany(tx, e.ctx, companyInput.parse({ name: company || domain, website: domain ? site : "", business_ids: [biz] }));
    }
    const [old] = await tx`select c.id, c.first_name, c.company_id from contact_emails m join contacts c on c.id = m.contact_id where m.org_id = ${org} and m.email = ${addr} and c.archived_at is null`;
    if (old) { // fill gaps only; what a person entered stays
      await tx`update contacts set first_name = case when full_name = '' then ${first ?? ""} else first_name end, last_name = case when full_name = '' then ${rest.join(" ")} else last_name end, company_id = coalesce(company_id, ${companyId}), job_title = coalesce(job_title, ${say(e, "job_title") || null}) where id = ${old.id}`;
      await tx`insert into contact_business_relationships (org_id, contact_id, business_id) values (${org}, ${old.id}, ${biz}) on conflict do nothing`;
      return { set: { contact_id: old.id, company_id: old.company_id ?? companyId }, output: { contact: "updated" } };
    }
    const id = await createContact(tx, e.ctx, contactInput.parse({ first_name: (first ?? "").slice(0, 100), last_name: rest.join(" ").slice(0, 100), emails: [addr], company_id: companyId, job_title: say(e, "job_title"), business_ids: [biz], owner_id: e.run.run_as }));
    return { set: { contact_id: id, company_id: companyId }, output: { contact: "created" } };
  },
  update_contact: async (tx, e) => {
    const { lead_status, lifecycle_stage } = e.node.config;
    const row = { ...(lead_status ? { lead_status } : {}), ...(lifecycle_stage ? { lifecycle_stage } : {}) };
    if (Object.keys(row).length) await changed(tx`update contacts set ${tx(row)} where id = ${need(e.run, "contact")} and org_id = ${e.run.org_id} returning 1`); return { output: row };
  },
  create_deal: async (tx, e) => {
    const pipes = await listPipelines(tx, e.run.org_id), all = pipes.flatMap((p) => p.stages.map((s) => ({ ...s, pipeline: p.id }))), s = e.node.config.stage_id ? all.find((x) => x.id === e.node.config.stage_id) : all.find((x) => x.kind === "open");
    if (!s) throw new UserError("The chosen pipeline stage no longer exists.");
    const biz = business(e), currency = e.ctx.businesses.find((b) => b.id === biz)?.currency ?? "USD";
    const id = await createDeal(tx, e.ctx, dealInput.parse({ title: say(e, "title", 200) || "New opportunity", business_id: biz, pipeline_id: s.pipeline, stage_id: s.id, company_id: e.run.company_id, primary_contact_id: e.run.contact_id, owner_id: owner(e), value: say(e, "value", 20) || "0", currency, priority: e.node.config.priority || "medium" }));
    return { set: { deal_id: id }, output: { deal_id: id } };
  },
  update_deal: async (tx, e) => {
    const { priority, project_status, next_days } = e.node.config, action = say(e, "next_action");
    const row = { ...(priority ? { priority } : {}), ...(project_status ? { project_status } : {}), ...(action ? { next_action: action, next_action_at: new Date(Date.now() + Number(next_days || 1) * 864e5) } : {}) };
    if (Object.keys(row).length) await changed(tx`update deals set ${tx(row)} where id = ${need(e.run, "deal")} and org_id = ${e.run.org_id} returning 1`); return { output: row };
  },
  move_deal: async (tx, e) => { await move(tx, e.ctx, { id: need(e.run, "deal"), stage_id: e.node.config.stage_id, lost_reason: null }); return {}; },
  create_task: async (tx, e) => {
    const due = new Date(Date.now() + Number(e.node.config.due_days || 1) * 864e5), titles = (e.node.config.titles ?? "").split("\n").map((t) => render(t, e.facts).replace(/\s+/g, " ").trim().slice(0, 300)).filter(Boolean).slice(0, 30);
    for (const title of titles) await createTask(tx, e.ctx, taskInput.parse({ title, priority: e.node.config.priority || "medium", due_at: toLocal(due, e.ctx.timezone), assignee_id: e.node.config.assignee_id || owner(e), business_id: str(e.facts["business.id"]), contact_id: e.run.contact_id, company_id: e.run.company_id, deal_id: e.run.deal_id }));
    return { output: { tasks: titles } };
  },
  assign_owner: async (tx, e) => {
    const o = e.node.config.owner_id;
    if (e.run.contact_id) await tx`update contacts set owner_id = ${o} where id = ${e.run.contact_id} and org_id = ${e.run.org_id}`;
    if (e.run.deal_id) await tx`update deals set owner_id = ${o} where id = ${e.run.deal_id} and org_id = ${e.run.org_id}`; return {};
  },
  add_tag: async (tx, e) => { const tag = await upsertTag(tx, e.run.org_id, say(e, "tag", 50)); await tx`insert into entity_tags (org_id, tag_id, contact_id) values (${e.run.org_id}, ${tag}, ${need(e.run, "contact")}) on conflict do nothing`; return { output: { tag: say(e, "tag", 50) } }; },
  remove_tag: async (tx, e) => { await tx`delete from entity_tags using tags t where t.id = tag_id and t.org_id = ${e.run.org_id} and t.name = ${say(e, "tag", 50)} and contact_id = ${need(e.run, "contact")}`; return { output: { tag: say(e, "tag", 50) } }; },
  score: async (tx, e) => { await scoreContacts(tx, e.run.org_id, { id: need(e.run, "contact") }); return { output: { score: (await tx`select lead_score from contacts where id = ${e.run.contact_id}`)[0]?.lead_score ?? null } }; },
  notify: async (tx, e) => { await tx`select app.notify_member(${e.run.org_id}, ${e.node.config.user_id || owner(e)}, ${say(e, "title", 200) || "Workflow"}, ${say(e, "body", 500)}, ${hrefOf(e.run)})`; return { output: { title: say(e, "title", 200) } }; },
  draft_invoice: async (tx, e) => {
    const biz = business(e), [d] = e.run.deal_id ? await tx`select value_minor, currency from deals where id = ${e.run.deal_id}` : [], [p] = await tx`select terms_days, tax_bp from billing_profiles where business_id = ${biz}`;
    const currency = d?.currency ?? e.ctx.businesses.find((b) => b.id === biz)?.currency ?? "USD", typed = say(e, "amount", 20), unit = typed ? toMinor(typed, currency) : (d?.value_minor ?? 0);
    if (!unit) throw new UserError("There is no amount for the invoice.");
    const id = await createInvoice(tx, e.run.org_id, { business_id: biz, company_id: e.run.company_id, contact_id: e.run.contact_id, deal_id: e.run.deal_id, currency, due_on: toLocal(new Date(Date.now() + (p?.terms_days ?? 14) * 864e5), e.ctx.timezone).slice(0, 10), note: "", items: [{ product_id: null, description: say(e, "description") || "Services", quantity: 1, unit_minor: unit, discount_bp: 0, tax_bp: p?.tax_bp ?? 0, interval: null }] });
    return { data: { invoice_id: id }, output: { invoice_id: id } };
  },
  assess: async (tx, e) => {
    const auto = !e.node.config.kind || e.node.config.kind === "auto", visi = auto && (await tx`select 1 from integrations where org_id = ${e.run.org_id} and provider = 'visiscan'`).length > 0;
    const id = await queueAssessment(tx, e.run.org_id, { business_id: business(e), company_id: need(e.run, "company"), kind: auto ? (visi ? "visiscan" : "site") : (e.node.config.kind as "site" | "visiscan") });
    return { waitFor: id, data: { assessment_id: id }, output: { assessment_id: id } };
  },
};
async function changed(q: Promise<ArrayLike<unknown>>) { if (!(await q).length) throw new UserError("The record no longer exists or may not be changed."); }

const sponsorShape = z.object({ is_sponsorship: z.boolean(), brand: z.string().nullable(), deliverables: z.array(z.string()), budget: z.number().nullable(), currency: z.enum(["USD", "EUR", "GBP", "THB", "CAD", "AUD", "SGD", "JPY"]).nullable() });
/** These talk to another service or open several transactions. `again` marks the ones that are safe to repeat after a crash. */
export const OUTSIDE: Record<string, { again: boolean; run: Outside }> = {
  draft_email: { again: false, run: async (asUser, e) => { const m = await email(asUser, e); return { output: { thread_id: m.thread_id, written_by: m.by } }; } },
  send_email: { again: false, run: async (asUser, e) => { const m = await email(asUser, e); return { waitFor: m.id, ask: true, data: { thread_id: m.thread_id, mailbox_id: m.box }, output: { thread_id: m.thread_id, written_by: m.by } }; } },
  sponsorship: { again: false, run: async (asUser, e) => {
    const contact = need(e.run, "contact"), body = str(e.facts["email.body"]) ?? "", biz = business(e), plain = readSponsorEmail(body);
    let brand = str(e.facts["company.name"]), { budget, currency, deliverables } = plain, by = "text rules";
    if (e.node.config.write === "ai" && (e.deps.ai || (await aiOn(asUser, e.run.org_id)))) {
      const r = await ask(asUser, { org: e.run.org_id, business: biz, feature: "sponsorship.extract", schema: sponsorShape, data: { subject: e.facts["email.subject"], email: body.slice(0, 20_000), known_company: brand }, task: "Decide whether this email asks to sponsor or pay for content. Extract the brand, the requested deliverables and the budget only if the email states them. Use null or an empty list when it does not." }, e.deps.ai);
      if (!r.is_sponsorship) return { stop: true, output: { reason: "Claude found no sponsorship request in this email" } };
      brand ??= r.brand; budget = r.budget; currency = r.currency; deliverables = r.deliverables; by = "Claude";
    }
    return asUser(async (tx) => {
      const cur = currency ?? e.ctx.businesses.find((b) => b.id === biz)?.currency ?? "USD", minor = budget === null ? null : toMinor(String(budget), cur);
      let company = e.run.company_id;
      if (!company && brand) { company = (await tx`select id from companies where org_id = ${e.run.org_id} and archived_at is null and lower(name) = ${brand.toLowerCase()} limit 1`)[0]?.id ?? (await createCompany(tx, e.ctx, companyInput.parse({ name: brand.slice(0, 200), business_ids: [biz] }))); await tx`update contacts set company_id = ${company} where id = ${contact} and company_id is null`; }
      const [{ id }] = await tx`insert into sponsorships ${tx({ org_id: e.run.org_id, business_id: biz, company_id: company, contact_id: contact, title: `${brand ?? e.facts["contact.first_name"] ?? "New"} sponsorship`.slice(0, 200), inquiry: body.slice(0, 5000), currency: cur, proposed_minor: minor, status: "inquiry" })} returning id`;
      for (const label of deliverables.map((x) => x.trim().slice(0, 300)).filter(Boolean).slice(0, 10)) await tx`insert into sponsorship_deliverables (org_id, sponsorship_id, label) values (${e.run.org_id}, ${id}, ${label})`;
      return { set: { company_id: company }, data: { sponsorship_id: id }, output: { sponsorship_id: id, brand, budget, deliverables, read_by: by } };
    });
  } },
  draft_proposal: { again: false, run: async (asUser, e) => {
    const withAi = e.node.config.write === "ai" && (!!e.deps.ai || (await aiOn(asUser, e.run.org_id)));
    const id = await createProposal(asUser, e.ctx, { business_id: business(e), company_id: e.run.company_id, deal_id: e.run.deal_id, assessment_id: str(e.run.data.assessment_id), ai: withAi }, e.deps.ai);
    return { data: { proposal_id: id }, output: { proposal_id: id } };
  } },
  recommend: { again: true, run: async (asUser, e) => { const a = str(e.run.data.assessment_id); if (!a) throw new UserError("Add a website check before this step."); if (e.facts["assessment.gaps"] === 0) return { output: { recommendations: 0 } }; return { output: { recommendations: await recommendFrom(asUser, e.ctx, a, false) } }; } },
  ai: { again: false, run: async (asUser, e) => {
    if (!e.deps.ai && !(await aiOn(asUser, e.run.org_id))) { if (e.node.config.otherwise === "fail") throw new UserError("AI is turned off."); return { output: { skipped: "AI is turned off" } }; }
    const d = await asUser(async (tx) => ({ mails: [...(await tx`select m.direction, m.subject, left(m.body, 2000) as body, m.sent_at from email_messages m join email_threads t on t.id = m.thread_id where t.contact_id = ${e.run.contact_id} and m.status in ('sent','received') order by m.sent_at desc limit 10`)], notes: [...(await tx`select left(body, 2000) as body, created_at from notes where deal_id = ${e.run.deal_id} or contact_id = ${e.run.contact_id} order by created_at desc limit 10`)] }));
    const r = await ask(asUser, { org: e.run.org_id, business: str(e.facts["business.id"]), feature: "workflow", schema: z.object({ answer: z.string() }), data: { record: Object.fromEntries(Object.entries(e.facts).filter(([k, v]) => v !== null && v !== undefined && /^(contact|company|deal|business|email|proposal|invoice|payload)\./.test(k) && !/_id$|\.id$|link/.test(k))), ...d }, task: `${render(e.node.config.question, e.facts)} Answer in under 200 words.` }, e.deps.ai);
    const text = r.answer.slice(0, 10_000);
    if (e.run.contact_id || e.run.deal_id || e.run.company_id) await asUser((tx) => addNote(tx, e.ctx, { body: `AI analysis: ${text}`, business_id: null, contact_id: e.run.contact_id, company_id: e.run.company_id, deal_id: e.run.deal_id }));
    return { data: { ai: text }, output: { answer: text } };
  } },
  webhook: { again: false, run: send }, n8n: { again: false, run: send },
};
async function send(asUser: AsUser, e: Env): Promise<Outcome> {
  const id = e.node.config.target_id, [t] = await asUser((tx) => tx<{ url: string; cipher: string }[]>`select * from app.webhook_target(${id})`);
  if (!t) throw new UserError("This address is not available. It may have been removed, and demonstration workspaces cannot call other systems.");
  await deliver(asUser, id, t, `${e.run.id}:${e.node.id}`, { event: e.run.event, run_id: e.run.id, workflow_id: e.run.workflow_id, sent_at: new Date().toISOString(), contact_id: e.run.contact_id, company_id: e.run.company_id, deal_id: e.run.deal_id, facts: Object.fromEntries(Object.entries(e.facts).filter(([k, v]) => v !== null && v !== undefined && k.includes("."))) }, e.deps.post);
  return {};
}
/** Signed as sha256 of "timestamp.body", so the receiver can check who sent it and refuse old copies. The key is the same every time one step is tried, so it can drop repeats. */
export async function deliver(asUser: AsUser, target: string, t: { url: string; cipher: string }, key: string, payload: unknown, post = postJson) {
  const body = JSON.stringify(payload), ts = String(Math.floor(Date.now() / 1000)), sig = createHmac("sha256", open(t.cipher, target)).update(`${ts}.${body}`).digest("hex");
  let problem: ServiceError | null = null;
  try {
    const status = await post(t.url, body, { "x-automojic-timestamp": ts, "x-automojic-signature": `sha256=${sig}`, "idempotency-key": key });
    if (status < 200 || status > 299) problem = new ServiceError(`The other system answered with error ${status}.`, status === 429 || status >= 500);
  } catch (x) { problem = new ServiceError(x instanceof FetchError ? x.message : "The other system did not answer. It may still have received the call.", false); }
  await asUser((tx) => tx`select app.note_target(${target}, ${problem?.message ?? null})`);
  if (problem) throw problem;
}
/** What a step would do, for test runs. */
export function preview(e: Env): Record<string, unknown> {
  const d = STEPS[e.node.type], shown = Object.fromEntries(d.fields.filter((f) => !f.from && f.name !== "write" && e.node.config[f.name]).map((f) => [f.label, render(e.node.config[f.name], e.facts, true).slice(0, 2000)]));
  return { would: d.label, ...shown };
}
