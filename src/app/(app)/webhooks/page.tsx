import type { Metadata } from "next";
import { Webhooks, type Delivery } from "@/components/crm/automation";
import { EVENTS } from "@/server/api/call";
import { listTargets } from "@/server/automation/state";
import { requireContext } from "@/server/context";
import { withUser } from "@/server/db";
export const metadata: Metadata = { title: "Webhooks" };
export default async function Page() {
  const ctx = await requireContext("workflows.read");
  return <Webhooks events={EVENTS.map(({ key, label }) => ({ key, label }))} {...await withUser(ctx.userId, async (tx) => ({ targets: await listTargets(tx, ctx), deliveries: [...(await tx<Delivery[]>`select d.id, t.name, d.event, d.status, d.error, d.created_at from webhook_deliveries d join webhook_targets t on t.id = d.target_id where d.org_id = ${ctx.orgId} order by d.created_at desc limit 20`)], hooks: [...(await tx<{ id: string; name: string; status: "active"; at: Date | null }[]>`select id, name, status, app.workflow_hook(id) as at from workflows where org_id = ${ctx.orgId} and coalesce(trigger, draft->>'trigger') = 'webhook.received' order by lower(name)`)] }))} />;
}
