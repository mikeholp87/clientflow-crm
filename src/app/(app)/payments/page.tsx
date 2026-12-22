import type { Metadata } from "next";
import { Payments } from "@/components/crm/sales";
import { requireContext } from "@/server/context";
import { resolveRange } from "@/server/crm/dashboard";
import { withUser } from "@/server/db";
import { listPayments, revenue } from "@/server/sales/billing";
import { today } from "@/lib/format";
export const metadata: Metadata = { title: "Payments" };
export default async function Page({ searchParams }: { searchParams: Promise<{ from?: string; to?: string }> }) {
  const [ctx, { from, to }] = [await requireContext("invoices.read"), await searchParams];
  const range = from || to ? resolveRange({ range: "custom", from: from || "2000-01-01", to: to || today(ctx.timezone) }, ctx.timezone) : resolveRange({}, ctx.timezone);
  const d = await withUser(ctx.userId, async (tx) => ({ items: await listPayments(tx, ctx, { from, to }), stats: await revenue(tx, ctx, range) }));
  return <Payments f={{ from, to }} {...d} />;
}
