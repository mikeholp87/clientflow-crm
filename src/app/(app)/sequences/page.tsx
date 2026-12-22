import type { Metadata } from "next";
import { Suppressions, Workflows } from "@/components/crm/automation";
import { listWorkflows } from "@/server/automation/state";
import { requireContext } from "@/server/context";
import { withUser } from "@/server/db";
export const metadata: Metadata = { title: "Sequences" };
export default async function Page() {
  const ctx = await requireContext("workflows.read");
  const d = await withUser(ctx.userId, async (tx) => ({ items: await listWorkflows(tx, ctx, "sequence"), blocked: [...(await tx<{ email: string; reason: string; created_at: Date }[]>`select email::text, reason, created_at from suppressions where org_id = ${ctx.orgId} order by created_at desc limit 500`)] }));
  return <Workflows kind="sequence" items={d.items}>{ctx.permissions.includes("email.read") && <Suppressions items={d.blocked} />}</Workflows>;
}
