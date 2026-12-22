import type { Metadata } from "next";
import { Recommendations } from "@/components/crm/revenue";
import { requireContext } from "@/server/context";
import { withUser } from "@/server/db";
import { listRecommendations } from "@/server/revenue/leads";
export const metadata: Metadata = { title: "Recommendations" };
export default async function Page({ searchParams }: { searchParams: Promise<{ view?: string }> }) {
  const [ctx, p] = [await requireContext("research.read"), await searchParams], view = ["accepted", "dismissed"].includes(p.view ?? "") ? p.view! : "open";
  return <Recommendations view={view} items={await withUser(ctx.userId, (tx) => listRecommendations(tx, ctx, view))} />;
}
