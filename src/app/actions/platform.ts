"use server";
import { cookies } from "next/headers";
import { z } from "zod";
import { action, slowAction, UserError } from "@/server/action";
import { mintKey } from "@/server/api/keys";
import { EVENTS } from "@/server/api/call";
import { enqueue } from "@/server/revenue/assess";
import { testConnection } from "@/server/integrations";
import { nextRun } from "@/server/reports";
import { SCOPES, type ApiScope } from "@/lib/api-scopes";
import { reportSpec } from "@/lib/report-spec";

const id = z.uuid(), optId = z.preprocess((v) => (v === "" ? null : v), id.nullish()).transform((v) => v ?? null), name = z.string().trim().min(1, "Enter a name").max(120);

export const createApiKey = action(z.object({ name: name.max(80), business_id: optId, scopes: z.array(z.enum(Object.keys(SCOPES) as [ApiScope])).min(1, "Choose at least one scope"), days: z.enum(["30", "90", "365", ""]) }), "api.manage", async (tx, i, ctx) => {
  const over = i.scopes.filter((s) => !ctx.permissions.includes(s));
  if (over.length) throw new UserError(`You do not hold ${over.join(", ")} yourself, so a key of yours cannot have it.`);
  const { token, ...stored } = mintKey();
  await tx`insert into api_keys (org_id, business_id, name, scopes, expires_at, prefix, token_hash) values (${ctx.orgId}, ${i.business_id}, ${i.name}, ${i.scopes}, ${i.days ? new Date(Date.now() + Number(i.days) * 864e5) : null}, ${stored.prefix}, ${stored.token_hash})`;
  return token;
});
export const revokeApiKey = action(z.object({ id }), null, async (tx, i, ctx) => { if (!(await tx`delete from api_keys where id = ${i.id} and org_id = ${ctx.orgId} returning id`).length) throw new UserError("Key not found."); });

export const setMemberPermission = action(z.object({ user_id: id, permission: z.string().max(60), allowed: z.enum(["role", "yes", "no"]) }), "members.manage", async (tx, i, ctx) => {
  if (ctx.role !== "owner") throw new UserError("Only an owner can change this.");
  await tx`delete from member_permissions where org_id = ${ctx.orgId} and user_id = ${i.user_id} and permission = ${i.permission}`;
  if (i.allowed !== "role") await tx`insert into member_permissions (org_id, user_id, permission, allowed) values (${ctx.orgId}, ${i.user_id}, ${i.permission}, ${i.allowed === "yes"})`;
});

export const setTargetEvents = action(z.object({ id, events: z.array(z.enum(EVENTS.map((e) => e.key))) }), "settings.manage", async (tx, i, ctx) => {
  if (ctx.isDemo) throw new UserError("Demonstration workspaces cannot call other systems.");
  if (!(await tx`update webhook_targets set events = ${i.events} where id = ${i.id} and org_id = ${ctx.orgId} returning id`).length) throw new UserError("Address not found.");
});

const schedule = z.enum(["", "daily", "weekly", "monthly"]);
export const saveReport = action(z.object({ name, spec: reportSpec, shared: z.boolean(), schedule }), "reports.read", async (tx, i, ctx) => {
  const [r] = await tx`insert into saved_reports (org_id, business_id, name, spec, shared, schedule, next_run_at) values (${ctx.orgId}, ${ctx.businessId}, ${i.name}, ${tx.json(i.spec)}, ${i.shared}, ${i.schedule || null}, ${i.schedule ? nextRun(i.schedule, ctx.timezone) : null}) returning id`;
  return r.id as string;
});
export const updateReport = action(z.object({ id, name, shared: z.boolean(), schedule }), "reports.read", async (tx, i, ctx) => {
  if (!(await tx`update saved_reports set name = ${i.name}, shared = ${i.shared}, next_run_at = case when schedule is not distinct from ${i.schedule || null} then next_run_at else ${i.schedule ? nextRun(i.schedule, ctx.timezone) : null}::timestamptz end, schedule = ${i.schedule || null} where id = ${i.id} and org_id = ${ctx.orgId} and created_by = ${ctx.userId} returning id`).length) throw new UserError("Only the person who saved this report can change it.");
});
export const deleteReport = action(z.object({ id }), "reports.read", async (tx, i, ctx) => { if (!(await tx`delete from saved_reports where id = ${i.id} and org_id = ${ctx.orgId} returning id`).length) throw new UserError("Only the person who saved this report can delete it."); });

export const testIntegration = slowAction(z.object({ provider: z.enum(["anthropic", "dataforseo", "stripe"]), account: id.optional() }), "settings.manage", (asUser, i, ctx) => testConnection(asUser, ctx.orgId, i));

export const syncNow = action(z.object({ mailbox: id }), "email.write", async (tx, i, ctx) => {
  if (!(await tx`select 1 from mailboxes where id = ${i.mailbox} and org_id = ${ctx.orgId} and status = 'connected'`).length) throw new UserError("Connect the mailbox first.");
  await enqueue(tx, ctx.orgId, "mailbox.sync", { mailbox_id: i.mailbox }, 1);
});
export const setRetention = action(z.object({ months: z.enum(["", "3", "6", "12", "24", "36", "60", "120"]) }), "settings.manage", async (tx, i, ctx) => { await tx`select app.set_retention(${ctx.orgId}, ${i.months ? Number(i.months) : null})`; });
export const deleteOrganization = action(z.object({ name: z.string().max(120) }), "settings.manage", async (tx, i, ctx) => { await tx`select app.delete_organization(${ctx.orgId}, ${i.name.trim()})`; (await cookies()).delete("crm_org"); });
export const deleteAccount = action(z.object({ email: z.string().max(254) }), null, async (tx, i, ctx) => {
  if (i.email.trim().toLowerCase() !== ctx.email.toLowerCase()) throw new UserError("Type the email address of your own account.");
  await tx`select app.delete_account()`; (await cookies()).delete("crm_org");
});
