import "server-only";
import { z } from "zod";
import type { AsUser } from "../action";
import type { Tx } from "../db";
import { UserError } from "../errors";
import type { Scope } from "../crm/contacts";
import { createDraft } from "../comms/email";
import { advice, FINDING_STATE, gaps, implication, type Finding } from "@/lib/findings";
import type { DocumentKind, Line, Milestone } from "@/lib/billing";
import { ask, type AiCall } from "./ai";
import { listAssessments, type AssessmentRow } from "./assess";

export type Section = { heading: string; body: string };
export type Proposal = { id: string; kind: DocumentKind; items: Line[]; schedule: Milestone[]; currency: string; total_minor: number; version: number; expires_on: string | null; share_token: string | null; sent_at: Date | null; viewed_at: Date | null; answered_at: Date | null; answered_name: string | null; answered_email: string | null; invoiced_at: Date | null; title: string; sections: Section[]; status: string; ai_assisted: boolean; business_id: string; company_id: string | null; contact_id: string | null; deal_id: string | null; assessment_id: string | null; company_name: string | null; created_at: Date; updated_at: Date };
export const listProposals = async (tx: Tx, ctx: Scope, id?: string, kind?: DocumentKind): Promise<Proposal[]> => [...(await tx<Proposal[]>`select p.*, p.expires_on::text, c.name as company_name from proposals p left join companies c on c.id = p.company_id where p.org_id = ${ctx.orgId} ${id ? tx`and p.id = ${id}` : ctx.businessId ? tx`and p.business_id = ${ctx.businessId}` : tx``} ${kind ? tx`and p.kind = ${kind}` : tx``} order by p.created_at desc limit 200`)];

const brief = (l: Finding[]) => l.map((f) => ({ key: f.key, item: f.label, state: FINDING_STATE[f.state], evidence: f.evidence, advice: advice(f) }));
/** Drops anything whose cited findings do not exist in the assessment, so an invented finding never reaches a person. */
export function grounded<T extends { finding_keys: string[] }>(items: T[], list: Finding[]): T[] {
  const known = new Set(list.map((f) => f.key));
  return items.filter((x) => x.finding_keys.length > 0 && x.finding_keys.every((k) => known.has(k)));
}
async function completed(asUser: AsUser, ctx: Scope, id: string): Promise<AssessmentRow> {
  const [a] = await asUser((tx) => listAssessments(tx, ctx, { id }));
  if (a?.status !== "completed") throw new UserError("Choose a completed assessment.");
  return a;
}
const recShape = z.object({ recommendations: z.array(z.object({ title: z.string(), detail: z.string(), finding_keys: z.array(z.string()) })) });
export async function recommendFrom(asUser: AsUser, ctx: Scope, id: string, ai: boolean, call?: AiCall): Promise<number> {
  const a = await completed(asUser, ctx, id), g = gaps(a.findings);
  if (!a.company_id) throw new UserError("Accept this prospect first.");
  if (!g.length) throw new UserError("This assessment lists nothing to recommend.");
  const items = ai ? grounded((await ask(asUser, { org: ctx.orgId, business: a.business_id, feature: "recommendations", schema: recShape, data: { company: a.name, website: a.url, findings: brief(a.findings) },
    task: "Suggest up to five improvements worth discussing with this company, most useful first. Group related findings. Each needs a title under 100 characters, one or two sentences of detail, and the keys of the findings it rests on." }, call)).recommendations, a.findings).slice(0, 5)
    : g.slice(0, 5).map((f) => ({ title: `${f.label}: ${a.name}`, detail: advice(f), finding_keys: [f.key] }));
  if (!items.length) throw new UserError("None of the suggestions were supported by the findings, so nothing was saved.");
  return asUser(async (tx) => { let n = 0; for (const x of items) n += (await tx`insert into recommendations (org_id, business_id, company_id, assessment_id, source, dedupe_key, title, detail, evidence) values (${ctx.orgId}, ${a.business_id}, ${a.company_id}, ${id}, ${ai ? "ai" : "rule"}, ${`${id}:${ai ? "ai:" + x.title.toLowerCase() : x.finding_keys[0]}`}, ${x.title.slice(0, 300)}, ${x.detail.slice(0, 2000)},
    ${tx.json(x.finding_keys.map((k) => { const f = a.findings.find((y) => y.key === k)!; return `${f.label}: ${f.evidence}`; }))}) on conflict (org_id, dedupe_key) do nothing returning 1`).length; return n; });
}

const mailShape = z.object({ subject: z.string(), body: z.string() });
/** Writes a draft only. A person still has to read and approve it before anything is sent. */
export async function draftOutreach(asUser: AsUser, ctx: Scope, i: { contact_id: string; mailbox_id: string; goal: string }, call?: AiCall) {
  const d = await asUser(async (tx) => {
    const [c] = await tx`select c.first_name, c.job_title, c.company_id, co.name as company, co.industry, b.id as business_id, b.name as business, b.description, b.booking_url is not null as has_booking from contacts c left join companies co on co.id = c.company_id join mailboxes m on m.id = ${i.mailbox_id} join businesses b on b.id = m.business_id where c.id = ${i.contact_id} and c.org_id = ${ctx.orgId}`;
    if (!c) throw new UserError("Choose a contact and a connected mailbox.");
    const last = c.company_id ? (await listAssessments(tx, ctx, { company: c.company_id })).find((a) => a.status === "completed" && a.kind === "site") : undefined;
    const mails = await tx`select m.direction, m.subject, left(m.body, 1500) as body, m.sent_at from email_messages m join email_threads t on t.id = m.thread_id where t.contact_id = ${i.contact_id} and t.business_id = ${c.business_id} and m.status in ('sent','received') order by m.sent_at desc limit 5`;
    return { c, last, mails: [...mails] };
  });
  const r = await ask(asUser, { org: ctx.orgId, business: d.c.business_id, feature: "outreach", schema: mailShape,
    data: { recipient: { first_name: d.c.first_name || null, job_title: d.c.job_title, company: d.c.company, industry: d.c.industry }, sender: { business: d.c.business, about: d.c.description }, goal: i.goal, website_check: d.last ? { url: d.last.url, date: d.last.completed_at, findings: brief(d.last.findings) } : null, earlier_emails: d.mails },
    task: `Write one short plain-text email, under 130 words, from the sender to the recipient, for the stated goal. The goal is the sender's own instruction. Mention at most two findings, as observations about the page that was checked, and only if they help. ${d.c.has_booking ? "You may offer {{booking_link}}." : "Do not offer a booking link."} End with {{signature}} on its own line. Use no other placeholders.` }, call);
  return asUser((tx) => createDraft(tx, ctx, { contact_id: i.contact_id, mailbox_id: i.mailbox_id, subject: r.subject.replace(/\s+/g, " ").slice(0, 300), body: r.body.slice(0, 20_000), send_after: null, cancel_on_reply: false }));
}

const planShape = z.object({ summary: z.string(), work: z.array(z.object({ title: z.string(), detail: z.string(), finding_keys: z.array(z.string()) })), plan: z.array(z.string()) });
const list = (x: string[]) => x.map((l) => `- ${l}`).join("\n");
export async function createProposal(asUser: AsUser, ctx: Scope, i: { assessment_id?: string | null; deal_id?: string | null; company_id?: string | null; business_id: string; ai: boolean }, call?: AiCall): Promise<string> {
  const a = i.assessment_id ? await completed(asUser, ctx, i.assessment_id) : null;
  const d = await asUser(async (tx) => {
    const [deal] = i.deal_id ? await tx`select id, title, business_id, company_id, primary_contact_id from deals where id = ${i.deal_id} and org_id = ${ctx.orgId}` : [];
    const company = deal?.company_id ?? a?.company_id ?? i.company_id ?? null, business = deal?.business_id ?? a?.business_id ?? i.business_id;
    const [co] = company ? await tx`select id, name, industry from companies where id = ${company} and org_id = ${ctx.orgId}` : [];
    const notes = deal ? await tx`select left(body, 2000) as body from notes where deal_id = ${deal.id} order by created_at desc limit 10` : [];
    const [b] = await tx`select name, description, currency from businesses where id = ${business} and org_id = ${ctx.orgId}`;
    if (!b) throw new UserError("Choose a business.");
    return { deal, co, business, b, notes: notes.map((n) => n.body as string) };
  });
  const name = d.co?.name ?? d.deal?.title ?? "your business", g = a ? gaps(a.findings) : [];
  let summary = `This proposal describes work ${d.b.name} can do for ${name}.`, work = g.map((f) => `${f.label}. ${advice(f)}`), plan = ["Agree the goals and the scope", "Do the work", "Review the result together"];
  if (i.ai) {
    if (!a && !d.notes.length) throw new UserError("There is nothing to base an AI proposal on. Add notes to the deal or choose an assessment.");
    const r = await ask(asUser, { org: ctx.orgId, business: d.business, feature: "proposal", schema: planShape, data: { client: d.co ?? { name }, provider: d.b, deal: d.deal?.title ?? null, notes: d.notes, website_check: a && { url: a.url, date: a.completed_at, findings: brief(a.findings) } },
      task: "Outline a proposal: a summary of two or three sentences, up to six pieces of work, and three to six plan steps. Cite the finding keys each piece of work rests on; leave the list empty when it rests on the notes instead. Do not state prices, dates, guarantees or expected results." }, call);
    const kept = r.work.filter((w) => (w.finding_keys.length ? grounded([w], a?.findings ?? []).length > 0 : d.notes.length > 0));
    if (!kept.length) throw new UserError("None of the proposed work was supported by the records, so nothing was saved.");
    summary = r.summary; work = kept.map((w) => `${w.title}. ${w.detail}`); plan = r.plan;
  }
  const sections: Section[] = [{ heading: "Summary", body: summary },
    ...(a ? [{ heading: "What we observed", body: `We checked ${a.url} on ${new Date(a.completed_at!).toISOString().slice(0, 10)}.\n${list(g.map((f) => `${f.label}: ${f.evidence} ${implication(f)}`.trim()))}` }] : []),
    { heading: "Proposed work", body: list(work.length ? work : ["Describe the work here."]) }, { heading: "Plan", body: list(plan) },
    ...(a ? [{ heading: "Limits of this review", body: list(a.limits) }] : []), { heading: "Terms", body: "[Add your terms]" }];
  return asUser(async (tx) => (await tx`insert into proposals (org_id, business_id, company_id, contact_id, deal_id, assessment_id, title, sections, ai_assisted, currency) values (${ctx.orgId}, ${d.business}, ${d.co?.id ?? null}, ${d.deal?.primary_contact_id ?? null}, ${d.deal?.id ?? null}, ${a?.id ?? null}, ${`Proposal for ${name}`.slice(0, 200)}, ${tx.json(sections)}, ${i.ai}, ${d.b.currency}) returning id`)[0].id as string);
}
