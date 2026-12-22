import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { DocumentEditor, type Version } from "@/components/crm/sales";
import { requireContext } from "@/server/context";
import { withUser } from "@/server/db";
import { listProposals } from "@/server/revenue/propose";
import { isId } from "@/server/revenue/state";
import { listProducts } from "@/server/sales/state";
export const metadata: Metadata = { title: "Document" };
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const [ctx, { id }] = [await requireContext("proposals.read"), await params];
  if (!isId(id)) notFound();
  const d = await withUser(ctx.userId, async (tx) => {
    const [p] = await listProposals(tx, ctx, id); if (!p) return null;
    return { p, products: await listProducts(tx, { ...ctx, businessId: p.business_id }, true), versions: [...(await tx<Version[]>`select version, created_at, content->>'title' as title, (content->>'total_minor')::bigint as total_minor, content->>'currency' as currency, content->'sections' as sections from document_versions where proposal_id = ${id} order by version desc`)],
      invoices: [...(await tx<{ id: string; number: string | null; total_minor: number; currency: string }[]>`select id, number, total_minor, currency from invoices where proposal_id = ${id} order by created_at, due_on nulls first`)] };
  });
  if (!d) notFound();
  return <DocumentEditor key={`${d.p.status}${d.p.version}`} {...d} />;
}
