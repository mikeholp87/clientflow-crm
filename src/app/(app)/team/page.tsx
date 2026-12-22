import type { Metadata } from "next";
import { Team, type Invite, type Member } from "@/components/crm/admin";
import { requireContext } from "@/server/context";
import { withUser } from "@/server/db";
export const metadata: Metadata = { title: "Team members" };
export default async function Page() {
  const ctx = await requireContext();
  const d = await withUser(ctx.userId, async (tx) => ({
    members: [...(await tx<Member[]>`select m.user_id, p.full_name as name, p.email::text, m.role, m.all_businesses, array(select business_id from business_memberships b where b.org_id = m.org_id and b.user_id = m.user_id) as business_ids, coalesce((select jsonb_object_agg(x.permission, x.allowed) from member_permissions x where x.org_id = m.org_id and x.user_id = m.user_id), '{}') as overrides from memberships m join profiles p on p.id = m.user_id where m.org_id = ${ctx.orgId} order by m.created_at`)],
    invites: [...(await tx<Invite[]>`select id, email::text, role, expires_at from invitations where org_id = ${ctx.orgId} and accepted_at is null and expires_at > now() order by created_at`)],
    permissions: [...(await tx<{ key: string; description: string }[]>`select key, description from permissions order by key`)],
    matrix: Object.fromEntries((await tx`select role, array_agg(permission) as p from role_permissions where org_id = ${ctx.orgId} group by role`).map((r) => [r.role, r.p])),
  }));
  return <Team {...d} />;
}
