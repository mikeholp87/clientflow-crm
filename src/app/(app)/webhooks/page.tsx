import type { Metadata } from "next";
import { Webhooks } from "@/components/crm/automation";
import { listTargets } from "@/server/automation/state";
import { requireContext } from "@/server/context";
import { withUser } from "@/server/db";
export const metadata: Metadata = { title: "Webhooks" };
export default async function Page() {
  const ctx = await requireContext("workflows.read");
  return <Webhooks {...await withUser(ctx.userId, async (tx) => ({ targets: await listTargets(tx, ctx), hooks: [...(await tx<{ id: string; name: string; status: "active"; at: Date | null }[]>`select id, name, status, app.workflow_hook(id) as at from workflows where org_id = ${ctx.orgId} and coalesce(trigger, draft->>'trigger') = 'webhook.received' order by lower(name)`)] }))} />;
}
