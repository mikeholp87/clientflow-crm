import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { ReportGroupPage, type Shown } from "@/components/crm/reports";
import { requireContext } from "@/server/context";
import { RANGES, resolveRange } from "@/server/crm/dashboard";
import { withUser } from "@/server/db";
import { groupsFor, reportsFor, show } from "@/server/reports";
import { REPORT_GROUPS, type ReportGroup } from "@/lib/report-spec";
type Props = { params: Promise<{ group: string }>; searchParams: Promise<Record<string, string>> };
export async function generateMetadata({ params }: Props): Promise<Metadata> { return { title: REPORT_GROUPS[(await params).group as ReportGroup] ?? "Reports" }; }
export default async function Page({ params, searchParams }: Props) {
  const [ctx, { group }, p] = [await requireContext("reports.read"), await params, await searchParams];
  if (!Object.hasOwn(REPORT_GROUPS, group)) notFound();
  const { key, from, to } = resolveRange(p, ctx.timezone), value = key === "custom" ? { range: key, from, to } : { range: key, from: "", to: "" };
  const items = await withUser(ctx.userId, async (tx) => { const out: Shown[] = []; for (const r of reportsFor(ctx, group)) out.push(await show(tx, ctx, { kind: "standard", key: r.key, ...value } as never)); return out; });
  return <ReportGroupPage group={group as ReportGroup} groups={groupsFor(ctx)} items={items} ranges={RANGES} value={value} />;
}
