"use server";
import { createHash, randomBytes } from "node:crypto";
import { z } from "zod";
import { action, slowAction, UserError } from "@/server/action";
import { chat, decide } from "@/server/automation/assistant";
import { testWorkflow as test } from "@/server/automation/run";
import { deliver } from "@/server/automation/steps";
import { seal } from "@/server/crypto";
import { rateLimit } from "@/server/db";
import { webhookProblem } from "@/server/revenue/web";
import { build, FLOW_TEMPLATES, graphInput, problems, type Graph } from "@/lib/flow";

const id = z.uuid(), optId = z.preprocess((v) => (v === "" ? null : v), id.nullish()).transform((v) => v ?? null), name = z.string().trim().min(1, "Enter a name").max(120);
const about = { contact_id: optId, company_id: optId, deal_id: optId };

export const createWorkflow = action(z.object({ kind: z.enum(["workflow", "sequence"]), name, business_id: optId, template: z.string().max(60).default("") }), "workflows.write", async (tx, i, ctx) => {
  const t = FLOW_TEMPLATES[i.template];
  if (i.template && t?.kind !== i.kind) throw new UserError("Choose a template from the list.");
  const [w] = await tx`insert into workflows (org_id, business_id, kind, name, description, template, draft) values (${ctx.orgId}, ${i.business_id}, ${i.kind}, ${i.name}, ${t?.description ?? ""}, ${i.template || null}, ${tx.json((t?.graph ?? build(i.kind === "sequence" ? "manual" : "contact.created", [])) as never)}) returning id`;
  return w.id as string;
});
export const saveWorkflow = action(z.object({ id, name, description: z.string().trim().max(1000), daily_limit: z.coerce.number().int().min(1).max(10_000), minutes_saved: z.union([z.literal("").transform(() => null), z.coerce.number().min(0).max(10_000)]), draft: graphInput }), "workflows.write", async (tx, i) => {
  if (!(await tx`update workflows set name = ${i.name}, description = ${i.description}, daily_limit = ${i.daily_limit}, minutes_saved = ${i.minutes_saved}, draft = ${tx.json(i.draft as never)} where id = ${i.id} returning 1`).length) throw new UserError("Workflow not found.");
});
export const publishWorkflow = action(z.object({ id }), "workflows.write", async (tx, i) => {
  const [w] = await tx`select kind, draft from workflows where id = ${i.id}`;
  if (!w) throw new UserError("Workflow not found.");
  const wrong = problems(graphInput.parse(w.draft) as Graph, w.kind);
  if (wrong.length) throw new UserError(wrong[0].message);
  return (await tx`select app.publish_workflow(${i.id}) as v`)[0].v as number;
});
export const setWorkflowActive = action(z.object({ id, active: z.boolean() }), "workflows.write", async (tx, i) => { await tx`select app.set_workflow_status(${i.id}, ${i.active})`; });
export const deleteWorkflow = action(z.object({ id }), "workflows.write", async (tx, i) => { await tx`delete from workflows where id = ${i.id}`; });
export const restoreVersion = action(z.object({ id, version: z.number().int() }), "workflows.write", async (tx, i) => {
  if (!(await tx`update workflows w set draft = v.graph from workflow_versions v where w.id = ${i.id} and v.workflow_id = w.id and v.version = ${i.version} returning 1`).length) throw new UserError("Version not found.");
});
export const testWorkflow = action(z.object({ id, ...about, payload: z.string().max(20_000).default("") }), "workflows.write", async (tx, i, ctx) => {
  let payload: unknown = null;
  if (i.payload.trim()) try { payload = JSON.parse(i.payload); } catch { throw new UserError("The test data is not valid JSON."); }
  return test(tx, ctx, { ...i, workflow_id: i.id, payload });
});
export const startWorkflow = action(z.object({ id, ...about }), "workflows.write", async (tx, { id: w, ...i }) => {
  const [r] = await tx`select app.start_workflow(${w}, ${tx.json(Object.fromEntries(Object.entries(i).filter(([, v]) => v)))}) as run`;
  if (!r.run) throw new UserError("Not started. The contact is already in it or cannot be emailed, or today's limit is reached.");
  return r.run as string;
});
export const steerRun = action(z.object({ id, do: z.enum(["cancel", "retry", "approve", "reject"]) }), "workflows.write", async (tx, i) => { await tx`select app.steer_run(${i.id}, ${i.do})`; });
export const retryJob = action(z.object({ id }), "settings.manage", async (tx, i) => { await tx`select app.retry_job(${i.id})`; });

const secret = () => randomBytes(32).toString("base64url");
export const createHook = action(z.object({ id }), "workflows.write", async (tx, i) => {
  const token = secret(); await tx`select app.set_workflow_hook(${i.id}, ${createHash("sha256").update(token).digest("hex")})`;
  return { url: `${process.env.APP_URL ?? "http://localhost:3000"}/api/webhooks/in/${i.id}`, secret: token };
});
export const createTarget = action(z.object({ kind: z.enum(["webhook", "n8n"]), name, business_id: optId, url: z.string().trim().max(1000) }), "settings.manage", async (tx, i, ctx) => {
  const bad = webhookProblem(i.url); if (bad) throw new UserError(bad);
  const [t] = await tx`insert into webhook_targets ${tx({ ...i, org_id: ctx.orgId })} returning id`, key = secret();
  await tx`select app.set_target_secret(${t.id}, ${seal(key, t.id)})`; return key;
});
export const deleteTarget = action(z.object({ id }), "settings.manage", async (tx, i) => { await tx`delete from webhook_targets where id = ${i.id}`; });
export const testTarget = slowAction(z.object({ id }), "settings.manage", async (asUser, i) => {
  const [t] = await asUser((tx) => tx<{ url: string; cipher: string }[]>`select * from app.webhook_target(${i.id})`);
  if (!t) throw new UserError("Demonstration workspaces cannot call other systems.");
  try { await deliver(asUser, i.id, t, crypto.randomUUID(), { event: "test", sent_at: new Date().toISOString() }); } catch (e) { throw new UserError(e instanceof Error ? e.message : "The call failed."); }
});

export const suppress = action(z.object({ email: z.email("Enter a valid email address").max(254) }), "email.write", async (tx, i, ctx) => { await tx`insert into suppressions (org_id, email, reason) values (${ctx.orgId}, ${i.email}, 'manual') on conflict do nothing`; });
export const unsuppress = action(z.object({ email: z.string().max(254) }), "email.write", async (tx, i, ctx) => { await tx`delete from suppressions where org_id = ${ctx.orgId} and email = ${i.email}`; });
export const setMailboxLimit = action(z.object({ id, daily_limit: z.coerce.number().int().min(1, "Enter 1 to 2000").max(2000, "Enter 1 to 2000") }), "email.write", async (tx, i) => { await tx`update mailboxes set daily_limit = ${i.daily_limit} where id = ${i.id}`; });

export const sendChat = slowAction(z.object({ conversation_id: id.nullable(), text: z.string().trim().min(1, "Write a message").max(8000), about: z.object({ type: z.enum(["contact", "company", "deal"]), id }).nullable() }), "ai.use", async (asUser, i, ctx) => {
  if (!(await rateLimit(`assistant:${ctx.userId}`, 40, 900))) throw new UserError("Too many messages. Wait a few minutes.");
  return chat(asUser, ctx, i);
});
export const decideAction = slowAction(z.object({ id, yes: z.boolean() }), "ai.use", (asUser, i, ctx) => decide(asUser, ctx, i.id, i.yes));
export const deleteConversation = action(z.object({ id }), "ai.use", async (tx, i) => { await tx`delete from ai_conversations where id = ${i.id}`; });
