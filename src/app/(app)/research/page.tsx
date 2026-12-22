import type { Metadata } from "next";
import { Campaigns } from "@/components/crm/revenue";
import { requireContext } from "@/server/context";
import { withUser } from "@/server/db";
import { listCampaigns } from "@/server/revenue/research";
import { services } from "@/server/revenue/state";
export const metadata: Metadata = { title: "Lead discovery" };
export default async function Page() {
  const ctx = await requireContext("research.read");
  return <Campaigns {...await withUser(ctx.userId, async (tx) => ({ items: await listCampaigns(tx, ctx), live: (await services(tx, ctx)).directory }))} />;
}
