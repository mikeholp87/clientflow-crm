"use server";
import { z } from "zod";
import { action, slowAction, UserError } from "@/server/action";
import { createTask } from "@/server/crm/records";
import { seal } from "@/server/crypto";
import { AI_MODELS } from "@/server/revenue/ai";
import { confirmAssessment, enqueue, queueAssessment } from "@/server/revenue/assess";
import { findRecommendations, overrideScore, scoreContacts } from "@/server/revenue/leads";
import { createProposal as propose, draftOutreach as outreach, recommendFrom } from "@/server/revenue/propose";
import { acceptProspect, parseList } from "@/server/revenue/research";
import { EMPLOYEE_RANGES } from "@/lib/constants";
import { toMinor } from "@/lib/format";
import { taskInput } from "@/lib/schemas";

const id = z.uuid(), optId = z.preprocess((v) => (v === "" ? null : v), id.nullish()), text = (n: number) => z.string().trim().max(n), kind = z.enum(["site", "visiscan"]);
const usd = z.string().trim().regex(/^\d{1,6}(\.\d{1,2})?$/, "Enter an amount in US dollars").transform((v) => Math.round(Number(v) * 1e6));

export const createCampaign = action(z.object({
  name: text(120).min(1, "Enter a name"), business_id: id, provider: z.enum(["list", "crm", "dataforseo"]), list: text(40_000).default(""), industry: text(100).default(""), country: text(100).default(""), city: text(100).default(""),
  size: z.union([z.literal(""), z.enum(EMPLOYEE_RANGES as [string, ...string[]])]).default(""), max_prospects: z.coerce.number().int().min(1).max(200), budget: usd.default(0), target_service: text(100).default(""), est_value: text(20).default(""), currency: z.string().regex(/^[A-Z]{3}$/),
}), "research.write", async (tx, i, ctx) => {
  if (ctx.isDemo) throw new UserError("Demonstration workspaces do not research real companies.");
  if (i.provider === "list" && !parseList(i.list).length) throw new UserError("Add at least one website, one per line.");
  if (i.provider === "dataforseo" && (!i.industry || !/^[A-Za-z]{2}$/.test(i.country))) throw new UserError("Enter an industry and a two-letter country code, such as US.");
  const est = i.est_value ? toMinor(i.est_value, i.currency) : null;
  if (i.est_value && est === null) throw new UserError("Enter the estimated deal value as a number.");
  const [{ id: c }] = await tx`insert into research_campaigns ${tx({ org_id: ctx.orgId, business_id: i.business_id, name: i.name, provider: i.provider, criteria: tx.json({ industry: i.industry, country: i.country, city: i.city, size: i.size, list: i.list }), max_prospects: i.max_prospects, budget_micros: i.budget, target_service: i.target_service, est_value_minor: est, currency: i.currency } as never)} returning id`;
  await enqueue(tx, ctx.orgId, "research.run", { campaign_id: c }, 3);
  return c as string;
});
export const acceptProspects = action(z.object({ ids: z.array(id).min(1).max(200), pipeline_id: id }), "research.write", async (tx, i, ctx) => { for (const p of i.ids) await acceptProspect(tx, ctx, p, i.pipeline_id); });
export const dismissProspects = action(z.object({ ids: z.array(id).min(1).max(200) }), "research.write", async (tx, i, ctx) => { await tx`update prospects set status = 'dismissed' where id = any(${i.ids}) and org_id = ${ctx.orgId} and status in ('new','researched')`; });
export const scanProspects = action(z.object({ ids: z.array(id).min(1).max(50) }), "research.write", async (tx, i, ctx) => {
  for (const p of await tx`select id, business_id from prospects p where id = any(${i.ids}) and org_id = ${ctx.orgId} and not exists (select 1 from assessments a where a.prospect_id = p.id and a.kind = 'visiscan' and a.status <> 'failed')`) await queueAssessment(tx, ctx.orgId, { business_id: p.business_id, prospect_id: p.id, kind: "visiscan" });
});

export const runAssessments = action(z.object({ company_ids: z.array(id).min(1).max(50), business_id: id, kind }), "research.write", async (tx, i, ctx) => {
  let last = ""; for (const company_id of i.company_ids) last = await queueAssessment(tx, ctx.orgId, { business_id: i.business_id, company_id, kind: i.kind }); return last;
});
export const confirmScan = slowAction(z.object({ id, profile: z.object({ name: text(200).min(1), industry: text(100).min(1), service: text(200).min(1, "Enter the main service"), country: z.string().trim().regex(/^[A-Za-z]{2}$/, "Use a two-letter country code"), region: text(200).default(""), city: text(200).default(""), scope: z.enum(["local", "national"]), locale: text(35).min(2), aliases: z.array(text(200)).max(20).default([]) }) }), "research.write", (asUser, i) => confirmAssessment(asUser, i.id, { ...i.profile, url: "" }));
export const deleteAssessment = action(z.object({ id }), "research.write", async (tx, i, ctx) => { await tx`delete from assessments where id = ${i.id} and org_id = ${ctx.orgId}`; });
export const setSchedule = action(z.object({ company_id: id, business_id: id, kind, every_days: z.coerce.number().int().min(0).max(365) }), "research.write", async (tx, { every_days, ...i }, ctx) => {
  if (!every_days) await tx`delete from assessment_schedules where company_id = ${i.company_id} and business_id = ${i.business_id} and kind = ${i.kind}`;
  else await tx`insert into assessment_schedules (org_id, business_id, company_id, kind, every_days, next_run_at) values (${ctx.orgId}, ${i.business_id}, ${i.company_id}, ${i.kind}, ${every_days}, now() + make_interval(days => ${every_days})) on conflict (business_id, company_id, kind) do update set every_days = excluded.every_days, next_run_at = excluded.next_run_at`;
});

const names = z.array(text(100).min(1)).max(50), weight = z.coerce.number().int().min(0).max(100);
export const saveScoring = action(z.object({ fit: weight, needs: weight, engagement: weight, intent: weight, quality: weight, industries: names, countries: names, sizes: z.array(z.enum(EMPLOYEE_RANGES as [string, ...string[]])) }).refine((v) => v.fit + v.needs + v.engagement + v.intent + v.quality === 100, { message: "The five weights must add up to 100", path: ["fit"] }), "settings.manage", async (tx, i, ctx) => {
  const { industries, countries, sizes, ...weights } = i, config = tx.json({ weights, industries, countries, sizes });
  await tx`insert into scoring_models (org_id, config) values (${ctx.orgId}, ${config}) on conflict (org_id) do update set config = excluded.config`;
  await enqueue(tx, ctx.orgId, "scores.run", { org_id: ctx.orgId });
});
export const rescoreAll = action(z.object({}), "contacts.write", async (tx, _, ctx) => { await enqueue(tx, ctx.orgId, "scores.run", { org_id: ctx.orgId }); });
export const rescore = action(z.object({ contact_id: id }), "contacts.write", async (tx, i, ctx) => { await scoreContacts(tx, ctx.orgId, { id: i.contact_id, force: true }); });
export const setScore = action(z.object({ contact_id: id, score: z.coerce.number().int().min(0).max(100), reason: text(500).min(3, "Give a reason") }), "contacts.write", (tx, i, ctx) => overrideScore(tx, ctx.orgId, i.contact_id, i.score, i.reason));

export const refreshRecommendations = action(z.object({}), "research.write", (tx, _, ctx) => findRecommendations(tx, ctx));
export const recommendFromAssessment = slowAction(z.object({ id, ai: z.boolean() }), "research.write", (asUser, i, ctx) => { needAi(i.ai, ctx.permissions); return recommendFrom(asUser, ctx, i.id, i.ai); });
export const resolveRecommendation = action(z.object({ id, accept: z.boolean() }), "research.write", async (tx, i, ctx) => {
  const [r] = await tx`update recommendations set status = ${i.accept ? "accepted" : "dismissed"} where id = ${i.id} and org_id = ${ctx.orgId} and status = 'open' returning *`;
  if (!r) throw new UserError("This was already handled.");
  if (i.accept) await createTask(tx, ctx, taskInput.parse({ title: r.title, description: [r.detail, ...(r.evidence as string[])].join("\n").slice(0, 5000), due_at: null, business_id: r.business_id, company_id: r.company_id, contact_id: r.contact_id, deal_id: r.deal_id, assignee_id: ctx.userId }));
});
function needAi(ai: boolean, permissions: string[]) { if (ai && !permissions.includes("ai.use")) throw new UserError("You do not have permission to use AI features."); }

export const draftOutreach = slowAction(z.object({ contact_id: id, mailbox_id: id, goal: text(1000).min(5, "Say what the email should achieve") }), "ai.use", async (asUser, i, ctx) => (await outreach(asUser, ctx, i)).thread_id);
export const createProposal = slowAction(z.object({ business_id: id, assessment_id: optId, deal_id: optId, company_id: optId, ai: z.boolean().default(false) }), "proposals.write", (asUser, i, ctx) => { needAi(i.ai, ctx.permissions); return propose(asUser, ctx, i); });
export const deleteProposal = action(z.object({ id }), "proposals.write", async (tx, i, ctx) => { await tx`delete from proposals where id = ${i.id} and org_id = ${ctx.orgId} and status = 'draft'`; });

export const saveIntegration = action(z.object({ provider: z.enum(["visiscan", "dataforseo", "anthropic"]), secret: text(500).min(8, "Enter the key") }), "settings.manage", async (tx, i, ctx) => {
  if (i.provider === "dataforseo" && !/^[^:\s]+:\S+$/.test(i.secret)) throw new UserError("Enter the API login and password as login:password.");
  await tx`delete from integrations where org_id = ${ctx.orgId} and provider = ${i.provider}`;
  const [{ id: n }] = await tx`insert into integrations (org_id, provider) values (${ctx.orgId}, ${i.provider}) returning id`;
  await tx`select app.set_integration_secret(${n}, ${seal(i.secret, n)})`;
});
export const removeIntegration = action(z.object({ provider: z.enum(["visiscan", "dataforseo", "anthropic"]) }), "settings.manage", async (tx, i, ctx) => { await tx`delete from integrations where org_id = ${ctx.orgId} and provider = ${i.provider}`; });
export const saveAiSettings = action(z.object({ enabled: z.boolean(), model: z.enum(Object.keys(AI_MODELS) as [keyof typeof AI_MODELS]), limit: usd }), "settings.manage", async (tx, i, ctx) => {
  await tx`insert into ai_settings (org_id, enabled, model, monthly_limit_micros) values (${ctx.orgId}, ${i.enabled}, ${i.model}, ${i.limit}) on conflict (org_id) do update set enabled = excluded.enabled, model = excluded.model, monthly_limit_micros = excluded.monthly_limit_micros`;
});
