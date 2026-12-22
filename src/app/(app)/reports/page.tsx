import type { Metadata } from "next";
import { ReportsHome } from "@/components/crm/reports";
import { requireContext } from "@/server/context";
import { RANGES } from "@/server/crm/dashboard";
import { withUser } from "@/server/db";
import { groupsFor, listSaved, show } from "@/server/reports";
import { reportSpec, type ReportSpec } from "@/lib/report-spec";
export const metadata: Metadata = { title: "Custom reports" };
export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const [ctx, p] = [await requireContext("reports.read"), await searchParams], asked = reportSpec.safeParse({ ...p, kind: "custom" });
  const spec = (asked.success ? asked.data : reportSpec.parse({ kind: "custom", source: "deals", measure: "value", date: "created", group: "status", range: "30d" })) as Extract<ReportSpec, { kind: "custom" }>;
  const d = await withUser(ctx.userId, async (tx) => ({ saved: await listSaved(tx, ctx.orgId), shown: p.source && !asked.success ? { spec, result: null, error: asked.error.issues[0].message } : await show(tx, ctx, spec) }));
  return <ReportsHome groups={groupsFor(ctx)} ranges={RANGES} custom={spec} {...d} />;
}
