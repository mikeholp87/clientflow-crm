import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { InvoiceView } from "@/components/crm/sales";
import { requireContext } from "@/server/context";
import { withUser } from "@/server/db";
import { isId } from "@/server/revenue/state";
import { invoiceItems, listInvoices, listPayments } from "@/server/sales/billing";
import { listProducts } from "@/server/sales/state";
export const metadata: Metadata = { title: "Invoice" };
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const [ctx, { id }] = [await requireContext("invoices.read"), await params];
  if (!isId(id)) notFound();
  const d = await withUser(ctx.userId, async (tx) => { const [i] = await listInvoices(tx, ctx, { id }); return i && { i, items: await invoiceItems(tx, id), payments: await listPayments(tx, ctx, { invoice: id }), products: await listProducts(tx, { ...ctx, businessId: i.business_id }, true) }; });
  if (!d) notFound();
  return <InvoiceView key={d.i.status} {...d} />;
}
