import type { Metadata } from "next";
import { DealsList } from "@/components/crm/lists";
import { requireContext } from "@/server/context";
import { withUser } from "@/server/db";
import type { ListParams } from "@/server/crm/contacts";
import { listDeals } from "@/server/crm/records";
import { savedViews } from "@/server/crm/views";

export const metadata: Metadata = { title: "Deals" };
export default async function Page({ searchParams }: { searchParams: Promise<ListParams> }) {
  const [ctx, p] = [await requireContext("deals.read"), await searchParams];
  const props = await withUser(ctx.userId, async (tx) => ({ data: await listDeals(tx, ctx, p), views: await savedViews(tx, ctx, "deals") }));
  return <DealsList {...props} />;
}
