import type { Metadata } from "next";
import { requireContext } from "@/server/context";
import { withUser } from "@/server/db";
import { Attribution } from "@/components/crm/marketing";
import { DIMENSIONS } from "@/lib/forms";
import { attribution, unlinkedPayments } from "@/server/marketing";
export const metadata: Metadata = { title: "Marketing analytics" };
export default async function Page({ searchParams }: { searchParams: Promise<{ by?: string; model?: string; days?: string }> }) {
  const [ctx, p] = [await requireContext("marketing.read"), await searchParams], by = (p.by && Object.hasOwn(DIMENSIONS, p.by) ? p.by : "source") as keyof typeof DIMENSIONS, model = p.model === "last" ? "last" as const : "first" as const, days = [30, 90, 365, 3650].includes(Number(p.days)) ? Number(p.days) : 90;
  const d = await withUser(ctx.userId, async (tx) => ({ rows: await attribution(tx, ctx, { by, model, days }), unlinked: await unlinkedPayments(tx, ctx) }));
  return <Attribution {...d} by={by} model={model} days={days} sees={{ deals: ctx.permissions.includes("deals.read"), money: ctx.permissions.includes("invoices.read") && ctx.permissions.includes("deals.read") }} />;
}
