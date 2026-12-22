import type { Metadata } from "next";
import { DashboardView, type Layout } from "@/components/crm/dashboard-view";
import { requireContext } from "@/server/context";
import { withUser } from "@/server/db";
import type { ListParams } from "@/server/crm/contacts";
import { loadDashboard, RANGES, resolveRange } from "@/server/crm/dashboard";
import { revenueSummary } from "@/server/sales/billing";
import { listPipelines } from "@/server/crm/records";

export const metadata: Metadata = { title: "Dashboard" };
export default async function DashboardPage({ searchParams }: { searchParams: Promise<ListParams> }) {
  const [ctx, p] = [await requireContext("reports.read"), await searchParams];
  const range = resolveRange(p, ctx.timezone);
  const d = await withUser(ctx.userId, async (tx) => {
    const pipes = await listPipelines(tx, ctx.orgId), pipelineId = (pipes.find((x) => x.id === p.pipeline) ?? pipes[0])?.id;
    return { pipelineId, data: await loadDashboard(tx, ctx, range, pipelineId), revenue: ctx.permissions.includes("invoices.read") ? await revenueSummary(tx, ctx, range) : null, layout: (await tx`select value from user_preferences where org_id = ${ctx.orgId} and key = 'dashboard'`)[0]?.value as Layout | undefined };
  });
  return <DashboardView data={d.data} revenue={d.revenue} pipelineId={d.pipelineId} range={range} ranges={RANGES} layout={d.layout ?? { order: [], hidden: [] }} name={ctx.businesses.find((b) => b.id === ctx.businessId)?.name ?? "All businesses"} />;
}
