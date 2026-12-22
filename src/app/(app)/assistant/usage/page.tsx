import type { Metadata } from "next";
import { UsageTable, type Usage } from "@/components/crm/automation";
import { Page as Shell } from "@/components/crm/ui";
import { money } from "@/lib/format";
import { requireContext } from "@/server/context";
import { withUser } from "@/server/db";
export const metadata: Metadata = { title: "AI usage" };
export default async function Page() {
  const ctx = await requireContext("ai.use"), all = ctx.orgWide && ctx.permissions.includes("settings.manage");
  const d = await withUser(ctx.userId, async (tx) => ({ items: [...(await tx<Usage[]>`select feature, model, count(*)::int as calls, count(*) filter (where outcome <> 'ok')::int as failed, sum(input_tokens)::bigint as input, sum(output_tokens)::bigint as output, sum(cost_micros)::bigint as cost from ai_usage where org_id = ${ctx.orgId} and created_at >= date_trunc('month', now()) group by feature, model order by 7 desc nulls last`)], s: (await tx`select monthly_limit_micros as max, app.ai_spend(org_id) as spent from ai_settings where org_id = ${ctx.orgId}`)[0] }));
  return <Shell title="AI usage"><p className="text-sm text-muted-foreground">{all ? "Everyone's requests this month." : "Your requests this month."} {d.s && all && `About ${money(Math.round(d.s.spent / 10_000), "USD")} of the ${money(Math.round(d.s.max / 10_000), "USD")} monthly limit is used.`} Costs are estimates from list prices. Your Anthropic invoice is what counts.</p><UsageTable items={d.items} /></Shell>;
}
