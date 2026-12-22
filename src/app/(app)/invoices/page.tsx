import type { Metadata } from "next";
import { Invoices } from "@/components/crm/sales";
import { requireContext } from "@/server/context";
import { resolveRange } from "@/server/crm/dashboard";
import { withUser } from "@/server/db";
import { listInvoices, revenue } from "@/server/sales/billing";
import { listProducts, listProfiles } from "@/server/sales/state";
export const metadata: Metadata = { title: "Invoices" };
export default async function Page({ searchParams }: { searchParams: Promise<{ state?: string; from?: string; to?: string; product?: string }> }) {
  const [ctx, { state, from, to, product }] = [await requireContext("invoices.read"), await searchParams], f = { state, from, to, product };
  const d = await withUser(ctx.userId, async (tx) => ({ items: await listInvoices(tx, ctx, f), stats: await revenue(tx, ctx, resolveRange({}, ctx.timezone)), products: await listProducts(tx, ctx), profiles: await listProfiles(tx, ctx) }));
  return <Invoices f={f} {...d} />;
}
