"use server";
import { createHash, randomBytes } from "node:crypto";
import { cookies } from "next/headers";
import { z } from "zod";
import { action, UserError } from "@/server/action";
import type { Tx } from "@/server/db";
import { savePipeline as save } from "@/server/crm/records";
import * as S from "@/lib/schemas";
import { slugify, toMinor } from "@/lib/format";

function businessColumns(i: z.output<typeof S.businessInput>) {
  const { revenue_target, ...rest } = i;
  const target = revenue_target ? toMinor(revenue_target, i.currency) : null;
  if (revenue_target && target === null) throw new UserError("Enter a valid revenue target.");
  return { ...rest, monthly_revenue_target_minor: target };
}
export const createBusiness = action(S.businessInput, "settings.manage", async (tx, i, ctx) => {
  const id = crypto.randomUUID();
  await tx`insert into businesses ${tx({ id, org_id: ctx.orgId, slug: slugify(i.name), ...businessColumns(i) })}`;
  return id;
});
export const updateBusiness = action(z.object({ id: S.id, input: S.businessInput }), "settings.manage", async (tx, { id, input }, ctx) => {
  await tx`update businesses set ${tx(businessColumns(input))} where id = ${id} and org_id = ${ctx.orgId}`;
});
export const archiveBusiness = action(z.object({ id: S.id, archived: z.boolean() }), "settings.manage", async (tx, i, ctx) => {
  await tx`update businesses set archived_at = ${i.archived ? new Date() : null} where id = ${i.id} and org_id = ${ctx.orgId}`;
});
export const savePipeline = action(S.pipelineInput, "pipelines.manage", (tx, i, ctx) => save(tx, ctx, i));
export const archivePipeline = action(z.object({ id: S.id }), "pipelines.manage", async (tx, i, ctx) => {
  if ((await tx`select 1 from deals where pipeline_id = ${i.id} and status = 'open' and archived_at is null limit 1`).length) throw new UserError("Close or move the open deals in this pipeline first.");
  await tx`update pipelines set archived_at = now() where id = ${i.id} and org_id = ${ctx.orgId}`;
});
export const createCustomField = action(S.customFieldInput, "settings.manage", async (tx, i, ctx) => {
  const key = slugify(i.label).replace(/-/g, "_").replace(/^(\d)/, "f_$1").slice(0, 50);
  await tx`insert into custom_fields ${tx({ org_id: ctx.orgId, key, ...i })}`;
});
export const deleteCustomField = action(z.object({ id: S.id }), "settings.manage", async (tx, i, ctx) => { await tx`delete from custom_fields where id = ${i.id} and org_id = ${ctx.orgId}`; });
export const updateProfile = action(S.profileInput, null, async (tx, i, ctx) => { await tx`update profiles set ${tx(i)} where id = ${ctx.userId}`; });
export const renameOrganization = action(z.object({ name: z.string().trim().min(1).max(120) }), "settings.manage", async (tx, i, ctx) => { await tx`update organizations set name = ${i.name} where id = ${ctx.orgId}`; });

// ---------------------------------------------------------------- team
export const invite = action(S.inviteInput, "members.manage", async (tx, i, ctx) => {
  if ((await tx`select 1 from memberships m join profiles p on p.id = m.user_id where m.org_id = ${ctx.orgId} and p.email = ${i.email}`).length) throw new UserError("That person is already a member.");
  await tx`delete from invitations where org_id = ${ctx.orgId} and email = ${i.email} and accepted_at is null and expires_at < now()`;
  const token = randomBytes(32).toString("base64url");
  await tx`insert into invitations ${tx({ org_id: ctx.orgId, ...i, token_hash: createHash("sha256").update(token).digest("hex"), created_by: ctx.userId })}`;
  // Shown once. The database only keeps a hash.
  return `${process.env.APP_URL}/invite/${token}`;
});
export const revokeInvite = action(z.object({ id: S.id }), "members.manage", async (tx, i, ctx) => { await tx`delete from invitations where id = ${i.id} and org_id = ${ctx.orgId} and accepted_at is null`; });
export const updateMember = action(z.object({ user_id: S.id, role: z.enum(["owner", "admin", "sales_manager", "sales_rep", "marketing_manager", "support", "accountant", "read_only"]), all_businesses: z.boolean(), business_ids: z.array(S.id) }), "members.manage", async (tx, i, ctx) => {
  const r = await tx`update memberships set role = ${i.role}, all_businesses = ${i.all_businesses} where org_id = ${ctx.orgId} and user_id = ${i.user_id} returning 1`;
  if (!r.length) throw new UserError("You cannot change this member.");
  await tx`delete from business_memberships where org_id = ${ctx.orgId} and user_id = ${i.user_id}`;
  if (!i.all_businesses) for (const b of new Set(i.business_ids)) await tx`insert into business_memberships values (${ctx.orgId}, ${b}, ${i.user_id})`;
});
export const removeMember = action(z.object({ user_id: S.id }), "members.manage", async (tx, i, ctx) => {
  const r = await tx`delete from memberships where org_id = ${ctx.orgId} and user_id = ${i.user_id} returning 1`;
  if (!r.length) throw new UserError("You cannot remove this member.");
});
export const setRolePermission = action(z.object({ role: z.enum(["admin", "sales_manager", "sales_rep", "marketing_manager", "support", "accountant", "read_only"]), permission: z.string().max(50), on: z.boolean() }), "members.manage", async (tx: Tx, i, ctx) => {
  if (i.on) await tx`insert into role_permissions (org_id, role, permission) values (${ctx.orgId}, ${i.role}, ${i.permission}) on conflict do nothing`;
  else if (!(await tx`delete from role_permissions where org_id = ${ctx.orgId} and role = ${i.role} and permission = ${i.permission} returning 1`).length) throw new UserError("Only an owner can change role permissions.");
});

// ---------------------------------------------------------------- workspace switching. Cookies are only a preference; loadContext checks them against membership.
const cookie = { httpOnly: true, sameSite: "lax", secure: process.env.APP_URL?.startsWith("https://") ?? false, path: "/", maxAge: 31536000 } as const;
export const switchBusiness = action(z.object({ id: S.id.nullable() }), null, async (_tx, i) => {
  const store = await cookies();
  if (i.id) store.set("crm_business", i.id, cookie);
  else store.delete("crm_business");
});
export const switchOrganization = action(z.object({ id: S.id }), null, async (_tx, i) => {
  const store = await cookies();
  store.set("crm_org", i.id, cookie);
  store.delete("crm_business");
});
